import { describe, expect, it, vi } from 'vitest';
import * as scheduler from '../functions/src/account/paymentDeletionScheduler';
import { sweepPaymentDeletionFence } from '../functions/src/account/paymentDeletionRecovery';
import {
  createPaymentDeletionFenceStore,
  paymentDeletionFenceHash,
} from '../functions/src/project/paymentDeletionFence';

const now = 1_800_000_000_000;
const due = now + 60_000;
const uid = 'synthetic-bg019-scheduler';
const demoEnv = {
  GCLOUD_PROJECT: 'demo-bg019-payments',
  FIREBASE_CONFIG: '{"projectId":"demo-bg019-payments"}',
  FUNCTIONS_EMULATOR: 'true',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:58417',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:58413',
};
const fencePath = (id: string) => `paymentAccountDeletionFences/${id}`;
const checkpointPath = 'paymentAccountDeletionRecovery/checkpoint';
const leasePath = 'paymentAccountDeletionRecovery/lease';

function fixture() {
  let serverTime = due;
  const docs = new Map<string, Record<string, unknown>>();
  const revisions = new Map<string, number>();
  const revision = (path: string) => revisions.get(path) ?? 0;
  const write = (path: string, value: Record<string, unknown> | undefined) => {
    revisions.set(path, revision(path) + 1);
    if (value) docs.set(path, structuredClone(value));
    else docs.delete(path);
  };
  const snapshot = (path: string) => {
    const data = structuredClone(docs.get(path));
    const readTime = serverTime;
    return { exists: !!data, data: () => data, readTime: { toMillis: () => readTime } };
  };
  const doc = (path: string) => ({ path, get: async () => snapshot(path) });
  type Ref = ReturnType<typeof doc>;
  const beforeCommit = vi.fn<(paths: string[]) => Promise<void>>(async () => {});
  const afterCommit = vi.fn<(paths: string[]) => Promise<void>>(async () => {});
  const transaction = vi.fn(async (run: (tx: object) => Promise<unknown>) => {
    const reads = new Map<string, number>();
    const writes = new Map<string, Record<string, unknown> | undefined>();
    const set = (ref: Ref, value: Record<string, unknown>) => writes.set(ref.path, value);
    const result = await run({
      get: async (ref: Ref) => {
        reads.set(ref.path, revision(ref.path));
        return snapshot(ref.path);
      },
      create: set,
      set,
      update: (ref: Ref, patch: Record<string, unknown>) =>
        set(ref, { ...docs.get(ref.path), ...patch }),
      delete: (ref: Ref) => writes.set(ref.path, undefined),
    });
    const paths = [...writes.keys()];
    if (paths.length) {
      await beforeCommit(paths);
      // Model Firestore serializability at the boundary, not application-specific lease logic.
      if ([...reads].some(([path, observed]) => revision(path) !== observed))
        throw new Error('transaction aborted');
      for (const [path, value] of writes) write(path, value);
      await afterCommit(paths);
    }
    return result;
  });
  const listed = vi.fn();
  const collection = (name: string) => {
    let through = 0;
    let limit = 0;
    let after: { id: string; retryAt: number } | undefined;
    const compare = (a: { id: string; retryAt: number }, b: { id: string; retryAt: number }) =>
      a.retryAt - b.retryAt || Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));
    const query = {
      doc: (id: string) => doc(`${name}/${id}`),
      where: (_field: string, op: string, value: number) => {
        if (op === '<=') through = value;
        return query;
      },
      orderBy: () => query,
      startAfter: (retryAt: number, id: string) => {
        after = { retryAt, id };
        return query;
      },
      limit: (size: number) => {
        limit = size;
        return query;
      },
      get: async () => {
        listed(through, after);
        return {
          docs: Array.from(docs)
            .filter(([path]) => path.startsWith(`${name}/`))
            .map(([path, data]) => ({
              id: path.slice(name.length + 1),
              retryAt: Number(data.retryAt),
              data: () => structuredClone(data),
              get: (field: string) => data[field],
            }))
            .filter(
              (row) =>
                row.retryAt >= 0 && row.retryAt <= through && (!after || compare(row, after) > 0),
            )
            .sort(compare)
            .slice(0, limit),
        };
      },
    };
    return query;
  };
  const db = {
    doc,
    collection,
    runTransaction: transaction,
  } as unknown as FirebaseFirestore.Firestore;
  const ports = {
    env: { ...demoEnv },
    readKey: () => Buffer.alloc(32, 19),
    getUser: vi.fn<(uid: string) => Promise<unknown>>(async () => {
      throw { code: 'auth/user-not-found' };
    }),
  };
  const tick = (scheduledAt: number, overrides: Partial<typeof ports> = {}, options = {}) =>
    scheduler.runPaymentDeletionScheduler(
      { scheduledAt, limit: 1, ...options },
      { ...ports, ...overrides, scheduler: scheduler.createPaymentDeletionSchedulerStore(db) },
    );
  const sweep = (subject = uid, at = now) =>
    sweepPaymentDeletionFence(subject, async () => {}, {
      ...ports,
      now: () => at,
      store: createPaymentDeletionFenceStore(db),
    });
  return {
    tick,
    sweep,
    ports,
    docs,
    write,
    transaction,
    listed,
    beforeCommit,
    afterCommit,
    expire: () => {
      serverTime += 30_001;
    },
  };
}

describe('runner privado BG-019', () => {
  it('reanuda con un runner frío en DEMO con Pagos OFF y conserva el corte lógico', async () => {
    const f = fixture();
    const malformed = 'synthetic-cursor@example.invalid';
    f.write(fencePath(malformed), { blocked: true, retryAt: due - 1 });
    await f.sweep();
    await f.sweep('synthetic-future', now + 1);
    expect(await f.tick(due)).toMatchObject({ recovery: { skipped: 1 } });
    expect(f.docs.get(checkpointPath)).toMatchObject({ revision: 1 });
    f.write(fencePath(malformed), undefined);
    expect(await f.tick(due + 10)).toMatchObject({ leaseBlocked: 1 });
    f.expire();
    expect(await f.tick(due + 10, {}, { limit: 2 })).toMatchObject({ recovery: { removed: 1 } });
    expect(f.listed).toHaveBeenLastCalledWith(due, { id: malformed, retryAt: due - 1 });
    expect(f.ports.getUser).toHaveBeenCalledExactlyOnceWith(uid);
    expect(f.docs.has(fencePath(paymentDeletionFenceHash('synthetic-future')))).toBe(true);
  });

  it('no adquiere un turno antiguo aunque haya vencido y el checkpoint aún no exista', async () => {
    const f = fixture();
    expect(await f.tick(due, { readKey: () => Buffer.alloc(0) })).toMatchObject({
      recovery: { checkpointFailed: 1 },
    });
    f.expire();
    expect(await f.tick(due - 1)).toMatchObject({ leaseBlocked: 1 });
    expect(await f.tick(due)).toMatchObject({ leaseBlocked: 1 });
    expect(f.listed).not.toHaveBeenCalled();
    expect(f.docs.has(checkpointPath)).toBe(false);
    expect(await f.tick(due + 1)).toMatchObject({ recovery: { checkpointFailed: 0 } });
  });

  it.each(['checkpoint', 'retire', 'defer'] as const)(
    'el CAS %s ya preparado no puede confirmar después de tomar el turno un sucesor',
    async (operation) => {
      const f = fixture();
      const path =
        operation === 'checkpoint' ? checkpointPath : fencePath(paymentDeletionFenceHash(uid));
      if (operation !== 'checkpoint') await f.sweep();
      if (operation === 'defer') f.ports.getUser.mockResolvedValue({ uid });
      const initial = f.docs.get(path);
      let unblock!: () => void;
      let entered!: () => void;
      const ready = new Promise<void>((resolve) => {
        entered = resolve;
      });
      f.beforeCommit.mockImplementation(async (paths) => {
        if (!paths.includes(path)) return;
        await new Promise<void>((resolve) => {
          unblock = resolve;
          entered();
        });
      });
      const old = f.tick(due);
      await ready;
      f.expire();
      // Successor takes the turn but cannot scan. Only the lease document changes.
      expect(await f.tick(due + 1, { readKey: () => Buffer.alloc(0) })).toMatchObject({
        recovery: { checkpointFailed: 1 },
      });
      unblock();
      const rejected = await old;
      expect(rejected.recovery).toMatchObject(
        operation === 'checkpoint'
          ? { checkpointFailed: 1 }
          : { casFailed: 1, checkpointConflict: 1 },
      );
      expect(f.docs.get(path)).toEqual(initial);
      expect(f.docs.has(checkpointPath)).toBe(false);
    },
  );

  it('un CAS de adquisición ambiguo no se repite y deja el turno hasta que vence', async () => {
    const f = fixture();
    f.afterCommit.mockImplementationOnce(async () => {
      throw new Error('synthetic ambiguous reply');
    });
    expect(await f.tick(due)).toMatchObject({ leaseFailed: 1 });
    expect(f.transaction).toHaveBeenCalledOnce();
    expect(f.docs.has(leasePath)).toBe(true);
    expect(await f.tick(due + 1)).toMatchObject({ leaseBlocked: 1 });
    expect(f.listed).not.toHaveBeenCalled();
    f.expire();
    expect(await f.tick(due + 1)).toMatchObject({ recovery: { checkpointFailed: 0 } });
  });

  it('tras perder el acuse del checkpoint, el siguiente turno relee la posición aplicada', async () => {
    const f = fixture();
    const blocked = 'synthetic-blocked';
    f.write(fencePath(blocked), { blocked: true, retryAt: due - 1 });
    await f.sweep();
    const transactionsBefore = f.transaction.mock.calls.length;
    f.afterCommit.mockImplementation(async (paths) => {
      if (paths.includes(checkpointPath)) throw new Error('synthetic ambiguous reply');
    });
    expect(await f.tick(due)).toMatchObject({ recovery: { checkpointFailed: 1 } });
    expect(f.transaction).toHaveBeenCalledTimes(transactionsBefore + 2);
    f.afterCommit.mockReset();
    f.expire();
    expect(await f.tick(due + 1, {}, { limit: 2 })).toMatchObject({
      recovery: { examined: 1, removed: 1, checkpointFailed: 0 },
    });
    expect(f.listed).toHaveBeenLastCalledWith(due, { id: blocked, retryAt: due - 1 });
    expect(f.docs.get(fencePath(blocked))).toEqual({ blocked: true, retryAt: due - 1 });
  });

  it('un NOT_FOUND posterior al vencimiento no cambia la barrera aunque todavía no haya sucesor', async () => {
    const f = fixture();
    await f.sweep();
    const path = fencePath(paymentDeletionFenceHash(uid));
    const original = f.docs.get(path);
    f.ports.getUser.mockImplementationOnce(async () => {
      f.expire();
      throw { code: 'auth/user-not-found' };
    });
    expect(await f.tick(due)).toMatchObject({
      recovery: { casConflict: 1, checkpointConflict: 1 },
    });
    expect(f.docs.get(path)).toEqual(original);
    expect(f.docs.has(checkpointPath)).toBe(false);
  });

  it('ignora una confirmación de adquisición que llega tras el presupuesto de ejecución', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const f = fixture();
      let finishLate!: () => void;
      f.afterCommit.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishLate = resolve;
          }),
      );
      const pending = f.tick(due, {}, { budgetMs: 20 });
      await vi.advanceTimersByTimeAsync(20);
      expect(await pending).toEqual({ leaseBlocked: 0, leaseFailed: 1, leaseTimeouts: 1 });
      finishLate();
      await vi.advanceTimersByTimeAsync(1);
      expect(f.transaction).toHaveBeenCalledOnce();
      expect(f.listed).not.toHaveBeenCalled();
      expect(f.ports.getUser).not.toHaveBeenCalled();
      expect(f.docs.has(checkpointPath)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('no reemplaza un turno desconocido ni toca las barreras', async () => {
    const f = fixture();
    const unknown = { version: 2, expiresAt: 0 };
    f.write(leasePath, unknown);
    expect(await f.tick(due)).toMatchObject({ leaseFailed: 1 });
    expect(f.docs.get(leasePath)).toEqual(unknown);
    expect(f.listed).not.toHaveBeenCalled();
  });

  it('un tiempo lógico futuro no altera el turno de los ticks válidos', async () => {
    const f = fixture();
    expect(await f.tick(due + 1)).toMatchObject({ leaseFailed: 1 });
    expect(f.docs.has(leasePath)).toBe(false);
    expect(await f.tick(due)).toMatchObject({ leaseFailed: 0, recovery: { checkpointFailed: 0 } });
  });

  it('no consulta Firestore, Auth o la clave fuera del DEMO exacto', async () => {
    const f = fixture();
    const readKey = vi.fn(f.ports.readKey);
    await f.tick(due, {
      env: { ...demoEnv, FIREBASE_AUTH_EMULATOR_HOST: 'localhost:58413' },
      readKey,
    });
    expect(f.transaction).not.toHaveBeenCalled();
    expect(f.listed).not.toHaveBeenCalled();
    expect(f.ports.getUser).not.toHaveBeenCalled();
    expect(readKey).not.toHaveBeenCalled();
  });
});
