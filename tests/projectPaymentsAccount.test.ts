import { isDeepStrictEqual } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAccountForRequest } from '../functions/src/account/account';
import {
  recoverSweptFences,
  type PaymentAccountDeletionQa,
} from '../functions/src/account/paymentDeletionRecovery';
import { firestore } from '../functions/src/core/firebase';
import {
  createPaymentDeletionFenceStore,
  paymentDeletionFenceHash,
} from '../functions/src/project/paymentDeletionFence';

const mocks = vi.hoisted(() => ({
  fenceRef: vi.fn(),
  fenceSet: vi.fn(),
  fenceDelete: vi.fn(),
  sweep: vi.fn(),
  deleteUser: vi.fn(),
  commitEstimator: vi.fn<(paths: string[]) => Promise<void>>(),
  estimatorDocs: new Map<string, { ownerUid?: string; token?: string }>(),
  fences: new Map<string, unknown>(),
}));

vi.mock('../functions/src/core/firebase', () => {
  const query = {
    where: () => query,
    limit: () => query,
    get: async () => ({ docs: [], empty: true }),
  };
  return {
    adminAuth: () => ({ deleteUser: mocks.deleteUser }),
    firestore: {
      collection: (name: string) => {
        if (name === 'paymentAccountDeletionFences') return { doc: mocks.fenceRef };
        if (name !== 'publicQuoteTokens') return query;
        return {
          where: (...[, , uid]: [string, string, string]) => ({
            get: async () => ({
              docs: [...mocks.estimatorDocs]
                .filter(([path, value]) => path.startsWith(`${name}/`) && value.ownerUid === uid)
                .map(([path]) => ({ id: path.slice(name.length + 1) })),
            }),
          }),
        };
      },
      doc: (path: string) => {
        const ref = {
          path,
          get: async () => {
            const value = mocks.estimatorDocs.get(path);
            return { ref, exists: value !== undefined, updateTime: value, get: () => value?.token };
          },
          delete: async (precondition?: { lastUpdateTime: unknown }) => {
            if (precondition && precondition.lastUpdateTime !== mocks.estimatorDocs.get(path))
              throw new Error('synthetic link changed');
            mocks.estimatorDocs.delete(path);
          },
        };
        return ref;
      },
      batch: () => {
        const paths: string[] = [];
        return {
          delete: (ref: { path: string }) => paths.push(ref.path),
          commit: () => mocks.commitEstimator(paths),
        };
      },
      recursiveDelete: mocks.sweep,
      runTransaction: async (run: (tx: unknown) => Promise<unknown>) => {
        const writes: (() => Promise<void>)[] = [];
        const set = ({ id }: { id: string }, value: unknown) =>
          writes.push(async () => {
            await mocks.fenceSet(value);
            mocks.fences.set(id, value);
          });
        const result = await run({
          get: async ({ id }: { id: string }) => ({
            exists: mocks.fences.has(id),
            data: () => structuredClone(mocks.fences.get(id)),
          }),
          create: set,
          set,
          delete: ({ id }: { id: string }) =>
            writes.push(async () => {
              await mocks.fenceDelete();
              mocks.fences.delete(id);
            }),
        });
        for (const write of writes) await write();
        return result;
      },
    },
  };
});

vi.mock('../functions/src/quoteEstimator', () => ({ SHORT_LINK_COLLECTION: 'shortLinks' }));
vi.mock('../functions/src/privacyNotice', () => ({
  PRIVACY_NOTICE_COLLECTION: 'privacyNotices',
  PRIVACY_NOTICE_OWNER_COLLECTION: 'privacyNoticeOwners',
  findOwnerPrivacyNotice: async () => null,
}));

function request(expectedUid: string) {
  return {
    data: { expectedUid },
    auth: { uid: 'demo-actor', token: { auth_time: Math.floor(Date.now() / 1000) } },
  } as Parameters<typeof deleteAccountForRequest>[0];
}

const qa = () => ({
  enabled: true as const,
  env: process.env,
  store: createPaymentDeletionFenceStore(firestore),
  now: Date.now,
  readKey: () => Buffer.alloc(32, 19),
  readFence: async (hash: string) => structuredClone(mocks.fences.get(hash)),
  getAuthIdentity: vi.fn<PaymentAccountDeletionQa['getAuthIdentity']>(async () => ({
    uid: 'demo-actor',
    creationTime: '2025-01-02T03:04:05.000Z',
  })),
  deleteAuthIfCurrent: vi.fn<PaymentAccountDeletionQa['deleteAuthIfCurrent']>(
    async () => 'deleted',
  ),
});

describe('composición de borrado BG014 y barrera BG019', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.fences.clear();
    mocks.estimatorDocs.clear();
    mocks.fenceRef.mockImplementation((id) => ({
      id,
      set: mocks.fenceSet,
      delete: mocks.fenceDelete,
    }));
    mocks.commitEstimator.mockImplementation(async (paths) => {
      for (const path of paths) mocks.estimatorDocs.delete(path);
    });
    vi.stubEnv('GCLOUD_PROJECT', 'demo-bg019-payments');
    vi.stubEnv('FIREBASE_CONFIG', '{"projectId":"demo-bg019-payments"}');
    vi.stubEnv('FUNCTIONS_EMULATOR', 'true');
    vi.stubEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:58417');
    vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:58413');
    vi.stubEnv('BG019_PAYMENTS_DEMO', undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('rechaza el UID esperado de otra cuenta antes de tocar la barrera o borrar', () => {
    expect(() => deleteAccountForRequest(request('other-account'))).toThrow(
      expect.objectContaining({ code: 'permission-denied' }),
    );
    expect(mocks.fenceRef).not.toHaveBeenCalled();
    expect(mocks.sweep).not.toHaveBeenCalled();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it('en el runtime dedicado establece la barrera antes del barrido y la retira después de Auth aun con Pagos apagado', async () => {
    await expect(deleteAccountForRequest(request('demo-actor'))).resolves.toMatchObject({
      deleted: true,
    });
    expect(mocks.fenceRef).toHaveBeenCalledWith(expect.stringMatching(/^[a-f0-9]{64}$/));
    expect(mocks.fenceSet).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'legacy-sweeping' }),
    );
    expect(mocks.sweep).toHaveBeenCalledWith(expect.objectContaining({ path: 'users/demo-actor' }));
    expect(mocks.deleteUser).toHaveBeenCalledWith('demo-actor');
    expect(mocks.fenceSet).toHaveBeenCalledBefore(mocks.sweep);
    expect(mocks.sweep).toHaveBeenCalledBefore(mocks.deleteUser);
    expect(mocks.deleteUser).toHaveBeenCalledBefore(mocks.fenceDelete);
  });

  it('un fallo de retirada posterior a Auth no devuelve el borrado como completado', async () => {
    const cleanupError = new Error('retirada no confirmada');
    mocks.fenceDelete.mockRejectedValueOnce(cleanupError);
    await expect(deleteAccountForRequest(request('demo-actor'))).rejects.toBe(cleanupError);
    expect(mocks.fenceSet).toHaveBeenCalledTimes(1);
    expect(mocks.deleteUser).toHaveBeenCalledTimes(1);
  });

  it('un Auth transitorio conserva la generación legacy aunque transcurra tiempo', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    mocks.deleteUser.mockRejectedValueOnce(new Error('synthetic Auth unavailable'));
    await expect(deleteAccountForRequest(request('demo-actor'))).rejects.toThrow(
      'synthetic Auth unavailable',
    );
    const frozen = structuredClone(mocks.fences);
    expect([...frozen.values()]).toEqual([expect.objectContaining({ phase: 'legacy-sweeping' })]);
    vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
    await expect(deleteAccountForRequest(request('demo-actor'))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(mocks.fences).toEqual(frozen);
    expect(mocks.sweep).toHaveBeenCalledOnce();
    expect(mocks.deleteUser).toHaveBeenCalledOnce();
    expect(mocks.fenceDelete).not.toHaveBeenCalled();
  });

  it('fuera del runtime exacto conserva el borrado BG014 sin tocar la barrera', async () => {
    vi.stubEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:58427');
    await expect(deleteAccountForRequest(request('demo-actor'))).resolves.toMatchObject({
      deleted: true,
    });
    expect(mocks.sweep).toHaveBeenCalledTimes(1);
    expect(mocks.fenceRef).not.toHaveBeenCalled();
  });

  it.each(['DEMO OFF', 'BG014'] as const)(
    'conserva el rastro tras dos intentos con un grupo rechazado (%s)',
    async (mode) => {
      if (mode === 'BG014') vi.stubEnv('FIRESTORE_EMULATOR_HOST', '127.0.0.1:58427');
      const link = 'quoteEstimatorLinks/demo-actor';
      const owner = 'publicQuoteTokens/synthetic-owned';
      const rejected = 'quoteLeadRateLimits/synthetic-owned';
      const rate = 'quoteEstimateRateLimits/synthetic-owned';
      const linkedOnly = 'quoteLeadRateLimits/synthetic-linked';
      mocks.estimatorDocs.set(owner, { ownerUid: 'demo-actor' });
      mocks.estimatorDocs.set(rejected, {});
      mocks.estimatorDocs.set(rate, {});
      mocks.estimatorDocs.set(linkedOnly, {});
      mocks.estimatorDocs.set(link, { token: 'synthetic-linked' });
      const reject = () => Object.assign(new Error('synthetic batch size rejected'), { code: 8 });
      mocks.commitEstimator.mockImplementation(async (paths) => {
        if (paths.includes(rejected)) throw reject();
        for (const path of paths) mocks.estimatorDocs.delete(path);
      });

      const results = [];
      for (let attempt = 0; attempt < 2; attempt++)
        results.push(
          (await Promise.allSettled([deleteAccountForRequest(request('demo-actor'))]))[0],
        );

      expect(results).toMatchObject([{ status: 'rejected' }, { status: 'rejected' }]);
      expect(mocks.estimatorDocs.get(link)).toEqual({ token: 'synthetic-linked' });
      expect(mocks.estimatorDocs.get(owner)).toEqual({ ownerUid: 'demo-actor' });
      expect(mocks.estimatorDocs.has(rejected)).toBe(true);
      expect(mocks.estimatorDocs.has(rate)).toBe(true);
      expect(mocks.estimatorDocs.has(linkedOnly)).toBe(true);
      expect(mocks.commitEstimator.mock.calls).toEqual([
        [[owner, rate, rejected]],
        [[owner, rate, rejected]],
      ]);
      expect(mocks.sweep).not.toHaveBeenCalled();
      expect(mocks.deleteUser).not.toHaveBeenCalled();
    },
  );

  it('un cambio de encarnación durante el barrido no acredita swept', async () => {
    const ports = qa();
    mocks.sweep.mockImplementationOnce(async () => {
      ports.getAuthIdentity.mockResolvedValue({
        uid: 'demo-actor',
        creationTime: '2026-01-01T00:00:00.000Z',
      });
    });
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect([...mocks.fences.values()].map((fence) => (fence as { phase: string }).phase)).toEqual([
      'sweeping',
    ]);
    expect(mocks.fenceSet).toHaveBeenCalledOnce();
    expect(ports.deleteAuthIfCurrent).not.toHaveBeenCalled();
  });

  it('no acredita ni llama a Auth si un grupo posterior falla tras confirmar otro', async () => {
    const ports = qa();
    const link = 'quoteEstimatorLinks/demo-actor';
    mocks.estimatorDocs.set(link, { token: 'synthetic-linked' });
    mocks.estimatorDocs.set('publicQuoteTokens/synthetic-owned', { ownerUid: 'demo-actor' });
    mocks.estimatorDocs.set('quoteLeadRateLimits/synthetic-linked', {});
    mocks.commitEstimator.mockImplementation(async (paths) => {
      if (paths.includes('quoteLeadRateLimits/synthetic-linked'))
        throw new Error('synthetic failure');
      for (const path of paths) mocks.estimatorDocs.delete(path);
    });
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(mocks.commitEstimator).toHaveBeenCalledTimes(2);
    expect(mocks.estimatorDocs.get(link)).toEqual({ token: 'synthetic-linked' });
    expect(mocks.estimatorDocs.has('publicQuoteTokens/synthetic-owned')).toBe(false);
    expect(mocks.estimatorDocs.has('quoteLeadRateLimits/synthetic-linked')).toBe(true);
    expect([...mocks.fences.values()]).toEqual([expect.objectContaining({ phase: 'sweeping' })]);
    expect(mocks.sweep).not.toHaveBeenCalled();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(ports.deleteAuthIfCurrent).not.toHaveBeenCalled();
  });

  it('mantiene el enlace hasta confirmar el último grupo de token', async () => {
    const ports = qa();
    const link = 'quoteEstimatorLinks/demo-actor';
    const counter = 'quoteLeadRateLimits/synthetic-linked';
    mocks.estimatorDocs.set(link, { token: 'synthetic-linked' });
    mocks.estimatorDocs.set(counter, {});
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<void>();
    mocks.commitEstimator.mockImplementationOnce(async (paths) => {
      started.resolve();
      await pending.promise;
      for (const path of paths) mocks.estimatorDocs.delete(path);
    });
    const result = deleteAccountForRequest(request('demo-actor'), ports);
    await started.promise;
    try {
      expect(mocks.estimatorDocs.has(link)).toBe(true);
      expect(mocks.sweep).not.toHaveBeenCalled();
      expect(ports.deleteAuthIfCurrent).not.toHaveBeenCalled();
    } finally {
      pending.resolve();
    }
    await expect(result).resolves.toMatchObject({ deleted: true });
    expect(mocks.estimatorDocs.has(link)).toBe(false);
    expect(mocks.estimatorDocs.has(counter)).toBe(false);
  });

  it('no borra un enlace que cambió durante los commits ni acredita el barrido', async () => {
    const ports = qa();
    const link = 'quoteEstimatorLinks/demo-actor';
    mocks.estimatorDocs.set(link, { token: 'synthetic-linked' });
    mocks.commitEstimator.mockImplementationOnce(async (paths) => {
      for (const path of paths) mocks.estimatorDocs.delete(path);
      mocks.estimatorDocs.set(link, { token: 'synthetic-replacement' });
    });
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(mocks.estimatorDocs.get(link)).toEqual({ token: 'synthetic-replacement' });
    expect(mocks.fenceSet).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ phase: 'sweeping' }),
    );
    expect(ports.deleteAuthIfCurrent).not.toHaveBeenCalled();
  });

  it('el flujo QA reintenta solo Auth desde swept para la misma encarnación y con cliente sin payload', async () => {
    const ports = qa();
    mocks.estimatorDocs.set('publicQuoteTokens/synthetic-owned', { ownerUid: 'demo-actor' });
    ports.deleteAuthIfCurrent.mockResolvedValueOnce('retryable');
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect([...mocks.fences.values()]).toEqual([expect.objectContaining({ phase: 'swept' })]);
    await expect(
      deleteAccountForRequest({ ...request('demo-actor'), data: null }, ports),
    ).resolves.toMatchObject({ deleted: true });
    expect(mocks.sweep).toHaveBeenCalledOnce();
    expect(mocks.commitEstimator).toHaveBeenCalledOnce();
    expect(ports.deleteAuthIfCurrent).toHaveBeenCalledTimes(2);
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(mocks.fences.size).toBe(0);
  });

  it('ni QA ni el escritor OFF tocan una marca swept de otra encarnación', async () => {
    const ports = qa();
    ports.deleteAuthIfCurrent.mockResolvedValueOnce('retryable');
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    const swept = [...mocks.fences.values()];
    ports.getAuthIdentity.mockResolvedValue({
      uid: 'demo-actor',
      creationTime: '2026-01-01T00:00:00.000Z',
    });
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    await expect(deleteAccountForRequest(request('demo-actor'))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(ports.deleteAuthIfCurrent).toHaveBeenCalledOnce();
    expect(mocks.sweep).toHaveBeenCalledOnce();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect([...mocks.fences.values()]).toEqual(swept);
  });

  it('un replay que leyó ausencia antes de otro borrado no vuelve a barrer', async () => {
    const ports = qa();
    const original = { uid: 'demo-actor', creationTime: '2025-01-02T03:04:05.000Z' };
    ports.getAuthIdentity.mockImplementationOnce(async () => {
      await deleteAccountForRequest(request('demo-actor'), ports);
      ports.getAuthIdentity.mockResolvedValue(null);
      return original;
    });
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(mocks.sweep).toHaveBeenCalledOnce();
    expect(ports.deleteAuthIfCurrent).toHaveBeenCalledOnce();
    expect([...mocks.fences.values()]).toEqual([expect.objectContaining({ phase: 'sweeping' })]);
  });

  it('dos replays desde swept no consiguen dos intentos destructivos con el puerto condicional', async () => {
    const ports = qa();
    ports.deleteAuthIfCurrent.mockResolvedValueOnce('retryable');
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const destructiveAttempt = vi.fn();
    let active = false;
    ports.deleteAuthIfCurrent.mockImplementation(async (uid, _incarnation, observed) => {
      if (active || !isDeepStrictEqual(mocks.fences.get(paymentDeletionFenceHash(uid)), observed))
        return 'blocked';
      active = true;
      destructiveAttempt();
      started.resolve();
      await finish.promise;
      return 'deleted';
    });
    const first = deleteAccountForRequest(request('demo-actor'), ports);
    await started.promise;
    try {
      await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
        code: 'failed-precondition',
      });
      expect(destructiveAttempt).toHaveBeenCalledOnce();
      expect(mocks.sweep).toHaveBeenCalledOnce();
    } finally {
      finish.resolve();
      await first;
    }
  });

  it('un replay concurrente no ejecuta otro barrido ni llama a Auth mientras siga sweeping', async () => {
    const ports = qa();
    const reached = Promise.withResolvers<void>();
    const unblock = Promise.withResolvers<void>();
    mocks.sweep.mockImplementationOnce(async () => {
      reached.resolve();
      await unblock.promise;
    });
    const first = deleteAccountForRequest(request('demo-actor'), ports);
    await reached.promise;
    try {
      await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
        code: 'failed-precondition',
      });
      expect(mocks.sweep).toHaveBeenCalledOnce();
      expect(ports.deleteAuthIfCurrent).not.toHaveBeenCalled();
    } finally {
      unblock.resolve();
      await first;
    }
  });

  it('respeta la sesión reciente y expectedUid antes de un replay desde swept', async () => {
    const ports = qa();
    ports.deleteAuthIfCurrent.mockResolvedValueOnce('retryable');
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    const stale = request('demo-actor');
    stale.auth!.token.auth_time -= 360;
    expect(() => deleteAccountForRequest(stale, ports)).toThrow(
      expect.objectContaining({ code: 'unauthenticated' }),
    );
    expect(() => deleteAccountForRequest(request('other-account'), ports)).toThrow(
      expect.objectContaining({ code: 'permission-denied' }),
    );
    expect(ports.deleteAuthIfCurrent).toHaveBeenCalledOnce();
    expect(mocks.sweep).toHaveBeenCalledOnce();
  });

  it('no llega a Auth si el barrido recursivo falla ni permite el fallback OFF', async () => {
    const ports = qa();
    mocks.sweep.mockRejectedValueOnce(new Error('synthetic recursive failure'));
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    await expect(deleteAccountForRequest(request('demo-actor'))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect([...mocks.fences.values()]).toEqual([expect.objectContaining({ phase: 'sweeping' })]);
    expect(ports.deleteAuthIfCurrent).not.toHaveBeenCalled();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it('el flujo DEMO OFF solo retoma un fallo de barrido legacy conocido y no adopta una marca antigua', async () => {
    mocks.sweep.mockRejectedValueOnce(new Error('synthetic recursive failure'));
    await expect(deleteAccountForRequest(request('demo-actor'))).rejects.toThrow(
      'synthetic recursive failure',
    );
    expect([...mocks.fences.values()]).toEqual([
      expect.objectContaining({ phase: 'legacy-retryable' }),
    ]);
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    await expect(deleteAccountForRequest(request('demo-actor'))).resolves.toMatchObject({
      deleted: true,
    });
    expect(mocks.fences.size).toBe(0);
    mocks.fences.set(paymentDeletionFenceHash('demo-actor'), { blocked: true });
    await expect(deleteAccountForRequest(request('demo-actor'))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(mocks.deleteUser).toHaveBeenCalledOnce();
    expect(mocks.sweep).toHaveBeenCalledTimes(2);
  });

  it('un timeout de Auth deja swept aunque el puerto informe el borrado tarde', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const ports = qa();
    const late = Promise.withResolvers<'deleted'>();
    ports.deleteAuthIfCurrent.mockReturnValueOnce(late.promise);
    const requestResult = deleteAccountForRequest(request('demo-actor'), ports);
    const rejection = expect(requestResult).rejects.toMatchObject({ code: 'failed-precondition' });
    await vi.advanceTimersByTimeAsync(2_000);
    await rejection;
    expect(ports.deleteAuthIfCurrent).toHaveBeenCalledOnce();
    late.resolve('deleted');
    await vi.advanceTimersByTimeAsync(1);
    const [fence] = mocks.fences.values();
    expect(fence).toMatchObject({ phase: 'swept' });
    expect(JSON.stringify(fence)).not.toContain('demo-actor');
    expect(JSON.stringify(fence)).not.toContain('2025-01-02');
    expect(mocks.fenceDelete).not.toHaveBeenCalled();

    ports.getAuthIdentity.mockResolvedValue(null);
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(ports.deleteAuthIfCurrent).toHaveBeenCalledOnce();
    expect(mocks.sweep).toHaveBeenCalledOnce();
  });

  it('si Auth confirma y falla la retirada, la cápsula sigue siendo recuperable sin el cliente', async () => {
    const ports = qa();
    mocks.fenceDelete.mockRejectedValueOnce(new Error('synthetic cleanup failure'));
    await expect(deleteAccountForRequest(request('demo-actor'), ports)).resolves.toEqual({
      deleted: true,
      authUserDeleted: true,
    });
    const id = paymentDeletionFenceHash('demo-actor');
    const fence = mocks.fences.get(id) as { retryAt: number };
    const worker = {
      ...ports,
      store: {
        ...ports.store,
        listDue: async () => [{ fence, cursor: { id, retryAt: fence.retryAt } }],
      },
      getUser: vi.fn(async () => {
        throw { code: 'auth/user-not-found' };
      }),
    };
    expect(await recoverSweptFences({ limit: 1, now: fence.retryAt }, worker)).toMatchObject({
      counts: { removed: 1 },
    });
    expect(worker.getUser).toHaveBeenCalledExactlyOnceWith('demo-actor');
    expect(mocks.fences.size).toBe(0);
  });
});
