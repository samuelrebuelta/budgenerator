import type { NativeReceiptScope } from '../src/platform/projectReceiptProductBinding';

const uid = 'bg019-receipt-qa-8d549aac-8fcf-4010-8b77-990fc9789baf';
const projectId = `qa-work-${uid}`;
const approvedFixture = Object.freeze({ uid, projectId });

interface Fixture {
  metadata?: unknown;
  scope?: { uid: string; projectId: string };
  firebaseProject?: string;
  variant?: string;
  bundleId?: string;
  scriptURL?: string | null;
  os?: 'ios' | 'android';
  dev?: boolean;
  emulatorHost?: string;
  emulatorPort?: string;
  legacyFlag?: string;
  authEmulator?: boolean;
  remoteManifest?: boolean;
  hostUri?: string;
  executionEnvironment?: string;
  tenantId?: string;
  qualifiedRuntime?: () => boolean;
}

function withProduct(
  fixture: Fixture,
  run: (host: {
    isCurrent: (scope: NativeReceiptScope) => boolean;
    scope: NativeReceiptScope;
    init: () => void;
    replaceAuth: () => void;
    revise: () => void;
    changeUser: () => void;
    loadNativeIdentity: jest.Mock;
  }) => void,
) {
  const {
    metadata = approvedFixture,
    firebaseProject = 'budgenerator',
    variant = 'production',
    bundleId = 'com.budgenerator.app',
    os = 'android',
    scope = approvedFixture,
    scriptURL = os === 'ios'
      ? 'file:///path/BudGenerator.app/main.jsbundle'
      : 'assets://index.android.bundle',
  } = fixture;
  const env = jest.replaceProperty(process, 'env', {
    NODE_ENV: 'test',
    EXPO_PUBLIC_EMULATOR_HOST: fixture.emulatorHost,
    EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT: fixture.emulatorPort,
    EXPO_PUBLIC_BG019_RECEIPTS: fixture.legacyFlag,
  });
  const dev = jest.replaceProperty(
    globalThis as typeof globalThis & { __DEV__: boolean },
    '__DEV__',
    fixture.dev ?? false,
  );
  try {
    jest.isolateModules(() => {
      jest.doMock('@react-native-firebase/app', () => ({
        getApp: () => ({ options: { projectId: firebaseProject } }),
      }));
      let authUid = scope.uid;
      jest.doMock('@react-native-firebase/auth', () => ({
        getAuth: () => ({
          currentUser: { uid: authUid, tenantId: fixture.tenantId ?? null },
          emulatorConfig: fixture.authEmulator ? {} : null,
        }),
      }));
      jest.doMock('react-native', () => ({
        Platform: { OS: os },
        TurboModuleRegistry: {
          get: () => (scriptURL === null ? null : { getConstants: () => ({ scriptURL }) }),
        },
      }));
      const loadNativeIdentity = jest.fn(() => ({
        readIdentity: () => ({
          applicationId: 'com.budgenerator.app',
          embeddedSourceURL: 'file:///path/BudGenerator.app/main.jsbundle',
        }),
      }));
      jest.doMock('expo', () => ({ requireOptionalNativeModule: loadNativeIdentity }));
      jest.doMock('expo-constants', () => ({
        __esModule: true,
        ExecutionEnvironment: { Bare: 'bare' },
        default: {
          executionEnvironment: fixture.executionEnvironment ?? 'bare',
          manifest2: fixture.remoteManifest ? {} : null,
          expoConfig: {
            extra: { appVariant: variant },
            hostUri: fixture.hostUri,
            ios: { bundleIdentifier: bundleId },
            android: { package: bundleId },
          },
        },
      }));
      if (metadata === null) {
        jest.dontMock('../src/platform/projectReceiptProductMetadata');
      } else {
        jest.doMock('../src/platform/projectReceiptProductMetadata', () => ({
          projectReceiptProductMetadata: metadata,
        }));
      }
      const { initFirebase } = jest.requireActual<typeof import('../src/platform/firebase')>(
        '../src/platform/firebase',
      );
      if (fixture.qualifiedRuntime) {
        jest.doMock('../src/platform/firebase', () => ({
          ...jest.requireActual('../src/platform/firebase'),
          isProductionProjectReceiptsRuntime: fixture.qualifiedRuntime,
        }));
      } else {
        jest.dontMock('../src/platform/firebase');
      }
      const {
        isNativeProjectReceiptScopeCurrent,
      } = require('../src/platform/projectReceiptProductBinding');
      const { nativeSessionAuthority } = require('../src/session/nativeSessionAuthority');
      const { setSessionUid, sessionRevision } = require('@bg/app-core/session');
      setSessionUid(scope.uid);
      nativeSessionAuthority.observeAuth(scope.uid);
      run({
        isCurrent: isNativeProjectReceiptScopeCurrent,
        scope: {
          ...scope,
          revision: sessionRevision(),
          actor: nativeSessionAuthority.admit(scope.uid),
        },
        init: initFirebase,
        replaceAuth: () => nativeSessionAuthority.beforeAuthReplacement(),
        revise: () => setSessionUid(scope.uid),
        changeUser: () => {
          authUid = 'another-user';
        },
        loadNativeIdentity,
      });
    });
  } finally {
    dev.restore();
    env.restore();
  }
}

it('con evidencia inyectada solo admite el fixture exacto con el runtime inicializado', () => {
  let qualified = false;
  withProduct({ qualifiedRuntime: () => qualified }, ({ init, scope, isCurrent }) => {
    expect(isCurrent(scope)).toBe(false);
    init();
    qualified = true;
    expect(isCurrent(scope)).toBe(true);
    expect(isCurrent({ ...scope, uid: 'another-user' })).toBe(false);
    expect(isCurrent({ ...scope, projectId: `${projectId}-other` })).toBe(false);
    expect(isCurrent({ ...scope, actor: { ...scope.actor } })).toBe(false);
  });
});

it.each(['ios', 'android'] as const)('en %s ni la pareja QA exacta habilita Cobros', (os) => {
  withProduct({ os }, ({ init, scope, isCurrent, loadNativeIdentity }) => {
    init();
    expect(isCurrent(scope)).toBe(false);
    expect(loadNativeIdentity).not.toHaveBeenCalled();
  });
});

it.each(['ios', 'android'] as const)(
  'sin metadatos de producto en %s no consulta el runtime nativo ni abre Cobros',
  (os) => {
    withProduct(
      { os, metadata: null, legacyFlag: 'true' },
      ({ init, scope, isCurrent, loadNativeIdentity }) => {
        init();
        expect(isCurrent(scope)).toBe(false);
        expect(loadNativeIdentity).not.toHaveBeenCalled();
      },
    );
  },
);

const ordinaryPair = { uid: 'normal', projectId: 'qa-work-normal' };
const wrongVersion = uid.replace('-4010-', '-5010-');
const wrongVersionPair = { uid: wrongVersion, projectId: `qa-work-${wrongVersion}` };
const wrongProjectPair = { uid, projectId: 'other' };
const otherQaUid = 'bg019-receipt-qa-27f7b50c-486d-4c96-8b06-a0fcfc8075c6';

it.each<{ title: string; fixture: Fixture }>([
  {
    title: 'configuración real OFF incluso con flag de desarrollo',
    fixture: { metadata: null, legacyFlag: 'true' },
  },
  { title: 'UID normal', fixture: { metadata: ordinaryPair, scope: ordinaryPair } },
  { title: 'UID no v4', fixture: { metadata: wrongVersionPair, scope: wrongVersionPair } },
  {
    title: 'otra pareja QA válida',
    fixture: { scope: { uid: otherQaUid, projectId: `qa-work-${otherQaUid}` } },
  },
  { title: 'obra distinta', fixture: { metadata: wrongProjectPair, scope: wrongProjectPair } },
  {
    title: 'metadatos con un campo extra',
    fixture: { metadata: { ...approvedFixture, extra: true } },
  },
  { title: 'otro proyecto Firebase', fixture: { firebaseProject: 'budgenerator-other' } },
  { title: 'preview', fixture: { variant: 'preview' } },
  { title: 'otro paquete', fixture: { bundleId: 'com.budgenerator.app.preview' } },
  { title: '__DEV__', fixture: { dev: true } },
  { title: 'sin SourceCode', fixture: { scriptURL: null } },
  { title: 'Metro', fixture: { scriptURL: 'http://127.0.0.1:8081/index.bundle' } },
  { title: 'OTA', fixture: { scriptURL: 'file:///path/updates/update.bundle' } },
  { title: 'manifiesto remoto', fixture: { remoteManifest: true } },
  { title: 'host de Metro', fixture: { hostUri: '127.0.0.1:8081' } },
  { title: 'Expo Go', fixture: { executionEnvironment: 'storeClient' } },
  { title: 'IP de emulador configurada', fixture: { emulatorHost: '192.0.2.1' } },
  { title: 'puerto de Firestore emulado', fixture: { emulatorPort: '8280' } },
  { title: 'Auth conectado a emulador', fixture: { authEmulator: true } },
  { title: 'Auth de un tenant', fixture: { tenantId: 'tenant' } },
])('mantiene el binding cerrado: $title', ({ fixture }) => {
  withProduct(fixture, ({ init, scope, isCurrent }) => {
    init();
    expect(isCurrent(scope)).toBe(false);
  });
});

it.each(['replaceAuth', 'revise', 'changeUser'] as const)(
  'invalida la capacidad capturada al cambiar la sesión: %s',
  (change) => {
    withProduct({ qualifiedRuntime: () => true }, ({ init, scope, isCurrent, ...session }) => {
      init();
      expect(isCurrent(scope)).toBe(true);
      session[change]();
      expect(isCurrent(scope)).toBe(false);
    });
  },
);
