type Runtime = {
  project?: string;
  expected?: string;
  variant?: string;
  mode?: string;
  edition?: string;
  expectedPorts?: number[];
  host?: string;
  dev?: boolean;
  source?: string;
  updates?: boolean;
  os: 'ios' | 'android';
};

const runtimeGlobal = globalThis as typeof globalThis & { __DEV__: boolean };
const connectAuth = jest.fn();
const connectFirestore = jest.fn();
const connectFunctions = jest.fn();

beforeEach(() => jest.clearAllMocks());

function nativeSetup({
  project = 'demo-budgenerator',
  expected = project,
  mode = 'demo',
  edition = 'v1',
  expectedPorts = [9399, 8280, 5101],
  variant = 'development',
  host,
  os,
  dev = false,
  source = os === 'ios'
    ? 'file:///path/BudGenerator.app/main.jsbundle'
    : 'assets://index.android.bundle',
  updates = false,
}: Runtime) {
  const originalHost = process.env.EXPO_PUBLIC_EMULATOR_HOST;
  const originalDev = runtimeGlobal.__DEV__;
  runtimeGlobal.__DEV__ = dev;
  if (host === undefined) delete process.env.EXPO_PUBLIC_EMULATOR_HOST;
  else process.env.EXPO_PUBLIC_EMULATOR_HOST = host;
  try {
    jest.resetModules();
    let assertEnvironment!: () => void;
    jest.isolateModules(() => {
      jest.doMock('@react-native-firebase/app', () => ({
        getApp: () => ({ options: { projectId: project } }),
      }));
      jest.doMock('@react-native-firebase/auth', () => ({
        getAuth: () => ({}),
        connectAuthEmulator: connectAuth,
      }));
      jest.doMock('@react-native-firebase/firestore', () => ({
        getFirestore: () => ({}),
        connectFirestoreEmulator: connectFirestore,
      }));
      jest.doMock('@react-native-firebase/functions', () => ({
        getFunctions: () => ({}),
        connectFunctionsEmulator: connectFunctions,
      }));
      jest.doMock('expo-constants', () => ({
        expoConfig: {
          updates: { enabled: updates },
          extra: {
            appVariant: variant,
            starterSetup: { mode, projectId: expected, edition, ports: expectedPorts },
          },
        },
      }));
      jest.doMock('react-native', () => ({
        Platform: { OS: os },
        TurboModuleRegistry: {
          get: (name: string) =>
            name === 'SourceCode' ? { getConstants: () => ({ scriptURL: source }) } : null,
        },
      }));
      const { initFirebase } =
        require('../src/platform/firebase') as typeof import('../src/platform/firebase');
      const { canUseSetupDemo } =
        require('../src/platform/setupEnvironment') as typeof import('../src/platform/setupEnvironment');
      assertEnvironment = () => {
        initFirebase();
        const demo = mode === 'demo' && variant === 'development';
        expect(canUseSetupDemo()).toBe(demo);
        if (demo) {
          const localHost = os === 'ios' ? '127.0.0.1' : '10.0.2.2';
          expect(connectAuth.mock.calls).toEqual([[expect.anything(), `http://${localHost}:9399`]]);
          expect(connectFirestore.mock.calls).toEqual([[expect.anything(), localHost, 8280]]);
          expect(connectFunctions.mock.calls).toEqual([[expect.anything(), localHost, 5101]]);
        }
      };
    });
    assertEnvironment();
  } finally {
    runtimeGlobal.__DEV__ = originalDev;
    if (originalHost === undefined) delete process.env.EXPO_PUBLIC_EMULATOR_HOST;
    else process.env.EXPO_PUBLIC_EMULATOR_HOST = originalHost;
  }
}

it.each<Runtime>([{ os: 'ios' }, { os: 'android' }])(
  'allows policy only for a local embedded Release launch (%j)',
  (config) => nativeSetup(config),
);

it.each<Runtime>([
  { os: 'ios', expected: 'demo-other-project' },
  { os: 'ios', host: '10.0.2.2' },
  { os: 'android', host: '192.168.1.10' },
  { os: 'android', host: '127.0.0.1' },
  { os: 'ios', expectedPorts: [56912, 56913, 56915] },
  { os: 'android', edition: 'official' },
])('rejects a mismatched native project or endpoint (%j)', (config) => {
  expect(() => nativeSetup(config)).toThrow(
    'El catálogo Demo necesita el proyecto y los emuladores locales autorizados.',
  );
});

it.each([true, false])('rejects off→demo JS reload from Metro (dev=%s)', (dev) => {
  const source = 'http://127.0.0.1:8081/index.bundle';
  nativeSetup({ os: 'ios', mode: 'off', source, dev });
  expect(() => nativeSetup({ os: 'ios', source, dev, host: '127.0.0.1' })).toThrow(
    /binario Release/,
  );
  expect(connectAuth.mock.calls).toEqual([[expect.anything(), 'http://localhost:9399']]);
  expect(connectFirestore.mock.calls).toEqual([[expect.anything(), 'localhost', 8280]]);
  expect(connectFunctions.mock.calls).toEqual([[expect.anything(), 'localhost', 5101]]);
});

it.each<Runtime>([
  { os: 'ios', dev: true },
  { os: 'ios', updates: true },
  { os: 'ios', source: 'file:///cache/updates/main.jsbundle' },
  { os: 'android', source: 'file:///cache/index.android.bundle' },
  { os: 'android', source: '' },
])('rejects updates, uncertain provenance and debug bundles (%j)', (config) => {
  expect(() => nativeSetup(config)).toThrow(/binario Release/);
});

it.each(['preview', 'production'])('does not open a demo binding on %s', (variant) => {
  expect(() => nativeSetup({ os: 'ios', project: 'budgenerator', variant })).toThrow(/development/);
  expect(connectAuth).not.toHaveBeenCalled();
  expect(connectFirestore).not.toHaveBeenCalled();
  expect(connectFunctions).not.toHaveBeenCalled();
  nativeSetup({ os: 'ios', project: 'budgenerator', variant, mode: 'off' });
});
