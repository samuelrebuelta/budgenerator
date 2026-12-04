import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSavePilot } from '../src/platform/savePilot';

const { readSavePilot } = require('../bg018-save-pilot.cjs') as {
  readSavePilot(env: Record<string, string | undefined>): unknown;
};

const valid = {
  version: 1,
  uid: 'Zq3xK9vB2mN7pL4tR8sW1yH6uE5c',
  firebaseProjectId: 'budgenerator',
  sourceSha: 'a'.repeat(40),
  rulesSha: 'b'.repeat(64),
};

describe('BG-018 piloto de Guardar', () => {
  it('sin descriptor no configura piloto', () => {
    expect(parseSavePilot(undefined)).toBeUndefined();
    expect(readSavePilot({})).toBeUndefined();
    expect(readSavePilot({ BG018_SAVE_PILOT: '' })).toBeUndefined();
  });

  it('acepta solo el descriptor exacto', () => {
    expect(parseSavePilot(valid)).toEqual(valid);
    expect(Object.isFrozen(parseSavePilot(valid))).toBe(true);
  });

  it('acepta el descriptor de release para todas las cuentas', () => {
    const release = { ...valid, uid: undefined, version: 2, audience: 'all' };
    delete release.uid;
    expect(parseSavePilot(release)).toEqual(release);
    expect(parseSavePilot({ ...release, audience: 'some' })).toBe('invalid');
    expect(parseSavePilot({ ...release, uid: valid.uid })).toBe('invalid');
    expect(parseSavePilot({ ...valid, version: 2 })).toBe('invalid');
  });

  it.each([
    ['nulo', null],
    ['lista', [valid]],
    ['marca de inválido', { invalid: true }],
    ['clave extra', { ...valid, tenant: null }],
    ['falta una clave', { ...valid, rulesSha: undefined }],
    ['versión', { ...valid, version: 2 }],
    ['proyecto', { ...valid, firebaseProjectId: 'demo-budgenerator' }],
    ['UID con tenant', { ...valid, uid: 'tenant:Zq3xK9vB2mN7pL4tR8sW1yH6uE5c' }],
    ['UID corto', { ...valid, uid: 'abc' }],
    ['SHA de código', { ...valid, sourceSha: 'A'.repeat(40) }],
    ['SHA de Rules', { ...valid, rulesSha: 'b'.repeat(63) }],
  ])('un piloto configurado con %s es inválido', (_label, value) => {
    expect(parseSavePilot(value)).toBe('invalid');
  });

  it('el build embebe el descriptor solo en production y marca como inválido lo ilegible', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bg018-pilot-'));
    try {
      const path = join(dir, 'pilot.json');
      writeFileSync(path, JSON.stringify(valid));
      expect(readSavePilot({ BG018_SAVE_PILOT: path, APP_VARIANT: 'production' })).toEqual(valid);
      expect(readSavePilot({ BG018_SAVE_PILOT: path, APP_VARIANT: 'preview' })).toEqual({
        invalid: true,
      });
      expect(readSavePilot({ BG018_SAVE_PILOT: path })).toEqual({ invalid: true });
      writeFileSync(path, '{');
      expect(readSavePilot({ BG018_SAVE_PILOT: path, APP_VARIANT: 'production' })).toEqual({
        invalid: true,
      });
      expect(
        readSavePilot({ BG018_SAVE_PILOT: join(dir, 'nope.json'), APP_VARIANT: 'production' }),
      ).toEqual({ invalid: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('BG-018 cuenta admitida por un build piloto', () => {
  type Firebase = typeof import('../src/platform/firebase');
  function withPilot(value: unknown): Firebase {
    let firebase!: Firebase;
    jest.isolateModules(() => {
      jest.doMock('expo-constants', () => ({
        __esModule: true,
        default: { expoConfig: { extra: value === undefined ? {} : { bg018SavePilot: value } } },
      }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      firebase = require('../src/platform/firebase') as Firebase;
    });
    return firebase;
  }

  afterEach(() => jest.dontMock('expo-constants'));

  it('sin piloto no restringe cuentas', () => {
    const firebase = withPilot(undefined);
    expect(firebase.ordinaryCreationMode()).toBe('off');
    expect(firebase.savePilotUid()).toBeNull();
  });

  it('un piloto bloqueado por su runtime solo admite su UID y rechaza Guardar', () => {
    // Jest is not a packaged Release: the runtime check fails closed.
    const firebase = withPilot(valid);
    expect(firebase.ordinaryCreationMode()).toBe('blocked');
    expect(firebase.isOrdinaryBudgetCreationEnabled()).toBe(false);
    expect(firebase.savePilotUid()).toBe(valid.uid);
  });

  const release = {
    version: 2,
    audience: 'all',
    firebaseProjectId: 'budgenerator',
    sourceSha: valid.sourceSha,
    rulesSha: valid.rulesSha,
  };

  it.each([
    ['el piloto', valid, valid.uid],
    ['la release para todas las cuentas', release, null],
  ])(
    'el Release empaquetado de producción abre %s después de initFirebase',
    (_l, descriptor, uid) => {
      const dev = (globalThis as { __DEV__?: boolean }).__DEV__;
      (globalThis as { __DEV__?: boolean }).__DEV__ = false;
      try {
        jest.isolateModules(() => {
          jest.doMock('expo-constants', () => ({
            __esModule: true,
            default: {
              expoConfig: {
                updates: { enabled: false },
                extra: { appVariant: 'production', bg018SavePilot: descriptor },
              },
            },
          }));
          jest.doMock('@react-native-firebase/app', () => ({
            getApp: () => ({ options: { projectId: 'budgenerator' } }),
          }));
          const rn = require('react-native') as typeof import('react-native');
          jest.replaceProperty(rn.Platform, 'OS', 'android');
          jest.spyOn(rn.TurboModuleRegistry, 'get').mockReturnValue({
            getConstants: () => ({ scriptURL: 'assets://index.android.bundle' }),
          } as never);
          const firebase = require('../src/platform/firebase') as Firebase;
          // Platform and the native registry are this isolated registry's: assert inside it.
          expect(firebase.savePilotRuntimeFailure()).toBeNull();
          firebase.initFirebase();
          expect(firebase.savePilotRuntimeFailure()).toBeNull();
          expect(firebase.ordinaryCreationMode()).toBe('pilot');
          expect(firebase.savePilotUid()).toBe(uid);
          expect(firebase.hasSaveDescriptor()).toBe(true);
        });
      } finally {
        (globalThis as { __DEV__?: boolean }).__DEV__ = dev;
        // Back to the global mock of tests/setup.ts for the following tests.
        jest.doMock('@react-native-firebase/app', () => ({
          getApp: () => ({ options: { projectId: 'demo-budgenerator' } }),
        }));
        jest.restoreAllMocks();
      }
    },
  );

  it('una release bloqueada por su runtime no restringe cuentas pero rechaza Guardar', () => {
    const firebase = withPilot(release);
    expect(firebase.ordinaryCreationMode()).toBe('blocked');
    expect(firebase.savePilotUid()).toBeNull();
  });

  it('un descriptor ilegible no admite ninguna cuenta', () => {
    const firebase = withPilot({ invalid: true });
    expect(firebase.ordinaryCreationMode()).toBe('blocked');
    expect(firebase.savePilotUid()).toBe('');
  });
});
