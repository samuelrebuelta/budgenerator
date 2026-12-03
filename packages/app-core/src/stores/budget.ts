import { createStore } from 'zustand/vanilla';
import type { Budget, BudgetAdjustment, BudgetInfo, UserData } from '@bg/domain/types';
import { generateId } from '@bg/domain/lib/utils';
import {
  ROOT_CHAPTER_ID,
  addChapter,
  addItem,
  appendChapters,
  applyCatalogConcept,
  cloneAsKind,
  contentOf,
  createEmptyDocument,
  documentTotals,
  emptyBusiness,
  encodeContent,
  flattenItemPrice,
  removeNode,
  renameChapter,
  setMeasurementLines,
  updateBusiness,
  updateItem,
  utf8ByteLength,
  validateConstructionContent,
  type ChapterInput,
  type ConstructionContent,
  type ConstructionDocument,
  type FiebdcMeasurementLine,
  type ItemInput,
} from '@bg/domain/construction-document';
import { hasBc3Items } from '@bg/domain/bc3/importPreview';
import { UserFacingError } from '@bg/domain/lib/errors';
import { assertPublishable, budgetView, type BudgetRecord } from '@bg/domain/budget/record';
import {
  BudgetCreationNoWriteError,
  isOrdinaryBudgetId,
  ORDINARY_BUDGET_ID_PREFIX,
  type BudgetAcceptanceRepository,
  type BudgetOverlayList,
  type BudgetRepository,
} from '@bg/firebase-api/budget';
import type { LegacyBudgetDetail } from '@bg/firebase-api/legacyBudget';
import {
  businessFields,
  RevisionConflictError,
  RevisionTracker,
} from '@bg/firebase-api/storedDocument';
import type { DraftStorage } from '../ports.js';
import { OfflineMutationError } from '../networkMutation.js';
import { WriteQueue } from '../writeQueue.js';
import { isSessionCurrent, sessionRevision, sessionUid, withTimeout } from '../session.js';
import { registerFlusher } from '../sync.js';
import { registerOfflineStore } from '../offlineStateCache.js';
import { showToast } from '../toast.js';
import type { BudgetCreationReceipt } from './user.js';
import {
  BudgetCreationJournalError,
  budgetCreationRecord,
  createBudgetCreationJournal,
  isBudgetCreationDraftSnapshot,
  type BudgetCreationAttempt,
  type BudgetCreationJournal,
  type BudgetCreationJournalStorage,
  type BudgetCreationScope,
} from './budgetCreationJournal.js';

/** Prefix of the unsaved drafts in `DraftStorage`: `cimbra-draft:{uid}:{draftKey}`. */
export const DRAFT_KEY_PREFIX = 'cimbra-draft';

export interface TemplateSource {
  id: string;
  createdAt: string;
  document: ConstructionDocument;
}

export interface Bc3DraftDestination {
  readonly needsReplacement: boolean;
  isCurrent(): boolean;
  start(document: ConstructionDocument, replace: boolean): void;
}

export type OrdinaryDraftReplacement = Pick<Bc3DraftDestination, 'needsReplacement' | 'isCurrent'>;

export interface BudgetState {
  records: BudgetRecord[];
  legacyCount: number;
  legacyEntries: BudgetOverlayList['legacyEntries'];
  listIssues: BudgetOverlayList['issues'];
  /** True only after a complete server read of the history for this session. */
  historyConfirmed: boolean;
  activeBudgetId: string | null;
  draft: BudgetRecord | null;
  loaded: boolean;
  draftKey: string | null;
  draftDirty: boolean;
  savingDraft: boolean;
  ordinaryAttemptPending: boolean;
  /** Budget IDs whose last save was rejected because another client saved first. */
  conflicts: string[];
  /** True only when this load published its response for the current session. */
  loadBudgets: (uid: string) => Promise<boolean>;
  readBudgetConsultation: (uid: string, id: string) => Promise<LegacyBudgetDetail | null>;
  startDraft: (restoreOnly?: boolean, stillOpen?: () => boolean) => void | Promise<void>;
  startDraftFromLead: (
    lead: { id: string; contact: { name: string } },
    restoreOnly?: boolean,
    stillOpen?: () => boolean,
  ) => void | Promise<void>;
  startDraftFromTemplate: (template: TemplateSource, proof?: OrdinaryDraftReplacement) => void;
  startDraftFromBudget: (id: string, proof?: OrdinaryDraftReplacement) => void;
  inspectOrdinaryReplacement: () => OrdinaryDraftReplacement | undefined;
  /** Opens a draft from an imported BC3 document (preview already confirmed). */
  startDraftFromDocument: (document: ConstructionDocument) => void;
  inspectBc3Draft: () => Bc3DraftDestination;
  acceptBudget: (id: string) => Promise<void>;
  withdrawBudgetAcceptance: (id: string) => Promise<void>;
  linkProject: (id: string, projectId: string, revision?: number) => void;
  syncLinkedProjectMetadata: (
    id: string,
    metadata: Pick<BudgetInfo, 'address' | 'clientName'>,
    revision?: number,
  ) => void;
  loadTemplateForEditing: (template: TemplateSource | null) => void;
  saveDraft: () => Promise<string>;
  resolveOrdinaryAttempt: () => Promise<'exact' | 'deleted' | 'changed' | 'no-write' | 'unknown'>;
  discardDraft: () => void;
  deleteBudget: (id: string) => Promise<void>;
  setActiveBudget: (id: string | null) => void;
  reloadBudget: (id: string) => Promise<void>;
  overwriteBudget: (id: string) => Promise<void>;
  getBudgetTotal: (id: string) => number;
  getWorkItemSubtotal: (id: string) => number;
  getRawSubtotal: () => number;
  getSubtotal: () => number;
  getIva: () => number;
  getTotal: () => number;
  getTaskAmount: (taskId: string) => number;
  updateInfo: (info: Partial<BudgetInfo>) => void;
  addWorkItem: (name: string, catalogPartId?: string) => string | null;
  appendStructure: (
    chapters: ChapterInput[],
    expected: Budget,
    catalog?: ConstructionContent,
  ) => void;
  removeWorkItem: (id: string) => void;
  renameWorkItem: (id: string, name: string) => void;
  addTask: (workItemId: string, input?: ItemInput) => string | null;
  removeTask: (workItemId: string, id: string) => void;
  updateTask: (workItemId: string, id: string, patch: ItemInput) => void;
  setTaskMeasurements: (id: string, lines: FiebdcMeasurementLine[]) => void;
  setDirectTaskPrice: (id: string) => void;
  applyCatalogConcept: (
    taskId: string,
    catalog: ConstructionContent,
    catalogConceptId: string,
    catalogPartId?: string,
  ) => void;
  updateAdjustment: (value: BudgetAdjustment | undefined) => void;
  updateIvaRate: (rate: number) => void;
  resetBudget: () => void;
}

/** The draft being edited or the active saved budget. */
export const activeRecord = (s: Pick<BudgetState, 'draft' | 'records' | 'activeBudgetId'>) =>
  s.draft ?? s.records.find((b) => b.id === s.activeBudgetId);

export type BudgetCreationConfirmation =
  { kind: 'confirmed'; record: BudgetRecord } | { kind: 'absent' | 'indeterminate' };

export interface BudgetStoreOptions {
  repository: Pick<
    BudgetRepository,
    'fetchBudgets' | 'fetchBudget' | 'saveBudget' | 'createBudget' | 'deleteBudgetDoc'
  >;
  /** Platforms showing the pre-BC3 notice also load its count. */
  fetchBudgetList?: BudgetRepository['fetchBudgetList'];
  /** Read-only DEMO: historical entries and isolated canonical errors from the same query. */
  overlay?: Pick<BudgetRepository, 'fetchBudgetOverlay' | 'fetchBudgetConsultation'>;
  /** Loaded on first use (the web keeps it out of the initial chunk). */
  acceptance: () => Promise<
    Pick<BudgetAcceptanceRepository, 'acceptBudget' | 'withdrawBudgetAcceptance'>
  >;
  /** Quota and account counters of the user store. */
  user: { canCreateBudget(): boolean; setUserData(userData: UserData): void };
  /** Unsaved drafts (web: `sessionStorage`, mobile: MMKV of the UID). */
  drafts: DraftStorage;
  /** Native ordinary creation. Not composed with a legacy/QA journal. */
  ordinaryCreation?: {
    enabled: boolean;
    /** A configured pilot that cannot be trusted: refuse every new budget, never fall back. */
    blocked?: boolean;
    /** Short diagnostic code for a blocked QA build (no account or document data). */
    blockedReason?: string;
    capture(uid: string): () => boolean;
    acknowledgeBudgetCreation(uid: string, revision: number, receipt: BudgetCreationReceipt): void;
    inspect: BudgetRepository['inspectOrdinaryBudgetCreation'];
  };
  /** Optional local journal. A transactional adapter can own both copies and confirm atomically. */
  creationJournal?: (
    { storage: BudgetCreationJournalStorage } | { journal: BudgetCreationJournal }
  ) & {
    readServerCount(uid: string, assertCurrent: () => void): Promise<number>;
    /** Raise the account's known count atomically without replacing its current profile. */
    noteConfirmedBudgetCount(uid: string, minimum: number): void;
    /** Apply only creation fields from an ordinary ACK to the current account. */
    acknowledgeBudgetCreation(uid: string, revision: number, receipt: BudgetCreationReceipt): void;
    /** Server-only contrast of the exact attempt. Never creates or updates a budget. */
    confirm(
      attempt: BudgetCreationAttempt,
      record: BudgetRecord,
      assertCurrent: () => void,
    ): Promise<BudgetCreationConfirmation>;
  };
}

const today = () => new Date().toLocaleDateString('en-CA');

function draftRecord(
  document: ConstructionDocument,
  patch: Partial<BudgetRecord> = {},
): BudgetRecord {
  return { id: '', revision: 0, number: 0, createdAt: '', updatedAt: '', document, ...patch };
}

function newBudgetDocument(patch: Parameters<typeof emptyBusiness>[0] = {}) {
  return createEmptyDocument('budget', { date: today(), ...patch });
}

function confirmsDraft(sent: BudgetRecord, confirmed: BudgetRecord) {
  const { business } = sent.document;
  return (
    sent.id === confirmed.id &&
    sent.sourceLeadId === confirmed.sourceLeadId &&
    JSON.stringify(contentOf(sent.document)) === JSON.stringify(contentOf(confirmed.document)) &&
    JSON.stringify(
      businessFields({
        ...business,
        budgetNumber: business.budgetNumber.trim() || String(confirmed.number),
      }),
    ) === JSON.stringify(businessFields(confirmed.document.business))
  );
}

interface DraftLifetime {
  confirmedId?: string;
  parkedDraft?: BudgetRecord;
  persistedSnapshot?: string | null;
  storageConflict?: boolean;
  unpersistedEdit?: boolean;
  ordinary?: { confirmed: string; writing?: string };
}

type OrdinaryDraft = {
  raw: string;
  editable: string;
  legacy: boolean;
  attempt: { id: string; snapshot: string; noWrite?: true } | null;
};

const validOrdinarySnapshot = (uid: string, snapshot: unknown): snapshot is string =>
  isBudgetCreationDraftSnapshot({ uid, draftKey: 'budget' }, snapshot);

const INVALID_ORDINARY_EDIT = 'Revisa la longitud y el formato de los campos del presupuesto.';

function parseOrdinaryDraft(uid: string, raw: string): OrdinaryDraft {
  const parsed = JSON.parse(raw);
  const valid = (snapshot: unknown): snapshot is string => validOrdinarySnapshot(uid, snapshot);
  if (
    parsed?.document?.business &&
    raw.length <= MAX_UNCONFIRMED_BYTES &&
    utf8ByteLength(raw) <= MAX_UNCONFIRMED_BYTES
  ) {
    // Older clients could persist an overlong string. Check the shape with bounded strings,
    // but keep the exact original for display; this branch never establishes creation identity.
    const business = parsed.document.business;
    const bounded = (value: unknown, length: number) =>
      typeof value === 'string' ? value.slice(0, length) : value;
    const compatible = JSON.stringify({
      ...parsed,
      document: {
        ...parsed.document,
        business: {
          ...business,
          clientName: bounded(business.clientName, 200),
          address: bounded(business.address, 300),
          date: bounded(business.date, 40),
          budgetNumber:
            typeof business.budgetNumber === 'string'
              ? business.budgetNumber.trim().slice(0, 40)
              : business.budgetNumber,
          ...(business.adjustment &&
            typeof business.adjustment === 'object' && {
              adjustment: {
                ...business.adjustment,
                reason: bounded(business.adjustment.reason, 300),
              },
            }),
        },
      },
    });
    if (valid(compatible)) return { raw, editable: raw, legacy: true, attempt: null };
  }
  if (
    !parsed ||
    parsed.version !== 1 ||
    Object.keys(parsed).length !== 3 ||
    !valid(parsed.editable) ||
    !(
      parsed.attempt === null ||
      (parsed.attempt &&
        (Object.keys(parsed.attempt).length === 2 ||
          (Object.keys(parsed.attempt).length === 3 && parsed.attempt.noWrite === true)) &&
        isOrdinaryBudgetId(parsed.attempt.id) &&
        valid(parsed.attempt.snapshot))
    )
  )
    throw new UserFacingError(DRAFT_COPY_CONFLICT);
  return { raw, editable: parsed.editable, legacy: false, attempt: parsed.attempt };
}

interface UnconfirmedDraftCreation {
  id: string;
  lifetime: DraftLifetime;
  snapshot: string;
  bytes: number;
}

const MAX_UNCONFIRMED_DRAFTS = 3;
const MAX_UNCONFIRMED_BYTES = 16_000_000;
const DRAFT_PENDING_LIMIT =
  'Hay demasiadas altas pendientes. Resuelve un guardado antes de iniciar otro.';
const DRAFT_COPY_CONFLICT =
  'No se pudo cotejar la copia local del borrador. Conservamos ambas copias sin sobrescribirlas.';
const ORDINARY_CREATION_BLOCKED =
  'Esta compilación de prueba no puede guardar presupuestos nuevos. El borrador sigue en el dispositivo.';

/** The server committed the budget; only verifying or clearing the local copy failed. */
export class ConfirmedDraftStorageError extends UserFacingError {
  readonly budgetId: string;
  readonly openBudget: () => boolean;

  constructor(budgetId: string, operation: 'read' | 'remove', openBudget: () => boolean) {
    super(
      `El presupuesto ya está guardado. No se pudo ${operation === 'read' ? 'cotejar' : 'limpiar'} el borrador local.`,
    );
    this.name = 'ConfirmedDraftStorageError';
    this.budgetId = budgetId;
    this.openBudget = openBudget;
  }
}

interface DraftSaveAttempt {
  uid: string;
  session: number;
  key: string;
  scope: string;
  storageKey: string;
  lifetime: DraftLifetime;
  snapshot: string;
  promise: Promise<string>;
}

/** Budgets, the draft editor (also for templates) and their debounced saves. */
export function createBudgetStore({
  repository,
  fetchBudgetList,
  overlay,
  acceptance,
  user,
  drafts,
  creationJournal,
  ordinaryCreation,
}: BudgetStoreOptions) {
  const journal: BudgetCreationJournal | undefined =
    creationJournal &&
    ('journal' in creationJournal
      ? creationJournal.journal
      : createBudgetCreationJournal(creationJournal.storage));
  function draftStorage(key: string) {
    return `${DRAFT_KEY_PREFIX}:${sessionUid()}:${key}`;
  }
  const isOrdinaryScope = (key: string | null) =>
    !!ordinaryCreation && !journal && key === 'budget';
  const isOrdinaryDraft = (key: string | null) => isOrdinaryScope(key) && ordinaryCreation!.enabled;
  function assertNotSuspendedOrdinary(key: string | null) {
    if (!key || !isOrdinaryScope(key) || ordinaryCreation!.enabled) return;
    const uid = sessionUid();
    try {
      if (!uid) throw new Error();
      captureOrdinaryActor(uid)();
      const raw = drafts.getItem(draftStorage(key), uid);
      if (raw === null) return;
      const stored: unknown = JSON.parse(raw);
      if (stored && typeof stored === 'object' && 'document' in stored && !('version' in stored))
        return;
    } catch {
      /* No fallback if a suspended copy cannot be identified safely. */
    }
    throw new UserFacingError(
      'La recuperación del alta está desactivada. No se ha tocado el borrador local.',
    );
  }
  function readOrdinaryDraft(uid: string, key: string): OrdinaryDraft | null {
    try {
      const raw = drafts.getItem(key, uid);
      return raw === null ? null : parseOrdinaryDraft(uid, raw);
    } catch {
      throw new UserFacingError(DRAFT_COPY_CONFLICT);
    }
  }
  function writeOrdinaryDraft(
    uid: string,
    key: string,
    expected: string | null,
    raw: string,
    assertCurrent: () => void,
    ownership?: DraftLifetime['ordinary'],
  ) {
    const parsed = parseOrdinaryDraft(uid, raw);
    try {
      assertCurrent();
      if (drafts.getItem(key, uid) !== expected) throw new Error();
      if (ownership) ownership.writing = raw;
      drafts.setItem(key, raw, uid);
      if (drafts.getItem(key, uid) !== raw) throw new Error();
      assertCurrent();
    } catch {
      throw new UserFacingError(DRAFT_COPY_CONFLICT);
    }
    if (ownership) {
      ownership.confirmed = raw;
      delete ownership.writing;
    }
    return parsed;
  }
  function readOwnedOrdinaryDraft(uid: string, key: string, ownership: DraftLifetime['ordinary']) {
    const stored = ownership && readOrdinaryDraft(uid, key);
    if (
      !ownership ||
      !stored ||
      (stored.raw !== ownership.confirmed && stored.raw !== ownership.writing)
    )
      throw new UserFacingError(DRAFT_COPY_CONFLICT);
    ownership.confirmed = stored.raw;
    delete ownership.writing;
    return stored;
  }
  const encodeOrdinaryDraft = (editable: string, attempt: OrdinaryDraft['attempt'] = null) =>
    JSON.stringify({ version: 1, editable, attempt });
  function captureOrdinaryActor(uid: string) {
    const session = sessionRevision();
    const current = ordinaryCreation!.capture(uid);
    return () => {
      if (!current() || !isSessionCurrent(uid, session))
        throw new UserFacingError('La sesión ha cambiado. Vuelve a abrir el borrador.');
    };
  }
  function protectsOrdinaryDraft(key: string) {
    if (!isOrdinaryDraft(key)) return false;
    const uid = sessionUid();
    try {
      if (!uid) return true;
      captureOrdinaryActor(uid)();
      return !!readOrdinaryDraft(uid, draftStorage(key))?.attempt;
    } catch {
      return true;
    }
  }
  function markStorageConflict(lifetime: DraftLifetime) {
    lifetime.storageConflict = true;
    showToast({ message: DRAFT_COPY_CONFLICT, tone: 'error' });
  }
  function matchesPersistedDraft(storageKey: string, lifetime: DraftLifetime) {
    try {
      if (drafts.getItem(storageKey, sessionUid() ?? undefined) === lifetime.persistedSnapshot)
        return true;
    } catch {
      /* An unavailable copy cannot authorize a write or removal. */
    }
    markStorageConflict(lifetime);
    return false;
  }
  function rememberDraft(key: string | null, record: BudgetRecord | null, replace = false) {
    if (!key) return;
    const uid = sessionUid() ?? undefined;
    const storageKey = draftStorage(key);
    const scope = lifetimeKey(key);
    const pending = unconfirmedCreations.get(scope);
    const lifetime = draftLifetimes.get(scope);
    const tracked =
      record &&
      lifetime &&
      (pending ||
        lifetime.unpersistedEdit ||
        lifetime.storageConflict ||
        lifetime.persistedSnapshot !== undefined);
    if (tracked && lifetime) {
      lifetime.unpersistedEdit = true;
      if (!replace && (lifetime.storageConflict || !matchesPersistedDraft(storageKey, lifetime)))
        return;
    }
    try {
      assertNotSuspendedOrdinary(key);
      if (record) {
        const raw = JSON.stringify(record);
        drafts.setItem(storageKey, raw, uid);
        if (lifetime && tracked) {
          if (drafts.getItem(storageKey, uid) !== raw) {
            markStorageConflict(lifetime);
            return;
          }
          delete lifetime.unpersistedEdit;
          if (pending)
            lifetime.persistedSnapshot = raw === pending.snapshot ? pending.snapshot : raw;
          else delete lifetime.persistedSnapshot;
        }
      } else drafts.removeItem(storageKey, uid);
    } catch {
      /* Storage can be unavailable in private mode. */
    }
  }
  function recoverDraft(key: string, kind: ConstructionDocument['kind']) {
    const uid = sessionUid();
    const guarded = journal && uid && isCreationKey(key);
    try {
      const raw = drafts.getItem(draftStorage(key), uid ?? undefined);
      if (raw === null) return { raw, record: null };
      if (guarded && !isBudgetCreationDraftSnapshot({ uid, draftKey: key }, raw))
        throw new BudgetCreationJournalError('corrupt');
      if (raw) {
        const parsed = JSON.parse(raw) as BudgetRecord;
        if (
          parsed?.document?.kind === kind &&
          !validateConstructionContent(parsed.document).length &&
          documentTotals(parsed.document).valid
        )
          return { raw, record: parsed };
      }
      if (guarded) throw new BudgetCreationJournalError('corrupt');
    } catch (error) {
      if (guarded) {
        if (error instanceof BudgetCreationJournalError) throw error;
        throw new BudgetCreationJournalError('storage');
      }
      /* Keep the valid server/default document. */
    }
    return undefined;
  }

  const revisions = new RevisionTracker();
  const queue = new WriteQueue<BudgetRecord>('budget:', async (key, record) => {
    const uid = key.split('/')[0]!;
    const expected = revisions.get(key) ?? record.revision;
    try {
      const revision = await repository.saveBudget(uid, record, expected);
      revisions.set(key, revision);
      if (isSessionCurrent(uid, sessionRevision()))
        store.setState((state) => ({
          records: state.records.map((item) =>
            item.id === record.id ? { ...item, revision } : item,
          ),
          conflicts: state.conflicts.filter((id) => id !== record.id),
        }));
    } catch (error) {
      if (error instanceof RevisionConflictError)
        store.setState((state) => ({
          conflicts: [...new Set([...state.conflicts, record.id])],
        }));
      throw error;
    }
  });
  const getAcceptanceApi = acceptance;
  let draftSave: DraftSaveAttempt | null = null;
  let ordinaryResolution: symbol | undefined;
  const draftLifetimes = new Map<string, DraftLifetime>();
  const replacementReads = new WeakMap<OrdinaryDraftReplacement, string | null>();
  // Session-only: a rejected response does not prove that the server did not commit this ID.
  const unconfirmedCreations = new Map<string, UnconfirmedDraftCreation>();
  const lifetimeKey = (key: string) => `${sessionRevision()}:${draftStorage(key)}`;
  // Only for synchronous editor guards. Save always checks the slot again.
  const knownEmptyJournalSlots = new Set<string>();
  let draftOpenGeneration = 0;
  let draftSaveGeneration = 0;
  const invalidateDraft = () => {
    draftSaveGeneration += 1;
    return ++draftOpenGeneration;
  };
  let creationEditorScope: string | null = null;
  const isCreationKey = (key: string) => key === 'budget' || key.startsWith('budget:lead:');
  const protectsJournalDraft = (key: string) => {
    if (!journal || !isCreationKey(key)) return false;
    if (!journal.hasPrepared) return !knownEmptyJournalSlots.has(lifetimeKey(key));
    const uid = sessionUid();
    if (!uid) return true;
    try {
      return journal.hasPrepared({ uid, draftKey: key });
    } catch {
      return true;
    }
  };
  const ownsCreationEditor = (key: string | null) =>
    !key ||
    (!isOrdinaryDraft(key) && (!journal || !isCreationKey(key))) ||
    creationEditorScope === lifetimeKey(key);
  function holdsLocalCopy(lifetime: DraftLifetime) {
    return !!(lifetime.storageConflict || lifetime.parkedDraft || lifetime.unpersistedEdit);
  }
  function occupiedDraftSlots() {
    return (
      unconfirmedCreations.size +
      [...draftLifetimes].filter(
        ([scope, lifetime]) => !unconfirmedCreations.has(scope) && holdsLocalCopy(lifetime),
      ).length
    );
  }
  function releaseUnconfirmed(scope: string) {
    unconfirmedCreations.delete(scope);
    const lifetime = draftLifetimes.get(scope);
    if (lifetime && !lifetime.storageConflict && !lifetime.unpersistedEdit)
      delete lifetime.persistedSnapshot;
  }
  let loadGeneration = 0;
  let resetGeneration = 0;
  registerFlusher(async () => {
    await draftSave?.promise;
  });
  function clearBudgetWrites() {
    queue.clear();
    revisions.clear();
    draftSave = null;
    ordinaryResolution = undefined;
    draftLifetimes.clear();
    unconfirmedCreations.clear();
    knownEmptyJournalSlots.clear();
    creationEditorScope = null;
    invalidateDraft();
  }
  const initial = {
    records: [] as BudgetRecord[],
    legacyCount: 0,
    legacyEntries: [] as BudgetOverlayList['legacyEntries'],
    listIssues: [] as BudgetOverlayList['issues'],
    historyConfirmed: false,
    activeBudgetId: null as string | null,
    draft: null as BudgetRecord | null,
    draftKey: null as string | null,
    loaded: false,
    draftDirty: false,
    savingDraft: false,
    ordinaryAttemptPending: false,
    conflicts: [] as string[],
  };
  const store = createStore<BudgetState>()((set, get) => {
    const edit = (updater: (document: ConstructionDocument) => ConstructionDocument) => {
      if (get().savingDraft || !ownsCreationEditor(get().draftKey)) return;
      const current = activeRecord(get());
      if (!current || current.acceptedAt || current.projectId) return;
      const document = updater(current.document);
      if (document === current.document) return;
      const totals = documentTotals(document);
      if (!totals.valid) throw new Error(totals.issues[0]?.message ?? 'Revisa el presupuesto.');
      const next = { ...current, document };
      if (get().draft) {
        const key = get().draftKey;
        if (key && isOrdinaryDraft(key)) {
          const uid = sessionUid();
          if (!uid) return;
          const assertCurrent = captureOrdinaryActor(uid);
          try {
            const storageKey = draftStorage(key);
            assertCurrent();
            const editable = JSON.stringify(next);
            if (!validOrdinarySnapshot(uid, editable))
              throw new UserFacingError(INVALID_ORDINARY_EDIT);
            const ownership = draftLifetimes.get(lifetimeKey(key))?.ordinary;
            const stored = readOwnedOrdinaryDraft(uid, storageKey, ownership);
            const raw = stored.legacy ? editable : encodeOrdinaryDraft(editable, stored.attempt);
            writeOrdinaryDraft(uid, storageKey, stored.raw, raw, assertCurrent, ownership);
          } catch (error) {
            // Keep the edit visible, but Save must not fall back to the older copy on disk.
            try {
              assertCurrent();
            } catch {
              return;
            }
            showToast({
              message: error instanceof UserFacingError ? error.message : DRAFT_COPY_CONFLICT,
              tone: 'error',
            });
          }
          set({ draft: next, draftDirty: true });
          return;
        }
        const scope = key && lifetimeKey(key);
        if (scope && !unconfirmedCreations.has(scope)) {
          const lifetime = draftLifetimes.get(scope);
          if (
            lifetime?.confirmedId &&
            lifetime.persistedSnapshot === undefined &&
            !lifetime.unpersistedEdit
          ) {
            if (!holdsLocalCopy(lifetime) && occupiedDraftSlots() >= MAX_UNCONFIRMED_DRAFTS) {
              showToast({ message: DRAFT_PENDING_LIMIT, tone: 'error' });
              return;
            }
            lifetime.persistedSnapshot = JSON.stringify(current);
          }
        }
        set({ draft: next, draftDirty: true });
        if (ownsCreationEditor(key)) rememberDraft(key, next);
      } else {
        set((s) => ({ records: s.records.map((b) => (b.id === next.id ? next : b)) }));
        const uid = sessionUid();
        if (uid) {
          const key = `${uid}/${next.id}`;
          if (revisions.get(key) === undefined) revisions.set(key, current.revision);
          queue.schedule(key, next);
        }
      }
    };
    const totals = () => {
      const record = activeRecord(get());
      return record
        ? documentTotals(record.document)
        : { raw: 0, subtotal: 0, iva: 0, total: 0, nodes: new Map() };
    };
    const parkProtectedDraft = (discard = false) => {
      const { draft, draftKey } = get();
      if (!draft || !draftKey || !ownsCreationEditor(draftKey)) return false;
      const scope = lifetimeKey(draftKey);
      const current = draftLifetimes.get(scope);
      if (isOrdinaryDraft(draftKey)) return protectsOrdinaryDraft(draftKey);
      if (
        !unconfirmedCreations.has(scope) &&
        !protectsJournalDraft(draftKey) &&
        !current?.storageConflict &&
        (discard || !current?.unpersistedEdit)
      )
        return false;
      const lifetime = current ?? {};
      lifetime.parkedDraft = draft;
      draftLifetimes.set(scope, lifetime);
      return true;
    };
    const removeDraft = (key: string | null) => {
      if (!key) return true;
      try {
        assertNotSuspendedOrdinary(key);
      } catch {
        return false;
      }
      if (isOrdinaryDraft(key)) {
        const uid = sessionUid();
        if (!uid) return false;
        try {
          const assertCurrent = captureOrdinaryActor(uid);
          const storageKey = draftStorage(key);
          assertCurrent();
          const stored = readOwnedOrdinaryDraft(
            uid,
            storageKey,
            draftLifetimes.get(lifetimeKey(key))?.ordinary,
          );
          if (stored.attempt || stored.editable !== JSON.stringify(get().draft)) return false;
          if (stored) {
            drafts.removeItem(storageKey, uid);
            if (drafts.getItem(storageKey, uid) !== null) return false;
          }
        } catch {
          return false;
        }
        return true;
      }
      const scope = lifetimeKey(key);
      const lifetime = draftLifetimes.get(scope);
      if (lifetime?.storageConflict) return false;
      if (protectsJournalDraft(key))
        throw new UserFacingError('Resuelve el guardado del borrador antes de sustituirlo.');
      if (unconfirmedCreations.has(scope) && draftSave?.scope !== scope)
        throw new UserFacingError('Resuelve el guardado del borrador antes de sustituirlo.');
      if (lifetime?.unpersistedEdit) {
        const storageKey = draftStorage(key);
        if (!matchesPersistedDraft(storageKey, lifetime)) return false;
        try {
          if (lifetime.persistedSnapshot !== null) {
            const uid = sessionUid() ?? undefined;
            drafts.removeItem(storageKey, uid);
            if (drafts.getItem(storageKey, uid) !== null) {
              markStorageConflict(lifetime);
              return false;
            }
          }
        } catch {
          markStorageConflict(lifetime);
          return false;
        }
        draftLifetimes.delete(scope);
      } else {
        draftLifetimes.delete(scope);
        rememberDraft(key, null);
      }
      return true;
    };
    const openDraft = (
      key: string,
      record: BudgetRecord,
      { restoreOnly = false, replace = false } = {},
    ) => {
      const scope = lifetimeKey(key);
      const pending = unconfirmedCreations.get(scope);
      const lifetime = draftLifetimes.get(scope) ?? (pending && replace ? {} : undefined);
      if (lifetime) draftLifetimes.set(scope, lifetime);
      const parked = lifetime?.parkedDraft;
      const storage = recoverDraft(key, record.document.kind);
      const saved = storage?.record;
      const submitted =
        !saved && !parked && pending && pending.lifetime === lifetime
          ? (JSON.parse(pending.snapshot) as BudgetRecord)
          : null;
      if (restoreOnly && !saved && !parked && !submitted) return;
      if (get().draftKey !== key) parkProtectedDraft();
      const protectedCopy = !!pending || !!lifetime?.storageConflict || !!lifetime?.unpersistedEdit;
      const parkedSnapshot = parked && JSON.stringify(parked);
      const known = lifetime?.persistedSnapshot;
      const memoryAhead = !!parked && parkedSnapshot !== known;
      const conflict =
        !replace &&
        protectedCopy &&
        (!storage ||
          (!!parked &&
            storage.raw !== parkedSnapshot &&
            storage.raw !== known &&
            (memoryAhead || storage.raw === null)));
      const persisted =
        conflict || (protectedCopy && memoryAhead && storage?.raw === known) ? null : saved;
      const restored = persisted ?? parked ?? submitted ?? record;
      if (lifetime) {
        delete lifetime.parkedDraft;
        if (conflict) markStorageConflict(lifetime);
        else if (protectedCopy && storage && !replace) {
          delete lifetime.storageConflict;
          if (storage.raw !== null && storage.raw === parkedSnapshot)
            delete lifetime.unpersistedEdit;
          if (pending || lifetime.unpersistedEdit)
            lifetime.persistedSnapshot =
              pending && storage.raw === pending.snapshot ? pending.snapshot : storage.raw;
          else delete lifetime.persistedSnapshot;
        }
      }
      if (journal && isCreationKey(key)) creationEditorScope = scope;
      set({
        draft: restored,
        draftKey: key,
        ordinaryAttemptPending: false,
        draftDirty:
          protectedCopy ||
          JSON.stringify(restored) !== JSON.stringify(record) ||
          (key === 'budget' && record.document.tree.length > 0),
        activeBudgetId: null,
      });
      if (ownsCreationEditor(key) && (replace || (!parked && !protectedCopy)))
        rememberDraft(key, restored, replace);
    };
    const openOrdinaryDraft = (
      record: BudgetRecord,
      restoreOnly = false,
      replace = false,
      approvedRaw?: string | null,
    ) => {
      const uid = sessionUid();
      if (!uid) throw new UserFacingError('Inicia sesión para continuar.');
      const assertCurrent = captureOrdinaryActor(uid);
      const storageKey = draftStorage('budget');
      assertCurrent();
      let stored = readOrdinaryDraft(uid, storageKey);
      if (replace) {
        if (stored?.attempt || draftSave || get().savingDraft)
          throw new UserFacingError('Resuelve el guardado del borrador antes de sustituirlo.');
        if (approvedRaw === undefined && (stored || (get().draftKey === 'budget' && get().draft)))
          throw new UserFacingError('Confirma el reemplazo del borrador anterior.');
        if (approvedRaw !== undefined && (stored?.raw ?? null) !== approvedRaw)
          throw new UserFacingError('El borrador ha cambiado. Vuelve a revisarlo.');
      }
      if (restoreOnly && !stored) return;
      if (get().draftKey !== 'budget') parkProtectedDraft();
      const restored = stored && !replace ? (JSON.parse(stored.editable) as BudgetRecord) : record;
      if (!stored || replace)
        stored = writeOrdinaryDraft(
          uid,
          storageKey,
          stored?.raw ?? null,
          encodeOrdinaryDraft(JSON.stringify(record)),
          assertCurrent,
        );
      assertCurrent();
      if (replace) invalidateDraft();
      creationEditorScope = lifetimeKey('budget');
      draftLifetimes.set(creationEditorScope, { ordinary: { confirmed: stored!.raw } });
      set({
        draft: restored,
        draftKey: 'budget',
        ordinaryAttemptPending: !!stored?.attempt,
        activeBudgetId: null,
        draftDirty:
          !!stored?.attempt ||
          JSON.stringify(restored) !== JSON.stringify(record) ||
          record.document.tree.length > 0,
      });
    };
    const replaceDraft = (key: string, record: BudgetRecord, proof?: OrdinaryDraftReplacement) => {
      assertNotSuspendedOrdinary(key);
      if (isOrdinaryDraft(key)) {
        if (proof && (!replacementReads.has(proof) || !proof.isCurrent()))
          throw new UserFacingError('El borrador ha cambiado. Vuelve a revisarlo.');
        const approvedRaw = proof && replacementReads.get(proof);
        if (proof) replacementReads.delete(proof);
        return openOrdinaryDraft(record, false, true, approvedRaw);
      }
      if (!removeDraft(key)) throw new UserFacingError(DRAFT_COPY_CONFLICT);
      invalidateDraft();
      openDraft(key, record, { replace: true });
    };
    const openCreationDraft = (
      key: string,
      record: BudgetRecord,
      restoreOnly?: boolean,
      stillOpen = () => true,
    ) => {
      if (!stillOpen()) return;
      assertNotSuspendedOrdinary(key);
      if (get().draft && get().draftKey === key && ownsCreationEditor(key)) {
        // Supersede a pending open, without invalidating the unchanged editor's save.
        draftOpenGeneration += 1;
        return;
      }
      const generation = invalidateDraft();
      if (isOrdinaryDraft(key)) return openOrdinaryDraft(record, restoreOnly);
      if (!journal) return openDraft(key, record, { restoreOnly });
      const uid = sessionUid();
      const session = sessionRevision();
      if (!uid) return;
      const scope = lifetimeKey(key);
      knownEmptyJournalSlots.delete(scope);
      const { draft, activeBudgetId } = get();
      const current = () =>
        generation === draftOpenGeneration &&
        stillOpen() &&
        isSessionCurrent(uid, session) &&
        get().draft === draft &&
        get().activeBudgetId === activeBudgetId;
      return journal.read({ uid, draftKey: key }).then(
        (prepared) => {
          if (!current()) return;
          if (prepared && !unconfirmedCreations.has(scope)) {
            const lifetime = draftLifetimes.get(scope) ?? {};
            draftLifetimes.set(scope, lifetime);
            unconfirmedCreations.set(scope, {
              id: prepared.attemptId,
              snapshot: prepared.snapshot,
              bytes: utf8ByteLength(prepared.snapshot),
              lifetime,
            });
          }
          openDraft(key, record, { restoreOnly });
          if (!prepared && generation === draftOpenGeneration && isSessionCurrent(uid, session))
            knownEmptyJournalSlots.add(scope);
        },
        (error: unknown) => {
          if (current()) throw error;
        },
      );
    };
    const applyRemote = (id: string, patch: Partial<BudgetRecord>) =>
      set((state) => ({
        records: state.records.map((record) =>
          record.id === id ? { ...record, ...patch } : record,
        ),
      }));
    return {
      ...initial,
      loadBudgets: async (uid) => {
        const revision = sessionRevision();
        if (!isSessionCurrent(uid, revision)) return false;
        const generation = ++loadGeneration;
        const current = () => generation === loadGeneration && isSessionCurrent(uid, revision);
        if (overlay) set({ historyConfirmed: false });
        try {
          const result = await withTimeout(
            overlay
              ? overlay.fetchBudgetOverlay(uid)
              : (fetchBudgetList
                  ? fetchBudgetList(uid)
                  : repository.fetchBudgets(uid).then((records) => ({ records, legacyCount: 0 }))
                ).then((list) => ({ ...list, legacyEntries: [], issues: [] })),
          );
          if (!current()) return false;
          const { records, legacyCount } = result;
          records.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          for (const record of records) revisions.set(`${uid}/${record.id}`, record.revision);
          set({
            records,
            legacyCount,
            loaded: true,
            legacyEntries: result.legacyEntries,
            listIssues: result.issues,
            historyConfirmed: !!overlay && result.issues.length === 0,
          });
          return true;
        } catch (error) {
          if (!current()) return false;
          throw error;
        }
      },
      readBudgetConsultation: async (uid, id) => {
        const revision = sessionRevision();
        const generation = resetGeneration;
        const current = () => generation === resetGeneration && isSessionCurrent(uid, revision);
        if (!current()) return null;
        if (!overlay) throw new Error('Consulta no disponible.');
        try {
          const result = await withTimeout(overlay.fetchBudgetConsultation(uid, id));
          return current() ? result : null;
        } catch (error) {
          if (!current()) return null;
          throw error;
        }
      },
      startDraft: (restoreOnly, stillOpen) =>
        openCreationDraft('budget', draftRecord(newBudgetDocument()), restoreOnly, stillOpen),
      startDraftFromLead: (lead, restoreOnly, stillOpen) => {
        const key = `budget:lead:${lead.id}`;
        return openCreationDraft(
          key,
          draftRecord(newBudgetDocument({ clientName: lead.contact.name }), {
            sourceLeadId: lead.id,
          }),
          restoreOnly,
          stillOpen,
        );
      },
      inspectOrdinaryReplacement: () => {
        if (!isOrdinaryDraft('budget')) return undefined;
        const uid = sessionUid();
        if (!uid) throw new UserFacingError('Inicia sesión para continuar.');
        const actor = captureOrdinaryActor(uid);
        actor();
        const key = draftStorage('budget');
        const old = readOrdinaryDraft(uid, key);
        const { draft, draftKey, activeBudgetId } = get();
        const generation = draftSaveGeneration;
        if (old?.attempt || get().savingDraft)
          throw new UserFacingError('Resuelve el guardado del borrador antes de sustituirlo.');
        const raw = old?.raw ?? null;
        const proof = {
          needsReplacement: raw !== null || (draftKey === 'budget' && draft !== null),
          isCurrent() {
            try {
              actor();
              const next = get();
              return (
                generation === draftSaveGeneration &&
                !next.savingDraft &&
                next.draft === draft &&
                next.draftKey === draftKey &&
                next.activeBudgetId === activeBudgetId &&
                drafts.getItem(key, uid) === raw
              );
            } catch {
              return false;
            }
          },
        };
        replacementReads.set(proof, raw);
        return proof;
      },
      startDraftFromTemplate: (template, proof) => {
        const { business } = template.document;
        const document = cloneAsKind(
          template.document,
          'budget',
          emptyBusiness({
            date: today(),
            ivaRate: business.ivaRate,
            ...(business.adjustment ? { adjustment: { ...business.adjustment } } : {}),
          }),
        );
        replaceDraft('budget', draftRecord(document), proof);
      },
      startDraftFromBudget: (id, proof) => {
        const source = get().records.find((budget) => budget.id === id);
        if (!source) throw new Error('No se ha encontrado el presupuesto.');
        const document = cloneAsKind(source.document, 'budget', {
          ...source.document.business,
          date: today(),
          budgetNumber: '',
        });
        replaceDraft('budget', draftRecord(document), proof);
      },
      startDraftFromDocument: (document) => {
        if (document.kind !== 'budget') throw new Error('El documento no es un presupuesto.');
        replaceDraft('budget', draftRecord(structuredClone(document)));
        set({ draftDirty: true });
      },
      inspectBc3Draft: () => {
        assertNotSuspendedOrdinary('budget');
        const uid = sessionUid();
        const session = sessionRevision();
        const generation = resetGeneration;
        if (!uid) throw new UserFacingError('Inicia sesión para importar el presupuesto.');
        const { draft, draftKey, draftDirty, savingDraft, activeBudgetId } = get();
        if (
          savingDraft ||
          draftSave ||
          protectsOrdinaryDraft('budget') ||
          protectsJournalDraft('budget') ||
          unconfirmedCreations.has(lifetimeKey('budget')) ||
          draftLifetimes.get(lifetimeKey('budget'))?.storageConflict ||
          draftLifetimes.get(lifetimeKey('budget'))?.unpersistedEdit ||
          draftLifetimes.get(lifetimeKey('budget'))?.confirmedId
        )
          throw new UserFacingError('Resuelve el guardado del borrador antes de sustituirlo.');
        if (activeBudgetId || (draftKey !== null && draftKey !== 'budget') || draft?.sourceLeadId)
          throw new UserFacingError('Cierra el otro presupuesto antes de importar el BC3.');
        const key = draftStorage('budget');
        const read = () => {
          try {
            return drafts.getItem(key, uid);
          } catch {
            throw new UserFacingError('No se pudo comprobar el borrador de este dispositivo.');
          }
        };
        const raw = read();
        const needsReplacement = raw !== null || draft !== null || draftDirty;
        const isCurrent = () => {
          if (!isSessionCurrent(uid, session) || resetGeneration !== generation) return false;
          const live = get();
          if (
            live.draft !== draft ||
            live.draftKey !== draftKey ||
            live.draftDirty !== draftDirty ||
            live.activeBudgetId !== activeBudgetId ||
            live.savingDraft ||
            draftSave ||
            protectsOrdinaryDraft('budget') ||
            protectsJournalDraft('budget') ||
            unconfirmedCreations.has(lifetimeKey('budget')) ||
            draftLifetimes.get(lifetimeKey('budget'))?.storageConflict ||
            draftLifetimes.get(lifetimeKey('budget'))?.unpersistedEdit ||
            draftLifetimes.get(lifetimeKey('budget'))?.confirmedId
          )
            return false;
          try {
            return read() === raw;
          } catch {
            return false;
          }
        };
        return {
          needsReplacement,
          isCurrent,
          start(document, replace) {
            if (!isCurrent())
              throw new UserFacingError('El borrador ha cambiado. Revisa el archivo de nuevo.');
            if (needsReplacement && !replace)
              throw new UserFacingError('Confirma el reemplazo del borrador anterior.');
            if (document.kind !== 'budget' || !hasBc3Items(document))
              throw new UserFacingError('El archivo no contiene un presupuesto con partidas.');
            const issue = validateConstructionContent(document)[0];
            const totals = documentTotals(document);
            if (issue || !totals.valid)
              throw new UserFacingError(issue?.message ?? 'Revisa los importes del presupuesto.');
            encodeContent(contentOf(document));
            const record = draftRecord(structuredClone(document));
            if (isOrdinaryDraft('budget')) {
              openOrdinaryDraft(record, false, true, raw);
              set({ draftDirty: true });
              return;
            }
            try {
              drafts.setItem(key, JSON.stringify(record), uid);
            } catch {
              throw new UserFacingError('No se pudo guardar el borrador en este dispositivo.');
            }
            invalidateDraft();
            if (journal) creationEditorScope = lifetimeKey('budget');
            draftLifetimes.delete(lifetimeKey('budget'));
            set({ draft: record, draftKey: 'budget', draftDirty: true, activeBudgetId: null });
          },
        };
      },
      acceptBudget: async (id) => {
        const uid = sessionUid();
        if (!uid) throw new Error('Inicia sesión para continuar.');
        const session = sessionRevision();
        await queue.flush();
        if (!isSessionCurrent(uid, session)) return;
        const source = get().records.find((budget) => budget.id === id);
        if (!source) throw new Error('No se ha encontrado el presupuesto.');
        if (get().conflicts.includes(id)) throw new RevisionConflictError();
        assertPublishable(source);
        const acceptedAt = source.acceptedAt ?? new Date().toISOString();
        const key = `${uid}/${id}`;
        const api = await getAcceptanceApi();
        if (!isSessionCurrent(uid, session)) return;
        const revision = await api.acceptBudget(
          uid,
          id,
          acceptedAt,
          revisions.get(key) ?? source.revision,
        );
        if (!isSessionCurrent(uid, session)) return;
        revisions.set(key, revision);
        applyRemote(id, { acceptedAt, revision });
      },
      withdrawBudgetAcceptance: async (id) => {
        const uid = sessionUid();
        if (!uid) throw new Error('Inicia sesión para continuar.');
        const session = sessionRevision();
        const api = await getAcceptanceApi();
        if (!isSessionCurrent(uid, session)) return;
        const revision = await api.withdrawBudgetAcceptance(uid, id);
        if (!isSessionCurrent(uid, session)) return;
        revisions.set(`${uid}/${id}`, revision);
        if (isSessionCurrent(uid, session))
          set((state) => ({
            records: state.records.map((budget) => {
              if (budget.id !== id) return budget;
              const updated = { ...budget, revision };
              delete updated.acceptedAt;
              return updated;
            }),
          }));
      },
      linkProject: (id, projectId, revision) => {
        const uid = sessionUid();
        if (uid && revision) revisions.set(`${uid}/${id}`, revision);
        applyRemote(id, { projectId, ...(revision ? { revision } : {}) });
      },
      syncLinkedProjectMetadata: (id, metadata, revision) => {
        const uid = sessionUid();
        if (uid && revision) revisions.set(`${uid}/${id}`, revision);
        set((state) => ({
          records: state.records.map((budget) =>
            budget.id === id && budget.projectId
              ? {
                  ...budget,
                  ...(revision ? { revision } : {}),
                  document: {
                    ...budget.document,
                    business: { ...budget.document.business, ...metadata },
                  },
                }
              : budget,
          ),
        }));
      },
      loadTemplateForEditing: (template) =>
        openDraft(
          `template:${template?.id || 'new'}`,
          draftRecord(
            template ? structuredClone(template.document) : createEmptyDocument('template'),
            template ? { id: template.id, createdAt: template.createdAt } : {},
          ),
        ),
      saveDraft: () => {
        const draft = get().draft;
        const uid = sessionUid();
        const session = sessionRevision();
        const key = get().draftKey;
        if (!draft || !uid || (key !== 'budget' && !key?.startsWith('budget:lead:')))
          return Promise.resolve('');
        if (ordinaryCreation?.blocked)
          return Promise.reject(
            new UserFacingError(
              ordinaryCreation.blockedReason
                ? `${ORDINARY_CREATION_BLOCKED} (código: ${ordinaryCreation.blockedReason})`
                : ORDINARY_CREATION_BLOCKED,
            ),
          );
        try {
          assertNotSuspendedOrdinary(key);
        } catch (error) {
          return Promise.reject(error);
        }
        if (!ownsCreationEditor(key))
          return Promise.reject(new BudgetCreationJournalError('stale'));
        const scope = lifetimeKey(key);
        const lifetime = draftLifetimes.get(scope) ?? {};
        if (lifetime.storageConflict)
          return Promise.reject(new UserFacingError(DRAFT_COPY_CONFLICT));
        if (draftSave) {
          if (
            draftSave.uid === uid &&
            draftSave.session === session &&
            draftSave.key === key &&
            draftSave.lifetime === lifetime &&
            draftSave.snapshot === JSON.stringify(draft)
          )
            return draftSave.promise;
          return Promise.reject(new UserFacingError('Ya se está guardando otro borrador.'));
        }
        if (lifetime.unpersistedEdit && !matchesPersistedDraft(draftStorage(key), lifetime))
          return Promise.reject(new UserFacingError(DRAFT_COPY_CONFLICT));
        const snapshot = JSON.stringify(draft);
        const ordinary = isOrdinaryDraft(key);
        if (ordinary && get().savingDraft)
          return Promise.reject(new UserFacingError('Ya se está revisando el alta anterior.'));
        const assertOrdinaryActor = ordinary ? captureOrdinaryActor(uid) : undefined;
        const checkNew = () => {
          encodeContent(contentOf(draft.document));
          const bytes = utf8ByteLength(snapshot);
          if (
            (!holdsLocalCopy(lifetime) && occupiedDraftSlots() >= MAX_UNCONFIRMED_DRAFTS) ||
            bytes +
              [...unconfirmedCreations.values()].reduce((total, entry) => total + entry.bytes, 0) >
              MAX_UNCONFIRMED_BYTES
          )
            throw new UserFacingError(DRAFT_PENDING_LIMIT);
          return bytes;
        };
        const begin = () => {
          const retry = unconfirmedCreations.get(scope);
          const retryId = retry?.id ?? lifetime.confirmedId;
          if (!retryId && !user.canCreateBudget())
            throw new Error('Has alcanzado el límite de tu plan.');
          const bytes = retry?.bytes ?? checkNew();
          const creation = retry ?? { id: retryId ?? generateId(), lifetime, snapshot, bytes };
          if (!retry) {
            try {
              const raw = drafts.getItem(draftStorage(key), uid);
              if (raw === null || raw === snapshot)
                lifetime.persistedSnapshot = raw === null ? null : snapshot;
            } catch {
              /* Leave the local copy unverified. */
            }
          }
          draftLifetimes.set(scope, lifetime);
          unconfirmedCreations.set(scope, creation);
          return { creation, retry };
        };
        let legacy: ReturnType<typeof begin> | undefined;
        if (!journal && !ordinary) {
          try {
            legacy = begin();
          } catch (error) {
            return Promise.reject(error);
          }
        }
        const journalScope: BudgetCreationScope = { uid, draftKey: key };
        const generation = resetGeneration;
        const editorGeneration = draftSaveGeneration;
        draftLifetimes.set(scope, lifetime);
        const isCurrent = () =>
          draftSave === attempt && resetGeneration === generation && isSessionCurrent(uid, session);
        const canDispatch = () =>
          isCurrent() &&
          editorGeneration === draftSaveGeneration &&
          get().draft === draft &&
          get().draftKey === key;
        const assertCurrent = () => {
          if (!canDispatch()) throw new BudgetCreationJournalError('stale');
          assertOrdinaryActor?.();
        };
        const attempt: DraftSaveAttempt = {
          uid,
          session,
          key,
          scope,
          storageKey: draftStorage(key),
          lifetime,
          snapshot,
          promise: Promise.resolve().then(async () => {
            try {
              if (!isCurrent()) return '';
              if (ordinary) {
                assertCurrent();
                if (!validOrdinarySnapshot(uid, snapshot))
                  throw new UserFacingError(INVALID_ORDINARY_EDIT);
                let stored = readOwnedOrdinaryDraft(uid, attempt.storageKey, lifetime.ordinary);
                if (stored.legacy)
                  throw new UserFacingError(
                    'No se puede confirmar el alta de un borrador anterior. Revisa tus presupuestos antes de descartarlo.',
                  );
                if (stored.editable !== snapshot)
                  stored = writeOrdinaryDraft(
                    uid,
                    attempt.storageKey,
                    stored.raw,
                    encodeOrdinaryDraft(snapshot, stored.attempt),
                    assertCurrent,
                    lifetime.ordinary,
                  );
                const firstDispatch = !stored.attempt;
                if (firstDispatch) {
                  if (!user.canCreateBudget())
                    throw new UserFacingError('Has alcanzado el límite de tu plan.');
                  checkNew();
                  stored = writeOrdinaryDraft(
                    uid,
                    attempt.storageKey,
                    stored.raw,
                    encodeOrdinaryDraft(snapshot, {
                      id: `${ORDINARY_BUDGET_ID_PREFIX}${generateId()}`,
                      snapshot,
                    }),
                    assertCurrent,
                    lifetime.ordinary,
                  );
                }
                const submitted = stored.attempt!;
                set({ ordinaryAttemptPending: true });
                if (submitted.noWrite)
                  throw new UserFacingError('Revisa el alta anterior antes de volver a guardar.');
                const pending = {
                  ...(JSON.parse(submitted.snapshot) as BudgetRecord),
                  id: submitted.id,
                };
                const assertExactAttempt = () => {
                  assertCurrent();
                  try {
                    if (drafts.getItem(attempt.storageKey, uid) !== stored.raw) throw new Error();
                  } catch {
                    throw new UserFacingError(DRAFT_COPY_CONFLICT);
                  }
                };
                assertExactAttempt();
                const contrastOnly = submitted.snapshot !== snapshot;
                const { record } = await repository
                  .createBudget(uid, pending, assertExactAttempt, contrastOnly)
                  .catch((error: unknown) => {
                    // This proof belongs only to a newly prepared, never previously dispatched ID.
                    if (
                      firstDispatch &&
                      (error instanceof BudgetCreationNoWriteError ||
                        error instanceof OfflineMutationError)
                    ) {
                      assertExactAttempt();
                      writeOrdinaryDraft(
                        uid,
                        attempt.storageKey,
                        stored.raw,
                        encodeOrdinaryDraft(snapshot, { ...submitted, noWrite: true }),
                        assertCurrent,
                        lifetime.ordinary,
                      );
                    }
                    throw error;
                  });
                assertExactAttempt();
                if (
                  !confirmsDraft(pending, record) ||
                  !Number.isSafeInteger(record.number) ||
                  record.number <= 0 ||
                  record.revision !== 1
                )
                  throw new UserFacingError('No se ha podido confirmar el alta del borrador.');
                if (contrastOnly)
                  throw new UserFacingError(
                    'El presupuesto ya existe, pero los cambios del borrador no se han guardado.',
                  );
                try {
                  drafts.removeItem(attempt.storageKey, uid);
                  if (drafts.getItem(attempt.storageKey, uid) !== null) throw new Error();
                } catch {
                  throw new UserFacingError(DRAFT_COPY_CONFLICT);
                }
                assertCurrent();
                draftLifetimes.delete(scope);
                revisions.set(`${uid}/${record.id}`, record.revision);
                ordinaryCreation!.acknowledgeBudgetCreation(uid, session, {
                  id: record.id,
                  number: record.number,
                });
                assertCurrent();
                set((state) => ({
                  records: [...state.records.filter((b) => b.id !== record.id), record],
                  activeBudgetId: state.activeBudgetId ?? record.id,
                  draft: null,
                  draftKey: null,
                  draftDirty: false,
                  ordinaryAttemptPending: false,
                }));
                return record.id;
              }
              let prepared: BudgetCreationAttempt | null = null;
              let creation: UnconfirmedDraftCreation;
              let pending: BudgetRecord;
              let result: { record: BudgetRecord; userData?: UserData };
              if (journal && creationJournal) {
                // Until the latest read/CAS settles, absence is not known to synchronous guards.
                knownEmptyJournalSlots.delete(scope);
                prepared = await journal.read(journalScope);
                assertCurrent();
                if (prepared) {
                  // Reusing an ID for a write could recreate a deleted root and consume quota.
                  creation = {
                    id: prepared.attemptId,
                    lifetime: unconfirmedCreations.get(scope)?.lifetime ?? lifetime,
                    snapshot: prepared.snapshot,
                    bytes: utf8ByteLength(prepared.snapshot),
                  };
                  unconfirmedCreations.set(scope, creation);
                  pending = budgetCreationRecord(prepared);
                  const confirmation = await withTimeout(
                    creationJournal.confirm(prepared, pending, assertCurrent),
                  ).catch((error: unknown): BudgetCreationConfirmation => {
                    if (error instanceof BudgetCreationJournalError) throw error;
                    return { kind: 'indeterminate' };
                  });
                  assertCurrent();
                  if (confirmation.kind !== 'confirmed')
                    throw new UserFacingError('No se ha podido confirmar el alta del borrador.');
                  result = { record: confirmation.record };
                } else {
                  if (unconfirmedCreations.has(scope) || lifetime.confirmedId)
                    throw new BudgetCreationJournalError('storage');
                  knownEmptyJournalSlots.add(scope);
                  if (!user.canCreateBudget())
                    throw new Error('Has alcanzado el límite de tu plan.');
                  const bytes = checkNew();
                  const totalBudgetsCreatedBefore = await withTimeout(
                    creationJournal.readServerCount(uid, assertCurrent),
                  );
                  assertCurrent();
                  knownEmptyJournalSlots.delete(scope);
                  const id = generateId();
                  creation = { id, lifetime, snapshot, bytes };
                  const localCopy = drafts.getItem(attempt.storageKey, uid);
                  if (localCopy !== null && localCopy !== snapshot)
                    throw new UserFacingError(DRAFT_COPY_CONFLICT);
                  ({ prepared, pending, result } = await journal.prepareAndDispatch(
                    journalScope,
                    { attemptId: id, snapshot, totalBudgetsCreatedBefore },
                    canDispatch,
                    async (captured, record) => {
                      unconfirmedCreations.set(scope, creation);
                      lifetime.persistedSnapshot = localCopy;
                      return {
                        prepared: captured,
                        pending: record,
                        result: await repository.createBudget(uid, record, assertCurrent),
                      };
                    },
                  ));
                }
              } else {
                creation = legacy!.creation;
                pending = { ...(JSON.parse(creation.snapshot) as BudgetRecord), id: creation.id };
                result = await repository.createBudget(uid, pending);
              }
              const { userData, record } = result;
              if (!isCurrent()) return journal ? '' : record.id;
              if (record.id !== creation.id || record.sourceLeadId !== pending.sourceLeadId)
                throw new UserFacingError('No se ha podido confirmar el alta del borrador.');
              if (
                prepared &&
                (!Number.isSafeInteger(record.number) ||
                  record.number <= 0 ||
                  !Number.isSafeInteger(record.revision) ||
                  record.revision <= 0 ||
                  record.document.kind !== 'budget' ||
                  !confirmsDraft(pending, record))
              )
                throw new UserFacingError('No se ha podido confirmar el alta del borrador.');
              const coversDraft = creation.lifetime === lifetime;
              const matches =
                coversDraft &&
                confirmsDraft(
                  creation.snapshot === snapshot
                    ? pending
                    : { ...(JSON.parse(snapshot) as BudgetRecord), id: creation.id },
                  record,
                );
              revisions.set(`${uid}/${record.id}`, record.revision);
              if (creationJournal) {
                if (userData)
                  creationJournal.acknowledgeBudgetCreation(uid, session, {
                    id: record.id,
                    number: record.number,
                  });
                else creationJournal.noteConfirmedBudgetCount(uid, record.number);
              } else if (userData) user.setUserData(userData);
              if (!isCurrent()) return journal ? '' : record.id;

              if (!prepared) releaseUnconfirmed(scope);
              const sameLifetime = coversDraft && draftLifetimes.get(scope) === lifetime;
              const live = get();
              const activeDraft = sameLifetime && live.draftKey === key ? live.draft : null;
              const sameSnapshot = !!activeDraft && JSON.stringify(activeDraft) === snapshot;
              let acknowledged = false;
              let storageFailure: 'read' | 'remove' | undefined;
              if (sameLifetime) {
                lifetime.confirmedId = record.id;
                if (
                  !lifetime.storageConflict &&
                  !lifetime.unpersistedEdit &&
                  matches &&
                  (!activeDraft || sameSnapshot)
                ) {
                  if (prepared && journal) {
                    acknowledged = await journal.clearConfirmed(
                      prepared,
                      () =>
                        canDispatch() &&
                        draftLifetimes.get(scope) === lifetime &&
                        !lifetime.storageConflict &&
                        !lifetime.unpersistedEdit,
                      {
                        getItem: () => drafts.getItem(attempt.storageKey, uid),
                        removeItem: () => drafts.removeItem(attempt.storageKey, uid),
                      },
                    );
                    if (!isCurrent()) return '';
                    if (acknowledged) {
                      knownEmptyJournalSlots.add(scope);
                      releaseUnconfirmed(scope);
                    }
                  } else {
                    let stored: string | null | undefined;
                    try {
                      stored = drafts.getItem(attempt.storageKey, uid);
                    } catch {
                      storageFailure = 'read';
                    }
                    if (stored === null || stored === snapshot) {
                      try {
                        if (stored === snapshot) drafts.removeItem(attempt.storageKey, uid);
                        acknowledged = true;
                      } catch {
                        storageFailure = 'remove';
                      }
                    }
                  }
                }
                if (acknowledged) draftLifetimes.delete(scope);
              }
              set((state) => {
                const stillActive =
                  !!activeDraft && state.draft === activeDraft && state.draftKey === key;
                return {
                  records: [...state.records.filter((b) => b.id !== record.id), record],
                  ...(stillActive && sameSnapshot && acknowledged
                    ? {
                        activeBudgetId: state.activeBudgetId ?? record.id,
                        draft: null,
                        draftKey: null,
                        draftDirty: false,
                      }
                    : stillActive && !acknowledged
                      ? { draftDirty: true }
                      : {}),
                };
              });
              if (!coversDraft)
                throw new UserFacingError(
                  'Se ha confirmado el alta anterior. Este borrador no se ha guardado.',
                );
              if (!matches)
                throw new UserFacingError(
                  'El presupuesto ya existe, pero los cambios del borrador no se han guardado.',
                );
              if (prepared && !acknowledged)
                throw new UserFacingError(
                  'El presupuesto ya existe, pero no se pudo cotejar el borrador local.',
                );
              if (storageFailure)
                throw new ConfirmedDraftStorageError(record.id, storageFailure, () => {
                  const current = get();
                  if (
                    !isSessionCurrent(uid, session) ||
                    draftSave ||
                    draftLifetimes.get(scope) !== lifetime ||
                    lifetime.confirmedId !== record.id ||
                    !activeDraft ||
                    current.draft !== activeDraft ||
                    current.draftKey !== key ||
                    current.activeBudgetId !== null ||
                    JSON.stringify(current.draft) !== snapshot ||
                    !current.records.some(({ id }) => id === record.id)
                  )
                    return false;
                  // Unmount the draft editor without touching the unverified local copy.
                  lifetime.parkedDraft = activeDraft;
                  set({
                    activeBudgetId: record.id,
                    draft: null,
                    draftKey: null,
                    draftDirty: false,
                  });
                  return true;
                });
              return record.id;
            } catch (error) {
              // A definitive refusal for this invocation says nothing about an earlier one.
              if (
                legacy &&
                !legacy.retry &&
                isCurrent() &&
                (error instanceof OfflineMutationError ||
                  error instanceof BudgetCreationNoWriteError)
              ) {
                releaseUnconfirmed(scope);
              }
              throw error;
            } finally {
              if (draftSave === attempt) {
                draftSave = null;
                if (isSessionCurrent(uid, session)) set({ savingDraft: false });
              }
            }
          }),
        };
        draftSave = attempt;
        set({ savingDraft: true });
        return attempt.promise;
      },
      resolveOrdinaryAttempt: async () => {
        const { draft, draftKey, savingDraft } = get();
        const uid = sessionUid();
        if (
          !draft ||
          !uid ||
          !isOrdinaryDraft(draftKey) ||
          !ownsCreationEditor(draftKey) ||
          savingDraft
        )
          throw new UserFacingError('No se puede revisar el alta del borrador actual.');
        const actor = captureOrdinaryActor(uid);
        const generation = draftSaveGeneration;
        const assertCurrent = () => {
          actor();
          if (
            draftSaveGeneration !== generation ||
            get().draft !== draft ||
            get().draftKey !== draftKey
          )
            throw new UserFacingError('El borrador ha cambiado. Vuelve a revisar el alta.');
        };
        const storageKey = draftStorage('budget');
        const ownership = draftLifetimes.get(lifetimeKey('budget'))?.ordinary;
        const snapshot = JSON.stringify(draft);
        const session = sessionRevision();
        assertCurrent();
        if (!validOrdinarySnapshot(uid, snapshot)) throw new UserFacingError(INVALID_ORDINARY_EDIT);
        let stored = readOwnedOrdinaryDraft(uid, storageKey, ownership);
        if (!stored.attempt) throw new UserFacingError(DRAFT_COPY_CONFLICT);
        const submitted = stored.attempt;
        if (stored.editable !== snapshot)
          stored = writeOrdinaryDraft(
            uid,
            storageKey,
            stored.raw,
            encodeOrdinaryDraft(snapshot, submitted),
            assertCurrent,
            ownership,
          );
        const token = (ordinaryResolution = Symbol());
        set({ savingDraft: true });
        try {
          const result = submitted.noWrite
            ? { kind: 'no-write' as const }
            : await withTimeout(
                ordinaryCreation!.inspect(
                  uid,
                  { ...(JSON.parse(submitted.snapshot) as BudgetRecord), id: submitted.id },
                  assertCurrent,
                ),
              );
          assertCurrent();
          if (result.kind === 'unknown') return 'unknown';
          if (result.kind === 'exact') {
            ordinaryCreation!.acknowledgeBudgetCreation(uid, session, {
              id: result.record.id,
              number: result.record.number,
            });
            // Same content: keep the ID so Guardar can open the existing budget, not duplicate it.
            if (submitted.snapshot === snapshot) return 'exact';
          }
          if (result.kind === 'changed' || result.kind === 'deleted') {
            if (readOwnedOrdinaryDraft(uid, storageKey, ownership).raw !== stored.raw)
              throw new UserFacingError(DRAFT_COPY_CONFLICT);
            assertCurrent();
            // A lost local readback must not let the next Save use an already consumed slot.
            ordinaryCreation!.acknowledgeBudgetCreation(uid, session, { number: result.number });
          }
          writeOrdinaryDraft(
            uid,
            storageKey,
            stored.raw,
            encodeOrdinaryDraft(snapshot),
            assertCurrent,
            ownership,
          );
          set({ ordinaryAttemptPending: false, draftDirty: true });
          return result.kind;
        } finally {
          if (ordinaryResolution === token) {
            ordinaryResolution = undefined;
            if (isSessionCurrent(uid, session)) set({ savingDraft: false });
          }
        }
      },
      discardDraft: () => {
        invalidateDraft();
        if (
          ownsCreationEditor(get().draftKey) &&
          !parkProtectedDraft(true) &&
          !removeDraft(get().draftKey)
        )
          parkProtectedDraft();
        set({ draft: null, draftKey: null, draftDirty: false });
      },
      deleteBudget: async (id) => {
        const uid = sessionUid();
        if (!uid) throw new Error('Inicia sesión para continuar.');
        const budget = get().records.find((item) => item.id === id);
        if (budget?.projectId)
          throw new Error('El presupuesto convertido se conserva como origen del proyecto.');
        if (budget?.acceptedAt)
          throw new Error('Retira la aceptación antes de eliminar el presupuesto.');
        const session = sessionRevision();
        await queue.cancel(`${uid}/${id}`);
        if (!isSessionCurrent(uid, session)) return;
        await repository.deleteBudgetDoc(uid, id);
        if (!isSessionCurrent(uid, session)) return;
        revisions.delete(`${uid}/${id}`);
        if (isSessionCurrent(uid, session))
          set((s) => ({
            records: s.records.filter((b) => b.id !== id),
            activeBudgetId: s.activeBudgetId === id ? null : s.activeBudgetId,
            conflicts: s.conflicts.filter((item) => item !== id),
          }));
      },
      setActiveBudget: (id) => {
        invalidateDraft();
        set({ activeBudgetId: id });
      },
      /** Discards local unsaved changes and loads the latest server version. */
      reloadBudget: async (id) => {
        const uid = sessionUid();
        if (!uid) return;
        const session = sessionRevision();
        await queue.cancel(`${uid}/${id}`);
        const fresh = await repository.fetchBudget(uid, id);
        if (!isSessionCurrent(uid, session)) return;
        if (fresh) revisions.set(`${uid}/${id}`, fresh.revision);
        set((state) => ({
          records: fresh
            ? state.records.map((record) => (record.id === id ? fresh : record))
            : state.records.filter((record) => record.id !== id),
          conflicts: state.conflicts.filter((item) => item !== id),
        }));
      },
      /** Keeps the local version and saves it over the newer server version. */
      overwriteBudget: async (id) => {
        const uid = sessionUid();
        if (!uid) return;
        const fresh = await repository.fetchBudget(uid, id);
        const local = get().records.find((record) => record.id === id);
        if (!fresh || !local) return;
        if (fresh.acceptedAt || fresh.projectId)
          throw new Error('La versión guardada está aceptada; recárgala para continuar.');
        const key = `${uid}/${id}`;
        revisions.set(key, fresh.revision);
        set((state) => ({ conflicts: state.conflicts.filter((item) => item !== id) }));
        queue.schedule(key, local);
        await queue.flush();
      },
      getBudgetTotal: (id) => {
        const record = get().records.find((b) => b.id === id);
        return record ? documentTotals(record.document).total : 0;
      },
      getWorkItemSubtotal: (id) => {
        const record = activeRecord(get());
        if (!record) return 0;
        const nodes = documentTotals(record.document).nodes;
        if (id !== ROOT_CHAPTER_ID) return nodes.get(id)?.amount ?? 0;
        return record.document.tree.reduce((sum, node) => {
          const amount = nodes.get(node.id);
          return amount && !amount.chapter ? sum + amount.amount : sum;
        }, 0);
      },
      getRawSubtotal: () => totals().raw,
      getSubtotal: () => totals().subtotal,
      getIva: () => totals().iva,
      getTotal: () => totals().total,
      getTaskAmount: (taskId) => totals().nodes.get(taskId)?.amount ?? 0,
      updateInfo: (info) =>
        edit((document) => {
          const template = document.kind === 'template';
          return updateBusiness(document, {
            ...(info.clientName !== undefined
              ? template
                ? { name: info.clientName }
                : { clientName: info.clientName }
              : {}),
            ...(info.address !== undefined ? { address: info.address } : {}),
            ...(info.date !== undefined ? { date: info.date } : {}),
            ...(info.budgetNumber !== undefined ? { budgetNumber: info.budgetNumber } : {}),
          });
        }),
      addWorkItem: (name, catalogPartId) => {
        let chapterId: string | null = null;
        edit((document) => {
          const added = addChapter(
            document,
            name,
            catalogPartId ? { catalogChapterId: catalogPartId } : {},
          );
          chapterId = added.chapterId;
          return addItem(added.document, added.chapterId).document;
        });
        return chapterId;
      },
      appendStructure: (chapters, expected, catalog) => {
        const current = activeRecord(get());
        if (!current || budgetView(current) !== expected || get().savingDraft || !sessionUid())
          throw new Error('El presupuesto ha cambiado. Vuelve a revisar la estructura.');
        if (!chapters.length || chapters.some((item) => !item.name.trim() || !item.items.length))
          throw new Error('Selecciona al menos una partida.');
        edit((document) => appendChapters(document, chapters, catalog));
      },
      removeWorkItem: (id) =>
        edit((document) =>
          id === ROOT_CHAPTER_ID
            ? document.tree
                .filter((node) => !node.children.length)
                .reduce((doc, node) => {
                  const concept = doc.concepts[node.conceptId];
                  return concept?.code.endsWith('#') ? doc : removeNode(doc, node.id);
                }, document)
            : removeNode(document, id),
        ),
      renameWorkItem: (id, name) => edit((document) => renameChapter(document, id, name)),
      addTask: (workItemId, input) => {
        let nodeId: string | null = null;
        edit((document) => {
          const added = addItem(document, workItemId, input);
          nodeId = added.nodeId;
          return added.document;
        });
        return nodeId;
      },
      removeTask: (_workItemId, id) => edit((document) => removeNode(document, id)),
      updateTask: (_workItemId, id, patch) => edit((document) => updateItem(document, id, patch)),
      setTaskMeasurements: (id, lines) =>
        edit((document) => setMeasurementLines(document, id, lines)),
      setDirectTaskPrice: (id) => edit((document) => flattenItemPrice(document, id)),
      applyCatalogConcept: (taskId, catalog, catalogConceptId, catalogPartId) =>
        edit((document) =>
          applyCatalogConcept(document, taskId, catalog, catalogConceptId, catalogPartId),
        ),
      updateAdjustment: (adjustment) =>
        edit((document) => updateBusiness(document, { adjustment })),
      updateIvaRate: (rate) => edit((document) => updateBusiness(document, { ivaRate: rate })),
      resetBudget: () =>
        edit((document) => {
          const fresh = createEmptyDocument(document.kind, {
            ...emptyBusiness({ date: document.kind === 'budget' ? today() : '' }),
            ivaRate: document.business.ivaRate,
          });
          return fresh;
        }),
    };
  });

  registerOfflineStore('budget-records', store, sessionUid, (state) => ({
    records: state.records,
    legacyCount: state.legacyCount,
    listIssues: state.listIssues,
    activeBudgetId: state.activeBudgetId,
    loaded: state.loaded,
  }));

  return {
    store,
    reset() {
      loadGeneration += 1;
      resetGeneration += 1;
      clearBudgetWrites();
      store.setState(initial);
    },
    clearWrites: clearBudgetWrites,
    flushWrites: () => queue.flush(),
  };
}
