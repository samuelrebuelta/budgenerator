import type { BudgetRecord } from '@bg/domain/budget/record';
import { documentTotals, type ConstructionDocument } from '@bg/domain/construction-document';
import { runGuarded, unguardedMutation, type MutationGuard } from './firestorePort.js';
import type { FunctionsPort } from './functionsPort.js';

type EmptyHead = Readonly<{ phase: 'empty'; generation: null }>;
type LocatedHead<Phase extends 'ready' | 'committed'> = Readonly<{
  phase: Phase;
  generation: string;
}>;
export type ProtectedBudgetCreationHead = EmptyHead | LocatedHead<'ready' | 'committed'>;

type Located<Phase extends 'ready' | 'committed'> = Readonly<{
  head: LocatedHead<Phase>;
  id: string;
}>;
type ExistingOperation = 'status' | 'newDraft' | 'commit';
type Operation = ExistingOperation | 'retryNew';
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
/** `offline` means the local adapter did not dispatch; never accepted from the wire. */
type ClientFailureKind = 'session-changed' | 'unavailable' | 'invalid-response' | 'offline';

export type ProtectedBudgetCreationResult =
  | Readonly<{ kind: FailureKind | ClientFailureKind }>
  | Readonly<{ kind: 'empty'; head: EmptyHead }>
  | (Readonly<{ kind: 'ready' }> & Located<'ready'>)
  | (Readonly<{ kind: 'deleted' }> & Located<'committed'>)
  | (Readonly<{ kind: 'inconsistent' }> & Located<'ready' | 'committed'>)
  | (Readonly<{ kind: 'replay' | 'committed'; record: BudgetRecord }> & Located<'committed'>);

type NewContrastObservation = Extract<
  ProtectedBudgetCreationResult,
  { kind: 'ready' | 'replay' | 'committed' | 'deleted' }
>;

/** Local-only outcome: a decoded contrast that did not stay in one writable epoch. */
export type ProtectedBudgetNewRecoveryResult =
  | ProtectedBudgetCreationResult
  | Readonly<{ kind: 'read-only'; observation: NewContrastObservation }>;

export type ProtectedBudgetCreationScope = Readonly<{ uid: string; revision: number }>;

export const PROTECTED_BUDGET_NEW_NAMESPACE = 'budget:bc3';

/** Durable request data for contrast only; this is never an editor observation or write authority. */
export type ProtectedBudgetNewAttempt = Readonly<{
  version: 1;
  namespace: typeof PROTECTED_BUDGET_NEW_NAMESPACE;
  uid: string;
  commandId: string;
  expected: ProtectedBudgetCreationHead;
}>;

export interface ProtectedBudgetCreationBinding {
  /** This port owns transport authentication; `uid` in a request is only a scope assertion. */
  readonly functions: FunctionsPort;
  readonly names: Readonly<
    Record<ExistingOperation, string> & {
      /** Optional read-only contrast, never an alias of New. No such binding is provided here. */
      retryNew?: string;
    }
  >;
  /** Shared strict budget schema: reject unknown/missing nested fields and return a detached document. */
  readonly decodeDocument: (value: unknown) => ConstructionDocument | null;
}

interface Options {
  binding?: ProtectedBudgetCreationBinding;
  readAccess: () => Readonly<{ read: boolean; write: boolean }>;
  /** Must change revision on invalidation, including transitions not observed by this adapter. */
  readScope: () => ProtectedBudgetCreationScope | null | undefined;
  guardMutation?: MutationGuard;
  /** A reconnect changes the revision; a queued gesture may not start in the next connection. */
  readConnection?: () => Readonly<{ online: boolean; revision: number }>;
}

type Fields = Record<string, unknown>;
const isMap = (value: unknown): value is Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: unknown, ...keys: string[]): value is Fields =>
  isMap(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const token = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
const reservedId = (value: unknown): value is string =>
  typeof value === 'string' && /^bg018_[a-f0-9]{32}$/u.test(value);
const positiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const timestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));
const invalidResponse = Object.freeze({ kind: 'invalid-response' } as const);

function validHead(value: unknown): value is ProtectedBudgetCreationHead {
  return (
    exact(value, 'phase', 'generation') &&
    (value.phase === 'empty'
      ? value.generation === null
      : (value.phase === 'ready' || value.phase === 'committed') && token(value.generation))
  );
}

function recoverableAttempt(value: unknown, uid: string): ProtectedBudgetNewAttempt | null {
  if (
    !exact(value, 'version', 'namespace', 'uid', 'expected', 'commandId') ||
    value.version !== 1 ||
    value.namespace !== PROTECTED_BUDGET_NEW_NAMESPACE ||
    value.uid !== uid ||
    !validHead(value.expected) ||
    !token(value.commandId)
  )
    return null;
  return {
    version: 1,
    namespace: PROTECTED_BUDGET_NEW_NAMESPACE,
    uid,
    expected: { ...value.expected },
    commandId: value.commandId,
  };
}

type DecodeDocument = ProtectedBudgetCreationBinding['decodeDocument'];

function decodeRecord(
  value: unknown,
  id: string,
  decodeDocument?: DecodeDocument,
): BudgetRecord | null {
  if (!isMap(value) || typeof decodeDocument !== 'function') return null;
  const keys = ['id', 'revision', 'number', 'createdAt', 'updatedAt', 'document'];
  const optional: Pick<BudgetRecord, 'acceptedAt' | 'projectId' | 'sourceLeadId'> = {};
  for (const key of ['acceptedAt', 'projectId', 'sourceLeadId'] as const) {
    if (!Object.hasOwn(value, key)) continue;
    const field = value[key];
    if (typeof field !== 'string' || !field || (key === 'acceptedAt' && !timestamp(field)))
      return null;
    keys.push(key);
    optional[key] = field;
  }
  const { revision, number, createdAt, updatedAt } = value;
  if (
    !exact(value, ...keys) ||
    value.id !== id ||
    !positiveInt(revision) ||
    !positiveInt(number) ||
    !timestamp(createdAt) ||
    !timestamp(updatedAt)
  )
    return null;
  try {
    const document = decodeDocument(value.document);
    if (!document || document.kind !== 'budget') return null;
    const totals = documentTotals(document);
    if (
      !totals.valid ||
      ![totals.raw, totals.subtotal, totals.iva, totals.total, totals.cost].every(Number.isFinite)
    )
      return null;
    return { id, revision, number, createdAt, updatedAt, ...optional, document };
  } catch {
    return null;
  }
}

function isFailure(kind: unknown, operation: Operation): kind is FailureKind {
  switch (kind) {
    case 'disabled':
    case 'invalid':
    case 'unauthenticated':
    case 'forbidden':
    case 'deletion-pending':
    case 'account-unavailable':
    case 'inconsistent':
      return true;
    case 'stale':
    case 'provisional':
      return operation !== 'status';
    case 'payload-conflict':
    case 'quota':
      return operation === 'commit';
    default:
      return false;
  }
}

type Request =
  | { operation: 'status' }
  | { operation: 'retryNew'; attempt: ProtectedBudgetNewAttempt }
  | {
      operation: 'newDraft';
      expected: ProtectedBudgetCreationHead;
      previousId?: string;
      commandId: string;
    }
  | ({ operation: 'commit'; snapshot: string } & Located<'ready'>);

function decode(
  data: unknown,
  request: Request,
  decodeDocument?: DecodeDocument,
): ProtectedBudgetCreationResult {
  if (!isMap(data)) return invalidResponse;
  const { kind, head, id, record } = data;
  const { operation } = request;
  if (exact(data, 'kind') && isFailure(kind, operation)) return { kind };
  if (!validHead(head)) return invalidResponse;
  if (head.phase === 'empty') {
    return operation === 'status' && kind === 'empty' && exact(data, 'kind', 'head')
      ? { kind, head: { ...head } }
      : invalidResponse;
  }
  if (!reservedId(id)) return invalidResponse;
  if (
    operation === 'newDraft' &&
    (head.generation === request.expected.generation || id === request.previousId)
  )
    return invalidResponse;
  if (operation === 'retryNew' && head.generation === request.attempt.expected.generation)
    return invalidResponse;
  if (
    operation === 'commit' &&
    (head.phase !== 'committed' || head.generation !== request.head.generation || id !== request.id)
  )
    return invalidResponse;
  if (exact(data, 'kind', 'head', 'id')) {
    if (kind === 'inconsistent') return { kind, head: { ...head }, id };
    if (kind === 'ready' && head.phase === 'ready')
      return { kind, head: { ...head, phase: 'ready' }, id };
    if (kind === 'deleted' && head.phase === 'committed')
      return { kind, head: { ...head, phase: 'committed' }, id };
  }
  if (
    (kind === 'replay' || (kind === 'committed' && operation === 'commit')) &&
    head.phase === 'committed' &&
    exact(data, 'kind', 'head', 'id', 'record')
  ) {
    const canonical = decodeRecord(record, id, decodeDocument);
    if (canonical) return { kind, head: { ...head, phase: 'committed' }, id, record: canonical };
  }
  return invalidResponse;
}

/** No retries or fallback writes. Reconcile ambiguous outcomes explicitly via `status`. */
export function createProtectedBudgetCreationRepository({
  binding,
  readAccess,
  readScope,
  guardMutation = unguardedMutation,
  readConnection,
}: Options) {
  // The object identity is an instance-local session epoch, not caller-controlled metadata.
  let session: ProtectedBudgetCreationScope | null = null;
  const observations = new WeakMap<ProtectedBudgetCreationResult, ProtectedBudgetCreationScope>();
  let writeEpoch = 0;

  function currentSession() {
    const active = readScope();
    if (!active) session = null;
    else if (!session || active.uid !== session.uid || active.revision !== session.revision)
      session = { uid: active.uid, revision: active.revision };
    return session;
  }

  function currentAccess() {
    const access = readAccess();
    if (access.write !== true) writeEpoch++;
    return access;
  }

  function blocked(captured: ProtectedBudgetCreationScope, write: boolean) {
    if (!binding) return { kind: 'disabled' } as const;
    const active = currentSession();
    const access = currentAccess();
    if (access.read !== true || (write && access.write !== true))
      return { kind: 'disabled' } as const;
    return active !== captured ? ({ kind: 'session-changed' } as const) : null;
  }

  type Prepare = (captured: ProtectedBudgetCreationScope) => Request | null;

  function invoke(
    scope: ProtectedBudgetCreationScope,
    operation: 'retryNew',
    prepare: Prepare,
  ): Promise<ProtectedBudgetNewRecoveryResult>;
  function invoke(
    scope: ProtectedBudgetCreationScope,
    operation: ExistingOperation,
    prepare: Prepare,
  ): Promise<ProtectedBudgetCreationResult>;
  async function invoke(
    scope: ProtectedBudgetCreationScope,
    operation: Operation,
    prepare: Prepare,
  ): Promise<ProtectedBudgetNewRecoveryResult> {
    if (!binding) return { kind: 'disabled' };
    const captured = currentSession();
    const write = operation === 'newDraft' || operation === 'commit';
    const access = currentAccess();
    const contrastEpoch = access.write === true ? writeEpoch : null;
    if (access.read !== true || (write && access.write !== true)) return { kind: 'disabled' };
    if (
      !captured ||
      typeof scope.uid !== 'string' ||
      !scope.uid ||
      !Number.isSafeInteger(scope.revision) ||
      scope.revision < 0 ||
      captured.uid !== scope.uid ||
      captured.revision !== scope.revision
    )
      return { kind: 'session-changed' };
    const connection = readConnection?.();
    const canDispatch = () => {
      const current = readConnection?.();
      return (
        !current ||
        (connection?.online === true && current.online && current.revision === connection.revision)
      );
    };
    if (!canDispatch()) return { kind: 'offline' };
    const { functions, decodeDocument, names } = binding;
    const name = names[operation];
    if (write && typeof decodeDocument !== 'function') return { kind: 'disabled' };
    if (
      operation === 'retryNew' &&
      (typeof name !== 'string' ||
        !name ||
        name !== name.trim() ||
        [names.status, names.newDraft, names.commit].some(
          (other) => typeof other === 'string' && other.trim() === name,
        ))
    )
      return { kind: 'unavailable' };
    if (!functions || typeof name !== 'string' || !name.trim()) return { kind: 'disabled' };
    const request = prepare(captured);
    if (!request) return { kind: 'invalid' };
    const { uid } = captured;
    const payload =
      request.operation === 'status'
        ? { uid }
        : request.operation === 'retryNew'
          ? request.attempt
          : request.operation === 'newDraft'
            ? { uid, expected: request.expected, commandId: request.commandId }
            : { uid, generation: request.head.generation, snapshot: request.snapshot };

    let dispatched = false;
    const offlineBeforeDispatch = Symbol();
    let response: ProtectedBudgetCreationResult | undefined;
    try {
      const dispatch = async (): Promise<ProtectedBudgetCreationResult> => {
        const denied = blocked(captured, write);
        if (denied) return denied;
        // A guard must not turn an ambiguous ACK into a second dispatch.
        if (dispatched) return { kind: 'unavailable' };
        // Do not let a networking guard register an undispatched operation as a success.
        if (!canDispatch()) throw offlineBeforeDispatch;
        const call = functions.httpsCallable(name);
        const changed = blocked(captured, write);
        if (changed) return changed;
        if (!canDispatch()) throw offlineBeforeDispatch;
        dispatched = true;
        const received = await call(payload);
        const closed = blocked(captured, false);
        if (closed) return closed;
        response = decode(received?.data, request, decodeDocument);
        return response;
      };
      const result = await (write ? runGuarded(guardMutation, dispatch) : dispatch());
      // Closing writes does not prevent reconciliation of a response already dispatched.
      const closed = blocked(captured, write && !dispatched);
      if (closed) return closed;
      if (result.kind === 'offline' && dispatched) return { kind: 'unavailable' };
      if (result === response && 'head' in result) {
        Object.freeze(result.head);
        Object.freeze(result);
        if (operation === 'retryNew' && contrastEpoch !== writeEpoch) {
          // Tell consumers that readback succeeded without granting adoption or mutation authority.
          if (result.kind === 'ready' || result.kind === 'deleted' || 'record' in result)
            return Object.freeze({ kind: 'read-only', observation: result });
        } else {
          observations.set(result, captured);
        }
      }
      return result;
    } catch (error) {
      // The SDK/guard may include request details. A transport failure is never absence.
      return (
        blocked(captured, write && !dispatched) ?? {
          kind:
            !dispatched && (error === offlineBeforeDispatch || !canDispatch())
              ? 'offline'
              : 'unavailable',
        }
      );
    }
  }

  return {
    status: (scope: ProtectedBudgetCreationScope) =>
      invoke(scope, 'status', () => ({ operation: 'status' })),
    /**
     * Read-only recovery. The server must match this UID's current slot to the exact command and
     * predecessor in a consistent read, or return stale; never reserve, advance or expose another slot.
     */
    retryNew: (scope: ProtectedBudgetCreationScope, attempt: ProtectedBudgetNewAttempt) =>
      invoke(scope, 'retryNew', (captured) => {
        const request = recoverableAttempt(attempt, captured.uid);
        return request ? { operation: 'retryNew', attempt: request } : null;
      }),
    /** Explicit New, using the latest observation from this scope as its CAS predecessor. */
    newDraft: (
      scope: ProtectedBudgetCreationScope,
      observed: ProtectedBudgetCreationResult,
      commandId: string,
    ) =>
      invoke(scope, 'newDraft', (captured) => {
        if (observations.get(observed) !== captured || !token(commandId) || !('head' in observed))
          return null;
        const { kind, head } = observed;
        if (!validHead(head)) return null;
        if (kind === 'empty' && head.phase === 'empty')
          return { operation: 'newDraft', expected: { ...head }, commandId };
        if (
          'id' in observed &&
          reservedId(observed.id) &&
          ((kind === 'ready' && head.phase === 'ready') ||
            ((kind === 'replay' || kind === 'committed' || kind === 'deleted') &&
              head.phase === 'committed'))
        )
          return {
            operation: 'newDraft',
            expected: { ...head },
            previousId: observed.id,
            commandId,
          };
        return null;
      }),
    /** Only a ready observation authorizes dispatch; ambiguous ACKs must go back to status. */
    commit: (
      scope: ProtectedBudgetCreationScope,
      observed: ProtectedBudgetCreationResult,
      snapshot: string,
    ) =>
      invoke(scope, 'commit', (captured) =>
        observations.get(observed) === captured &&
        observed.kind === 'ready' &&
        'head' in observed &&
        validHead(observed.head) &&
        observed.head.phase === 'ready' &&
        reservedId(observed.id) &&
        typeof snapshot === 'string' &&
        snapshot.length > 0
          ? {
              operation: 'commit',
              head: { ...observed.head, phase: 'ready' },
              id: observed.id,
              snapshot,
            }
          : null,
      ),
  };
}
