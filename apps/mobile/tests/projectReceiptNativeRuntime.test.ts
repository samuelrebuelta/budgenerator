const applicationId = 'com.budgenerator.app';
const iosSource =
  'file:///private/var/mobile/Containers/Bundle/Application/abc/BudGenerator.app/main.jsbundle';
const androidSource = 'assets://index.android.bundle';

interface Runtime {
  os?: 'ios' | 'android';
  manifestId?: string;
  native?: { applicationId?: string; embeddedSourceURL?: string } | null;
  scriptURL?: string | null;
  initialized?: boolean;
}

function productionRuntime({
  os = 'ios',
  manifestId = applicationId,
  native = { applicationId, ...(os === 'ios' ? { embeddedSourceURL: iosSource } : {}) },
  scriptURL = os === 'ios' ? iosSource : androidSource,
  initialized = true,
}: Runtime = {}) {
  const dev = jest.replaceProperty(
    globalThis as typeof globalThis & { __DEV__: boolean },
    '__DEV__',
    false,
  );
  const env = jest.replaceProperty(process, 'env', { NODE_ENV: 'test' });
  try {
    let allowed = false;
    jest.isolateModules(() => {
      jest.doMock('@react-native-firebase/app', () => ({
        getApp: () => ({ options: { projectId: 'budgenerator' } }),
      }));
      jest.doMock('expo-constants', () => ({
        __esModule: true,
        ExecutionEnvironment: { Bare: 'bare' },
        default: {
          executionEnvironment: 'bare',
          manifest2: null,
          expoConfig: {
            extra: { appVariant: 'production' },
            ios: { bundleIdentifier: manifestId },
            android: { package: manifestId },
          },
        },
      }));
      jest.doMock('react-native', () => ({
        Platform: { OS: os },
        TurboModuleRegistry: {
          get: (name: string) =>
            name === 'SourceCode' && scriptURL !== null
              ? { getConstants: () => ({ scriptURL }) }
              : null,
        },
      }));
      jest.doMock('expo', () => ({
        requireOptionalNativeModule: (name: string) =>
          name === 'BgReceiptRuntime' && native !== null ? { readIdentity: () => native } : null,
      }));
      const { initFirebase, isProductionProjectReceiptsRuntime } =
        require('../src/platform/firebase') as typeof import('../src/platform/firebase');
      if (initialized) initFirebase();
      allowed = isProductionProjectReceiptsRuntime();
    });
    return allowed;
  } finally {
    dev.restore();
    env.restore();
  }
}

it('en iOS rechaza la URL configurada aunque coincida con el recurso y el ID nativos', () => {
  expect(productionRuntime({ os: 'ios' })).toBe(false);
});

it('en Android rechaza el ID y la referencia al asset sin prueba del cargador real', () => {
  expect(productionRuntime({ os: 'android' })).toBe(false);
});

it.each(['ios', 'android'] as const)(
  'sin bootstrap ni evidencia nativa falla cerrado en %s',
  (os) => {
    expect(productionRuntime({ os, initialized: false, native: null, scriptURL: null })).toBe(
      false,
    );
  },
);

it.each<{ title: string; runtime: Runtime }>([
  {
    title: 'iOS con manifiesto correcto e ID nativo preview',
    runtime: {
      native: { applicationId: `${applicationId}.preview`, embeddedSourceURL: iosSource },
    },
  },
  {
    title: 'Android con manifiesto correcto e ID nativo preview',
    runtime: { os: 'android', native: { applicationId: `${applicationId}.preview` } },
  },
  {
    title: 'Android con ID nativo correcto y manifiesto incorrecto',
    runtime: { os: 'android', manifestId: `${applicationId}.preview` },
  },
  { title: 'iOS con ID nativo desconocido', runtime: { native: { embeddedSourceURL: iosSource } } },
  { title: 'Android con módulo nativo ausente', runtime: { os: 'android', native: null } },
  { title: 'iOS con módulo nativo ausente', runtime: { native: null } },
  { title: 'iOS sin recurso en el bundle principal', runtime: { native: { applicationId } } },
  { title: 'iOS con SourceCode ausente', runtime: { scriptURL: null } },
  {
    title: 'iOS con JS del sandbox fuera del bundle',
    runtime: {
      scriptURL:
        'file:///private/var/mobile/Containers/Data/Application/abc/Library/assets/Client.app/main.jsbundle',
    },
  },
  {
    title: 'iOS con otra instalación de la misma .app',
    runtime: { scriptURL: iosSource.replace('/abc/', '/def/') },
  },
  {
    title: 'iOS con otra .app',
    runtime: { scriptURL: iosSource.replace('BudGenerator.app', 'Otro.app') },
  },
  {
    title: 'iOS con segmentos ambiguos',
    runtime: { scriptURL: iosSource.replace('/abc/', '/abc/../abc/') },
  },
  {
    title: 'iOS con escape ambiguo',
    runtime: { scriptURL: iosSource.replace('/abc/', '/%61bc/') },
  },
  { title: 'iOS con query', runtime: { scriptURL: `${iosSource}?installed=true` } },
  { title: 'iOS con fragmento', runtime: { scriptURL: `${iosSource}#bundle` } },
  {
    title: 'Android con asset alternativo',
    runtime: { os: 'android', scriptURL: 'assets://other.bundle' },
  },
  {
    title: 'Android con bundle descargado',
    runtime: { os: 'android', scriptURL: 'file:///data/user/0/com.budgenerator.app/main.jsbundle' },
  },
])('rechaza $title', ({ runtime }) => {
  expect(productionRuntime(runtime)).toBe(false);
});
