import { getApp } from '@react-native-firebase/app';
import { connectAuthEmulator, getAuth } from '@react-native-firebase/auth';
import { connectFirestoreEmulator, getFirestore } from '@react-native-firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from '@react-native-firebase/functions';
import { Platform, TurboModuleRegistry, type TurboModule } from 'react-native';
import Constants from 'expo-constants';
import { isStarterDemoEnvironment } from '@bg/domain/catalog/starter/releaseEnvironment';
import { isLocalSetupEmulator, type StarterRelease } from '../../setup-release.cjs';
import { appVariant } from './variant';
import { parseSavePilot, type SavePilot, type SaveRelease } from './savePilot';

/** Callables live in Madrid, as on the web (`src/shared/firebase/functions.ts`). */
export const FUNCTIONS_REGION = 'europe-southwest1';

/**
 * Emulator ports: the repo defaults of `firebase.json` (same as the web), overridable when another
 * project already uses them (docs/testing.md, «Emuladores en puertos alternativos»). Metro inlines
 * `EXPO_PUBLIC_*` when it bundles, so restart it after changing them.
 */
export const EMULATOR_PORTS = {
  auth: Number(process.env.EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT ?? 9399),
  firestore: Number(process.env.EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT ?? 8280),
  functions: Number(process.env.EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT ?? 5101),
} as const;

/**
 * Host of the Firebase emulators seen from the device: iOS simulator or Android emulator.
 * Demo requires IPv4 on iOS; ordinary development retains its existing `localhost` default.
 */
export function emulatorHost(os: string = Platform.OS): string {
  const override = process.env.EXPO_PUBLIC_EMULATOR_HOST;
  if (override) return override;
  if (os === 'android') return '10.0.2.2';
  return setupReleaseFromExpo()?.mode === 'demo' ||
    Constants.expoConfig?.extra?.budgetJournalQa === true
    ? '127.0.0.1'
    : 'localhost';
}

let connected = false;
let boundEmulatorHost: string | undefined;

export function isBudgetJournalQaEnvironment() {
  return (
    __DEV__ &&
    appVariant === 'development' &&
    Constants.expoConfig?.extra?.budgetJournalQa === true &&
    connected &&
    getApp().options.projectId === 'demo-budgenerator' &&
    (Platform.OS === 'android'
      ? boundEmulatorHost === '10.0.2.2'
      : Platform.OS === 'ios' && boundEmulatorHost === '127.0.0.1')
  );
}

/** BC3 import is a local QA opt-in, never an action on preview or production data. */
export function isLocalBc3ImportEnabled() {
  return (
    process.env.EXPO_PUBLIC_BG018_BC3_DEMO === 'true' &&
    __DEV__ &&
    appVariant === 'development' &&
    connected &&
    getApp().options.projectId?.startsWith('demo-') === true &&
    (Platform.OS === 'android'
      ? boundEmulatorHost === '10.0.2.2'
      : Platform.OS === 'ios' &&
        (boundEmulatorHost === 'localhost' || boundEmulatorHost === '127.0.0.1'))
  );
}

/** Descriptor embedded by `BG018_SAVE_PILOT`; see `bg018-save-pilot.cjs`. */
export function savePilot(): SavePilot | SaveRelease | 'invalid' | undefined {
  return parseSavePilot(Constants.expoConfig?.extra?.bg018SavePilot);
}

/**
 * Release QA runtime for the save pilot: packaged JavaScript of the production app against the
 * real `budgenerator` project. The script URL is a fail-closed condition, not proof of the code
 * that ran; that proof belongs to the Release QA of the exact binary.
 */
/** First failing condition of the pilot runtime, as a short code; `null` when it holds. */
export function savePilotRuntimeFailure(): string | null {
  if (__DEV__) return 'dev';
  if (appVariant !== 'production') return 'variant';
  if (Constants.expoConfig?.updates?.enabled !== false) return 'updates';
  if (Constants.expoConfig?.hostUri) return 'host';
  // `connected` only means initFirebase ran; the emulator binding is what must be absent.
  if (boundEmulatorHost !== undefined) return 'emulator';
  if (getApp().options.projectId !== 'budgenerator') return 'project';
  if (!hasEmbeddedJavaScript()) return 'script';
  return null;
}

function isSavePilotRuntime() {
  return savePilotRuntimeFailure() === null;
}

/** Diagnostic code of a `blocked` pilot: `descriptor` or the failing runtime condition. */
export function savePilotBlockReason(): string | null {
  const pilot = savePilot();
  if (pilot === undefined) return null;
  return pilot === 'invalid' ? 'descriptor' : savePilotRuntimeFailure();
}

/**
 * `off`: no pilot configured, the previous writer stays. `pilot`: only the pilot UID may use the
 * new writer. `blocked`: a configured pilot that cannot be trusted; Guardar is refused.
 */
export function ordinaryCreationMode(): 'off' | 'demo' | 'pilot' | 'blocked' {
  if (isDemoOrdinaryBudgetCreation()) return 'demo';
  const pilot = savePilot();
  if (pilot === undefined) return 'off';
  return pilot !== 'invalid' && isSavePilotRuntime() ? 'pilot' : 'blocked';
}

/**
 * Only account a save pilot build admits; `null` when no pilot restricts accounts (none configured
 * or a release build for every account). The restriction holds even when the pilot is `blocked`
 * (Guardar refused): a pilot binary never opens to other accounts. An unreadable descriptor names
 * no account, so `''` matches none and every account is foreign.
 */
export function savePilotUid(): string | null {
  if (isDemoOrdinaryBudgetCreation()) return null;
  const pilot = savePilot();
  if (pilot === undefined) return null;
  if (pilot === 'invalid') return '';
  return pilot.version === 1 ? pilot.uid : null;
}

/** A pilot or release descriptor is embedded: Guardar runs only for default-tenant accounts. */
export function hasSaveDescriptor(): boolean {
  return !isDemoOrdinaryBudgetCreation() && savePilot() !== undefined;
}

export function isOrdinaryBudgetCreationEnabled() {
  const mode = ordinaryCreationMode();
  return mode === 'demo' || mode === 'pilot';
}

/** Local QA only. */
function isDemoOrdinaryBudgetCreation() {
  return (
    process.env.EXPO_PUBLIC_BG018_ORDINARY_CREATION_DEMO === 'true' &&
    __DEV__ &&
    appVariant === 'development' &&
    connected &&
    getApp().options.projectId === 'demo-budgenerator' &&
    (Platform.OS === 'android'
      ? boundEmulatorHost === '10.0.2.2'
      : Platform.OS === 'ios' &&
        (boundEmulatorHost === 'localhost' || boundEmulatorHost === '127.0.0.1'))
  );
}

/** Read-only Pagos can only opt in after binding all three dedicated local endpoints. */
export function isLocalPaymentDemoConnected() {
  return (
    __DEV__ &&
    appVariant === 'development' &&
    connected &&
    getApp().options.projectId === 'demo-bg019-payments' &&
    (Platform.OS === 'android'
      ? boundEmulatorHost === '10.0.2.2'
      : Platform.OS === 'ios' &&
        (boundEmulatorHost === 'localhost' || boundEmulatorHost === '127.0.0.1')) &&
    EMULATOR_PORTS.auth === 58413 &&
    EMULATOR_PORTS.firestore === 58417 &&
    EMULATOR_PORTS.functions === 58415
  );
}

/** Ordinary Cobros route, only on the dedicated synthetic Firebase app during local QA. */
export function isLocalProjectReceiptsEnabled() {
  return (
    process.env.EXPO_PUBLIC_BG019_RECEIPTS === 'true' &&
    __DEV__ &&
    appVariant === 'development' &&
    connected &&
    getApp().options.projectId === 'demo-bg019-receipt-deletion' &&
    (Platform.OS === 'android'
      ? boundEmulatorHost === '10.0.2.2'
      : Platform.OS === 'ios' && boundEmulatorHost === '127.0.0.1')
  );
}

function setupReleaseFromExpo() {
  return Constants.expoConfig?.extra?.starterSetup as StarterRelease | undefined;
}

interface SourceCodeModule extends TurboModule {
  getConstants(): { scriptURL?: string };
}

function nativeScriptURL() {
  return TurboModuleRegistry.get<SourceCodeModule>('SourceCode')?.getConstants()?.scriptURL;
}

function hasEmbeddedJavaScript() {
  const source = nativeScriptURL();
  if (Platform.OS === 'android') return source === 'assets://index.android.bundle';
  return Platform.OS === 'ios' && /^file:\/\/\/[^?#]+\.app\/main\.jsbundle$/.test(source ?? '');
}

/** Fail closed until the exact native Release artifact proves packaged-only execution. */
export function isProductionProjectReceiptsRuntime() {
  return false;
}

/** Fail closed without native evidence of the embedded bundle's origin, not of RNFB endpoints. */
export function isEmbeddedSetupRuntime() {
  if (
    __DEV__ ||
    Constants.expoConfig?.extra?.appVariant !== 'development' ||
    Constants.expoConfig?.updates?.enabled !== false ||
    Constants.expoConfig?.hostUri
  )
    return false;
  return hasEmbeddedJavaScript();
}

export function hasLocalSetupConfiguration(projectId: string | undefined, edition?: 'v1' | 'v2') {
  const release = setupReleaseFromExpo();
  const ports = Object.values(EMULATOR_PORTS);
  return (
    release?.mode === 'demo' &&
    typeof release.projectId === 'string' &&
    (release.edition === 'v1' || release.edition === 'v2') &&
    (edition === undefined || edition === release.edition) &&
    Array.isArray(release.ports) &&
    release.ports.length === ports.length &&
    ports.every((port, index) => port === release.ports[index]) &&
    isStarterDemoEnvironment({
      projectId,
      expectedProjectId: release.projectId,
      usesEmulators: isLocalSetupEmulator(Platform.OS, emulatorHost(), ports),
    })
  );
}

/**
 * Binds Firestore to the emulator in `development` (no-op elsewhere). Also called after
 * `terminate`: React Native Firebase then creates a new native instance without the binding.
 */
export function connectFirestoreToEmulator() {
  if (appVariant !== 'development') return;
  connectFirestoreEmulator(getFirestore(), emulatorHost(), EMULATOR_PORTS.firestore);
}

/**
 * Connects the native Firebase SDKs. In `development` they point at the local emulators and the
 * project must be a `demo-*` one; the other variants must never point at a demo project (same
 * guard as the web build, see docs/firebase.md).
 */
export function initFirebase() {
  if (connected) return;
  const projectId = getApp().options.projectId ?? '';
  const isDemo = projectId.startsWith('demo-');
  if (setupReleaseFromExpo()?.mode === 'demo' && appVariant !== 'development')
    throw new Error('El catálogo Demo solo está disponible en development local.');
  if (appVariant === 'development' && !isDemo) {
    throw new Error(`La variante development sólo usa emuladores demo-*; recibido "${projectId}".`);
  }
  if (appVariant !== 'development' && isDemo) {
    throw new Error(
      `La variante ${appVariant} no puede apuntar al proyecto de demo "${projectId}".`,
    );
  }
  if (appVariant === 'development') {
    const host = emulatorHost();
    if (
      Constants.expoConfig?.extra?.budgetJournalQa === true &&
      (projectId !== 'demo-budgenerator' ||
        (Platform.OS === 'ios'
          ? host !== '127.0.0.1'
          : Platform.OS !== 'android' || host !== '10.0.2.2'))
    )
      throw new Error(
        'Journal QA requiere exclusivamente los emuladores locales del proyecto sintético.',
      );
    if (setupReleaseFromExpo()?.mode === 'demo') {
      if (!isEmbeddedSetupRuntime())
        throw new Error(
          'El catálogo Demo solo admite un binario Release con JavaScript embebido y sin actualizaciones.',
        );
      if (!hasLocalSetupConfiguration(projectId))
        throw new Error(
          'El catálogo Demo necesita el proyecto y los emuladores locales autorizados.',
        );
    }
    connectAuthEmulator(getAuth(), `http://${host}:${EMULATOR_PORTS.auth}`);
    connectFirestoreToEmulator();
    connectFunctionsEmulator(
      getFunctions(getApp(), FUNCTIONS_REGION),
      host,
      EMULATOR_PORTS.functions,
    );
    boundEmulatorHost = host;
  }
  connected = true;
}
