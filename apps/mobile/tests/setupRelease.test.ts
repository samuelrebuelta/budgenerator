import { assertStarterRelease, isLocalSetupEmulator } from '../setup-release.cjs';

const demo = {
  APP_VARIANT: 'development',
  BG_STARTER_MODE: 'demo',
  BG_STARTER_PROJECT_ID: 'demo-budgenerator',
  BG_STARTER_EMBEDDED: '1',
};

it.each([{}, { APP_VARIANT: 'preview' }, { APP_VARIANT: 'production' }])(
  'defaults to off without a demo binding (%j)',
  (env) => expect(assertStarterRelease(env)).toEqual({ mode: 'off' }),
);

it.each([
  { APP_VARIANT: 'preview' },
  { APP_VARIANT: 'production' },
  { BG_STARTER_MODE: 'official' },
  { BG_STARTER_MODE: 'misspelled' },
  { BG_STARTER_PROJECT_ID: 'budgenerator' },
  { BG_STARTER_PROJECT_ID: undefined },
  { BG_STARTER_EMBEDDED: undefined },
  { EXPO_PUBLIC_EMULATOR_HOST: '192.168.1.3' },
  { EXPO_PUBLIC_EMULATOR_HOST: '127.0.0.1.example.org' },
  { EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT: '0' },
  { EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT: '65536' },
  { EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT: '1e3' },
  { EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT: '05101' },
  { EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT: '9399' },
  { BG_STARTER_MODE: 'off', BG_STARTER_DEMO_EDITION: 'v2' },
  { BG_STARTER_DEMO_EDITION: 'official' },
  { EAS_BUILD: 'true' },
])('rejects unauthorized demo config (%j)', (overrides) => {
  expect(() => assertStarterRelease({ ...demo, ...overrides })).toThrow();
});

it('accepts a specifically configured demo development project', () => {
  expect(assertStarterRelease(demo)).toEqual({
    mode: 'demo',
    projectId: 'demo-budgenerator',
    edition: 'v1',
    ports: [9399, 8280, 5101],
  });
  expect(assertStarterRelease({ ...demo, BG_STARTER_DEMO_EDITION: 'v2' })).toMatchObject({
    mode: 'demo',
    edition: 'v2',
  });
});

it.each([
  ['ios', '127.0.0.1', true],
  ['ios', '10.0.2.2', false],
  ['android', '10.0.2.2', true],
  ['android', '127.0.0.1', false],
  ['android', 'localhost', false],
  ['web', '127.0.0.1', false],
  ['android', 'example.org', false],
])('checks effective host on %s (%s)', (os, host, allowed) => {
  expect(isLocalSetupEmulator(os, host, [9399, 8280, 5101])).toBe(allowed);
  expect(isLocalSetupEmulator(os, host, [9399, Infinity, 5101])).toBe(false);
});
