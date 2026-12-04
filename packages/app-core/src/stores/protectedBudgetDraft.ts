import type { BudgetRecord } from '@bg/domain/budget/record';
import { hasBc3Items } from '@bg/domain/bc3/importPreview';
import { contentOf, ContentTooLargeError } from '@bg/domain/construction-document';
import type {
  ProtectedBudgetCreationResult,
  ProtectedBudgetCreationScope,
  ProtectedBudgetNewAttempt,
  ProtectedBudgetNewRecoveryResult,
} from '@bg/firebase-api/protectedBudgetCreation';
import { budgetCreationRecord } from './budgetCreationJournal.js';

export const PROTECTED_BUDGET_DRAFT_KEY = 'budget:bc3';

type Remote = ProtectedBudgetCreationResult;
type Scope = ProtectedBudgetCreationScope;
type Ready = Extract<Remote, { kind: 'ready' }>;
type Receipt = Extract<Remote, { record: BudgetRecord }>;
type Deleted = Extract<Remote, { kind: 'deleted' }>;
type Predecessor = Ready | Receipt | Deleted | Extract<Remote, { kind: 'empty' }>;
type LocalScope = Readonly<{ uid: string; draftKey: typeof PROTECTED_BUDGET_DRAFT_KEY }>;
type Identity = Readonly<{ id: string; generation: string }>;
type Edit = Readonly<{ snapshot: string; editRevision: number }>;
/** Monotonic until reconciliation: another dispatcher has claimed these exact bytes. */
type SentEdit = Edit & Readonly<{ adopted?: true }>;
type Copy = Identity & Edit & Readonly<{ sent?: SentEdit }>;
type NewCommand = Readonly<{ attempt: ProtectedBudgetNewAttempt; snapshot: string }>;
type ParkedNew = NewCommand & Identity;

/** Structural dependency only: no SDK, binding, names or repository construction in app-core. */
export interface ProtectedBudgetDraftPort {
  status(scope: Scope): Promise<Remote>;
  /** `invalid` must definitively reject this dispatch before publication; ambiguity is not invalid. */
  newDraft(scope: Scope, observed: Predecessor, commandId: string): Promise<Remote>;
  /** Read-only contrast for a prior command; must never issue New. */
  retryNew(
    scope: Scope,
    attempt: ProtectedBudgetNewAttempt,
  ): Promise<ProtectedBudgetNewRecoveryResult>;
  /** `invalid` must definitively reject this dispatch before publication; ambiguity is not invalid. */
  commit(scope: Scope, observed: Ready, snapshot: string): Promise<Remote>;
}

export interface ProtectedBudgetLocalState {
  readonly pendingNew?: NewCommand;
  readonly copies: readonly Copy[];
  /** Resolved reservations with local bytes that no commit receipt attributes to this editor. */
  readonly parkedNew?: readonly ParkedNew[];
}

export interface ProtectedBudgetDraftStorage {
  /** Definitive read; corrupt or uncertain storage must throw, not report an empty state. */
  read(scope: LocalScope): ProtectedBudgetLocalState;
  /** Atomic and durable; true only after commit. Undefined leaves the state untouched. */
  update(
    scope: LocalScope,
    change: (state: ProtectedBudgetLocalState) => ProtectedBudgetLocalState | undefined,
  ): boolean;
}

interface Options {
  scope: Scope;
  /** Captures this editor lifetime, Auth/session revision, reset and focus/destination. */
  isCurrent(): boolean;
  readAccess(): Readonly<{ read: boolean; write: boolean }>;
  repository: ProtectedBudgetDraftPort;
  storage: ProtectedBudgetDraftStorage;
  /** Fresh, non-reusing ID for one explicit New, never called during recovery. */
  commandId(): string;
  canCreateBudget(): boolean;
  /** Remote operations only. A copy already activated can still be edited while offline. */
  canDispatch?(): boolean;
}

type Report =
  | { kind: Exclude<Remote['kind'], 'ready' | 'committed' | 'replay'> }
  | { kind: 'busy' | 'load-required' | 'new-pending' | 'ready-unowned' | 'storage' | 'too-large' }
  | ({ kind: 'ready'; snapshot: string; hasPendingSave: boolean } & Identity)
  | { kind: 'saved'; id: string; open(publish: (record: BudgetRecord) => void): boolean };

const identity = ({ id, head }: Ready | Receipt | Deleted): Identity => ({
  id,
  generation: head.generation,
});
const same = (left: Identity, right: Identity) =>
  left.id === right.id && left.generation === right.generation;
const copyFor = (state: ProtectedBudgetLocalState, at: Identity) =>
  state.copies.find((copy) => same(copy, at));
const sameEdit = (left: Edit | undefined, right: Edit) =>
  left?.editRevision === right.editRevision && left.snapshot === right.snapshot;
const sameCopy = (left: Copy, right: Copy) =>
  same(left, right) &&
  sameEdit(left, right) &&
  (left.sent
    ? sameEdit(right.sent, left.sent) && right.sent?.adopted === left.sent.adopted
    : !right.sent);

const exactFields = (value: object, ...fields: string[]) =>
  Object.keys(value).length === fields.length &&
  fields.every((field) => Object.hasOwn(value, field));

function sameNew(left: NewCommand | undefined, right: NewCommand) {
  const live = left?.attempt;
  const expected = right.attempt;
  return (
    !!left &&
    exactFields(left, 'attempt', 'snapshot') &&
    left.snapshot === right.snapshot &&
    !!live &&
    exactFields(live, 'version', 'namespace', 'uid', 'commandId', 'expected') &&
    live.version === expected.version &&
    live.namespace === expected.namespace &&
    live.uid === expected.uid &&
    live.commandId === expected.commandId &&
    !!live.expected &&
    exactFields(live.expected, 'phase', 'generation') &&
    live.expected.phase === expected.expected.phase &&
    live.expected.generation === expected.expected.generation
  );
}

const predecessor = (result: Remote): result is Predecessor =>
  result.kind === 'empty' ||
  result.kind === 'deleted' ||
  result.kind === 'ready' ||
  result.kind === 'committed' ||
  result.kind === 'replay';

function inspectSnapshot(uid: string, snapshot: string) {
  try {
    // The pure decoder uses `budget` to select the standalone envelope (no lead).
    // This validation context is neither persisted nor sent; the editor only uses `budget:bc3`.
    const { document } = budgetCreationRecord(
      {
        uid,
        draftKey: 'budget',
        attemptId: `bg018_${'0'.repeat(32)}`,
        version: 1,
        phase: 'prepared',
        totalBudgetsCreatedBefore: 0,
        snapshot,
      },
      { reportContentSize: true },
    );
    return hasBc3Items(document) ? 'valid' : 'invalid';
  } catch (error) {
    return error instanceof ContentTooLargeError ? 'too-large' : 'invalid';
  }
}

/** A canonical readback may already contain later edits. Uncertain equality keeps the copy. */
function confirmsSnapshot(snapshot: string, record: BudgetRecord) {
  if (
    record.revision !== 1 ||
    record.projectId ||
    record.sourceLeadId ||
    record.acceptedAt ||
    record.createdAt !== record.updatedAt
  )
    return false;
  const { document } = JSON.parse(snapshot) as BudgetRecord;
  const draft = document.business;
  const saved = record.document.business;
  return (
    JSON.stringify(contentOf(record.document)) === JSON.stringify(contentOf(document)) &&
    saved.name === draft.name.slice(0, 200) &&
    saved.clientName === draft.clientName &&
    saved.address === draft.address &&
    saved.date === draft.date &&
    saved.budgetNumber === (draft.budgetNumber.trim() || String(record.number)) &&
    saved.ivaRate === draft.ivaRate &&
    saved.adjustment?.multiplier === draft.adjustment?.multiplier &&
    saved.adjustment?.reason === draft.adjustment?.reason
  );
}

/** One editor lifetime. All recovery is explicit; nothing subscribes or starts on construction. */
export function createProtectedBudgetDraft({
  scope: inputScope,
  isCurrent,
  readAccess,
  repository,
  storage,
  commandId,
  canCreateBudget,
  canDispatch = () => true,
}: Options) {
  const scope = Object.freeze({ uid: inputScope.uid, revision: inputScope.revision });
  const local = Object.freeze({ uid: scope.uid, draftKey: PROTECTED_BUDGET_DRAFT_KEY });
  let observed: Remote | undefined;
  let editable: Copy | undefined;
  let busy = false;
  let epoch = 0;

  function invalidate() {
    observed = editable = undefined;
    epoch++;
  }

  function blocked(write = false) {
    if (!isCurrent()) {
      invalidate();
      return { kind: 'session-changed' } as const;
    }
    const { read, write: writeAllowed } = readAccess();
    if (read !== true) {
      invalidate();
      return { kind: 'disabled' } as const;
    }
    if (write && writeAllowed !== true) return { kind: 'disabled' } as const;
    return undefined;
  }

  function dispatchBlocked(write = false) {
    return blocked(write) ?? (canDispatch() ? undefined : ({ kind: 'offline' } as const));
  }

  function update(
    change: (state: ProtectedBudgetLocalState) => ProtectedBudgetLocalState | undefined,
  ) {
    return (
      !blocked(true) &&
      storage.update(local, (state) => (blocked(true) ? undefined : change(state)))
    );
  }

  function resolveNew(pending: NewCommand, at: Identity, current = () => true) {
    return update((state) => {
      const { pendingNew, ...retained } = state;
      if (!current() || !sameNew(pendingNew, pending)) return undefined;
      // The command identifies the reservation, not the editor or the bytes that were saved.
      return { ...retained, parkedNew: [...(retained.parkedNew ?? []), { ...pending, ...at }] };
    });
  }

  async function remote(run: () => Promise<Remote>, write = false): Promise<Remote> {
    const denied = dispatchBlocked(write);
    if (denied) return denied;
    try {
      const result = await run();
      return blocked() ?? result;
    } catch {
      return blocked() ?? { kind: 'unavailable' };
    }
  }

  async function operation(run: () => Promise<Report>, write = false): Promise<Report> {
    const denied = dispatchBlocked(write);
    if (denied) return denied;
    if (busy) return { kind: 'busy' };
    busy = true;
    try {
      return await run();
    } catch {
      return blocked() ?? { kind: 'storage' };
    } finally {
      busy = false;
    }
  }

  function saved(receipt: Receipt, sent?: Edit, pendingNew?: NewCommand): Report {
    const at = identity(receipt);
    const ticket = epoch;
    return {
      kind: 'saved',
      id: receipt.id,
      open(publish) {
        const current = () => !busy && ticket === epoch && !blocked(!!pendingNew);
        if (!current()) return false;
        if (pendingNew) {
          try {
            if (!resolveNew(pendingNew, at, current)) return false;
          } catch {
            return false;
          }
        }
        // Status attests the root, not the bytes of a local attempt. Never delete on status.
        if (sent && !blocked(true)) {
          try {
            const copy = copyFor(storage.read(local), at);
            if (!current()) return false;
            if (
              copy &&
              sameEdit(copy, sent) &&
              sameEdit(copy.sent, sent) &&
              confirmsSnapshot(sent.snapshot, receipt.record)
            ) {
              if (
                !update((state) => {
                  const live = copyFor(state, at);
                  return current() && live && sameEdit(live, sent) && sameEdit(live.sent, sent)
                    ? { ...state, copies: state.copies.filter((entry) => !same(entry, at)) }
                    : undefined;
                })
              )
                return false;
            }
          } catch {
            return false;
          }
        }
        if (!current()) return false;
        invalidate();
        publish(receipt.record);
        return true;
      },
    };
  }

  function present(result: Remote): Report {
    if (!('record' in result) && result.kind !== 'empty' && result.kind !== 'ready')
      return { kind: result.kind };
    const state = storage.read(local);
    const denied = blocked();
    if (denied) return denied;
    if (state.pendingNew) return { kind: 'new-pending' };
    if ('record' in result) return saved(result);
    if (result.kind === 'empty') return { kind: 'empty' };
    const at = identity(result);
    const copy = copyFor(state, at);
    if (!copy || inspectSnapshot(scope.uid, copy.snapshot) !== 'valid')
      return { kind: 'ready-unowned' };
    editable = { ...copy, ...(copy.sent ? { sent: { ...copy.sent } } : {}) };
    return { kind: 'ready', ...at, snapshot: copy.snapshot, hasPendingSave: !!copy.sent };
  }

  async function sendNew(pending: NewCommand, origin?: Predecessor): Promise<Report> {
    invalidate();
    const { attempt } = pending;
    const mayAdopt = readAccess().write === true;
    const result = await remote(async () => {
      if (origin) return repository.newDraft(scope, origin, attempt.commandId);
      const contrast = await repository.retryNew(scope, attempt);
      // The adapter may have observed a write closure during this await even if writes are now ON.
      return contrast.kind === 'read-only' ? { kind: 'disabled' } : contrast;
    }, origin !== undefined);
    const denied = blocked();
    if (denied) return denied;
    if ((result.kind === 'invalid' || result.kind === 'offline') && origin) {
      // Only a definitive rejection on the first attempt can release this exact pending command.
      const cleared = update(({ pendingNew, ...retained }) =>
        sameNew(pendingNew, pending) ? retained : undefined,
      );
      const changed = blocked(true);
      if (changed) return changed;
      if (!cleared) return { kind: 'storage' };
      if (result.kind === 'offline') observed = origin;
      return { kind: result.kind };
    }
    if (
      (result.kind === 'ready' || result.kind === 'deleted' || 'record' in result) &&
      (result.head.generation === attempt.expected.generation ||
        (origin && 'id' in origin && result.id === origin.id))
    )
      return { kind: 'invalid-response' };
    if (result.kind !== 'ready' && result.kind !== 'deleted' && !('record' in result))
      return { kind: result.kind };
    const noAdoption = blocked(true);
    if (noAdoption) return noAdoption;
    if (!mayAdopt) return { kind: 'disabled' };
    if (result.kind === 'deleted') {
      if (!resolveNew(pending, identity(result))) return blocked(true) ?? { kind: 'storage' };
      const changed = blocked(true);
      if (changed) return changed;
      observed = result;
      return { kind: 'deleted' };
    }
    if ('record' in result) {
      // A receipt for the command does not prove which local bytes were committed.
      const live = storage.read(local).pendingNew;
      const changed = blocked(true);
      if (changed) return changed;
      if (!sameNew(live, pending)) return { kind: 'storage' };
      observed = result;
      return saved(result, undefined, pending);
    }
    const at = identity(result);
    const confirmed = update(({ pendingNew, ...retained }) => {
      if (!sameNew(pendingNew, pending) || copyFor(retained, at)) return undefined;
      return {
        ...retained,
        copies: [...retained.copies, { ...at, snapshot: pending.snapshot, editRevision: 0 }],
      };
    });
    if (!confirmed) return blocked(true) ?? { kind: 'storage' };
    const changed = blocked(true);
    if (changed) return changed;
    observed = result;
    return present(result);
  }

  function editResult(snapshot: string): 'applied' | 'rejected' | 'too-large' {
    const active = editable;
    if (!active || blocked(true)) return 'rejected';
    const inspected = inspectSnapshot(scope.uid, snapshot);
    if (inspected !== 'valid') return inspected === 'too-large' ? inspected : 'rejected';
    const editRevision = active.editRevision + 1;
    if (!Number.isSafeInteger(editRevision)) return 'rejected';
    const next = { ...active, snapshot, editRevision };
    try {
      const updated = update((state) => {
        const live = copyFor(state, active);
        if (!live || state.pendingNew || editable !== active || !sameCopy(live, active))
          return undefined;
        return {
          ...state,
          copies: state.copies.map((entry) => (same(entry, active) ? next : entry)),
        };
      });
      if (!updated || blocked(true) || editable !== active) return 'rejected';
      editable = next;
      return 'applied';
    } catch {
      return 'rejected';
    }
  }

  return {
    load: () =>
      operation(async () => {
        const earlier = { observed, editable };
        invalidate();
        const result = await remote(() => repository.status(scope));
        const denied = blocked();
        if (denied) return denied;
        if (result.kind === 'offline') {
          ({ observed, editable } = earlier);
          return { kind: 'offline' };
        }
        const report = present(result);
        const changed = blocked();
        if (changed) return changed;
        observed = result;
        return report;
      }),

    startNew: (snapshot: string) =>
      operation(async () => {
        const origin = observed;
        if (!origin) return { kind: 'load-required' };
        if (!predecessor(origin)) return { kind: origin.kind };
        if (storage.read(local).pendingNew) return { kind: 'new-pending' };
        const inspected = inspectSnapshot(scope.uid, snapshot);
        if (inspected !== 'valid') return { kind: inspected };
        const denied = dispatchBlocked(true);
        if (denied) return denied;
        const next = commandId();
        if (!/^[A-Za-z0-9_-]{1,128}$/u.test(next)) return { kind: 'invalid' };
        const attempt: ProtectedBudgetNewAttempt = {
          version: 1,
          namespace: local.draftKey,
          uid: scope.uid,
          commandId: next,
          expected: { ...origin.head },
        };
        const pending = { attempt, snapshot };
        if (
          !update((state) =>
            state.pendingNew || dispatchBlocked(true)
              ? undefined
              : { ...state, pendingNew: pending },
          )
        )
          return dispatchBlocked(true) ?? { kind: 'storage' };
        return sendNew(pending, origin);
      }, true),

    retryNew: () =>
      operation(async () => {
        const pending = storage.read(local).pendingNew;
        if (!pending) return { kind: 'load-required' };
        if (!pending.attempt) return { kind: 'invalid' };
        const inspected = inspectSnapshot(scope.uid, pending.snapshot);
        if (inspected !== 'valid') return { kind: inspected };
        return sendNew(pending);
      }),

    editResult,
    edit: (snapshot: string) => editResult(snapshot) === 'applied',

    save: () =>
      operation(async () => {
        if (!observed) return { kind: 'load-required' };
        const result = observed;
        if (result.kind !== 'ready') return present(result);
        const at = identity(result);
        const state = storage.read(local);
        if (state.pendingNew) return { kind: 'new-pending' };
        const live = copyFor(state, at);
        if (!live) return { kind: 'ready-unowned' };
        const copy = editable;
        if (!copy || !sameCopy(live, copy)) return { kind: 'load-required' };
        // Claim a retry in the same CAS that authorizes dispatch. Merely loading the
        // bytes grants no right to send after their initial owner rolls them back.
        const sent: SentEdit = copy.sent
          ? { ...copy.sent, adopted: true }
          : { snapshot: copy.snapshot, editRevision: copy.editRevision };
        const inspected = inspectSnapshot(scope.uid, sent.snapshot);
        if (inspected !== 'valid') return { kind: inspected };
        const denied = dispatchBlocked(true);
        if (denied) return denied;
        // The local quota gate is only for a first dispatch. Recovery uses the server head.
        if (!copy.sent && !canCreateBudget()) return { kind: 'quota' };
        const frozen = { ...copy, sent };
        if (
          !update((state) => {
            const live = copyFor(state, at);
            if (
              !live ||
              state.pendingNew ||
              editable !== copy ||
              !sameCopy(live, copy) ||
              dispatchBlocked(true)
            )
              return undefined;
            return {
              ...state,
              copies: state.copies.map((entry) => (same(entry, at) ? frozen : entry)),
            };
          })
        )
          return dispatchBlocked(true) ?? { kind: 'load-required' };
        const beforeDispatch = blocked(true);
        if (beforeDispatch) return beforeDispatch;
        if (editable !== copy) return { kind: 'load-required' };
        editable = frozen;
        observed = undefined;
        epoch++;
        const outcome = await remote(() => repository.commit(scope, result, sent.snapshot), true);
        const changed = blocked();
        if (changed) return changed;
        // A definitive rejection only releases this initiator's exclusive freeze.
        // Matching bytes alone do not rule out publication by an adopting editor.
        if ((outcome.kind === 'invalid' || outcome.kind === 'offline') && !copy.sent) {
          const active = editable;
          let next: Copy | undefined;
          let adopted = false;
          const cleared = update((state) => {
            const live = copyFor(state, at);
            if (!live) return undefined;
            const { sent: pending, ...kept } = live;
            if (!sameEdit(pending, sent)) return undefined;
            if (pending?.adopted) {
              adopted = true;
              return undefined;
            }
            if (active && sameCopy(live, active)) next = kept;
            return {
              ...state,
              copies: state.copies.map((entry) => (same(entry, at) ? kept : entry)),
            };
          });
          if (!cleared) return blocked(true) ?? { kind: adopted ? 'load-required' : 'storage' };
          const changed = blocked();
          if (changed) return changed;
          if (editable === active) editable = next;
        }
        if (outcome.kind === 'offline' && editable) observed = result;
        if (outcome.kind === 'empty' || outcome.kind === 'ready')
          return { kind: 'invalid-response' };
        if (!('record' in outcome)) return { kind: outcome.kind };
        if (!same(at, identity(outcome)) || outcome.record.id !== at.id)
          return { kind: 'invalid-response' };
        observed = outcome;
        editable = undefined;
        return saved(outcome, sent);
      }, true),
  };
}
