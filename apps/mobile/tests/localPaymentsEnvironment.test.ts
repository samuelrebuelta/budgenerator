const ports = {
  EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT: '58413',
  EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT: '58417',
  EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT: '58415',
};

const demo = 'demo-bg019-payments';

it.each([
  { title: 'configuración exacta de iOS', allowed: true },
  { title: 'configuración exacta de Android', allowed: true, os: 'android', host: '10.0.2.2' },
  { title: 'localhost de iOS', allowed: true, host: 'localhost' },
  { title: 'variable ausente', flag: undefined },
  { title: 'literal true', flag: 'true' },
  { title: 'espacio final', flag: `${demo} ` },
  { title: 'host LAN', host: '192.168.1.1' },
  { title: 'Auth inexacto', auth: '58412' },
  { title: 'Firestore inexacto', firestore: '58418' },
  { title: 'Functions inexacto', functions: '58416' },
  { title: 'otro proyecto demo', project: 'demo-budgenerator' },
  { title: 'build sin __DEV__', dev: false },
  { title: 'variante preview', project: 'synthetic-not-demo', variant: 'preview' },
  { title: 'variante production', project: 'synthetic-not-demo', variant: 'production' },
])('opta solo con la identidad literal y SDK local exacto: $title', (fixture) => {
  const {
    allowed = false,
    os = 'ios',
    host = '127.0.0.1',
    project = demo,
    variant = 'development',
    dev = true,
    auth = ports.EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT,
    firestore = ports.EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT,
    functions = ports.EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT,
  } = fixture;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    EXPO_PUBLIC_EMULATOR_HOST: host,
    EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT: auth,
    EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT: firestore,
    EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT: functions,
  };
  const flag = 'flag' in fixture ? fixture.flag : demo;
  const previous = jest.replaceProperty(process, 'env', env);
  const runtime = jest.replaceProperty(
    globalThis as typeof globalThis & { __DEV__: boolean },
    '__DEV__',
    dev,
  );
  try {
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: os } }));
      jest.doMock('@react-native-firebase/app', () => ({
        getApp: () => ({ options: { projectId: project } }),
      }));
      jest.doMock('expo-constants', () => ({
        __esModule: true,
        default: { expoConfig: { extra: { appVariant: variant } } },
      }));
      const { initFirebase } =
        require('../src/platform/firebase') as typeof import('../src/platform/firebase');
      const { isLocalPaymentsEnabled, configureLocalPaymentsDemo } =
        require('../src/platform/localPayments') as typeof import('../src/platform/localPayments');
      // Even the exact environment and an explicit opt-in cannot bypass missing SDK bindings.
      configureLocalPaymentsDemo(flag);
      expect(isLocalPaymentsEnabled()).toBe(false);
      initFirebase();
      expect(isLocalPaymentsEnabled()).toBe(false);
      configureLocalPaymentsDemo(flag);
      expect(isLocalPaymentsEnabled()).toBe(allowed);
    });
  } finally {
    runtime.restore();
    previous.restore();
  }
});

it.each([
  ['ios', '127.0.0.1', '58415', 'demo-bg019-payments', true],
  ['android', '10.0.2.2', '58415', 'demo-bg019-payments', true],
  ['ios', '10.0.2.2', '58415', 'demo-bg019-payments', false],
  ['android', '127.0.0.1', '58415', 'demo-bg019-payments', false],
  ['android', '10.0.2.2', '58416', 'demo-bg019-payments', false],
  ['android', '10.0.2.2', '58415', 'demo-budgenerator', false],
] as const)(
  'requiere antes de Pagos %s/%s/%s/%s (elegible=%s)',
  (os, host, port, project, eligible) => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      ...ports,
      EXPO_PUBLIC_EMULATOR_HOST: host,
      EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT: port,
    });
    try {
      jest.isolateModules(() => {
        jest.doMock('react-native', () => ({ Platform: { OS: os } }));
        jest.doMock('@react-native-firebase/app', () => ({
          getApp: () => ({ options: { projectId: project } }),
        }));
        jest.doMock('expo-constants', () => ({
          __esModule: true,
          default: { expoConfig: { extra: { appVariant: 'development' } } },
        }));
        const { initFirebase, isLocalPaymentDemoConnected } =
          require('../src/platform/firebase') as typeof import('../src/platform/firebase');
        expect(isLocalPaymentDemoConnected()).toBe(false);
        initFirebase();
        expect(isLocalPaymentDemoConnected()).toBe(eligible);
      });
    } finally {
      env.restore();
    }
  },
);
