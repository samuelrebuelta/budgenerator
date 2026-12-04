import { createDecipheriv } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  recoverSweptFences,
  sweepPaymentDeletionFence,
} from '../functions/src/account/paymentDeletionRecovery';
import {
  createPaymentDeletionFenceStore,
  paymentDeletionFenceHash,
  type PaymentDeletionFenceCursor,
  type PaymentDeletionFenceStore,
  type SweepingPaymentDeletionFence,
  type SweptPaymentDeletionFence,
} from '../functions/src/project/paymentDeletionFence';

const uid = 'synthetic-bg019-identity';
const now = 1_800_000_000_000;
const demoEnv = {
  GCLOUD_PROJECT: 'demo-bg019-payments',
  FIREBASE_CONFIG: '{"projectId":"demo-bg019-payments"}',
  FUNCTIONS_EMULATOR: 'true',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:58417',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:58413',
};

function fixture() {
  const rows = new Map<string, unknown>();
  const matches = (hash: string, value: unknown) =>
    JSON.stringify(rows.get(hash)) === JSON.stringify(value);
  const compare = (a: PaymentDeletionFenceCursor, b: PaymentDeletionFenceCursor) =>
    a.retryAt - b.retryAt || Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));
  const store: PaymentDeletionFenceStore = {
    claim: vi.fn(async (hash, fence) => {
      if (rows.has(hash)) return false;
      rows.set(hash, structuredClone(fence));
      return true;
    }),
    attest: vi.fn(async (hash, expected, evidence) => {
      if (!matches(hash, expected)) return false;
      rows.set(hash, { ...expected, phase: 'swept', ...evidence });
      return true;
    }),
    defer: vi.fn(async (hash, expected, retryAt) => {
      if (!matches(hash, expected)) return false;
      rows.set(hash, { ...expected, retryAt });
      return true;
    }),
    retire: vi.fn(async (hash, expected) => matches(hash, expected) && rows.delete(hash)),
    listDue: vi.fn(async ({ limit, now, after }) =>
      [...rows]
        .map(([id, fence]) => ({
          cursor: { id, retryAt: (fence as SweptPaymentDeletionFence).retryAt },
          fence: structuredClone(fence),
        }))
        .filter(
          ({ cursor }) =>
            cursor.retryAt >= 0 && cursor.retryAt <= now && (!after || compare(cursor, after) > 0),
        )
        .sort((a, b) => compare(a.cursor, b.cursor))
        .slice(0, limit),
    ),
  };
  const ports = {
    env: demoEnv,
    store,
    readKey: () => Buffer.alloc(32, 19),
    now: () => now,
    getUser: vi.fn<(uid: string) => Promise<unknown>>(async () => {
      throw Object.assign(new Error('synthetic auth miss'), { code: 'auth/user-not-found' });
    }),
  };
  const hash = () => paymentDeletionFenceHash(uid);
  const current = () => rows.get(hash()) as SweptPaymentDeletionFence;
  const sweep = (sweepTree = async () => {}) => sweepPaymentDeletionFence(uid, sweepTree, ports);
  const recover = async (at = now + 60_000) =>
    (await recoverSweptFences({ limit: 10, now: at }, ports)).counts;
  return { rows, ports, hash, current, sweep, recover };
}

describe('barrera durable BG019', () => {
  it('solo acredita el barrido exitoso de la generación reclamada y no guarda el UID en claro', async () => {
    const f = fixture();
    const sweepTree = vi.fn(async () => {
      expect(f.current()).toMatchObject({ version: 1, phase: 'sweeping', startedAt: now });
      expect(f.current()).not.toHaveProperty('capsule');
      expect(await f.sweep()).toBe('blocked');
    });
    expect(await f.sweep(sweepTree)).toBe('swept');
    expect(sweepTree).toHaveBeenCalledOnce();
    expect(f.current()).toMatchObject({ version: 1, phase: 'swept', sweptAt: now });
    expect(JSON.stringify([...f.rows])).not.toContain(uid);
    expect(await f.sweep()).toBe('blocked');
  });

  it('retiene sweeping tras un barrido parcial y no adopta una barrera antigua', async () => {
    const f = fixture();
    expect(
      await f.sweep(async () => {
        throw new Error('partial sweep');
      }),
    ).toBe('sweep-failed');
    expect(f.current().phase).toBe('sweeping');
    expect(await f.sweep()).toBe('blocked');
    f.rows.set(f.hash(), { blocked: true });
    expect(await f.sweep()).toBe('blocked');
    expect(f.current()).toEqual({ blocked: true });
  });

  it('no acredita una generación reemplazada durante el barrido', async () => {
    const f = fixture();
    expect(
      await f.sweep(async () => {
        f.rows.set(f.hash(), {
          ...f.current(),
          generation: 'e0d8423d-1c70-4ac7-a2f0-0280cd639dc8',
        });
      }),
    ).toBe('blocked');
    expect(f.current().phase).toBe('sweeping');
  });

  it('un fallo al persistir la acreditación no vuelve recuperable la barrera', async () => {
    const f = fixture();
    vi.mocked(f.ports.store.attest).mockRejectedValueOnce(new Error(uid));
    expect(await f.sweep()).toBe('state-unavailable');
    expect(f.current().phase).toBe('sweeping');
    expect(await f.recover()).toMatchObject({ removed: 0 });
    expect(f.ports.getUser).not.toHaveBeenCalled();
  });

  it('no toca almacenamiento ni ejecuta barridos fuera del DEMO exacto o sin clave', async () => {
    const f = fixture();
    const sweepTree = vi.fn(async () => {});
    const off = { ...f.ports, env: { ...demoEnv, FIREBASE_AUTH_EMULATOR_HOST: 'localhost:58413' } };
    expect(await sweepPaymentDeletionFence(uid, sweepTree, off)).toBe('disabled');
    expect(await recoverSweptFences({ limit: 10, now }, off)).toMatchObject({
      counts: { examined: 0 },
    });
    expect(
      await sweepPaymentDeletionFence(uid, sweepTree, { ...f.ports, readKey: () => undefined }),
    ).toBe('key-unavailable');
    expect(sweepTree).not.toHaveBeenCalled();
    expect(f.ports.store.claim).not.toHaveBeenCalled();
    expect(f.ports.store.listDue).not.toHaveBeenCalled();
  });
});

it('el adaptador conserva la marca antigua y exige una observación exacta en la transacción', async () => {
  let data: unknown = { blocked: true };
  const ref = {};
  const doc = vi.fn(() => ref);
  const collection = vi.fn(() => ({ doc }));
  const transaction = {
    get: vi.fn(async () => ({ exists: data !== undefined, data: () => structuredClone(data) })),
    create: vi.fn((_, state: unknown) => {
      data = state;
    }),
    set: vi.fn((_, state: unknown) => {
      data = state;
    }),
    update: vi.fn((_, patch: { retryAt: number }) => {
      data = { ...(data as object), ...patch };
    }),
    delete: vi.fn(() => {
      data = undefined;
    }),
  };
  const runTransaction = vi.fn(async (run: (tx: typeof transaction) => Promise<boolean>) =>
    run(transaction),
  );
  const store = createPaymentDeletionFenceStore({
    collection,
    runTransaction,
  } as unknown as FirebaseFirestore.Firestore);
  const hash = 'a'.repeat(64);
  const claim = {
    version: 1,
    phase: 'sweeping',
    generation: 'e0d8423d-1c70-4ac7-a2f0-0280cd639dc8',
    startedAt: now,
  } as const;
  const evidence = {
    sweptAt: now,
    retryAt: now + 60_000,
    capsule: `${'A'.repeat(16)}.AAAA.${'A'.repeat(22)}`,
  } as const;
  const swept = { ...claim, phase: 'swept', ...evidence } as const;

  expect(store).not.toHaveProperty('compareAndSwap');
  expect(await store.claim(hash, claim)).toBe(false);
  expect(data).toEqual({ blocked: true });
  expect(await store.attest(hash, claim, evidence)).toBe(false);
  expect(await store.retire(hash, data as SweptPaymentDeletionFence)).toBe(false);
  data = undefined;
  expect(await store.claim(hash, { ...claim, startedAt: -1 })).toBe(false);
  expect(await store.claim(hash, claim)).toBe(true);
  expect(await store.retire(hash, claim as unknown as SweptPaymentDeletionFence)).toBe(false);
  const different = { ...claim, generation: 'c0d8423d-1c70-4ac7-a2f0-0280cd639dc8' };
  expect(await store.attest(hash, different, evidence)).toBe(false);
  const forged = { ...evidence, generation: different.generation };
  expect(await store.attest(hash, claim, forged)).toBe(false);
  expect(await store.attest(hash, claim, { ...evidence, capsule: 'malformed' })).toBe(false);
  expect(data).toEqual(claim);
  expect(await store.attest(hash, claim, evidence)).toBe(true);
  expect(await store.attest(hash, swept as unknown as SweepingPaymentDeletionFence, evidence)).toBe(
    false,
  );
  expect(await store.defer(hash, swept, swept.retryAt - 1)).toBe(false);
  expect(data).toEqual(swept);
  const later = { ...swept, retryAt: swept.retryAt + 1 };
  expect(await store.defer(hash, swept, later.retryAt)).toBe(true);
  expect(data).toEqual(later);
  expect(await store.retire(hash, swept)).toBe(false);
  expect(
    await store.retire(hash, { ...later, capsule: evidence.capsule.replace('.AAAA.', '.AAAB.') }),
  ).toBe(false);
  expect(await store.retire(hash, later)).toBe(true);
  expect(await store.retire(hash, later)).toBe(false);
  expect(data).toBeUndefined();
  expect(runTransaction).toHaveBeenLastCalledWith(expect.any(Function), { maxAttempts: 1 });
});

it('el adaptador pagina sobre tiempo e ID sin requerir el documento del cursor', async () => {
  const unknown = { phase: 'future', retryAt: now - 0.5 };
  const query = {
    where: vi.fn(() => query),
    orderBy: vi.fn<(field: unknown) => unknown>((): unknown => query),
    startAfter: vi.fn(() => query),
    limit: vi.fn(() => query),
    get: async () => ({
      docs: [{ id: 'legacy-id', get: () => unknown.retryAt, data: () => unknown }],
    }),
  };
  const store = createPaymentDeletionFenceStore({
    collection: () => query,
  } as unknown as FirebaseFirestore.Firestore);
  expect(
    await store.listDue({ limit: 1, now, after: { id: 'removed-id', retryAt: now - 1 } }),
  ).toEqual([{ cursor: { id: 'legacy-id', retryAt: now - 0.5 }, fence: unknown }]);
  expect(query.orderBy.mock.calls.map(([field]) => String(field))).toEqual(['retryAt', '__name__']);
  expect(query.startAfter).toHaveBeenCalledExactlyOnceWith(now - 1, 'removed-id');
  expect(query.limit).toHaveBeenCalledExactlyOnceWith(1);
});

describe('recuperación BG019 solo con lectura de Auth', () => {
  it('un worker frío continúa después de la primera página desconocida', async () => {
    const f = fixture();
    const stale = { blocked: true, retryAt: now - 0.5 };
    f.rows.set('legacy-id', stale);
    await f.sweep();
    const options = { limit: 1, now: now + 60_000 };
    const first = await recoverSweptFences(options, f.ports);
    expect(first).toMatchObject({
      counts: { removed: 0 },
      continuation: { after: { id: 'legacy-id' } },
    });
    const continuation = JSON.parse(JSON.stringify(first.continuation));
    expect(await recoverSweptFences({ ...options, continuation }, { ...f.ports })).toMatchObject({
      counts: { removed: 1 },
    });
    expect(f.rows).toEqual(new Map([['legacy-id', stale]]));
  });

  it('un CAS permanentemente fallido no tapa una fila sana con el mismo retryAt', async () => {
    const f = fixture();
    await f.sweep();
    await sweepPaymentDeletionFence('synthetic-neighbor', async () => {}, f.ports);
    const retire = vi.mocked(f.ports.store.retire);
    const original = retire.getMockImplementation()!;
    const blocked = paymentDeletionFenceHash('synthetic-neighbor');
    retire.mockImplementation(async (id, observed) => {
      if (id === blocked) throw new Error('permanent');
      return original(id, observed);
    });
    const options = { limit: 1, now: now + 60_000 };
    const first = await recoverSweptFences(options, f.ports);
    expect(first).toMatchObject({
      counts: { casFailed: 1 },
      continuation: { after: { id: blocked } },
    });
    const continuation = JSON.parse(JSON.stringify(first.continuation));
    expect(await recoverSweptFences({ ...options, continuation }, { ...f.ports })).toMatchObject({
      counts: { removed: 1 },
    });
    expect(f.rows.has(blocked)).toBe(true);
  });

  it('un getUser bloqueado vence, deja pasar la siguiente fila e ignora un NOT_FOUND tardío', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const f = fixture();
      await f.sweep();
      await sweepPaymentDeletionFence('synthetic-neighbor', async () => {}, {
        ...f.ports,
        now: () => now + 1,
      });
      let rejectLate!: (error: unknown) => void;
      f.ports.getUser.mockImplementation((subject) =>
        subject === uid
          ? new Promise((_, reject) => {
              rejectLate = reject;
            })
          : Promise.reject({ code: 'auth/user-not-found' }),
      );
      const tick = recoverSweptFences(
        { limit: 2, now: now + 60_001, rpcTimeoutMs: 20, budgetMs: 100 },
        f.ports,
      );
      await vi.advanceTimersByTimeAsync(25);
      expect(f.rows.size).toBe(1);
      expect(await tick).toMatchObject({
        counts: { removed: 1, authTransient: 1, rpcTimeouts: 1 },
      });
      rejectLate({ code: 'auth/user-not-found' });
      await vi.advanceTimersByTimeAsync(1);
      expect(f.rows.has(f.hash())).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('agota el presupuesto en un CAS ambiguo sin repetirlo y prosigue desde esa observación', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const f = fixture();
      await f.sweep();
      await sweepPaymentDeletionFence('synthetic-neighbor', async () => {}, {
        ...f.ports,
        now: () => now + 1,
      });
      let finishLate!: (applied: boolean) => void;
      const retire = vi.mocked(f.ports.store.retire);
      retire.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishLate = resolve;
          }),
      );
      const options = { limit: 2, now: now + 60_001, rpcTimeoutMs: 100, budgetMs: 20 };
      const pending = recoverSweptFences(options, f.ports);
      await vi.advanceTimersByTimeAsync(20);
      const tick = await pending;
      expect(tick).toMatchObject({
        counts: { examined: 1, removed: 0, casFailed: 1, rpcTimeouts: 1, budgetExhausted: true },
        continuation: { after: { id: f.hash() } },
      });
      expect(retire).toHaveBeenCalledOnce();
      expect(f.ports.store.defer).not.toHaveBeenCalled();
      finishLate(false);
      expect(
        await recoverSweptFences({ ...options, continuation: tick.continuation }, { ...f.ports }),
      ).toMatchObject({ counts: { examined: 1, removed: 1 } });
      expect(f.rows.has(f.hash())).toBe(true);
      expect(retire.mock.calls.map(([id]) => id)).toEqual([
        f.hash(),
        paymentDeletionFenceHash('synthetic-neighbor'),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('un timeout de listado conserva la continuación anterior y no toca Auth ni la barrera', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const f = fixture();
      vi.mocked(f.ports.store.listDue).mockImplementationOnce(() => new Promise(() => {}));
      const continuation = { through: now, after: { id: 'legacy-id', retryAt: now - 1 } };
      const pending = recoverSweptFences(
        { limit: 1, now, continuation, rpcTimeoutMs: 10 },
        f.ports,
      );
      await vi.advanceTimersByTimeAsync(10);
      expect(await pending).toMatchObject({
        counts: { examined: 0, failed: 1, rpcTimeouts: 1 },
        continuation,
      });
      expect(f.ports.getUser).not.toHaveBeenCalled();
      expect(f.ports.store.retire).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('autentica el proyecto DEMO en el contexto de la cápsula', async () => {
    const f = fixture();
    await f.sweep();
    const { capsule, generation } = f.current();
    const [iv, ciphertext, tag] = capsule.split('.').map((part) => Buffer.from(part, 'base64url'));
    const openFor = (project: string) => {
      const decipher = createDecipheriv('aes-256-gcm', f.ports.readKey(), iv);
      decipher.setAuthTag(tag);
      decipher.setAAD(
        Buffer.from(
          JSON.stringify(['bg019-account-deletion', project, f.hash(), 1, generation, now, now]),
        ),
      );
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    };
    expect(openFor('demo-bg019-payments')).toBe(JSON.stringify(uid));
    expect(() => openFor('demo-other')).toThrow();
  });

  it('resuelve el residual sin sesión con Auth ausente, respeta la espera y permite replay', async () => {
    const f = fixture();
    await f.sweep();
    expect(await f.recover(now)).toMatchObject({ examined: 0 });
    expect(f.ports.getUser).not.toHaveBeenCalled();
    expect(await f.recover()).toMatchObject({ examined: 1, removed: 1 });
    expect(f.ports.getUser).toHaveBeenCalledExactlyOnceWith(uid);
    expect(f.rows.has(f.hash())).toBe(false);
    expect(await f.recover()).toMatchObject({ examined: 0, removed: 0 });
  });

  it.each(['present', 'transient'] as const)(
    'no retira si Auth devuelve %s y difiere el reintento',
    async (auth) => {
      const f = fixture();
      await f.sweep();
      if (auth === 'present') f.ports.getUser.mockResolvedValueOnce({ uid });
      else f.ports.getUser.mockRejectedValueOnce({ code: 'auth/internal-error', message: uid });
      expect(await f.recover()).toMatchObject({ removed: 0, deferred: 1 });
      expect(f.current().phase).toBe('swept');
      expect(await f.recover()).toMatchObject({ examined: 0 });
      expect(await f.recover(now + 3_600_000)).toMatchObject({ removed: 1 });
    },
  );

  it.each([
    'phase',
    'version',
    'ciphertext',
    'hash',
    'generation',
    'key',
    'wrong-key',
    'extra',
  ] as const)('no abre ni retira una barrera con %s no válido', async (fault) => {
    const f = fixture();
    await f.sweep();
    const original = f.current();
    const [iv, ciphertext, tag] = original.capsule.split('.');
    const flipped = `${ciphertext[0] === 'A' ? 'B' : 'A'}${ciphertext.slice(1)}`;
    const replacement = {
      phase: { phase: 'sweeping' },
      version: { version: 2 },
      ciphertext: { capsule: `${iv}.${flipped}.${tag}` },
      hash: {},
      generation: { generation: 'e0d8423d-1c70-4ac7-a2f0-0280cd639dc8' },
      key: {},
      'wrong-key': {},
      extra: { extra: 'unexpected' },
    }[fault];
    if (fault === 'hash') f.rows.delete(f.hash());
    f.rows.set(fault === 'hash' ? 'a'.repeat(64) : f.hash(), { ...original, ...replacement });
    const ports = fault === 'key' ? { ...f.ports, readKey: () => undefined } : f.ports;
    if (fault === 'wrong-key') ports.readKey = () => Buffer.alloc(32, 91);
    const invalidCapsule = ['ciphertext', 'hash', 'generation', 'wrong-key'].includes(fault)
      ? 1
      : 0;
    expect(await recoverSweptFences({ limit: 10, now: now + 60_000 }, ports)).toMatchObject({
      counts: { removed: 0, invalidCapsule },
    });
    expect(f.ports.getUser).not.toHaveBeenCalled();
    expect(f.ports.store.defer).not.toHaveBeenCalled();
    expect(f.rows.size).toBe(1);
  });

  it('no usa el mero vencimiento para acreditar una marca antigua o desconocida', async () => {
    const f = fixture();
    f.rows.set(f.hash(), { blocked: true, retryAt: now - 1 });
    expect(await f.recover()).toMatchObject({ skipped: 1, removed: 0 });
    expect(f.current()).toEqual({ blocked: true, retryAt: now - 1 });
    expect(f.ports.getUser).not.toHaveBeenCalled();
    expect(f.ports.store.defer).not.toHaveBeenCalled();
    expect(f.ports.store.retire).not.toHaveBeenCalled();
  });

  it('dos workers solo retiran una vez la observación exacta', async () => {
    const f = fixture();
    await f.sweep();
    const results = await Promise.all([f.recover(), f.recover()]);
    expect(results.map(({ removed }) => removed).sort()).toEqual([0, 1]);
    expect(f.rows.has(f.hash())).toBe(false);
  });

  it('una consulta de Auth tardía no retira una generación sucesora', async () => {
    const f = fixture();
    await f.sweep();
    f.ports.getUser.mockImplementationOnce(async () => {
      expect(await f.recover()).toMatchObject({ removed: 1 });
      expect(await f.sweep()).toBe('swept');
      throw { code: 'auth/user-not-found' };
    });
    expect(await f.recover()).toMatchObject({ removed: 0 });
    expect(f.rows.has(f.hash())).toBe(true);
  });

  it('un CAS fallido no filtra el error y otro tick puede retirar la marca', async () => {
    const f = fixture();
    await f.sweep();
    await sweepPaymentDeletionFence('synthetic-neighbor', async () => {}, {
      ...f.ports,
      now: () => now + 1,
    });
    vi.mocked(f.ports.store.retire).mockRejectedValueOnce(new Error(uid));
    expect(await f.recover(now + 60_001)).toMatchObject({ removed: 1, failed: 1, casFailed: 1 });
    expect(f.rows.has(f.hash())).toBe(true);
    expect(f.rows.size).toBe(1);
    expect(await f.recover()).toMatchObject({ removed: 1 });
  });

  it('un lote nunca realiza más consultas que el límite', async () => {
    const f = fixture();
    await f.sweep();
    await sweepPaymentDeletionFence('synthetic-neighbor', async () => {}, f.ports);
    const page = await f.ports.store.listDue({ limit: 2, now: now + 60_000 });
    vi.mocked(f.ports.store.listDue).mockResolvedValueOnce(page);
    expect(await recoverSweptFences({ limit: 1, now: now + 60_000 }, f.ports)).toMatchObject({
      counts: { examined: 1, removed: 1 },
    });
    expect(f.ports.getUser).toHaveBeenCalledOnce();
    expect(f.rows.size).toBe(1);
  });
});
