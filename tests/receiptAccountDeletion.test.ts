import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const uid = 'bg019-receipt-qa-8d549aac-8fcf-4010-8b77-990fc9789baf';
const handles = vi.hoisted(() => ({
  app: { name: '[DEFAULT]', options: { projectId: 'budgenerator' } },
  auth: { app: undefined as object | undefined },
  db: {
    projectId: 'budgenerator',
    databaseId: '(default)',
    _settings: {} as Record<string, unknown>,
    doc: vi.fn(() => ({
      collection: vi.fn(() => ({ limit: vi.fn() })),
      get: vi.fn(async () => ({ exists: false })),
    })),
    runTransaction: vi.fn(),
    collection: vi.fn(() => {
      throw new Error('ordinary sweep reached');
    }),
  },
}));
vi.mock('../functions/src/core/firebase.js', () => ({
  firestore: handles.db,
  adminAuth: () => handles.auth,
  adminApp: handles.app,
}));

import { deleteAccount } from '../functions/src/index';

const request = (user = uid) => ({
  data: { expectedUid: user } as unknown,
  auth: {
    uid: user,
    token: {
      aud: 'budgenerator',
      iss: 'https://securetoken.google.com/budgenerator',
      sub: user,
      uid: user,
      auth_time: Math.floor(Date.now() / 1000),
      firebase: { sign_in_provider: 'password', identities: {} } as {
        sign_in_provider: string;
        identities: object;
        tenant?: string;
      },
    },
  },
});
const call = (req = request()) => deleteAccount.run(req as Parameters<typeof deleteAccount.run>[0]);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('FIREBASE_CONFIG', '{"projectId":"budgenerator"}');
  vi.stubEnv('GCLOUD_PROJECT', 'budgenerator');
  for (const name of [
    'GOOGLE_CLOUD_PROJECT',
    'FIRESTORE_EMULATOR_HOST',
    'FIREBASE_AUTH_EMULATOR_HOST',
    'FUNCTIONS_EMULATOR',
    'FIREBASE_EMULATOR_HUB',
    'FIREBASE_DEBUG_MODE',
    'FIREBASE_DEBUG_FEATURES',
    'GOOGLE_APPLICATION_CREDENTIALS',
  ])
    vi.stubEnv(name, undefined);
  handles.auth.app = handles.app;
  handles.db.projectId = 'budgenerator';
  handles.db.databaseId = '(default)';
  handles.db._settings = { projectId: 'budgenerator', databaseId: '(default)' };
  handles.db.runTransaction.mockRejectedValue(new Error('uncertain claim'));
});
afterEach(() => vi.unstubAllEnvs());

describe('existing deleteAccount callable', () => {
  it('does not fall back when the protected claim is uncertain', async () => {
    await expect(call()).rejects.toMatchObject({ code: 'internal' });
    expect(handles.db.runTransaction).toHaveBeenCalledOnce();
    expect(handles.db.collection).not.toHaveBeenCalled();
  });

  it.each<[string, (req: ReturnType<typeof request>) => void]>([
    [
      'no expected UID',
      (r) => {
        r.data = null;
      },
    ],
    [
      'mismatched expected UID',
      (r) => {
        r.data = { expectedUid: 'other' };
      },
    ],
    [
      'sub mismatch',
      (r) => {
        r.auth.token.sub = 'other';
      },
    ],
    [
      'token uid mismatch',
      (r) => {
        r.auth.token.uid = 'other';
      },
    ],
    [
      'audience mismatch',
      (r) => {
        r.auth.token.aud = 'other';
      },
    ],
    [
      'issuer mismatch',
      (r) => {
        r.auth.token.iss = 'https://securetoken.google.com/other';
      },
    ],
    [
      'tenant token',
      (r) => {
        r.auth.token.firebase.tenant = 'other';
      },
    ],
    [
      'future login',
      (r) => {
        r.auth.token.auth_time += 60;
      },
    ],
    [
      'old login',
      (r) => {
        r.auth.token.auth_time -= 360;
      },
    ],
    [
      'non-integer login',
      (r) => {
        r.auth.token.auth_time += 0.5;
      },
    ],
    ['Auth emulator present', () => vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:49123')],
    ['Firestore emulator present', () => vi.stubEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:49124')],
    ['Functions emulator present', () => vi.stubEnv('FUNCTIONS_EMULATOR', 'true')],
    ['wrong Firebase project', () => vi.stubEnv('FIREBASE_CONFIG', '{"projectId":"other"}')],
    ['conflicting project alias', () => vi.stubEnv('GOOGLE_CLOUD_PROJECT', 'other')],
    [
      'different Auth app',
      () => {
        handles.auth.app = { ...handles.app };
      },
    ],
    [
      'different Firestore project',
      () => {
        handles.db.projectId = 'other';
      },
    ],
    [
      'different Firestore database',
      () => {
        handles.db.databaseId = 'other';
      },
    ],
    [
      'custom Firestore endpoint',
      () => {
        handles.db._settings.servicePath = 'example.test';
      },
    ],
  ])('rejects %s without Firestore reads or writes', async (_, mutate) => {
    const req = request();
    mutate(req);
    await expect(call(req)).rejects.not.toMatchObject({ code: 'internal' });
    expect(handles.db.doc).not.toHaveBeenCalled();
    expect(handles.db.runTransaction).not.toHaveBeenCalled();
    expect(handles.db.collection).not.toHaveBeenCalled();
  });

  it.each(['FIREBASE_DEBUG_MODE', 'FIREBASE_DEBUG_FEATURES'])(
    'rejects any presence of %s before touching Firestore',
    async (name) => {
      for (const value of ['', 'false', 'true']) {
        vi.stubEnv(name, value);
        await expect(call()).rejects.toMatchObject({ code: 'failed-precondition' });
        expect(handles.db.doc).not.toHaveBeenCalled();
        expect(handles.db.runTransaction).not.toHaveBeenCalled();
        expect(handles.db.collection).not.toHaveBeenCalled();
      }
    },
  );

  it.each([undefined, 'true'])(
    'keeps the ordinary no-payload path with debug mode %s',
    async (value) => {
      vi.stubEnv('FIREBASE_DEBUG_MODE', value);
      vi.stubEnv('FIREBASE_DEBUG_FEATURES', value);
      const req = request('ordinary');
      req.data = null;
      await expect(call(req)).rejects.toMatchObject({ code: 'internal' });
      expect(handles.db.doc).toHaveBeenCalledWith('quoteEstimatorLinks/ordinary');
      expect(handles.db.collection).toHaveBeenCalledWith('publicQuoteTokens');
      expect(handles.db.runTransaction).not.toHaveBeenCalled();
    },
  );
});
