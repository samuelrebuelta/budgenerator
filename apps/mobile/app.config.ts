import type { ConfigContext, ExpoConfig } from 'expo/config';
import { assertStarterRelease } from './setup-release.cjs';
import { isBudgetJournalQaBuild } from './budget-journal-qa.cjs';
import { readSavePilot } from './bg018-save-pilot.cjs';

/**
 * Dynamic Expo config (BG-014 §7.3). `APP_VARIANT` selects the build:
 * - development: dev client against the Firebase emulators of the fictitious `demo-budgenerator`.
 * - preview: internal QA (TestFlight / internal testing) against `budgenerator` with synthetic
 *   accounts only (D5).
 * - production: stores.
 * The three variants have their own bundle id and name so they can live on the same device.
 */
type AppVariant = 'development' | 'preview' | 'production';

const VARIANTS: readonly AppVariant[] = ['development', 'preview', 'production'];
const BASE_ID = 'com.budgenerator.app'; // Provisional until D6 is resolved before phase 4.

function readVariant(): AppVariant {
  const value = process.env.APP_VARIANT ?? 'development';
  if (!(VARIANTS as readonly string[]).includes(value)) {
    throw new Error(`APP_VARIANT inválido: "${value}". Usa ${VARIANTS.join(', ')}.`);
  }
  return value as AppVariant;
}

const variant = readVariant();
const starterSetup = assertStarterRelease(process.env);
const budgetJournalQa = isBudgetJournalQaBuild(process.env);
const bg018SavePilot = readSavePilot(process.env);

const byVariant = {
  development: { name: 'BudGenerator Dev', suffix: '.dev' },
  preview: { name: 'BudGenerator Preview', suffix: '.preview' },
  production: { name: 'BudGenerator', suffix: '' },
} as const satisfies Record<AppVariant, { name: string; suffix: string }>;

/**
 * Firebase native config files. Development uses the versioned files of the fictitious
 * `demo-budgenerator` project. Preview and production take the real files from EAS file
 * environment variables (`GOOGLE_SERVICES_PLIST`, `GOOGLE_SERVICES_JSON`); they are never
 * committed. A prebuild for one platform only requires its own file. React Native Firebase
 * checks the file when applying the native config plugin for that platform.
 */
function firebaseFile(envName: string, devPath: string): string | undefined {
  return variant === 'development' ? devPath : process.env[envName];
}

const bundleId = budgetJournalQa
  ? `${BASE_ID}.dev.journalqa`
  : `${BASE_ID}${byVariant[variant].suffix}`;
const production = bundleId === BASE_ID;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: budgetJournalQa ? 'BudGenerator Journal QA' : byVariant[variant].name,
  slug: 'budgenerator',
  scheme: budgetJournalQa ? 'budgenerator-journal-qa' : 'budgenerator',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  userInterfaceStyle: 'light', // No dark mode in v1 (BG-014 exclusions).
  // Keep the fingerprint for the existing variants; production only runs packaged JavaScript.
  runtimeVersion: { policy: 'fingerprint' },
  ...(production || starterSetup.mode === 'demo' || budgetJournalQa
    ? { updates: { enabled: false } }
    : {}),
  // TODO(BG-014): `updates.url` and `extra.eas.projectId` need the owner's Expo account
  // (`eas init`); without them EAS Build/Update are not linked yet.
  ios: {
    bundleIdentifier: bundleId,
    supportsTablet: false, // Phone only in v1 (D9).
    googleServicesFile: firebaseFile(
      'GOOGLE_SERVICES_PLIST',
      budgetJournalQa
        ? './firebase/journal-qa/GoogleService-Info.plist'
        : './firebase/development/GoogleService-Info.plist',
    ),
    // TODO(BG-014): Team ID, push entitlement, App Attest and associated domains need the Apple
    // Developer licence. Universal links: add
    // `associatedDomains: ['applinks:budgenerator.web.app']` and publish
    // `https://budgenerator.web.app/.well-known/apple-app-site-association` with
    // `{"applinks":{"details":[{"appIDs":["<TEAM_ID>.<bundleId>"],"components":[{"/":"/profile/solicitudes"}]}]}}`.
  },
  android: {
    package: bundleId,
    googleServicesFile: firebaseFile(
      'GOOGLE_SERVICES_JSON',
      budgetJournalQa
        ? './firebase/journal-qa/google-services.json'
        : './firebase/development/google-services.json',
    ),
    adaptiveIcon: {
      foregroundImage: './assets/images/icon.png',
      backgroundColor: '#183E3B',
    },
    predictiveBackGestureEnabled: false,
    // App Links for the leads page of the web (`app/(app)/profile/solicitudes.tsx`). Verification
    // needs `https://budgenerator.web.app/.well-known/assetlinks.json` with the SHA-256 of the
    // signing certificate (EAS credentials, TODO BG-014); until then Android asks which app opens
    // the link. The `budgenerator://` scheme works without it.
    intentFilters:
      starterSetup.mode === 'demo' || budgetJournalQa
        ? []
        : [
            {
              action: 'VIEW',
              autoVerify: true,
              data: [
                {
                  scheme: 'https',
                  host: 'budgenerator.web.app',
                  pathPrefix: '/profile/solicitudes',
                },
              ],
              category: ['BROWSABLE', 'DEFAULT'],
            },
          ],
  },
  plugins: [
    'expo-router',
    ...(budgetJournalQa ? ['./plugins/withBudgetJournalQa.js'] : []),
    ...(production ? ['./plugins/withProductionEmbeddedBundle.js'] : []),
    ...(starterSetup.mode === 'demo' ? ['./plugins/withSetupDemoLocalTraffic.js'] : []),
    ...(!production && starterSetup.mode === 'off' ? ['expo-dev-client'] : []),
    [
      'expo-splash-screen',
      { image: './assets/images/splash-icon.png', imageWidth: 112, backgroundColor: '#F5F2EB' },
    ],
    [
      'expo-font',
      {
        fonts: [
          './assets/fonts/Manrope-Regular.ttf',
          './assets/fonts/Manrope-Medium.ttf',
          './assets/fonts/Manrope-SemiBold.ttf',
          './assets/fonts/Manrope-Bold.ttf',
          './assets/fonts/Fraunces-Medium.ttf',
        ],
      },
    ],
    [
      'expo-build-properties',
      {
        // RNFB 27 pulls the Firebase Apple SDK through SPM and needs dynamic frameworks on iOS.
        ios: { useFrameworks: 'dynamic' },
        // Firebase Android BoM 35 (RNFB 27) ships Kotlin 2.4 metadata; RN 0.88 defaults to Kotlin
        // 2.2, which cannot read it (`firebase-auth` fails to compile). 2.3 reads one version ahead.
        android: { kotlinVersion: '2.3.20' },
      },
    ],
    '@react-native-firebase/app',
    '@react-native-firebase/auth',
    'expo-secure-store',
    'expo-sharing',
    '@react-native-community/datetimepicker',
    './plugins/withAndroidMaterial3Theme.js',
    [
      'expo-image-picker',
      {
        photosPermission: 'BudGenerator usa tus fotos para añadir el logo de tu empresa.',
        cameraPermission: 'BudGenerator usa la cámara para hacer fotos de obra.',
        microphonePermission: false,
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: {
    appVariant: variant,
    starterSetup,
    ...(budgetJournalQa ? { budgetJournalQa } : {}),
    ...(bg018SavePilot ? { bg018SavePilot } : {}),
  },
});
