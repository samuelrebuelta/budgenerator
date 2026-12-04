import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getProjectPayments,
  recordProjectPayment,
  voidProjectPayment,
} from '../functions/src/index';
import { paymentDeletionFenceHash } from '../functions/src/project/paymentDeletionFence';
import {
  addChapter,
  addItem,
  contentOf,
  createEmptyDocument,
  encodeContent,
} from '../packages/domain/src/construction-document/index';

const mocks = vi.hoisted(() => ({
  runTransaction: vi.fn(),
  collection: vi.fn(),
  verifyIdToken: vi.fn(),
  adminAuth: vi.fn(),
  nextId: vi.fn(),
  observedFailure: vi.fn(),
}));

vi.mock('../functions/src/core/firebase', () => ({
  adminAuth: mocks.adminAuth,
  firestore: { runTransaction: mocks.runTransaction, collection: mocks.collection },
}));
vi.mock(import('../functions/src/core/observability'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    observe: <T>(name: string, run: () => T | Promise<T>) =>
      actual.observe(name, async () => {
        try {
          return await run();
        } catch (error) {
          mocks.observedFailure(error);
          throw error;
        }
      }),
  };
});
vi.mock('../functions/src/notifications/preferences', () => ({}));
vi.mock('../functions/src/notifications/leadCreated', () => ({}));
vi.mock('../functions/src/quoteEstimator', () => ({}));
vi.mock('../functions/src/privacyNotice', () => ({}));
vi.mock('../functions/src/abuse/publicGuards', () => ({}));
vi.mock('../functions/src/account/account', () => ({}));
vi.mock('../functions/src/retention/retention', () => ({}));

const demo = 'demo-bg019-payments';
const uid = 'synthetic-bg019-actor';
const rawToken = 'synthetic-sdk-token';
const projectId = 'synthetic-project';
const root = `users/${uid}`;
const project = `${root}/projects/${projectId}`;
const budget = `${root}/budgets/b1`;
const movementId = 'A'.repeat(20);
const receipt = {
  projectId,
  operationId: '4ea0217b-8fc7-4b28-a220-07300e6bd4b0',
  method: 'cash',
  effectiveDate: '2024-01-01',
  timeZone: 'Europe/Madrid',
  baseCents: 500,
  vatCents: 0,
};
const reversal = {
  projectId,
  operationId: '6399a3e6-f779-472d-bb38-46d04f7583ab',
  paymentId: movementId,
  reason: 'duplicate',
};
const callables = [
  ['consulta', getProjectPayments, { projectId }],
  ['alta', recordProjectPayment, receipt],
  ['anulación', voidProjectPayment, reversal],
] as const;

function request(data: unknown, token: string | null = rawToken) {
  // Simulate the callable boundary, including missing SDK auth fields and an unrelated header.
  return {
    data,
    acceptsStreaming: false,
    auth: {
      uid,
      token: { uid, rawToken: 'synthetic-claim' },
      ...(token !== null && { rawToken: token }),
    },
    rawRequest: { headers: { authorization: 'Bearer synthetic-header' } },
  } as unknown as Parameters<typeof getProjectPayments.run>[0];
}

function doc(path: string) {
  return {
    path,
    id: path.split('/').at(-1)!,
    collection: (name: string) => collection(`${path}/${name}`),
  };
}

function collection(path: string) {
  return {
    path,
    doc: (id = mocks.nextId()) => doc(`${path}/${id}`),
    limit: (limit: number) => ({ path, limit }),
  };
}

function fixture() {
  const acceptedAt = '2024-01-01T10:00:00.000Z';
  const original = createEmptyDocument('budget', { ivaRate: 0.21 });
  const chapter = addChapter(original, 'Capítulo');
  const content = addItem(chapter.document, chapter.chapterId, {
    description: 'Trabajo',
    quantity: 1,
    unit: 'ud',
    price: 100,
  }).document;
  const chunks = encodeContent(contentOf(content));
  const data = new Map<string, Record<string, unknown>>([
    [root, { uid }],
    [
      project,
      {
        id: projectId,
        sourceBudgetId: 'b1',
        acceptedAt,
        ivaRate: 0.21,
        subtotal: 100,
        iva: 21,
        total: 121,
        supplementsSubtotal: 0,
        supplementsIva: 0,
        updatedTotal: 121,
      },
    ],
    [
      budget,
      {
        id: 'b1',
        kind: 'budget',
        acceptedAt,
        projectId,
        ivaRate: 0.21,
        schemaVersion: 1,
        revision: 1,
        chunkCount: chunks.length,
        contentRevision: 1,
      },
    ],
  ]);
  chunks.forEach((value, index) =>
    data.set(`${budget}/content/${index}`, { index, revision: 1, data: value }),
  );
  const events: string[] = [];
  const writes = vi.fn();
  const snapshot = ({ path, id }: ReturnType<typeof doc>) => ({
    id,
    exists: data.has(path),
    data: () => data.get(path),
    get: (field: string) => data.get(path)?.[field],
  });
  function attempt() {
    const staged = new Map<string, Record<string, unknown>>();
    const stage = ({ path }: ReturnType<typeof doc>, value: Record<string, unknown>) => {
      events.push('stage');
      writes(path);
      staged.set(path, value);
    };
    const tx = {
      getAll: async (...refs: ReturnType<typeof doc>[]) => {
        if (refs[0]?.path.startsWith('paymentAccountDeletionFences/')) events.push('roots-read');
        return refs.map(snapshot);
      },
      get: async (target: ReturnType<typeof doc> | { path: string; limit: number }) => {
        events.push(`read:${target.path}`);
        if ('id' in target) return snapshot(target);
        const prefix = `${target.path}/`;
        const docs = [...data.keys()]
          .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
          .slice(0, target.limit)
          .map((path) => snapshot(doc(path)));
        return { docs, size: docs.length };
      },
      create: stage,
      set: stage,
    };
    return {
      tx,
      commit: () => {
        for (const [path, value] of staged) data.set(path, value);
      },
    };
  }
  mocks.collection.mockImplementation(collection);
  mocks.runTransaction.mockImplementation(
    async (run: (tx: ReturnType<typeof attempt>['tx']) => Promise<unknown>) => {
      const current = attempt();
      const result = await run(current.tx);
      current.commit();
      return result;
    },
  );
  mocks.verifyIdToken.mockImplementation(async () => {
    events.push('auth');
    return { uid, aud: demo };
  });
  return { data, events, writes, attempt };
}

describe('Auth vivo de las callables BG019', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.nextId.mockReturnValueOnce(movementId).mockReturnValue('B'.repeat(20));
    for (const [key, value] of Object.entries({
      GCLOUD_PROJECT: demo,
      FIREBASE_CONFIG: JSON.stringify({ projectId: demo }),
      FUNCTIONS_EMULATOR: 'true',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:58417',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:58413',
      BG019_PAYMENTS_DEMO: demo,
    }))
      vi.stubEnv(key, value);
    mocks.adminAuth.mockReturnValue({
      app: { options: { projectId: demo } },
      verifyIdToken: mocks.verifyIdToken,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each(callables)(
    'no toca Auth ni Firestore con el gate apagado (%s)',
    async (_name, callable, data) => {
      vi.stubEnv('BG019_PAYMENTS_DEMO', undefined);
      await expect(callable.run(request(data))).rejects.toMatchObject({
        details: { reason: 'payments_disabled' },
      });
      expect(mocks.adminAuth).not.toHaveBeenCalled();
      expect(mocks.runTransaction).not.toHaveBeenCalled();
    },
  );

  it.each(callables)(
    'no toma token del body ni de cabeceras (%s)',
    async (_name, callable, data) => {
      fixture();
      await expect(
        callable.run(request({ ...data, rawToken: 'synthetic-body' }, null)),
      ).rejects.toMatchObject({ code: 'unauthenticated' });
      expect(mocks.adminAuth).not.toHaveBeenCalled();
      expect(mocks.runTransaction).not.toHaveBeenCalled();
    },
  );

  it('espera a las raíces y usa el rawToken exacto con revocación en las tres operaciones', async () => {
    const f = fixture();
    await expect(getProjectPayments.run(request({ projectId }))).resolves.toMatchObject({
      ledgerRevision: 0,
    });
    expect(f.events.slice(0, 2)).toEqual(['roots-read', 'auth']);
    f.events.length = 0;
    await expect(recordProjectPayment.run(request(receipt))).resolves.toMatchObject({
      movement: { kind: 'receipt' },
    });
    expect(f.events.slice(0, 2)).toEqual(['roots-read', 'auth']);
    expect(f.events.at(-1)).toBe('stage');
    f.events.length = 0;
    await expect(voidProjectPayment.run(request(reversal))).resolves.toMatchObject({
      movement: { kind: 'void' },
    });
    expect(f.events.slice(0, 2)).toEqual(['roots-read', 'auth']);
    expect(mocks.verifyIdToken.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [rawToken, true]),
    );
  });

  it.each([
    'auth/id-token-revoked',
    'auth/user-not-found',
    'auth/user-disabled',
    'synthetic-rpc-error',
  ])('bloquea lectura y escrituras sin log crudo ante %s', async (code) => {
    const f = fixture();
    mocks.verifyIdToken.mockRejectedValue(
      Object.assign(new Error(`private: ${uid} ${rawToken}`), { code }),
    );
    for (const [, callable, data] of callables)
      await expect(callable.run(request(data))).rejects.toMatchObject({
        code: 'unauthenticated',
        details: { reason: 'payment_auth_unverified' },
      });
    expect(f.writes).not.toHaveBeenCalled();
    expect(f.events).toEqual(['roots-read', 'roots-read', 'roots-read']);
    expect(mocks.observedFailure).toHaveBeenCalledTimes(3);
    for (const [error] of mocks.observedFailure.mock.calls) {
      expect(error).toMatchObject({
        code: 'unauthenticated',
        details: { reason: 'payment_auth_unverified' },
      });
      const observed = `${String(error)} ${JSON.stringify(error)}`;
      for (const value of [uid, rawToken, code, 'private:']) expect(observed).not.toContain(value);
    }
  });

  it.each([
    { uid: 'other-synthetic-user', aud: demo },
    { uid, aud: 'other-demo' },
  ])('rechaza identidad o proyecto distinto de la callable', async (decoded) => {
    fixture();
    mocks.verifyIdToken.mockResolvedValueOnce(decoded);
    await expect(getProjectPayments.run(request({ projectId }))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
  });

  it('no verifica con un Admin Auth asociado a otro proyecto', async () => {
    fixture();
    mocks.adminAuth.mockReturnValueOnce({
      app: { options: { projectId: 'other-demo' } },
      verifyIdToken: mocks.verifyIdToken,
    });
    await expect(getProjectPayments.run(request({ projectId }))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
  });

  it('un replay vuelve a validar el token antes de devolver el resultado existente', async () => {
    const f = fixture();
    await expect(recordProjectPayment.run(request(receipt))).resolves.toMatchObject({
      movement: { id: movementId },
    });
    f.writes.mockClear();
    mocks.verifyIdToken.mockRejectedValueOnce({ code: 'auth/id-token-revoked' });
    await expect(recordProjectPayment.run(request(receipt))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    expect(f.writes).not.toHaveBeenCalled();
    expect(mocks.verifyIdToken).toHaveBeenCalledTimes(2);
  });

  it('revalida en el segundo intento de Firestore en vez de confirmar la escritura descartada', async () => {
    const f = fixture();
    mocks.runTransaction.mockImplementationOnce(
      async (run: (tx: ReturnType<typeof f.attempt>['tx']) => Promise<unknown>) => {
        await run(f.attempt().tx); // The first attempt lost its commit; pending writes are discarded.
        mocks.verifyIdToken.mockRejectedValueOnce({ code: 'auth/user-not-found' });
        const current = f.attempt();
        const result = await run(current.tx);
        current.commit();
        return result;
      },
    );
    await expect(recordProjectPayment.run(request(receipt))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    expect(f.writes).toHaveBeenCalledTimes(3);
    expect(f.data.has(`${project}/paymentMovements/${movementId}`)).toBe(false);
    expect(mocks.verifyIdToken.mock.calls).toEqual([
      [rawToken, true],
      [rawToken, true],
    ]);
  });

  it('un Auth bloqueado vence sin escribir incluso si confirma el token tarde', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const f = fixture();
    const late = Promise.withResolvers<{ uid: string; aud: string }>();
    mocks.verifyIdToken.mockReturnValueOnce(late.promise);
    const pending = recordProjectPayment.run(request(receipt)).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await pending).toMatchObject({
      error: { code: 'unauthenticated', details: { reason: 'payment_auth_unverified' } },
    });
    late.resolve({ uid, aud: demo });
    await vi.advanceTimersByTimeAsync(1);
    expect(f.writes).not.toHaveBeenCalled();
  });

  it('una barrera existente corta el flujo sin consultar Auth ni el libro', async () => {
    const f = fixture();
    f.data.set(`paymentAccountDeletionFences/${paymentDeletionFenceHash(uid)}`, {
      phase: 'unknown',
    });
    await expect(getProjectPayments.run(request({ projectId }))).rejects.toMatchObject({
      details: { reason: 'account_deletion_pending' },
    });
    expect(f.events).toEqual(['roots-read']);
    expect(mocks.adminAuth).not.toHaveBeenCalled();
  });
});
