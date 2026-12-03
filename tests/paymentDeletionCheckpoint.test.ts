import { describe, expect, it, vi } from 'vitest';
import * as recovery from '../functions/src/account/paymentDeletionRecovery';
import * as fences from '../functions/src/project/paymentDeletionFence';

const now = 1_800_000_000_000;
const through = now + 60_000;
const malformedId = 'synthetic-checkpoint@example.invalid';
const uid = 'synthetic-bg019-checkpoint';

function fixture() {
  let saved: unknown;
  const snapshot = () => {
    const data = structuredClone(saved);
    return { exists: data !== undefined, data: () => data };
  };
  const document = { get: vi.fn(async () => snapshot()) };
  const write = vi.fn((_: unknown, state: unknown) => {
    saved = structuredClone(state);
  });
  const transaction = { get: async () => snapshot(), create: write, set: write };
  const runTransaction = vi.fn(async (run: (tx: typeof transaction) => Promise<boolean>) =>
    run(transaction),
  );
  const db = { doc: () => document, runTransaction } as unknown as FirebaseFirestore.Firestore;
  const rows = new Map<string, unknown>();
  const store: fences.PaymentDeletionFenceStore = {
    async claim(id, fence) {
      if (rows.has(id)) return false;
      rows.set(id, fence);
      return true;
    },
    async attest(id, claim, evidence) {
      if (rows.get(id) !== claim) return false;
      rows.set(id, { ...claim, phase: 'swept', ...evidence });
      return true;
    },
    defer: vi.fn(async () => false),
    retire: vi.fn(async (id, observed) => rows.get(id) === observed && rows.delete(id)),
    listDue: vi.fn(async ({ limit, now, after }) => {
      const compare = (
        a: fences.PaymentDeletionFenceCursor,
        b: fences.PaymentDeletionFenceCursor,
      ) => a.retryAt - b.retryAt || Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));
      return [...rows]
        .map(([id, fence]) => ({
          cursor: { id, retryAt: (fence as { retryAt: number }).retryAt },
          fence,
        }))
        .filter(({ cursor }) => cursor.retryAt <= now && (!after || compare(cursor, after) > 0))
        .sort((a, b) => compare(a.cursor, b.cursor))
        .slice(0, limit);
    }),
  };
  const ports = {
    env: {
      GCLOUD_PROJECT: 'demo-bg019-payments',
      FIREBASE_CONFIG: '{"projectId":"demo-bg019-payments"}',
      FUNCTIONS_EMULATOR: 'true',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:58417',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:58413',
    },
    store,
    readKey: () => Buffer.alloc(32, 19),
    getUser: vi.fn(async () => {
      throw { code: 'auth/user-not-found' };
    }),
  };
  const sweep = (subject = uid, at = now) =>
    recovery.sweepPaymentDeletionFence(subject, async () => {}, { ...ports, now: () => at });
  const tick = (
    at = through,
    options: { limit?: number; budgetMs?: number; rpcTimeoutMs?: number } = {},
  ) =>
    recovery.runPaymentDeletionRecoveryTick(
      { limit: 1, now: at, ...options },
      { ...ports, checkpoint: fences.createPaymentDeletionCheckpointStore(db) },
    );
  return {
    tick,
    sweep,
    rows,
    ports,
    store,
    document,
    write,
    runTransaction,
    saved: () => saved as Record<string, unknown>,
    seed: (state: unknown) => {
      saved = state;
    },
  };
}

describe('checkpoint privado BG-019', () => {
  it('reanuda con un adaptador frío después de una página bloqueada y una fila ya ausente, sin ampliar el corte', async () => {
    const f = fixture();
    const blocked = { blocked: true, retryAt: through - 0.5 };
    f.rows.set(malformedId, blocked);
    const vanished = 'synthetic-z@example.invalid';
    f.rows.set(vanished, blocked);
    await f.sweep();
    await f.sweep('synthetic-future', now + 1);

    const first = await f.tick(through, { limit: 2 });
    expect(first).toMatchObject({ skipped: 2, checkpointFailed: 0 });
    expect(first).not.toHaveProperty('continuation');
    expect(JSON.stringify(f.saved())).not.toContain(vanished);
    expect(JSON.stringify(f.saved())).not.toContain(uid);
    expect(f.rows.get(malformedId)).toEqual(blocked);
    f.rows.delete(vanished);
    f.seed(JSON.parse(JSON.stringify(f.saved())));

    expect(await f.tick(through + 10, { limit: 2 })).toMatchObject({ examined: 1, removed: 1 });
    expect(f.store.listDue).toHaveBeenLastCalledWith({
      limit: 2,
      now: through,
      after: { id: vanished, retryAt: through - 0.5 },
    });
    expect(f.ports.getUser).toHaveBeenCalledExactlyOnceWith(uid);
    expect(await f.tick(through + 11, { limit: 3 })).toMatchObject({ skipped: 1, removed: 1 });
  });

  it('conserva el corte inicial incluso si falla el primer listado', async () => {
    const f = fixture();
    vi.mocked(f.store.listDue).mockRejectedValueOnce(new Error(malformedId));
    await f.sweep('synthetic-future', now + 1);
    expect(await f.tick()).toMatchObject({ failed: 1, checkpointFailed: 0 });
    expect(await f.tick(through + 10)).toMatchObject({ examined: 0 });
    expect(await f.tick(through + 11)).toMatchObject({ removed: 1 });
  });

  it('una escritura ambigua no se repite y el siguiente tick relee lo que sí se aplicó', async () => {
    const f = fixture();
    f.rows.set(malformedId, { blocked: true, retryAt: through - 1 });
    await f.sweep();
    const apply = f.runTransaction.getMockImplementation()!;
    f.runTransaction.mockImplementationOnce(async (run) => {
      await apply(run);
      throw new Error(malformedId);
    });
    expect(await f.tick()).toMatchObject({ skipped: 1, checkpointFailed: 1 });
    expect(f.runTransaction).toHaveBeenCalledOnce();
    expect(await f.tick(through + 1)).toMatchObject({ removed: 1 });
    expect(f.document.get).toHaveBeenCalledTimes(2);
    expect(f.runTransaction).toHaveBeenLastCalledWith(expect.any(Function), { maxAttempts: 1 });
  });

  it('un CAS de checkpoint vencido que llega tarde no pisa al siguiente tick', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const f = fixture();
      f.rows.set(malformedId, { blocked: true, retryAt: through });
      const apply = f.runTransaction.getMockImplementation()!;
      let finishLate!: () => void;
      f.runTransaction.mockImplementationOnce(async (run) => {
        await new Promise<void>((resolve) => {
          finishLate = resolve;
        });
        return apply(run);
      });
      const old = f.tick(through, { rpcTimeoutMs: 20 });
      await vi.advanceTimersByTimeAsync(20);
      expect(await old).toMatchObject({ checkpointFailed: 1, rpcTimeouts: 1 });
      expect(f.runTransaction).toHaveBeenCalledOnce();

      expect(await f.tick(through + 1, { limit: 2 })).toMatchObject({ checkpointConflict: 0 });
      const latest = f.saved();
      finishLate();
      await vi.advanceTimersByTimeAsync(1);
      expect(f.saved()).toEqual(latest);
      expect(f.write).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('guarda el avance si vence el presupuesto del escáner y no usa un NOT_FOUND tardío', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const f = fixture();
      await f.sweep();
      await f.sweep('synthetic-neighbor', now + 1);
      let rejectLate!: (error: unknown) => void;
      f.ports.getUser.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectLate = reject;
          }),
      );
      const pending = f.tick(through + 1, { limit: 2, budgetMs: 30, rpcTimeoutMs: 30 });
      await vi.advanceTimersByTimeAsync(20);
      expect(await pending).toMatchObject({
        examined: 1,
        budgetExhausted: true,
        checkpointFailed: 0,
        removed: 0,
      });
      rejectLate({ code: 'auth/user-not-found' });
      await vi.advanceTimersByTimeAsync(1);
      expect(f.store.retire).not.toHaveBeenCalled();
      expect(await f.tick(through + 2, { limit: 2 })).toMatchObject({ examined: 1, removed: 1 });
      expect(f.rows.has(fences.paymentDeletionFenceHash(uid))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['unknown-version', 'invalid-ciphertext', 'wrong-revision', 'fence-capsule'] as const)(
    'falla cerrado ante %s',
    async (fault) => {
      const f = fixture();
      await f.sweep();
      await f.tick(through - 1);
      const checkpoint = f.saved();
      const fence = f.rows.get(fences.paymentDeletionFenceHash(uid)) as { capsule: string };
      const corrupt = {
        'unknown-version': { version: 2 },
        'invalid-ciphertext': { capsule: malformedId },
        'wrong-revision': { revision: 3 },
        'fence-capsule': { capsule: fence.capsule },
      }[fault];
      const seeded = { ...checkpoint, ...corrupt };
      f.seed(seeded);
      expect(await f.tick()).toMatchObject({ checkpointFailed: 1, examined: 0 });
      expect(f.saved()).toEqual(seeded);
      expect(f.ports.getUser).not.toHaveBeenCalled();
      expect(f.store.listDue).toHaveBeenCalledOnce();
    },
  );

  it('un tick solapado no pisa el reset nuevo y otro tick antiguo no inicia un listado', async () => {
    const f = fixture();
    f.rows.set(malformedId, { blocked: true, retryAt: through });
    let unblock!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const list = vi.mocked(f.store.listDue);
    const liveList = list.getMockImplementation()!;
    list.mockImplementationOnce(async (options) => {
      const page = await liveList(options);
      await new Promise<void>((resolve) => {
        unblock = resolve;
        entered();
      });
      return page;
    });
    const old = f.tick();
    await ready;
    expect(await f.tick(through + 1, { limit: 2 })).toMatchObject({
      skipped: 1,
      checkpointConflict: 0,
    });
    const latest = f.saved();
    unblock();
    expect(await old).toMatchObject({ checkpointConflict: 1 });
    expect(await f.tick(through)).toMatchObject({ checkpointConflict: 1, examined: 0 });
    expect(f.saved()).toEqual(latest);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('no lee checkpoint ni lista barreras sin el runtime DEMO exacto o sin clave', async () => {
    const f = fixture();
    f.ports.env.FIRESTORE_EMULATOR_HOST = 'localhost:58417';
    expect(await f.tick()).toMatchObject({ examined: 0 });
    f.ports.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:58417';
    vi.spyOn(f.ports, 'readKey').mockImplementation(() => {
      throw new Error(malformedId);
    });
    expect(await f.tick()).toMatchObject({ checkpointFailed: 1 });
    expect(f.document.get).not.toHaveBeenCalled();
    expect(f.store.listDue).not.toHaveBeenCalled();
  });
});
