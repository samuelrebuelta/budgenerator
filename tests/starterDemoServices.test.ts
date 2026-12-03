import { afterEach, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  initializeApp: vi.fn((options) => ({ options })),
  getAuth: vi.fn(() => 'auth'),
  getFirestore: vi.fn(() => 'db'),
  getFunctions: vi.fn(() => 'functions'),
  connectAuthEmulator: vi.fn(),
  connectFirestoreEmulator: vi.fn(),
  connectFunctionsEmulator: vi.fn(),
}));

vi.mock('firebase/app', () => ({ initializeApp: sdk.initializeApp }));
vi.mock('firebase/auth', () => ({
  getAuth: sdk.getAuth,
  connectAuthEmulator: sdk.connectAuthEmulator,
}));
vi.mock('firebase/firestore', () => ({
  getFirestore: sdk.getFirestore,
  connectFirestoreEmulator: sdk.connectFirestoreEmulator,
}));
vi.mock('firebase/functions', () => ({
  getFunctions: sdk.getFunctions,
  connectFunctionsEmulator: sdk.connectFunctionsEmulator,
  httpsCallable: vi.fn(),
}));

afterEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

function demoEnv() {
  vi.stubEnv('VITE_STARTER_RELEASE_MODE', 'demo');
  vi.stubEnv('VITE_STARTER_DEMO_EDITION', undefined);
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-cimbra');
  vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', 'true');
  vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_URL', undefined);
  vi.stubEnv('VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', undefined);
  vi.stubEnv('VITE_FIREBASE_FIRESTORE_EMULATOR_PORT', undefined);
  vi.stubEnv('VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT', undefined);
}

it('fails closed at runtime before initializing Firebase or passing an external host to an SDK', async () => {
  demoEnv();
  vi.stubEnv('VITE_STARTER_DEMO_EDITION', 'v2');
  vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://outside.invalid:9399');
  await expect(import('@/shared/firebase/auth')).rejects.toThrow('VITE_FIREBASE_AUTH_EMULATOR_URL');
  expect(sdk.initializeApp).not.toHaveBeenCalled();
  expect(sdk.connectAuthEmulator).not.toHaveBeenCalled();
});

it.each([
  ['demo', 'v3'],
  ['off', 'v2'],
])('rejects runtime mode %j with edition %j before Firebase init', async (mode, edition) => {
  demoEnv();
  vi.stubEnv('VITE_STARTER_RELEASE_MODE', mode);
  vi.stubEnv('VITE_STARTER_DEMO_EDITION', edition);
  await expect(import('@/shared/firebase/app')).rejects.toThrow('VITE_STARTER_DEMO_EDITION');
  expect(sdk.initializeApp).not.toHaveBeenCalled();
});

it.each([false, true])(
  'uses the checked endpoints in the SDKs (overrides=%s)',
  async (overrides) => {
    demoEnv();
    if (overrides) {
      vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://127.0.0.1:19499/');
      vi.stubEnv('VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', '[::1]');
      vi.stubEnv('VITE_FIREBASE_FIRESTORE_EMULATOR_PORT', '18480');
      vi.stubEnv('VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT', '15101');
    }
    // There is no Functions host override in the web adapter, even if a stray key is set.
    vi.stubEnv('VITE_FIREBASE_FUNCTIONS_EMULATOR_HOST', 'outside.invalid');
    await Promise.all([
      import('@/shared/firebase/auth'),
      import('@/shared/firebase/firestore'),
      import('@/shared/firebase/functions'),
    ]);
    expect(sdk.connectAuthEmulator).toHaveBeenCalledWith(
      'auth',
      overrides ? 'http://127.0.0.1:19499/' : 'http://127.0.0.1:9399',
      { disableWarnings: true },
    );
    expect(sdk.connectFirestoreEmulator).toHaveBeenCalledWith(
      'db',
      overrides ? '[::1]' : '127.0.0.1',
      overrides ? 18480 : 8280,
    );
    expect(sdk.connectFunctionsEmulator).toHaveBeenCalledWith(
      'functions',
      '127.0.0.1',
      overrides ? 15101 : 5101,
    );
  },
);
