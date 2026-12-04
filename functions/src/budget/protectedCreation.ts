import { createHmac, timingSafeEqual } from 'node:crypto';
import { hasBc3Items } from '../../../packages/domain/src/bc3/importPreview.js';
import type { BudgetRecord } from '../../../packages/domain/src/budget/record.js';
import {
  CONTENT_CHUNK_BYTES,
  MAX_CONTENT_CHUNKS,
  contentOf,
  encodeContent,
  type ConstructionDocument,
} from '../domain.js';
import { FREE_BUDGET_LIMIT } from '../../../packages/domain/src/lib/utils.js';
import {
  protectedCreationEnabled,
  type ProtectedCreationRuntime,
} from './protectedCreationRuntime.js';

type Fields = Record<string, unknown>;
type Phase = 'ready' | 'committed';
export type ProtectedCreationHead =
  Readonly<{ generation: null; phase: 'empty' }> | Readonly<{ generation: string; phase: Phase }>;

type Identity = Readonly<{ generation: string; id: string }>;
type Fingerprint = Readonly<{ version: 1; value: string }>;
type Receipt = Readonly<{ number: number; createdAt: string; fingerprint: Fingerprint }>;
type Slot = Identity &
  Readonly<{ from: ProtectedCreationHead; commandId: string }> &
  ({ phase: 'ready' } | { phase: 'committed'; receipt: Receipt });

export type ProtectedCreationRead =
  | readonly ['account' | 'deletion' | 'slot']
  | readonly ['root', id: string]
  | readonly ['chunk', id: string, index: number];

type Chunk = Readonly<{ index: number; revision: number; data: string }>;
type StagedWrite =
  | { at: readonly ['slot']; mode: 'replace'; value: Slot }
  | { at: readonly ['root', string]; mode: 'create'; value: Fields }
  | { at: readonly ['chunk', string, number]; mode: 'create'; value: Chunk }
  | {
      at: readonly ['account'];
      mode: 'patch';
      value: Readonly<{ totalBudgetsCreated: number; lastCreatedBudgetId: string }>;
    };

interface Transaction {
  /** Only a definitively absent record is undefined. Uncertain reads must reject. */
  read(address: ProtectedCreationRead): Promise<unknown>;
  /** Queue locally; never dispatch here. */
  stage(write: StagedWrite): void;
}

export interface ProtectedCreationPort {
  /**
   * Bind all reads and staged changes to this owner and one consistent transaction, even for
   * read-only work. Read before staging. Retry the whole callback on conflicts (including with
   * account deletion/quota), only if the previous attempt did not publish. For staged writes,
   * call `beforePublish` after any local wait, immediately before handing off for publication;
   * if it throws, propagate that error and discard the attempt. The gate cannot cancel a write
   * already handed off. Publish all writes or none, enforcing create-only and patch-only
   * semantics. Resolve only on ACK. A transport rejection is not proof that nothing committed.
   */
  transaction<T>(
    uid: string,
    run: (transaction: Transaction) => Promise<T>,
    beforePublish: () => void,
  ): Promise<T>;
}

/** Local, side-effect-free codec; never uses a network/cache or logs decoding errors. */
export interface ProtectedCreationCodec {
  /** Validate the exact unsaved budget envelope (no lead, links, or preassigned metadata). */
  decodeDraft(input: Readonly<{ uid: string; id: string; snapshot: string }>): ConstructionDocument;
  /** Canonical stored business fields/normalization, including the editable budget number. */
  root(
    input: Readonly<{
      id: string;
      number: number;
      document: ConstructionDocument;
      createdAt: string;
    }>,
  ): Fields;
  /** Canonical root + content reader, with full reference, measurement and finite-totals checks. */
  read(
    id: string,
    root: Readonly<Fields>,
    chunks: readonly unknown[],
  ): Promise<BudgetRecord | null>;
}

interface Options {
  port: ProtectedCreationPort;
  codec: ProtectedCreationCodec;
  runtime: ProtectedCreationRuntime;
  now(): number;
  /** Caller provides a separate HMAC v1 key. There is deliberately no built-in/default key. */
  keyV1: Uint8Array;
  /** Privileged, opaque and non-reusing across calls, even after a target has been deleted. */
  issueIdentity(): Identity;
}

type FailureKind =
  | 'disabled'
  | 'invalid'
  | 'unauthenticated'
  | 'forbidden'
  | 'deletion-pending'
  | 'account-unavailable'
  | 'stale'
  | 'inconsistent'
  | 'payload-conflict'
  | 'quota'
  | 'provisional';
type Located = { head: Extract<ProtectedCreationHead, { generation: string }>; id: string };
type Result =
  | { kind: FailureKind }
  | { kind: 'empty'; head: Extract<ProtectedCreationHead, { generation: null }> }
  | (Located & { kind: 'ready' | 'deleted' | 'inconsistent' })
  | (Located & { kind: 'replay' | 'committed'; record: BudgetRecord });
type Pending = Located & { kind: 'pending-readback' };
type Target = { root: unknown; chunks: unknown[] };

const empty = Object.freeze({ generation: null, phase: 'empty' } as const);
const gateClosed = Symbol('protected-creation-disabled');
const failure = <T extends FailureKind>(kind: T) => ({ kind });
const isMap = (value: unknown): value is Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, ...keys: string[]): value is Fields =>
  isMap(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const token = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
/** Private ID namespace shared with the proposed (not applied) Rules. */
export const PROTECTED_CREATION_ID_PREFIX = 'bg018_';
const reservedId = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.startsWith(PROTECTED_CREATION_ID_PREFIX) &&
  /^[a-f0-9]{32}$/u.test(value.slice(PROTECTED_CREATION_ID_PREFIX.length));
const counter = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
// In Unicode mode a matched surrogate code point is necessarily unpaired.
const wellFormed = (value: string) => !/[\uD800-\uDFFF]/u.test(value);

function wellFormedStrings(value: unknown): boolean {
  const pending = [value];
  const visited = new WeakSet<object>();
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string' && !wellFormed(item)) return false;
    if (item !== null && typeof item === 'object') {
      if (visited.has(item)) continue;
      visited.add(item);
      for (const [key, child] of Object.entries(item)) {
        if (!wellFormed(key)) return false;
        pending.push(child);
      }
    }
  }
  return true;
}

function validUid(uid: unknown): uid is string {
  return (
    typeof uid === 'string' &&
    uid.length > 0 &&
    uid.length <= 128 &&
    uid.trim() === uid &&
    wellFormed(uid) &&
    !uid.includes('/') &&
    ![...uid].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
    uid !== '.' &&
    uid !== '..' &&
    !/^__.*__$/u.test(uid)
  );
}

function authorize(auth: unknown, input: unknown) {
  if (!isMap(auth) || !validUid(auth.uid)) return failure('unauthenticated');
  if (!isMap(input) || !validUid(input.uid)) return failure('invalid');
  return auth.uid === input.uid ? null : failure('forbidden');
}

function validHead(value: unknown): value is ProtectedCreationHead {
  return (
    exact(value, 'generation', 'phase') &&
    (value.phase === 'empty'
      ? value.generation === null
      : (value.phase === 'ready' || value.phase === 'committed') && token(value.generation))
  );
}

function sameHead(left: ProtectedCreationHead, right: ProtectedCreationHead) {
  return left.phase === right.phase && left.generation === right.generation;
}

function located({ generation, phase, id }: Slot): Located {
  return { head: { generation, phase }, id };
}

function validReceipt(value: unknown): value is Receipt {
  return (
    exact(value, 'number', 'createdAt', 'fingerprint') &&
    counter(value.number) &&
    value.number > 0 &&
    typeof value.createdAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    exact(value.fingerprint, 'version', 'value') &&
    value.fingerprint.version === 1 &&
    typeof value.fingerprint.value === 'string' &&
    /^[a-f0-9]{64}$/u.test(value.fingerprint.value)
  );
}

function validSlot(value: unknown): value is Slot | undefined {
  if (value === undefined) return true;
  if (
    !isMap(value) ||
    !token(value.generation) ||
    !reservedId(value.id) ||
    !token(value.commandId) ||
    !validHead(value.from) ||
    value.from.generation === value.generation
  )
    return false;
  const keys = ['id', 'generation', 'phase', 'from', 'commandId'];
  return value.phase === 'ready'
    ? exact(value, ...keys)
    : value.phase === 'committed' &&
        exact(value, ...keys, 'receipt') &&
        validReceipt(value.receipt);
}

/** Account export shows persisted receipt metadata, not current budget existence. */
export function projectProtectedCreationReceipt(value: unknown) {
  if (!validSlot(value) || !value) return { phase: 'unknown' };
  const { phase, id: budgetId } = value;
  if (phase === 'ready') return { phase, budgetId };

  const { number, createdAt } = value.receipt;
  // The writer stores ISO UTC, not arbitrary strings accepted by Date.parse.
  if (new Date(createdAt).toISOString() !== createdAt) return { phase: 'unknown' };
  return { phase, budgetId, number, createdAt };
}

function premium(account: Fields, now: number) {
  // Match the ISO check and authoritative Rules millis check when Premium is time-limited.
  return (
    account.plan === 'premium' &&
    (account.premiumExpiresAt == null ||
      (typeof account.premiumExpiresAt === 'string' &&
        Date.parse(account.premiumExpiresAt) > now &&
        typeof account.premiumExpiresAtMillis === 'number' &&
        Number.isSafeInteger(account.premiumExpiresAtMillis) &&
        account.premiumExpiresAtMillis > now))
  );
}

async function readTarget(tx: Transaction, id: string): Promise<Target> {
  const [root, ...chunks] = await Promise.all([
    tx.read(['root', id]),
    ...Array.from({ length: MAX_CONTENT_CHUNKS }, (_, index) => tx.read(['chunk', id, index])),
  ]);
  return { root, chunks };
}

function absent({ root, chunks }: Target): boolean {
  return root === undefined && chunks.every((chunk) => chunk === undefined);
}

function validData(data: unknown): data is string {
  return (
    typeof data === 'string' &&
    data.length > 0 &&
    Buffer.byteLength(data, 'utf8') <= CONTENT_CHUNK_BYTES &&
    wellFormed(data)
  );
}

/** Internal decision logic only. Does not bind Admin, choose storage paths or register a callable. */
export function createProtectedBudgetCreation({
  port,
  codec,
  runtime,
  now,
  keyV1,
  issueIdentity,
}: Options) {
  if (keyV1.byteLength < 32) throw new Error('protected-creation-key-invalid');
  const key = Buffer.from(keyV1);

  function fingerprint(uid: string, slot: Slot, snapshot: string): Fingerprint {
    return {
      version: 1,
      value: createHmac('sha256', key)
        .update(JSON.stringify(['bg018/bc3-commit/v1', uid, slot.generation, slot.id]))
        .update('\0')
        .update(snapshot, 'utf8')
        .digest('hex'),
    };
  }

  function requireEnabled(operation: 'read' | 'write') {
    if (!protectedCreationEnabled(runtime, operation)) throw gateClosed;
  }

  function withLiveAccount<T>(
    uid: string,
    operation: 'read' | 'write',
    work: (tx: Transaction, account: Fields) => Promise<T>,
  ) {
    requireEnabled(operation);
    return port.transaction(
      uid,
      async (attempt) => {
        requireEnabled(operation); // A conflicting transaction may rerun this callback.
        const tx: Transaction = {
          async read(address) {
            requireEnabled('read');
            const value = await attempt.read(address);
            requireEnabled('read');
            return value;
          },
          stage(write) {
            requireEnabled('write');
            attempt.stage(write);
          },
        };
        const [account, fence] = await Promise.all([tx.read(['account']), tx.read(['deletion'])]);
        if (fence !== undefined) return failure('deletion-pending');
        if (!isMap(account) || account.uid !== uid) return failure('account-unavailable');
        const outcome = await work(tx, account);
        requireEnabled('read');
        return outcome;
      },
      () => requireEnabled('write'),
    );
  }

  async function safeTransaction<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (error) {
      if (error === gateClosed) return failure('disabled');
      // Do not surface raw transport/port errors. On a write this is still an ambiguous ACK.
      throw new Error('protected-creation-unavailable');
    }
  }

  async function canonical(
    id: string,
    root: Fields,
    chunks: readonly unknown[],
    texts: readonly string[],
  ) {
    try {
      if (!wellFormedStrings(root) || !wellFormedStrings(JSON.parse(texts.join('')))) return null;
      return await codec.read(id, root, chunks);
    } catch {
      return null;
    }
  }

  async function statusOf(tx: Transaction, slot: Slot | undefined): Promise<Result> {
    if (!slot) return { kind: 'empty', head: empty };
    const position = located(slot);
    const target = await readTarget(tx, slot.id);
    if (slot.phase === 'ready')
      return { ...position, kind: absent(target) ? 'ready' : 'inconsistent' };
    if (absent(target)) return { ...position, kind: 'deleted' };
    const inconsistent = { ...position, kind: 'inconsistent' } as const;
    const { root, chunks } = target;
    if (
      !isMap(root) ||
      root.number !== slot.receipt.number ||
      root.createdAt !== slot.receipt.createdAt ||
      !counter(root.chunkCount) ||
      root.chunkCount < 1 ||
      root.chunkCount > MAX_CONTENT_CHUNKS ||
      chunks.slice(root.chunkCount).some((chunk) => chunk !== undefined)
    )
      return inconsistent;
    const texts = chunks
      .slice(0, root.chunkCount)
      .map((chunk) => (isMap(chunk) ? chunk.data : undefined));
    if (!texts.every(validData)) return inconsistent;
    const record = await canonical(slot.id, root, chunks, texts);
    return record ? { ...position, kind: 'replay', record } : inconsistent;
  }

  async function afterAcknowledged(
    uid: string,
    pending: Result | Pending,
    operation: 'new' | 'commit',
  ): Promise<Result> {
    if (pending.kind !== 'pending-readback')
      return protectedCreationEnabled(runtime, 'read') ? pending : failure('disabled');
    try {
      const observed = await withLiveAccount(uid, 'read', async (tx) => {
        const slot = await tx.read(['slot']);
        if (!validSlot(slot)) return failure('inconsistent');
        if (!slot || slot.generation !== pending.head.generation) return failure('stale');
        if (slot.id !== pending.id || (operation === 'commit' && slot.phase !== 'committed'))
          return failure('inconsistent');
        return statusOf(tx, slot);
      });
      requireEnabled('read');
      return operation === 'commit' && observed.kind === 'replay'
        ? { ...observed, kind: 'committed' }
        : observed;
    } catch {
      // ACK alone does not confirm the stored record. Provisional contains neither IDs nor data.
      return failure('provisional');
    }
  }

  async function status(auth: unknown, input: unknown): Promise<Result> {
    if (!protectedCreationEnabled(runtime, 'read')) return failure('disabled');
    const denied = authorize(auth, input);
    if (denied) return denied;
    if (!exact(input, 'uid') || !validUid(input.uid)) return failure('invalid');
    const { uid } = input;
    const outcome = await safeTransaction(() =>
      withLiveAccount(uid, 'read', async (tx) => {
        const slot = await tx.read(['slot']);
        return validSlot(slot) ? statusOf(tx, slot) : failure('inconsistent');
      }),
    );
    return protectedCreationEnabled(runtime, 'read') ? outcome : failure('disabled');
  }

  async function newDraft(auth: unknown, input: unknown): Promise<Result> {
    if (!protectedCreationEnabled(runtime, 'write')) return failure('disabled');
    const denied = authorize(auth, input);
    if (denied) return denied;
    if (
      !exact(input, 'uid', 'expected', 'commandId') ||
      !validUid(input.uid) ||
      !validHead(input.expected) ||
      !token(input.commandId)
    )
      return failure('invalid');
    const { uid, commandId } = input;
    const expected = { ...input.expected };
    let identity: Identity | undefined;
    const pending = await safeTransaction(() =>
      withLiveAccount<Result | Pending>(uid, 'write', async (tx) => {
        const slot = await tx.read(['slot']);
        if (!validSlot(slot)) return failure('inconsistent');
        if (slot?.commandId === commandId)
          return sameHead(expected, slot.from) ? statusOf(tx, slot) : failure('stale');
        if (!sameHead(slot ? located(slot).head : empty, expected)) return failure('stale');
        if (slot && (await statusOf(tx, slot)).kind === 'inconsistent')
          return failure('inconsistent');
        requireEnabled('write');
        identity ??= issueIdentity();
        const { id, generation } = identity;
        if (
          !token(generation) ||
          !reservedId(id) ||
          slot?.generation === generation ||
          slot?.id === id ||
          !absent(await readTarget(tx, id))
        )
          return failure('inconsistent');
        const next = { id, generation, phase: 'ready', from: expected, commandId } as const;
        tx.stage({ at: ['slot'], mode: 'replace', value: next });
        return { ...located(next), kind: 'pending-readback' };
      }),
    );
    return afterAcknowledged(uid, pending, 'new');
  }

  async function commit(auth: unknown, input: unknown): Promise<Result> {
    if (!protectedCreationEnabled(runtime, 'write')) return failure('disabled');
    const denied = authorize(auth, input);
    if (denied) return denied;
    if (
      !exact(input, 'uid', 'generation', 'snapshot') ||
      !validUid(input.uid) ||
      !token(input.generation) ||
      typeof input.snapshot !== 'string' ||
      Buffer.byteLength(input.snapshot, 'utf8') > 16_000_000 ||
      !wellFormed(input.snapshot)
    )
      return failure('invalid');
    const { uid, generation, snapshot } = input;
    try {
      // Escaped lone surrogates in keys/values are not detectable from the envelope bytes alone.
      if (!wellFormedStrings(JSON.parse(snapshot))) return failure('invalid');
    } catch {
      return failure('invalid');
    }
    const pending = await safeTransaction(() =>
      withLiveAccount<Result | Pending>(uid, 'write', async (tx, account) => {
        const slot = await tx.read(['slot']);
        if (!validSlot(slot)) return failure('inconsistent');
        if (slot?.generation !== generation) return failure('stale');
        const hash = fingerprint(uid, slot, snapshot);
        if (slot.phase === 'committed') {
          if (
            !timingSafeEqual(
              Buffer.from(hash.value, 'hex'),
              Buffer.from(slot.receipt.fingerprint.value, 'hex'),
            )
          )
            return failure('payload-conflict');
          return statusOf(tx, slot);
        }

        const { id } = slot;
        if (!absent(await readTarget(tx, id))) return failure('inconsistent');
        requireEnabled('write');
        const { totalBudgetsCreated, accountData } = account;
        if (
          !counter(totalBudgetsCreated) ||
          totalBudgetsCreated === Number.MAX_SAFE_INTEGER ||
          !isMap(accountData) ||
          (accountData.plan !== 'free' && accountData.plan !== 'premium')
        )
          return failure('account-unavailable');
        const clock = now();
        const number = totalBudgetsCreated + 1;
        let root: Fields;
        let texts: readonly string[];
        let chunks: readonly Chunk[];
        let createdAt: string;
        try {
          const document = codec.decodeDraft({ uid, id, snapshot });
          if (document.kind !== 'budget' || !hasBc3Items(document)) return failure('invalid');
          texts = encodeContent(contentOf(document));
          if (!texts.length || texts.length > MAX_CONTENT_CHUNKS || !texts.every(validData))
            return failure('invalid');
          chunks = texts.map((data, index) => ({ index, revision: 1, data }));
          createdAt = new Date(clock).toISOString();
          root = {
            ...codec.root({ id, number, document, createdAt }),
            id,
            number,
            createdAt,
            updatedAt: createdAt,
            kind: 'budget',
            revision: 1,
            contentRevision: 1,
            chunkCount: chunks.length,
          };
        } catch {
          return failure('invalid');
        }
        // Validate precisely the staged representation, including finite derived totals.
        // Only a fresh consistent port read can subsequently confirm it.
        const validated = await canonical(id, root, chunks, texts);
        requireEnabled('write');
        if (!validated) return failure('invalid');
        if (!premium(accountData, clock) && totalBudgetsCreated >= FREE_BUDGET_LIMIT)
          return failure('quota');
        const next = {
          ...slot,
          phase: 'committed',
          receipt: { number, createdAt, fingerprint: hash },
        } as const;
        tx.stage({ at: ['root', id], mode: 'create', value: root });
        for (const chunk of chunks)
          tx.stage({ at: ['chunk', id, chunk.index], mode: 'create', value: chunk });
        tx.stage({
          at: ['account'],
          mode: 'patch',
          value: { totalBudgetsCreated: number, lastCreatedBudgetId: id },
        });
        tx.stage({ at: ['slot'], mode: 'replace', value: next });
        return { ...located(next), kind: 'pending-readback' };
      }),
    );
    return afterAcknowledged(uid, pending, 'commit');
  }

  return { status, newDraft, commit };
}
