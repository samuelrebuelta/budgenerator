import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createSecretKey,
  randomBytes,
  randomUUID,
  type KeyObject,
} from 'node:crypto';
import { isPaymentDemoRuntime } from '../project/paymentContracts.js';
import {
  isPaymentDeletionCheckpoint,
  isPaymentDeletionTime,
  isPaymentDeletionFenceCursor,
  isPaymentDeletionFenceHash,
  isSweptPaymentDeletionFence,
  PAYMENT_DELETION_CHECKPOINT_VERSION,
  PAYMENT_DELETION_FENCE_VERSION,
  paymentDeletionFenceHash,
  readPaymentDeletionCapsule,
  type PaymentDeletionCheckpoint,
  type PaymentDeletionCheckpointStore,
  type PaymentDeletionFenceCursor,
  type PaymentDeletionFenceStore,
  type SweepingPaymentDeletionFence,
  type SweptPaymentDeletionFence,
} from '../project/paymentDeletionFence.js';

const firstCheckDelay = 60_000;
const retryDelay = 15 * 60_000;
const maxPageSize = 100;
const maxRpcTimeoutMs = 2_000;
const maxBudgetMs = 30_000;

/** Fixed eligibility cutoff plus the last examined row, if the scan has reached one. */
export type PaymentDeletionRecoveryContinuation = {
  through: number;
  after: PaymentDeletionFenceCursor | null;
};

type RecoveryPorts = {
  env: NodeJS.ProcessEnv;
  store: PaymentDeletionFenceStore;
  readKey(): Buffer | undefined;
};

type RecoveryCounts = {
  examined: number;
  removed: number;
  deferred: number;
  skipped: number;
  failed: number;
  invalidCapsule: number;
  authTransient: number;
  casConflict: number;
  casFailed: number;
  rpcTimeouts: number;
  budgetExhausted: boolean;
};

type RecoveryTick = {
  counts: RecoveryCounts;
  /** Private scan position, never included in the aggregate metrics. */
  continuation: PaymentDeletionRecoveryContinuation | null;
};

type RecoveryOptions = {
  limit: number;
  now: number;
  rpcTimeoutMs?: number;
  budgetMs?: number;
};

type ScanOptions = RecoveryOptions & {
  continuation?: PaymentDeletionRecoveryContinuation | null;
};

type ScanPorts = Omit<RecoveryPorts, 'store'> & {
  store: Pick<PaymentDeletionFenceStore, 'listDue' | 'defer' | 'retire'>;
  getUser(uid: string): Promise<unknown>;
};

function emptyRecoveryCounts(): RecoveryCounts {
  return {
    examined: 0,
    removed: 0,
    deferred: 0,
    skipped: 0,
    failed: 0,
    invalidCapsule: 0,
    authTransient: 0,
    casConflict: 0,
    casFailed: 0,
    rpcTimeouts: 0,
    budgetExhausted: false,
  };
}

function validRecoveryOptions({
  limit,
  now,
  rpcTimeoutMs = maxRpcTimeoutMs,
  budgetMs = maxBudgetMs,
}: RecoveryOptions) {
  return (
    Number.isSafeInteger(limit) &&
    limit >= 1 &&
    isPaymentDeletionTime(now) &&
    isPaymentDeletionTime(now + retryDelay) &&
    Number.isSafeInteger(rpcTimeoutMs) &&
    rpcTimeoutMs >= 1 &&
    Number.isSafeInteger(budgetMs) &&
    budgetMs >= 1
  );
}

type SweepResult =
  'disabled' | 'key-unavailable' | 'blocked' | 'sweep-failed' | 'state-unavailable' | 'swept';

type OpenIdentity = { uid: string; incarnation?: string };

export type PaymentAccountDeletionQa = RecoveryPorts & {
  enabled: true;
  now(): number;
  /** undefined means the document does not exist. Any unknown existing state must be returned. */
  readFence(hash: string): Promise<unknown>;
  getAuthIdentity(uid: string): Promise<{ uid: string; creationTime: string } | null>;
  /**
   * Requires the exact current swept generation and the same Auth incarnation, and must
   * exclude another attempt for that generation while an outcome is ambiguous. A plain
   * Admin getUser followed by deleteUser does not implement this contract.
   */
  deleteAuthIfCurrent(
    uid: string,
    incarnation: string,
    observed: SweptPaymentDeletionFence,
  ): Promise<'deleted' | 'retryable' | 'blocked'>;
};

function demoProject(env: NodeJS.ProcessEnv): string | undefined {
  return isPaymentDemoRuntime(env) ? env.GCLOUD_PROJECT : undefined;
}

function readKey(ports: Pick<RecoveryPorts, 'readKey'>): KeyObject | undefined {
  try {
    const bytes = ports.readKey();
    if (Buffer.isBuffer(bytes) && bytes.length === 32) return createSecretKey(bytes);
  } catch {
    // Missing or inaccessible keys must never weaken the barrier.
  }
}

function validUid(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

function capsuleContext(
  projectId: string,
  hash: string,
  { version, generation, startedAt, sweptAt }: Omit<SweptPaymentDeletionFence, 'capsule'>,
) {
  return Buffer.from(
    JSON.stringify([
      'bg019-account-deletion',
      projectId,
      hash,
      version,
      generation,
      startedAt,
      sweptAt,
    ]),
  );
}

function sealPayload(payload: string, key: KeyObject, context: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(context);
  const ciphertext = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  return [iv, ciphertext, cipher.getAuthTag()].map((part) => part.toString('base64url')).join('.');
}

function openPayload([iv, ciphertext, tag]: Buffer[], key: KeyObject, context: Buffer): unknown {
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(context);
  decipher.setAuthTag(tag);
  return JSON.parse(
    Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8'),
  );
}

function openIdentity(capsule: string, key: KeyObject, context: Buffer): OpenIdentity | undefined {
  const parts = readPaymentDeletionCapsule(capsule);
  if (!parts) return;
  try {
    const identity = openPayload(parts, key, context);
    if (validUid(identity)) return { uid: identity };
    if (
      Array.isArray(identity) &&
      identity.length === 2 &&
      validUid(identity[0]) &&
      typeof identity[1] === 'string' &&
      /^[a-f0-9]{64}$/.test(identity[1])
    )
      return { uid: identity[0], incarnation: identity[1] };
  } catch {
    // Tampered capsules and wrong keys are indistinguishable; neither permits lookup or removal.
  }
}

/** Claim before sweeping and attest only when the entire supplied sweep has resolved successfully. */
export async function sweepPaymentDeletionFence(
  uid: string,
  sweep: () => Promise<void>,
  ports: RecoveryPorts & { now(): number },
): Promise<SweepResult> {
  const projectId = demoProject(ports.env);
  if (!projectId) return 'disabled';
  const key = readKey(ports);
  if (!key) return 'key-unavailable';
  return (await attestSweep(uid, JSON.stringify(uid), sweep, ports, projectId, key)).status;
}

async function attestSweep(
  uid: string,
  payload: string,
  sweep: () => Promise<void>,
  ports: RecoveryPorts & { now(): number },
  projectId: string,
  key: KeyObject,
): Promise<
  { status: 'swept'; fence: SweptPaymentDeletionFence } | { status: Exclude<SweepResult, 'swept'> }
> {
  const startedAt = ports.now();
  if (!validUid(uid) || !isPaymentDeletionTime(startedAt) || Buffer.byteLength(payload) > 770)
    return { status: 'state-unavailable' };
  const hash = paymentDeletionFenceHash(uid);
  const claim: SweepingPaymentDeletionFence = {
    version: PAYMENT_DELETION_FENCE_VERSION,
    phase: 'sweeping',
    generation: randomUUID(),
    startedAt,
  };
  const claimed = await boundedRpc(() => ports.store.claim(hash, claim), maxRpcTimeoutMs);
  if (claimed.status !== 'ok') return { status: 'state-unavailable' };
  if (!claimed.value) return { status: 'blocked' };
  try {
    await sweep();
  } catch {
    return { status: 'sweep-failed' };
  }
  const sweptAt = ports.now();
  const retryAt = sweptAt + firstCheckDelay;
  if (!isPaymentDeletionTime(sweptAt) || sweptAt < startedAt || !isPaymentDeletionTime(retryAt))
    return { status: 'state-unavailable' };
  const swept = { ...claim, phase: 'swept' as const, sweptAt, retryAt };
  try {
    const capsule = sealPayload(payload, key, capsuleContext(projectId, hash, swept));
    const result = await boundedRpc(
      () => ports.store.attest(hash, claim, { sweptAt, retryAt, capsule }),
      maxRpcTimeoutMs,
    );
    if (result.status !== 'ok') return { status: 'state-unavailable' };
    if (!result.value) return { status: 'blocked' };
    return { status: 'swept', fence: { ...swept, capsule } };
  } catch {
    return { status: 'state-unavailable' };
  }
}

async function authIncarnation(
  uid: string,
  ports: PaymentAccountDeletionQa,
): Promise<string | undefined> {
  const auth = await boundedRpc(() => ports.getAuthIdentity(uid), maxRpcTimeoutMs);
  if (
    auth.status !== 'ok' ||
    auth.value?.uid !== uid ||
    typeof auth.value.creationTime !== 'string'
  )
    return;
  const createdAt = Date.parse(auth.value.creationTime);
  if (!isPaymentDeletionTime(createdAt)) return;
  return createHash('sha256')
    .update(JSON.stringify(['bg019-auth-incarnation', uid, createdAt]))
    .digest('hex');
}

/** QA composition only: no caller supplies a live conditional-Auth port. */
export async function runPaymentAccountDeletion(
  uid: string,
  sweep: () => Promise<void>,
  ports: PaymentAccountDeletionQa,
): Promise<boolean> {
  const projectId = demoProject(ports.env);
  if (ports.enabled !== true || !projectId || !validUid(uid)) return false;
  const key = readKey(ports);
  if (!key) return false;
  const hash = paymentDeletionFenceHash(uid);
  const read = await boundedRpc(() => ports.readFence(hash), maxRpcTimeoutMs);
  if (read.status !== 'ok') return false;

  let observed: SweptPaymentDeletionFence;
  let incarnation: string;
  if (read.value === undefined) {
    const before = await authIncarnation(uid, ports);
    if (!before) return false;
    const result = await attestSweep(
      uid,
      JSON.stringify([uid, before]),
      async () => {
        // A replay can start with an absent fence and reach its claim only after an
        // earlier attempt removed its fence. Don't start a second sweep in that case.
        if ((await authIncarnation(uid, ports)) !== before)
          throw new Error('Auth identity changed');
        await sweep();
        // A changed identity must not produce recovery evidence for this generation.
        if ((await authIncarnation(uid, ports)) !== before)
          throw new Error('Auth identity changed');
      },
      ports,
      projectId,
      key,
    );
    if (result.status !== 'swept' || (await authIncarnation(uid, ports)) !== before) return false;
    observed = result.fence;
    incarnation = before;
  } else {
    if (!isSweptPaymentDeletionFence(read.value)) return false;
    observed = read.value;
    const identity = openIdentity(observed.capsule, key, capsuleContext(projectId, hash, observed));
    if (
      identity?.uid !== uid ||
      !identity.incarnation ||
      (await authIncarnation(uid, ports)) !== identity.incarnation
    )
      return false;
    incarnation = identity.incarnation;
  }

  const deleted = await boundedRpc(
    () => ports.deleteAuthIfCurrent(uid, incarnation, observed),
    maxRpcTimeoutMs,
  );
  if (deleted.status !== 'ok' || deleted.value !== 'deleted') return false;
  // Auth is confirmed deleted. If cleanup is inconclusive, retain swept for recovery.
  await boundedRpc(() => ports.store.retire(hash, observed), maxRpcTimeoutMs);
  return true;
}

async function lookupAuth(uid: string, getUser: (uid: string) => Promise<unknown>) {
  try {
    await getUser(uid);
    return 'present';
  } catch (error) {
    // This port is specifically Admin Auth getUser, not an arbitrary absence predicate.
    return (error as { code?: unknown } | null)?.code === 'auth/user-not-found'
      ? 'absent'
      : 'transient';
  }
}

type RpcResult<T> = { status: 'ok'; value: T } | { status: 'failed' | 'timeout' };

export async function boundedRpc<T>(
  run: () => Promise<T>,
  timeoutMs: number,
): Promise<RpcResult<T>> {
  if (timeoutMs < 1) return { status: 'timeout' };
  const deadline = performance.now() + timeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<RpcResult<T>>((resolve) => {
      timer = setTimeout(() => resolve({ status: 'timeout' }), timeoutMs);
    });
    const operation = Promise.resolve().then(async (): Promise<RpcResult<T>> => {
      if (performance.now() >= deadline) return { status: 'timeout' };
      try {
        return { status: 'ok', value: await run() };
      } catch {
        return { status: 'failed' };
      }
    });
    const result = await Promise.race([operation, timeout]);
    return performance.now() >= deadline ? { status: 'timeout' } : result;
  } finally {
    clearTimeout(timer);
  }
}

/** The server-side caller must carry the continuation between ticks, including across cold starts. */
export async function recoverSweptFences(
  options: ScanOptions,
  ports: ScanPorts,
): Promise<RecoveryTick> {
  const projectId = demoProject(ports.env);
  if (!projectId || !validRecoveryOptions(options))
    return { counts: emptyRecoveryCounts(), continuation: null };
  return scanSweptFences(options, ports, projectId, readKey(ports));
}

function validContinuation(value: unknown): value is PaymentDeletionRecoveryContinuation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { through, after } = value as Record<string, unknown>;
  return (
    Object.keys(value).length === 2 &&
    isPaymentDeletionTime(through) &&
    (after === null || (isPaymentDeletionFenceCursor(after) && after.retryAt <= through))
  );
}

async function scanSweptFences(
  options: ScanOptions,
  ports: ScanPorts,
  projectId: string,
  key: KeyObject | undefined,
): Promise<RecoveryTick> {
  const counts = emptyRecoveryCounts();
  const tick: RecoveryTick = { counts, continuation: null };
  const failTick = () => {
    counts.failed++;
    return tick;
  };
  const {
    limit,
    now,
    continuation,
    rpcTimeoutMs = maxRpcTimeoutMs,
    budgetMs = maxBudgetMs,
  } = options;
  if (continuation) {
    if (!validContinuation(continuation) || continuation.through > now) return failTick();
    tick.continuation = continuation;
  }
  const deadline = performance.now() + Math.min(budgetMs, maxBudgetMs);
  const remaining = () => Math.floor(deadline - performance.now());
  const rpc = async <T>(run: () => Promise<T>) => {
    const result = await boundedRpc(run, Math.min(remaining(), rpcTimeoutMs, maxRpcTimeoutMs));
    if (result.status === 'timeout') counts.rpcTimeouts++;
    if (remaining() < 1) counts.budgetExhausted = true;
    return result;
  };
  const retryAt = now + retryDelay;
  if (!key) return failTick();
  const pageSize = Math.min(limit, maxPageSize);
  const through = continuation?.through ?? now;
  const result = await rpc(() =>
    ports.store.listDue({ limit: pageSize, now: through, after: continuation?.after ?? undefined }),
  );
  if (result.status !== 'ok') return failTick();
  const page = result.value.slice(0, pageSize);
  for (const { cursor, fence } of page) {
    if (remaining() < 1) {
      counts.budgetExhausted = true;
      break;
    }
    if (!isPaymentDeletionFenceCursor(cursor) || cursor.retryAt > through) {
      // The store guarantees a numeric range and Firestore document IDs even for malformed rows.
      return failTick();
    }
    tick.continuation = { through, after: { id: cursor.id, retryAt: cursor.retryAt } };
    counts.examined++;
    const hash = cursor.id;
    if (
      !isPaymentDeletionFenceHash(hash) ||
      !isSweptPaymentDeletionFence(fence) ||
      fence.retryAt !== cursor.retryAt ||
      fence.retryAt > now
    ) {
      counts.skipped++;
      continue;
    }
    const uid = openIdentity(fence.capsule, key, capsuleContext(projectId, hash, fence))?.uid;
    if (uid === undefined || paymentDeletionFenceHash(uid) !== hash) {
      counts.invalidCapsule++;
      continue;
    }
    const auth = await rpc(() => lookupAuth(uid, (uid) => ports.getUser(uid)));
    if (auth.status !== 'ok' || auth.value === 'transient') counts.authTransient++;
    if (auth.status !== 'ok' || counts.budgetExhausted) continue;

    const absent = auth.value === 'absent';
    const write = await rpc(() =>
      absent ? ports.store.retire(hash, fence) : ports.store.defer(hash, fence, retryAt),
    );
    if (write.status !== 'ok') {
      // The outcome can be ambiguous. No retry or alternate write on this observation.
      counts.failed++;
      counts.casFailed++;
    } else if (!write.value) {
      counts.skipped++;
      counts.casConflict++;
    } else if (absent) {
      counts.removed++;
    } else {
      counts.deferred++;
    }
  }
  if (counts.examined === page.length && page.length < pageSize) tick.continuation = null;
  return tick;
}

function checkpointContext(projectId: string, version: number, revision: number) {
  return Buffer.from(
    JSON.stringify(['bg019-account-deletion-checkpoint', projectId, version, revision]),
  );
}

function openCheckpoint(checkpoint: PaymentDeletionCheckpoint, key: KeyObject, projectId: string) {
  const { capsule, version, revision } = checkpoint;
  try {
    const encoded = capsule.split('.');
    const parts = encoded.map((part) => Buffer.from(part, 'base64url'));
    if (parts.some((part, i) => part.toString('base64url') !== encoded[i])) return;
    const payload = openPayload(parts, key, checkpointContext(projectId, version, revision));
    if (!Array.isArray(payload) || payload.length !== 2) return;
    const [lastTick, continuation] = payload as [unknown, unknown];
    if (
      !isPaymentDeletionTime(lastTick) ||
      (continuation !== null &&
        (!validContinuation(continuation) || continuation.through > lastTick))
    )
      return;
    return { lastTick, continuation };
  } catch {
    // Unknown or corrupted checkpoints require intervention, not an implicit reset.
  }
}

/** Private scheduler worker; `now` identifies the logical tick, not an RPC completion time. */
export async function runPaymentDeletionRecoveryTick(
  options: RecoveryOptions,
  ports: ScanPorts & { checkpoint: PaymentDeletionCheckpointStore },
): Promise<RecoveryCounts & { checkpointFailed: number; checkpointConflict: number }> {
  const counts = { ...emptyRecoveryCounts(), checkpointFailed: 0, checkpointConflict: 0 };
  const projectId = demoProject(ports.env);
  if (!projectId || !validRecoveryOptions(options)) return counts;

  const key = readKey(ports);
  const fail = () => {
    counts.checkpointFailed++;
    return counts;
  };
  if (!key) return fail();

  const budgetMs = Math.min(options.budgetMs ?? maxBudgetMs, maxBudgetMs);
  const timeoutMs = Math.min(options.rpcTimeoutMs ?? maxRpcTimeoutMs, maxRpcTimeoutMs);
  const deadline = performance.now() + budgetMs;
  const remaining = () => Math.floor(deadline - performance.now());
  const rpc = async <T>(run: () => Promise<T>) => {
    const result = await boundedRpc(run, Math.min(remaining(), timeoutMs));
    if (result.status === 'timeout') counts.rpcTimeouts++;
    if (remaining() < 1) counts.budgetExhausted = true;
    return result;
  };

  const read = await rpc(() => ports.checkpoint.read());
  if (read.status !== 'ok') return fail();
  const { now } = options;
  const observed = read.value;
  let continuation: PaymentDeletionRecoveryContinuation | null = { through: now, after: null };
  if (observed !== undefined) {
    if (!isPaymentDeletionCheckpoint(observed)) return fail();
    const checkpoint = openCheckpoint(observed, key, projectId);
    if (!checkpoint) return fail();
    if (checkpoint.lastTick >= now) {
      counts.checkpointConflict++;
      return counts;
    }
    continuation = checkpoint.continuation ?? continuation;
  }

  const revision = (observed?.revision ?? 0) + 1;
  if (!isPaymentDeletionTime(revision)) return fail();
  // Keep time to persist progress even when a fence RPC uses the remainder of the scan budget.
  const commitReserve = Math.min(timeoutMs, Math.ceil(budgetMs / 3));
  const scanBudget = remaining() - commitReserve;
  if (scanBudget >= 1) {
    const scan = await scanSweptFences(
      { ...options, budgetMs: scanBudget, continuation },
      ports,
      projectId,
      key,
    );
    Object.assign(counts, scan.counts);
    continuation = scan.continuation;
  } else {
    counts.budgetExhausted = true;
  }

  const version = PAYMENT_DELETION_CHECKPOINT_VERSION;
  let capsule: string;
  try {
    capsule = sealPayload(
      JSON.stringify([now, continuation]),
      key,
      checkpointContext(projectId, version, revision),
    );
  } catch {
    return fail();
  }
  const write = await rpc(() =>
    ports.checkpoint.compareAndSwap(observed, { version, revision, capsule }),
  );
  // Never replay an ambiguous write. The next invocation starts from a fresh read.
  if (write.status !== 'ok') return fail();
  if (!write.value) counts.checkpointConflict++;
  return counts;
}
