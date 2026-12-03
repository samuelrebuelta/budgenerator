import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isPaymentDemoRuntime } from '../project/paymentContracts.js';
import {
  createPaymentDeletionCheckpointStore,
  createPaymentDeletionFenceStore,
  isPaymentDeletionTime,
  type PaymentDeletionCheckpointStore,
  type PaymentDeletionFenceStore,
  type PaymentDeletionWriteGuard,
} from '../project/paymentDeletionFence.js';
import { boundedRpc, runPaymentDeletionRecoveryTick } from './paymentDeletionRecovery.js';

const leasePath = 'paymentAccountDeletionRecovery/lease';
const maxBudgetMs = 30_000;
const maxRpcTimeoutMs = 2_000;

type Lease = { version: 1; generation: string; tickAt: number; expiresAt: number };

type SchedulerTurn = {
  status: 'acquired';
  store: Pick<PaymentDeletionFenceStore, 'listDue' | 'defer' | 'retire'>;
  checkpoint: PaymentDeletionCheckpointStore;
};

export type PaymentDeletionSchedulerStore = {
  /**
   * A successor needs a newer logical tick and an expired lease. All writes through
   * the returned ports must compare the lease generation in the same transaction.
   */
  acquire(
    tickAt: number,
    leaseMs: number,
  ): Promise<SchedulerTurn | { status: 'blocked' | 'invalid' }>;
};

function isLease(value: unknown): value is Lease {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { version, generation, tickAt, expiresAt } = value as Record<string, unknown>;
  return (
    Object.keys(value).length === 4 &&
    version === 1 &&
    typeof generation === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(generation) &&
    isPaymentDeletionTime(tickAt) &&
    isPaymentDeletionTime(expiresAt)
  );
}

/** Admin-only adapter. No release RPC: a crash or ambiguous acquire recovers at a newer tick after expiry. */
export function createPaymentDeletionSchedulerStore(
  db: FirebaseFirestore.Firestore,
): PaymentDeletionSchedulerStore {
  const ref = db.doc(leasePath);
  const readTime = (snapshot: FirebaseFirestore.DocumentSnapshot) => snapshot.readTime.toMillis();
  return {
    async acquire(tickAt, leaseMs) {
      if (
        !isPaymentDeletionTime(tickAt) ||
        !isPaymentDeletionTime(leaseMs) ||
        leaseMs < 1 ||
        leaseMs > maxBudgetMs
      )
        return { status: 'invalid' };

      const generation = randomUUID();
      const acquired = await db.runTransaction(
        async (tx) => {
          const snapshot = await tx.get(ref);
          const now = readTime(snapshot);
          const expiresAt = now + leaseMs;
          if (!isPaymentDeletionTime(now) || !isPaymentDeletionTime(expiresAt)) return 'invalid';
          if (snapshot.exists) {
            const current: unknown = snapshot.data();
            if (!isLease(current)) return 'invalid';
            if (current.tickAt >= tickAt || current.expiresAt > now) return 'blocked';
          }
          if (tickAt > now) return 'invalid';
          const lease: Lease = { version: 1, generation, tickAt, expiresAt };
          if (snapshot.exists) tx.set(ref, lease);
          else tx.create(ref, lease);
          return lease;
        },
        { maxAttempts: 1 },
      );
      if (typeof acquired === 'string') return { status: acquired };

      const guard: PaymentDeletionWriteGuard = async (tx) => {
        const snapshot = await tx.get(ref);
        const now = readTime(snapshot);
        // Expiry only allows takeover. The transaction read prevents a late commit
        // from crossing a committed takeover, even if it checked before expiry.
        return (
          isPaymentDeletionTime(now) &&
          now < acquired.expiresAt &&
          isDeepStrictEqual(snapshot.data(), acquired)
        );
      };
      const { listDue, defer, retire } = createPaymentDeletionFenceStore(db, guard);
      return {
        status: 'acquired',
        store: { listDue, defer, retire },
        checkpoint: createPaymentDeletionCheckpointStore(db, guard),
      };
    },
  };
}

type SchedulerCounts = {
  leaseBlocked: number;
  leaseFailed: number;
  leaseTimeouts: number;
  recovery?: Awaited<ReturnType<typeof runPaymentDeletionRecoveryTick>>;
};

/** Private runner. `scheduledAt` must be the stable trigger time, not invocation or retry time. */
export async function runPaymentDeletionScheduler(
  {
    scheduledAt,
    limit,
    budgetMs = maxBudgetMs,
    rpcTimeoutMs = maxRpcTimeoutMs,
  }: {
    scheduledAt: number;
    limit: number;
    budgetMs?: number;
    rpcTimeoutMs?: number;
  },
  ports: {
    env: NodeJS.ProcessEnv;
    scheduler: PaymentDeletionSchedulerStore;
    readKey(): Buffer | undefined;
    getUser(uid: string): Promise<unknown>;
  },
): Promise<SchedulerCounts> {
  const counts: SchedulerCounts = { leaseBlocked: 0, leaseFailed: 0, leaseTimeouts: 0 };
  if (
    !isPaymentDemoRuntime(ports.env) ||
    !isPaymentDeletionTime(scheduledAt) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    !Number.isSafeInteger(budgetMs) ||
    budgetMs < 1 ||
    !Number.isSafeInteger(rpcTimeoutMs) ||
    rpcTimeoutMs < 1
  )
    return counts;

  const budget = Math.min(budgetMs, maxBudgetMs);
  const rpcLimit = Math.min(rpcTimeoutMs, maxRpcTimeoutMs);
  const deadline = performance.now() + budget;
  const acquired = await boundedRpc(
    () => ports.scheduler.acquire(scheduledAt, budget),
    Math.min(budget, rpcLimit),
  );
  if (acquired.status !== 'ok') {
    counts.leaseFailed++;
    if (acquired.status === 'timeout') counts.leaseTimeouts++;
    return counts;
  }
  if (acquired.value.status === 'blocked') counts.leaseBlocked++;
  if (acquired.value.status === 'invalid') counts.leaseFailed++;
  if (acquired.value.status !== 'acquired') return counts;

  const remaining = Math.floor(deadline - performance.now());
  if (remaining < 1) {
    counts.leaseTimeouts++;
    return counts;
  }
  counts.recovery = await runPaymentDeletionRecoveryTick(
    { now: scheduledAt, limit, budgetMs: remaining, rpcTimeoutMs: rpcLimit },
    {
      env: ports.env,
      store: acquired.value.store,
      checkpoint: acquired.value.checkpoint,
      readKey: () => ports.readKey(),
      getUser: (uid) => ports.getUser(uid),
    },
  );
  return counts;
}
