import { initializeApp } from 'firebase/app';
import {
  isStarterDemoEnvironment,
  resolveStarterDemoEdition,
} from '@bg/domain/catalog/starter/releaseEnvironment';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  ReCaptchaV3Provider,
} from 'firebase/app-check';
import {
  invalidDemoEmulatorEndpoint,
  resolveWebFirebaseEmulatorEndpoints,
} from './emulatorEndpoints';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const useFirebaseEmulators = import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';
export const webFirebaseEmulatorEndpoints = resolveWebFirebaseEmulatorEndpoints({
  VITE_FIREBASE_AUTH_EMULATOR_URL: import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL,
  VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST,
  VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT,
  VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT: import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT,
});

if (
  resolveStarterDemoEdition(
    import.meta.env.VITE_STARTER_RELEASE_MODE,
    import.meta.env.VITE_STARTER_DEMO_EDITION,
  )
) {
  if (
    !isStarterDemoEnvironment({
      projectId: firebaseConfig.projectId,
      usesEmulators: useFirebaseEmulators,
    })
  )
    throw new Error(
      'BG-015: La edición demo requiere un proyecto demo-* y los emuladores activos.',
    );
  const invalid = invalidDemoEmulatorEndpoint(webFirebaseEmulatorEndpoints);
  if (invalid) throw new Error(`BG-015: Endpoint de emulador demo inválido: ${invalid}.`);
}

if (useFirebaseEmulators && !firebaseConfig.projectId?.startsWith('demo-'))
  throw new Error('Los emuladores requieren un proyecto demo- para evitar acceder a producción.');

export const firebaseApp = initializeApp(firebaseConfig);

const appCheckSiteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY as string | undefined;

/**
 * App Check is enabled only when a reCAPTCHA site key is configured. Without it
 * (local development, E2E with emulators) the app works as before and the
 * Functions in `monitor` mode just log the missing token.
 */
export const appCheckEnabled = Boolean(appCheckSiteKey) && !useFirebaseEmulators;
if (appCheckEnabled && appCheckSiteKey) {
  const debugToken = import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN as string | undefined;
  if (debugToken)
    (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      debugToken;
  initializeAppCheck(firebaseApp, {
    provider:
      import.meta.env.VITE_FIREBASE_APPCHECK_PROVIDER === 'v3'
        ? new ReCaptchaV3Provider(appCheckSiteKey)
        : new ReCaptchaEnterpriseProvider(appCheckSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
}
