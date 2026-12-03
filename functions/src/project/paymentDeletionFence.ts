import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { FieldPath } from 'firebase-admin/firestore';
import { firestore } from '../core/firebase.js';

const collection = 'paymentAccountDeletionFences';
const checkpointPath = 'paymentAccountDeletionRecovery/checkpoint';
export const PAYMENT_DELETION_FENCE_VERSION = 1;
export const PAYMENT_DELETION_CHECKPOINT_VERSION = 1;

export type SweepingPaymentDeletionFence = {
  version: typeof PAYMENT_DELETION_FENCE_VERSION;
  phase: 'sweeping';
  generation: string;
  startedAt: number;
};

export type SweptPaymentDeletionFence = Omit<SweepingPaymentDeletionFence, 'phase'> & {
  phase: 'swept';
  sweptAt: number;
  retryAt: number;
  capsule: string;
};

type SweepEvidence = Pick<SweptPaymentDeletionFence, 'sweptAt' | 'retryAt' | 'capsule'>;

export type PaymentDeletionFenceCursor = { retryAt: number; id: string };

export type PaymentDeletionFenceStore = {
  /** Claim only an absent fence; every existing document remains a barrier. */
  claim(hash: string, fence: SweepingPaymentDeletionFence): Promise<boolean>;
  attest(
    hash: string,
    claim: SweepingPaymentDeletionFence,
    evidence: SweepEvidence,
  ): Promise<boolean>;
  defer(hash: string, observed: SweptPaymentDeletionFence, retryAt: number): Promise<boolean>;
  retire(hash: string, observed: SweptPaymentDeletionFence): Promise<boolean>;
  /** Ordered by (retryAt, document ID), strictly after the cursor even if that doc is gone. */
  listDue(options: {
    limit: number;
    now: number;
    after?: PaymentDeletionFenceCursor;
  }): Promise<{ cursor: PaymentDeletionFenceCursor; fence: unknown }[]>;
};

export type PaymentDeletionCheckpoint = {
  version: typeof PAYMENT_DELETION_CHECKPOINT_VERSION;
  revision: number;
  capsule: string;
};

export type PaymentDeletionCheckpointStore = {
  /** undefined means absent; unrecognized existing data must not be treated as absent. */
  read(): Promise<unknown>;
  compareAndSwap(
    observed: PaymentDeletionCheckpoint | undefined,
    next: PaymentDeletionCheckpoint,
  ): Promise<boolean>;
};

/** Additional precondition read in the very transaction that applies a scheduler mutation. */
export type PaymentDeletionWriteGuard = (tx: FirebaseFirestore.Transaction) => Promise<boolean>;

export function isPaymentDeletionCheckpoint(value: unknown): value is PaymentDeletionCheckpoint {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { version, revision, capsule } = value as Record<string, unknown>;
  return (
    Object.keys(value).length === 3 &&
    version === PAYMENT_DELETION_CHECKPOINT_VERSION &&
    isPaymentDeletionTime(revision) &&
    revision > 0 &&
    typeof capsule === 'string' &&
    // A Firestore ID can occupy 1500 bytes and JSON can expand control characters sixfold.
    capsule.length <= 12_200 &&
    /^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/.test(capsule)
  );
}

/** Fixed Admin-only path outside the account tree and the fence's query. */
export function createPaymentDeletionCheckpointStore(
  db: FirebaseFirestore.Firestore,
  guard?: PaymentDeletionWriteGuard,
): PaymentDeletionCheckpointStore {
  const ref = db.doc(checkpointPath);
  return {
    async read() {
      const snapshot = await ref.get();
      return snapshot.exists ? (snapshot.data() ?? null) : undefined;
    },
    async compareAndSwap(observed, next) {
      if (
        (observed !== undefined && !isPaymentDeletionCheckpoint(observed)) ||
        !isPaymentDeletionCheckpoint(next) ||
        next.revision !== (observed?.revision ?? 0) + 1
      )
        return false;
      return db.runTransaction(
        async (tx) => {
          if (guard && !(await guard(tx))) return false;
          const snapshot = await tx.get(ref);
          if (observed === undefined) {
            if (snapshot.exists) return false;
            tx.create(ref, next);
          } else {
            // Also reject unexpected modifications that didn't advance the revision.
            if (!snapshot.exists || !isDeepStrictEqual(snapshot.data(), observed)) return false;
            tx.set(ref, next);
          }
          return true;
        },
        { maxAttempts: 1 },
      );
    },
  };
}

export function paymentDeletionFenceHash(uid: string): string {
  return createHash('sha256').update(`bg019-account-deletion:${uid}`).digest('hex');
}

export function paymentDeletionFence(uid: string) {
  return firestore.collection(collection).doc(paymentDeletionFenceHash(uid));
}

export function isPaymentDeletionTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isPaymentDeletionFenceHash(value: string): boolean {
  return typeof value === 'string' && value.length === 64 && /^[a-f0-9]{64}$/.test(value);
}

export function isPaymentDeletionFenceCursor(value: unknown): value is PaymentDeletionFenceCursor {
  if (!value || typeof value !== 'object') return false;
  const { retryAt, id } = value as PaymentDeletionFenceCursor;
  // Fractional times and arbitrary document IDs must still be traversable, not writable.
  return (
    typeof retryAt === 'number' &&
    Number.isFinite(retryAt) &&
    retryAt >= 0 &&
    typeof id === 'string' &&
    id.length > 0 &&
    !id.includes('/') &&
    Buffer.byteLength(id) <= 1500
  );
}

function isGeneration(value: unknown): boolean {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
}

function isSweeping(value: SweepingPaymentDeletionFence): boolean {
  return (
    !!value &&
    Object.keys(value).length === 4 &&
    value.version === PAYMENT_DELETION_FENCE_VERSION &&
    value.phase === 'sweeping' &&
    isGeneration(value.generation) &&
    isPaymentDeletionTime(value.startedAt)
  );
}

export function readPaymentDeletionCapsule(value: string): Buffer[] | undefined {
  if (
    typeof value !== 'string' ||
    value.length > 1070 ||
    !/^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/.test(value)
  )
    return;
  const encoded = value.split('.');
  const parts = encoded.map((part) => Buffer.from(part, 'base64url'));
  // Even the shortest JSON string UID occupies three bytes before encryption.
  if (parts[1].length >= 3 && parts.every((part, i) => part.toString('base64url') === encoded[i]))
    return parts;
}

export function isSweptPaymentDeletionFence(value: unknown): value is SweptPaymentDeletionFence {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { version, phase, generation, startedAt, sweptAt, retryAt, capsule } = value as Record<
    string,
    unknown
  >;
  return (
    Object.keys(value).length === 7 &&
    version === PAYMENT_DELETION_FENCE_VERSION &&
    phase === 'swept' &&
    isGeneration(generation) &&
    isPaymentDeletionTime(startedAt) &&
    isPaymentDeletionTime(sweptAt) &&
    sweptAt >= startedAt &&
    isPaymentDeletionTime(retryAt) &&
    retryAt > sweptAt &&
    typeof capsule === 'string'
  );
}

export function createPaymentDeletionFenceStore(
  db: FirebaseFirestore.Firestore,
  recoveryGuard?: PaymentDeletionWriteGuard,
): PaymentDeletionFenceStore {
  const fences = db.collection(collection);
  const once = { maxAttempts: 1 };
  const exact = async (
    hash: string,
    observed: SweepingPaymentDeletionFence | SweptPaymentDeletionFence,
    write: (tx: FirebaseFirestore.Transaction, ref: FirebaseFirestore.DocumentReference) => void,
    guard?: PaymentDeletionWriteGuard,
  ) => {
    const ref = fences.doc(hash);
    return db.runTransaction(async (tx) => {
      if (guard && !(await guard(tx))) return false;
      if (!isDeepStrictEqual((await tx.get(ref)).data(), observed)) return false;
      write(tx, ref);
      return true;
    }, once);
  };
  const validSwept = (hash: string, observed: unknown): observed is SweptPaymentDeletionFence =>
    isPaymentDeletionFenceHash(hash) &&
    isSweptPaymentDeletionFence(observed) &&
    !!readPaymentDeletionCapsule(observed.capsule);
  return {
    async claim(hash, fence) {
      if (!isPaymentDeletionFenceHash(hash) || !isSweeping(fence)) return false;
      const ref = fences.doc(hash);
      return db.runTransaction(async (tx) => {
        if ((await tx.get(ref)).exists) return false;
        tx.create(ref, fence);
        return true;
      }, once);
    },
    async attest(hash, claim, evidence) {
      if (!isSweeping(claim) || !evidence || Object.keys(evidence).length !== 3) return false;
      const { sweptAt, retryAt, capsule } = evidence;
      const swept = { ...claim, phase: 'swept' as const, sweptAt, retryAt, capsule };
      if (!validSwept(hash, swept)) return false;
      return exact(hash, claim, (tx, ref) => tx.set(ref, swept));
    },
    async defer(hash, observed, retryAt) {
      if (
        !validSwept(hash, observed) ||
        !isPaymentDeletionTime(retryAt) ||
        retryAt <= observed.retryAt
      )
        return false;
      return exact(hash, observed, (tx, ref) => tx.update(ref, { retryAt }), recoveryGuard);
    },
    async retire(hash, observed) {
      if (!validSwept(hash, observed)) return false;
      return exact(hash, observed, (tx, ref) => tx.delete(ref), recoveryGuard);
    },
    async listDue({ limit, now, after }) {
      // Include malformed rows with in-range numbers so the cursor can pass them without writes.
      const ordered = fences
        .where('retryAt', '>=', 0)
        .where('retryAt', '<=', now)
        .orderBy('retryAt')
        .orderBy(FieldPath.documentId());
      const query = after ? ordered.startAfter(after.retryAt, after.id) : ordered;
      const page = await query.limit(limit).get();
      return page.docs.map((doc) => ({
        cursor: { retryAt: doc.get('retryAt'), id: doc.id },
        fence: doc.data(),
      }));
    },
  };
}
