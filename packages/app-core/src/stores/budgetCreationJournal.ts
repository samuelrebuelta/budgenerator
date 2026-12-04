import { isBudgetDocument } from '@bg/domain/budget/documentSchema';
import type { BudgetRecord } from '@bg/domain/budget/record';
import {
  ContentTooLargeError,
  contentOf,
  documentTotals,
  encodeContent,
  utf8ByteLength,
} from '@bg/domain/construction-document';
import { UserFacingError } from '@bg/domain/lib/errors';

const VERSION = 1;
const LEAD_PREFIX = 'budget:lead:';
/** Limit of the escaped UTF-8 envelope, not a guarantee of available disk space. */
const MAX_JOURNAL_BYTES = 16_000_000;

export interface BudgetCreationScope {
  readonly uid: string;
  readonly draftKey: string;
}

export interface PrepareBudgetCreation {
  readonly attemptId: string;
  /** Exact JSON of the unsaved draft, before assigning the remote ID. */
  readonly snapshot: string;
  /** Server count observed before dispatch. Never infer it from the local quota/cache. */
  readonly totalBudgetsCreatedBefore: number;
}

export interface BudgetCreationAttempt extends BudgetCreationScope, PrepareBudgetCreation {
  readonly version: typeof VERSION;
  /** May already have been dispatched, even if the caller never received an ACK. */
  readonly phase: 'prepared';
  readonly sourceLeadId?: string;
}

export interface BudgetCreationJournalStorage {
  /** Only a genuinely absent slot returns null; IO/unavailability must reject. */
  read(scope: BudgetCreationScope): Promise<unknown>;
  /**
   * Atomically read/change one slot. Call change once, synchronously under the same exclusive
   * operation. `undefined` leaves the value intact; `null` deletes. Reject on error and resolve
   * only after the change commits. An implementation must not swallow errors or retry change.
   */
  update(
    scope: BudgetCreationScope,
    change: (raw: unknown) => string | null | undefined,
  ): Promise<void>;
}

/** Editable drafts live separately; both operations must stay in the captured UID's storage. */
export interface BudgetCreationDraftStorage {
  getItem(scope: BudgetCreationScope): string | null;
  removeItem(scope: BudgetCreationScope): void;
}

const errors = {
  invalid: 'El intento de guardar no corresponde a un borrador válido.',
  corrupt: 'No se ha podido leer el intento de guardado de este borrador.',
  occupied: 'Ya hay un guardado pendiente de confirmar para este borrador.',
  storage: 'No se ha podido comprobar o guardar el intento en este dispositivo.',
  ambiguous: 'No se ha podido confirmar la escritura local. No se ha iniciado otro guardado.',
  stale: 'La sesión o el borrador han cambiado. No se ha iniciado otro guardado.',
};

export class BudgetCreationJournalError extends UserFacingError {
  readonly reason: keyof typeof errors;

  constructor(reason: keyof typeof errors) {
    super(errors[reason]);
    this.reason = reason;
  }
}

function isIdentifier(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.trim() !== value ||
    value === '.' ||
    value === '..' ||
    value.includes('/') ||
    (value.startsWith('__') && value.endsWith('__') && value.length >= 4) ||
    utf8ByteLength(value) > 1500 ||
    [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  )
    return false;
  try {
    encodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

function leadOf({ uid, draftKey }: BudgetCreationScope): string | undefined {
  if (!isIdentifier(uid) || uid === 'null' || typeof draftKey !== 'string')
    throw new BudgetCreationJournalError('invalid');
  if (draftKey === 'budget') return undefined;
  const lead = draftKey.startsWith(LEAD_PREFIX) ? draftKey.slice(LEAD_PREFIX.length) : '';
  if (!isIdentifier(lead) || lead.length > 128) throw new BudgetCreationJournalError('invalid');
  return lead;
}

export function budgetCreationJournalKey(scope: BudgetCreationScope): string {
  leadOf(scope);
  return `bg-budget-create:v${VERSION}:${encodeURIComponent(scope.uid)}:${encodeURIComponent(scope.draftKey)}`;
}

/** Use this key inside the UID's storage, never to extract the UID for routing an operation. */
export function budgetCreationDraftKey(scope: BudgetCreationScope): string {
  leadOf(scope);
  return `cimbra-draft:${scope.uid}:${scope.draftKey}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function parseDraftSnapshot(snapshot: string, sourceLeadId: string | undefined) {
  const parsed: unknown = JSON.parse(snapshot);
  if (
    !isObject(parsed) ||
    parsed.id !== '' ||
    parsed.revision !== 0 ||
    parsed.number !== 0 ||
    parsed.createdAt !== '' ||
    parsed.updatedAt !== '' ||
    parsed.sourceLeadId !== sourceLeadId ||
    Object.keys(parsed).some(
      (key) =>
        ![
          'id',
          'revision',
          'number',
          'createdAt',
          'updatedAt',
          'sourceLeadId',
          'document',
        ].includes(key),
    ) ||
    !isBudgetDocument(parsed.document)
  )
    throw new BudgetCreationJournalError('invalid');
  return parsed.document;
}

/** Editable drafts may still exceed the canonical writer's limits; they must match their slot. */
export function isBudgetCreationDraftSnapshot(scope: BudgetCreationScope, snapshot: unknown) {
  try {
    if (typeof snapshot !== 'string' || !fitsJournal(snapshot)) return false;
    parseDraftSnapshot(snapshot, leadOf(scope));
    return true;
  } catch {
    return false;
  }
}

function decodeSnapshot(attempt: BudgetCreationAttempt): BudgetRecord {
  const document = parseDraftSnapshot(attempt.snapshot, attempt.sourceLeadId);
  // The canonical writer checks domain invariants, the UTF-8 byte limit and the actual chunk count.
  encodeContent(contentOf(document));
  if (!documentTotals(document).valid) throw new BudgetCreationJournalError('invalid');

  return {
    id: attempt.attemptId,
    revision: 0,
    number: 0,
    createdAt: '',
    updatedAt: '',
    ...(attempt.sourceLeadId === undefined ? {} : { sourceLeadId: attempt.sourceLeadId }),
    document,
  };
}

/** Build the payload for an explicit dispatch from the persisted snapshot, not from the editor. */
export function budgetCreationRecord(
  attempt: BudgetCreationAttempt,
  { reportContentSize = false }: { reportContentSize?: boolean } = {},
): BudgetRecord {
  try {
    return decodeAttempt(attempt).record;
  } catch (error) {
    if (reportContentSize && error instanceof ContentTooLargeError) throw error;
    throw new BudgetCreationJournalError('invalid');
  }
}

function isCounter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function fitsJournal(value: string) {
  return value.length <= MAX_JOURNAL_BYTES && utf8ByteLength(value) <= MAX_JOURNAL_BYTES;
}

function decodeAttempt(data: unknown, stored?: { scope: BudgetCreationScope; raw: string }) {
  if (!isObject(data) || typeof data.uid !== 'string' || typeof data.draftKey !== 'string')
    throw new BudgetCreationJournalError('invalid');
  const { uid, draftKey, attemptId, snapshot, totalBudgetsCreatedBefore } = data;
  const sourceLeadId = leadOf({ uid, draftKey });
  if (
    data.version !== VERSION ||
    data.phase !== 'prepared' ||
    (stored && (uid !== stored.scope.uid || draftKey !== stored.scope.draftKey)) ||
    (sourceLeadId === undefined
      ? Object.hasOwn(data, 'sourceLeadId')
      : data.sourceLeadId !== sourceLeadId) ||
    Object.keys(data).length !== (sourceLeadId === undefined ? 7 : 8) ||
    !isIdentifier(attemptId) ||
    !isCounter(totalBudgetsCreatedBefore) ||
    typeof snapshot !== 'string' ||
    (!stored && !fitsJournal(snapshot))
  )
    throw new BudgetCreationJournalError('invalid');
  const attempt: BudgetCreationAttempt = Object.freeze({
    uid,
    draftKey,
    version: VERSION,
    phase: 'prepared',
    attemptId,
    snapshot,
    totalBudgetsCreatedBefore,
    ...(sourceLeadId === undefined ? {} : { sourceLeadId }),
  });
  const serialized = stored?.raw ?? JSON.stringify(attempt);
  if (!stored && !fitsJournal(serialized)) throw new BudgetCreationJournalError('invalid');
  return { attempt, serialized, record: decodeSnapshot(attempt) };
}

export function readBudgetCreationAttempt(
  raw: unknown,
  scope: BudgetCreationScope,
): BudgetCreationAttempt | null {
  if (raw === null) return null;
  try {
    if (typeof raw !== 'string' || !fitsJournal(raw))
      throw new BudgetCreationJournalError('invalid');
    return decodeAttempt(JSON.parse(raw), { scope, raw }).attempt;
  } catch {
    throw new BudgetCreationJournalError('corrupt');
  }
}

async function local<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (cause) {
    if (cause instanceof BudgetCreationJournalError) throw cause;
    throw new BudgetCreationJournalError('storage');
  }
}

export function createBudgetCreationJournal(storage: BudgetCreationJournalStorage) {
  return {
    async read(scope: BudgetCreationScope): Promise<BudgetCreationAttempt | null> {
      const captured = { uid: scope.uid, draftKey: scope.draftKey };
      leadOf(captured);
      return readBudgetCreationAttempt(await local(() => storage.read(captured)), captured);
    },

    /** A new attempt only. Reading/reopening an existing attempt never dispatches anything. */
    async prepareAndDispatch<T>(
      scope: BudgetCreationScope,
      input: PrepareBudgetCreation,
      isCurrent: () => boolean,
      dispatch: (attempt: BudgetCreationAttempt, record: BudgetRecord) => Promise<T>,
    ): Promise<T> {
      if (!isCurrent()) throw new BudgetCreationJournalError('stale');
      const sourceLeadId = leadOf(scope);
      let prepared: ReturnType<typeof decodeAttempt>;
      try {
        prepared = decodeAttempt({
          uid: scope.uid,
          draftKey: scope.draftKey,
          version: VERSION,
          phase: 'prepared',
          attemptId: input.attemptId,
          snapshot: input.snapshot,
          totalBudgetsCreatedBefore: input.totalBudgetsCreatedBefore,
          ...(sourceLeadId === undefined ? {} : { sourceLeadId }),
        });
      } catch {
        throw new BudgetCreationJournalError('invalid');
      }
      const { attempt, serialized, record } = prepared;
      await local(() =>
        storage.update(attempt, (raw) => {
          if (!isCurrent()) throw new BudgetCreationJournalError('stale');
          if (readBudgetCreationAttempt(raw, attempt))
            throw new BudgetCreationJournalError('occupied');
          return serialized;
        }),
      );
      if (!isCurrent()) throw new BudgetCreationJournalError('stale');
      return dispatch(attempt, record);
    },

    /** Only after the caller has confirmed the exact canonical creation with the server. */
    async clearConfirmed(
      attempt: BudgetCreationAttempt,
      isCurrent: () => boolean,
      drafts: BudgetCreationDraftStorage,
    ): Promise<boolean> {
      const expected = { ...attempt };
      const scope = Object.freeze({ uid: expected.uid, draftKey: expected.draftKey });
      if (!isCurrent()) return false;
      let cleared = false;
      await local(() =>
        storage.update(scope, (raw) => {
          if (!isCurrent()) return undefined;
          const stored = readBudgetCreationAttempt(raw, scope);
          if (
            !stored ||
            stored.version !== expected.version ||
            stored.phase !== expected.phase ||
            stored.attemptId !== expected.attemptId ||
            stored.sourceLeadId !== expected.sourceLeadId ||
            stored.snapshot !== expected.snapshot ||
            stored.totalBudgetsCreatedBefore !== expected.totalBudgetsCreatedBefore
          )
            return undefined;
          const copy = drafts.getItem(scope);
          if (copy !== null && copy !== expected.snapshot) return undefined;
          if (copy !== null) {
            drafts.removeItem(scope);
            if (drafts.getItem(scope) !== null) throw new BudgetCreationJournalError('storage');
          }
          cleared = true;
          return null;
        }),
      );
      return cleared;
    },
  };
}

export type BudgetCreationJournal = ReturnType<typeof createBudgetCreationJournal> & {
  /** Transactional synchronous adapters can verify substitutions without restoring the editor. */
  hasPrepared?(scope: BudgetCreationScope): boolean;
};
