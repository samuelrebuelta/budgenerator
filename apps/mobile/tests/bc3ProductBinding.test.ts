const mockNative = jest.fn<unknown, []>(() => null);
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: (name: string) =>
    name === 'Bg018Bc3Share'
      ? mockNative()
      : jest.requireActual('expo').requireOptionalNativeModule(name),
}));

const native = {
  isShareAvailable: () => true,
  prepare: async () => null,
  discard: () => true,
  discardAll: () => true,
  isolation: () => 'clear',
  share: () => 'failed',
};

type BindingModule = typeof import('../src/features/bc3-export/binding');

type Loaded = {
  binding: ReturnType<BindingModule['getBc3CopyBinding']>;
  sync: typeof import('@bg/app-core/sync');
  session: typeof import('@bg/app-core/session');
};

function load(os: 'ios' | 'android'): Loaded {
  let loaded!: Loaded;
  jest.isolateModules(() => {
    // Platform must be the instance of this isolated registry.
    jest.replaceProperty(
      (require('react-native') as typeof import('react-native')).Platform,
      'OS',
      os,
    );

    // The getter's lazy requires must resolve in this same isolated registry.
    const { getBc3CopyBinding } = require('../src/features/bc3-export/binding') as BindingModule;
    loaded = {
      binding: getBc3CopyBinding(),
      sync: require('@bg/app-core/sync'),
      session: require('@bg/app-core/session'),
    };
  });
  return loaded;
}

afterEach(() => {
  jest.restoreAllMocks();
  mockNative.mockReset();
  mockNative.mockReturnValue(null);
});

describe('BG-018 binding BC3 de producto', () => {
  it('iOS sigue OFF aunque el módulo de Android estuviera presente', () => {
    mockNative.mockReturnValue(native);
    expect(load('ios').binding).toBeNull();
  });

  it('Android sin el módulo nativo no ofrece copia', () => {
    expect(load('android').binding).toBeNull();
  });

  it.each([
    ['sin la función de aislamiento', { ...native, isolation: undefined }],
    ['no disponible', { ...native, isShareAvailable: () => false }],
  ])('Android con un módulo %s no ofrece copia', (_label, value) => {
    mockNative.mockReturnValue(value);
    expect(load('android').binding).toBeNull();
  });

  it('Android con el módulo compone «Compartir copia BC3» sin sesión hasta reconciliar', () => {
    mockNative.mockReturnValue(native);
    const binding = load('android').binding;
    expect(binding).not.toBeNull();
    expect(binding?.androidShare).toEqual(expect.any(Function));
    expect(binding?.readSession()).toBeNull();
    const stop = binding!.subscribe(() => {});
    expect(stop).toEqual(expect.any(Function));
    stop();
  });

  it('no da por guardado un registro con escrituras pendientes o de otra sesión', () => {
    mockNative.mockReturnValue(native);
    const loaded = load('android');
    const binding = loaded.binding!;
    const { syncStore } = loaded.sync;
    const { sessionRevision, setSessionUid } = loaded.session;
    setSessionUid('a');
    const session = { uid: 'a', incarnation: Symbol(), revision: sessionRevision(), ready: true };
    const record = { id: 'r', revision: 1, document: {} } as never;
    expect(binding.isSaved(record, session)).toBe(true);
    syncStore.setState({ jobs: { 'budget:a/r': { pending: true } } } as never);
    expect(binding.isSaved(record, session)).toBe(false);
    syncStore.setState({ jobs: {} } as never);
    expect(binding.isSaved(record, { ...session, uid: 'b' })).toBe(false);
  });
});
