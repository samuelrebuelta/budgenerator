jest.mock('@react-native-community/netinfo', () =>
  jest.requireActual('@react-native-community/netinfo'),
);

const wifi = { type: 'wifi', isConnected: true, details: null };

function nativeLink(
  demo: boolean,
  receipts?: { project: string; enabled: boolean; remote?: boolean; production?: boolean },
) {
  jest.resetModules();
  let link!: {
    ready: Promise<unknown>;
    emit: (state: object) => void;
    stop: () => void;
    network: typeof import('@bg/app-core/network');
    setup: jest.Mock;
  };
  jest.isolateModules(() => {
    // Keep the installed NetInfo singleton and reachability state machine; replace only the
    // native interface (the iOS fallback reports a connected link without reachability).
    let onNativeEvent!: (state: object) => void;
    jest.doMock('@react-native-community/netinfo/lib/commonjs/internal/nativeInterface', () => ({
      __esModule: true,
      default: {
        configure: jest.fn(),
        getCurrentState: async () => wifi,
        eventEmitter: {
          addListener: (_event: string, handler: typeof onNativeEvent) => {
            onNativeEvent = handler;
            return { remove: jest.fn() };
          },
        },
      },
    }));
    const setup = jest.fn(() => demo);
    jest.doMock('../src/platform/setupEnvironment', () => ({ canUseSetupDemo: setup }));
    if (receipts) {
      jest.doMock('@react-native-firebase/app', () => ({
        getApp: () => ({ options: { projectId: receipts.project } }),
      }));
      jest.doMock('../src/platform/variant', () => ({
        appVariant: receipts.production ? 'production' : 'development',
      }));
      const { Platform } = require('react-native');
      process.env.EXPO_PUBLIC_BG019_RECEIPTS = receipts.enabled ? 'true' : 'false';
      process.env.EXPO_PUBLIC_EMULATOR_HOST = receipts.remote
        ? '192.0.2.1'
        : Platform.OS === 'android'
          ? '10.0.2.2'
          : '127.0.0.1';
      require('../src/platform/firebase').initFirebase();
    }
    const netInfo = require('@react-native-community/netinfo').default;
    const { installNativePlatform } = require('../src/platform/appCore');
    const stop = installNativePlatform();
    link = {
      ready: netInfo.fetch(),
      emit: (state) => onNativeEvent(state),
      stop,
      network: require('@bg/app-core/network'),
      setup,
    };
  });
  return link;
}

const originalReceiptFlag = process.env.EXPO_PUBLIC_BG019_RECEIPTS;
const originalHost = process.env.EXPO_PUBLIC_EMULATOR_HOST;

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  if (originalReceiptFlag === undefined) delete process.env.EXPO_PUBLIC_BG019_RECEIPTS;
  else process.env.EXPO_PUBLIC_BG019_RECEIPTS = originalReceiptFlag;
  if (originalHost === undefined) delete process.env.EXPO_PUBLIC_EMULATOR_HOST;
  else process.env.EXPO_PUBLIC_EMULATOR_HOST = originalHost;
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('el proyecto exacto de Cobros usa solo el enlace sin evaluar BG-015 ni acreditar el servidor', async () => {
  const fetch = jest.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}));
  const link = nativeLink(false, { project: 'demo-bg019-receipt-deletion', enabled: true });
  try {
    await link.ready;
    link.emit({ ...wifi, isConnected: false });
    link.emit({ ...wifi, isInternetReachable: false });
    jest.advanceTimersByTime(65_000);
    expect(fetch).not.toHaveBeenCalled();
    expect(link.setup).not.toHaveBeenCalled();
    expect(link.network.networkStore.getState()).toMatchObject({
      browserOnline: true,
      online: false,
    });
    link.network.markNetworkAvailable(); // Models a separate, successful SDK response, not NetInfo.
    expect(link.network.networkStore.getState()).toMatchObject({
      online: true,
      recoverySource: 'request',
    });
  } finally {
    link.stop();
  }
});

it.each([
  { project: 'demo-bg019-receipt-deletion', enabled: false },
  { project: 'demo-other', enabled: true },
  { project: 'demo-bg019-receipt-deletion', enabled: true, remote: true },
  { project: 'pro-fixture-only', enabled: true, production: true },
])('Cobros no altera el modo NetInfo fuera de la activación local exacta: %j', async (target) => {
  const fetch = jest.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}));
  const link = nativeLink(false, target);
  try {
    await link.ready;
    expect(fetch).toHaveBeenCalledWith(
      'https://clients3.google.com/generate_204',
      expect.objectContaining({ method: 'HEAD' }),
    );
  } finally {
    link.stop();
  }
});

it('Demo no hace la sonda HTTP al arrancar ni al reconectar y NetInfo no recupera Firebase', async () => {
  const fetch = jest.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}));
  const link = nativeLink(true);
  try {
    await link.ready;
    expect(fetch).not.toHaveBeenCalled();
    link.emit({ ...wifi, isConnected: false });
    expect(link.network.networkStore.getState()).toMatchObject({
      browserOnline: false,
      online: false,
    });

    // Android may report a native internet verdict. Demo cares about access to the local link.
    link.emit({ ...wifi, isInternetReachable: false });
    expect(link.network.networkStore.getState()).toMatchObject({
      browserOnline: true,
      online: false,
    });
    link.emit(wifi);
    jest.advanceTimersByTime(65_000);
    expect(fetch).not.toHaveBeenCalled();
    expect(link.network.networkStore.getState().online).toBe(false);

    link.network.markNetworkAvailable();
    expect(link.network.networkStore.getState()).toMatchObject({
      online: true,
      recoverySource: 'request',
    });
  } finally {
    link.stop();
  }
});

it('off conserva la sonda por defecto y respeta el veredicto nativo de Internet', async () => {
  const fetch = jest.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(() => {}));
  const link = nativeLink(false);
  try {
    await link.ready;
    expect(fetch).toHaveBeenCalledWith(
      'https://clients3.google.com/generate_204',
      expect.objectContaining({ method: 'HEAD' }),
    );
    link.emit({ ...wifi, isInternetReachable: false });
    expect(link.network.networkStore.getState()).toMatchObject({
      browserOnline: false,
      online: false,
    });
  } finally {
    link.stop();
  }
});
