import {
  contentOf,
  decodeContent,
  documentTotals,
  encodeContent,
  isDecimalText,
  utf8ByteLength,
  walkNodes,
  type FiebdcNode,
} from '@bg/domain/construction-document';
import type {
  ConstructionDocument,
  PriceReviewReceipt,
  PriceReviewScope,
} from '@bg/domain/construction-document';
import type { BudgetRecord } from '@bg/domain/budget/record';
import { isBudgetDocument } from '@bg/domain/budget/documentSchema';
import { canAttemptLegacyBudgetRead } from '@bg/domain/budget/legacy';
import { buildSharedBudget, type SharedBudget } from '@bg/domain/budget/publicBudget';
import { FREE_BUDGET_LIMIT, generateId, getBudgetSlotsUsed } from '@bg/domain/lib/utils';
import { isDateKey } from '@bg/domain/lib/dateKey';
import { UserFacingError } from '@bg/domain/lib/errors';
import type { CompanyProfile, UserData } from '@bg/domain/types';
import {
  fetchLegacyBudget,
  LegacyBudgetReadError,
  summarizeLegacyBudgetSnapshot,
  type LegacyBudgetListEntry,
} from './legacyBudget.js';
import {
  runGuarded,
  unguardedMutation,
  firestoreErrorCode,
  type DocumentReferenceLike,
  type DocumentSnapshotLike,
  type FirestoreLike,
  type FirestoreSdk,
  type MutationGuard,
  type TransactionLike,
} from './firestorePort.js';
import {
  assembleDocument,
  businessFields,
  contentChunkRef,
  deleteStoredDocument,
  newRootFields,
  parseBudgetRoot,
  RevisionConflictError,
  saveStoredDocument,
  type BudgetRoot,
} from './storedDocument.js';

export type { SharedBudget };

export interface BudgetList {
  records: BudgetRecord[];
  legacyCount: number;
}

export interface BudgetOverlayList extends BudgetList {
  legacyEntries: readonly Exclude<LegacyBudgetListEntry, { status: 'canonical' }>[];
  issues: readonly BudgetListIssue[];
}

type BudgetReadStage =
  'list' | 'root' | 'root.shape' | 'chunk' | 'content' | 'sort' | 'scope' | 'account' | 'contrast';
type BudgetListIssue = { stage: BudgetReadStage; code: 'invalid' | 'inconsistent' };

export class BudgetReadError extends Error {
  readonly stage: BudgetReadStage;
  readonly code: string;

  constructor(stage: BudgetReadStage, code: string) {
    super('No se han podido leer los presupuestos.');
    this.name = 'BudgetReadError';
    this.stage = stage;
    this.code = code;
  }
}

/** This repository invocation proved the ID absent and never prepared a transaction write. */
export class BudgetCreationNoWriteError extends UserFacingError {
  readonly outcome = 'NO_WRITE';
  readonly reason: 'quota' | 'lead';

  constructor(reason: 'quota' | 'lead', message: string) {
    super(message);
    this.name = 'BudgetCreationNoWriteError';
    this.reason = reason;
  }
}

async function readFirestore<T>(
  stage: 'list' | 'root' | 'chunk' | 'account',
  read: () => Promise<T>,
) {
  try {
    return await read();
  } catch (error) {
    throw new BudgetReadError(stage, firestoreErrorCode(error));
  }
}

function assertFromServer(
  stage: 'list' | 'root' | 'chunk',
  snapshot: Pick<DocumentSnapshotLike, 'metadata'>,
) {
  if (snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites)
    throw new BudgetReadError(stage, 'unavailable');
}

async function readBudgetSnapshot(
  sdk: FirestoreSdk,
  stage: 'root' | 'chunk',
  ref: DocumentReferenceLike,
  server: boolean,
) {
  const snapshot = await readFirestore(stage, () =>
    server ? sdk.getDocFromServer(ref) : sdk.getDoc(ref),
  );
  if (server) assertFromServer(stage, snapshot);
  return snapshot;
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOptionalDecimal(value: unknown) {
  return (
    value === undefined || (typeof value === 'string' && (!value.trim() || isDecimalText(value)))
  );
}

function hasMeasurementShape(value: unknown): boolean {
  return (
    isMap(value) &&
    ['position', 'label'].every(
      (key) => value[key] === undefined || typeof value[key] === 'string',
    ) &&
    isOptionalDecimal(value.total) &&
    Array.isArray(value.lines) &&
    value.lines.every(
      (line: unknown) =>
        isMap(line) &&
        (line.type === '' || line.type === '1' || line.type === '2' || line.type === '3') &&
        typeof line.comment === 'string' &&
        ['units', 'length', 'width', 'height'].every((key) => isOptionalDecimal(line[key])) &&
        (line.bimIds === undefined ||
          (Array.isArray(line.bimIds) && line.bimIds.every((id) => typeof id === 'string'))),
    )
  );
}

function assertMeasurementShape(tree: readonly FiebdcNode[]) {
  walkNodes(tree, ({ measurement }) => {
    if (measurement !== undefined && !hasMeasurementShape(measurement))
      throw new BudgetReadError('content', 'invalid');
  });
}

function positiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function creationIdentifier(value: string) {
  return (
    value.length > 0 &&
    value === value.trim() &&
    value !== '.' &&
    value !== '..' &&
    !value.includes('/') &&
    !/^__.*__$/.test(value) &&
    ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
    utf8ByteLength(value) <= 1500 &&
    !!encodeURIComponent(value)
  );
}

function isCreationCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function creationBudgetNumber(value: string, number: number) {
  return value.trim() || String(number);
}

export const ORDINARY_BUDGET_ID_PREFIX = 'ord1_';

export function isOrdinaryBudgetId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^ord1_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
  );
}

function ordinaryBudgetReceipt(root: BudgetRoot) {
  return {
    id: root.id,
    number: root.number,
    createdAt: root.createdAt,
    chunkCount: root.chunkCount,
  };
}

function unconfirmedOrdinaryCreation() {
  return new UserFacingError('No se ha podido confirmar el alta del borrador.');
}

export type OrdinaryBudgetContrast =
  | { kind: 'exact'; record: BudgetRecord }
  | { kind: 'deleted' | 'changed'; number: number }
  | { kind: 'unknown' };

function exactOrdinaryRoot(
  pending: BudgetRecord,
  root: BudgetRoot,
  document: ConstructionDocument,
) {
  const { business } = pending.document;
  return (
    root.revision === 1 &&
    root.contentRevision === 1 &&
    !root.acceptedAt &&
    !root.projectId &&
    !root.sourceLeadId &&
    JSON.stringify(contentOf(pending.document)) === JSON.stringify(contentOf(document)) &&
    JSON.stringify(
      businessFields({
        ...business,
        budgetNumber: creationBudgetNumber(business.budgetNumber, root.number),
      }),
    ) === JSON.stringify(businessFields(document.business))
  );
}

function matchesOrdinaryReceipt(evidence: unknown, root: BudgetRoot) {
  const expected = ordinaryBudgetReceipt(root);
  return (
    isMap(evidence) &&
    Object.keys(evidence).length === 4 &&
    evidence.id === expected.id &&
    evidence.number === expected.number &&
    evidence.createdAt === expected.createdAt &&
    evidence.chunkCount === expected.chunkCount
  );
}

export interface BudgetCreationConfirmationTarget {
  readonly uid: string;
  readonly draftKey: string;
  readonly attemptId: string;
  readonly sourceLeadId?: string;
  readonly totalBudgetsCreatedBefore: number;
}

export type BudgetCreationContrast =
  | { kind: 'confirmed'; record: BudgetRecord }
  | { kind: 'absent' }
  | { kind: 'indeterminate'; issue: { stage: BudgetReadStage; code: string } };

function isStoredDate(value: unknown): value is string {
  return (
    typeof value === 'string' && isDateKey(value.slice(0, 10)) && Number.isFinite(Date.parse(value))
  );
}

/** Null is reserved for the embedded pre-BC3 writer (workItems/sections), not damaged roots. */
export function readBudgetRoot(value: unknown, id: string): BudgetRoot | null {
  if (!isMap(value) || value.id !== id) throw new BudgetReadError('root.shape', 'invalid');
  const { info } = value;
  if (
    canAttemptLegacyBudgetRead(value) &&
    isMap(info) &&
    ['clientName', 'address', 'date', 'budgetNumber'].every(
      (key) => typeof info[key] === 'string',
    ) &&
    typeof value.createdAt === 'string' &&
    (Array.isArray(value.workItems) || Array.isArray(value.sections))
  )
    return null;

  let root: BudgetRoot;
  try {
    root = parseBudgetRoot(value, id);
  } catch {
    throw new BudgetReadError('root.shape', 'invalid');
  }
  if (!isStoredDate(root.updatedAt) || (root.date !== '' && !isDateKey(root.date)))
    throw new BudgetReadError('root.shape', 'invalid');

  if (!isStoredDate(root.createdAt)) throw new BudgetReadError('sort', 'invalid');
  return root;
}

export interface BudgetRepositoryOptions {
  sdk: FirestoreSdk;
  database: FirestoreLike;
  /** Offline guard for mutations (web: `guardNetworkMutation`). */
  guardMutation?: MutationGuard;
  /** UID of the signed-in user, read when sharing (web: `auth.currentUser?.uid`). */
  currentUid: () => string | null | undefined;
  isShareSessionCurrent: (uid: string, revision: number) => boolean;
  readAuthRevision: () => number;
}

export type BudgetShareScope = Readonly<PriceReviewScope & { authRevision: number }>;

export interface BudgetShareTarget {
  readonly scope: BudgetShareScope;
  readonly document: ConstructionDocument;
  readonly currentRecord: () => BudgetRecord | undefined;
}

/** Count Auth transitions independently of the coordinator, which may still be reconciling D3. */
export function trackAuthRevision(
  initialUid: string | null | undefined,
  subscribe: (observe: (uid: string | null | undefined) => void) => void,
) {
  let observed = initialUid ?? null;
  let revision = 0;
  subscribe((next) => {
    const uid = next ?? null;
    if (uid === observed) return;
    observed = uid;
    revision++;
  });
  return () => revision;
}

export function recordFromStored(root: BudgetRoot, document: ConstructionDocument): BudgetRecord {
  return {
    id: root.id,
    revision: root.revision,
    number: root.number,
    createdAt: root.createdAt,
    updatedAt: root.updatedAt,
    ...(root.acceptedAt ? { acceptedAt: root.acceptedAt } : {}),
    ...(root.projectId ? { projectId: root.projectId } : {}),
    ...(root.sourceLeadId ? { sourceLeadId: root.sourceLeadId } : {}),
    ...(root.legacyConversion ? { legacyConversion: { ...root.legacyConversion } } : {}),
    document: { ...contentOf(document), business: document.business },
  };
}

/** Budgets of `users/{uid}/budgets` and their public share links (BG-014 D2). */
/** Null is a possible interleaved save: the caller must retry from the root. */
export async function readBudgetContent(
  sdk: FirestoreSdk,
  ref: DocumentReferenceLike,
  root: BudgetRoot,
  server = false,
): Promise<ConstructionDocument | null> {
  return readBudgetChunks(sdk, ref, root, (chunk) =>
    readBudgetSnapshot(sdk, 'chunk', chunk, server),
  );
}

async function readBudgetChunks(
  sdk: FirestoreSdk,
  ref: DocumentReferenceLike,
  root: BudgetRoot,
  read: (ref: DocumentReferenceLike) => Promise<DocumentSnapshotLike>,
): Promise<ConstructionDocument | null> {
  const chunks = await Promise.all(
    Array.from({ length: root.chunkCount }, (_, index) => read(contentChunkRef(sdk, ref, index))),
  );
  return decodeBudgetChunks(
    root,
    chunks.map((chunk) => (chunk.exists() ? { data: chunk.data() } : null)),
  );
}

function decodeBudgetChunks(
  root: BudgetRoot,
  chunks: readonly ({ data: unknown } | null)[],
): ConstructionDocument | null {
  if (chunks.length !== root.chunkCount) return null;
  const parts = chunks.map((chunk, index) => {
    if (!chunk) return null;
    const { data } = chunk;
    if (
      !isMap(data) ||
      Object.keys(data).length !== 3 ||
      data.index !== index ||
      !positiveInt(data.revision) ||
      typeof data.data !== 'string' ||
      !data.data
    )
      throw new BudgetReadError('chunk', 'invalid');
    return data.revision === root.contentRevision ? data.data : null;
  });
  // Missing chunks or another valid revision may be an interleaved save: re-read the root.
  if (!parts.every((part) => part !== null)) return null;
  try {
    const content = decodeContent(parts);
    if (
      content.kind !== root.kind ||
      !isMap(content.header) ||
      !isMap(content.settings) ||
      !isMap(content.settings.decimals) ||
      !isMap(content.concepts) ||
      !Array.isArray(content.tree) ||
      !Array.isArray(content.extensions)
    )
      throw new BudgetReadError('content', 'invalid');
    assertMeasurementShape(content.tree);
    const document = assembleDocument(root, content);
    // BG-016: use the same domain result as the editor. An imported declared total may make
    // an unevaluable measurement line a warning; without a valid result, never publish zero.
    const totals = documentTotals(document);
    if (
      !totals.valid ||
      ![totals.raw, totals.subtotal, totals.iva, totals.total, totals.cost].every(Number.isFinite)
    )
      throw new BudgetReadError('content', 'invalid');
    return document;
  } catch {
    // The JSON parser and domain validation can include document values in their messages.
    throw new BudgetReadError('content', 'invalid');
  }
}

export function createBudgetRepository({
  sdk,
  database,
  guardMutation = unguardedMutation,
  currentUid,
  isShareSessionCurrent,
  readAuthRevision,
}: BudgetRepositoryOptions) {
  const { collection, deleteDoc, doc, getDoc, getDocs, runTransaction, setDoc } = sdk;

  function budgetsCol(uid: string) {
    return collection(database, 'users', uid, 'budgets');
  }

  function budgetRef(uid: string, id: string): DocumentReferenceLike {
    return doc(budgetsCol(uid), id);
  }

  const ordinaryReceiptRef = (uid: string, id: string) =>
    doc(database, 'users', uid, 'ordinaryBudgetReceipts', id);

  /** Observes an immutable result without staging any write or using absence as proof. */
  async function inspectOrdinaryBudgetCreation(
    uid: string,
    pending: BudgetRecord,
    assertCurrent: () => void,
  ): Promise<OrdinaryBudgetContrast> {
    if (!isOrdinaryBudgetId(pending.id) || pending.sourceLeadId) return { kind: 'unknown' };
    const assertActor = captureCreationActor(uid, assertCurrent);
    const rootRef = budgetRef(uid, pending.id);
    try {
      return await runTransaction(
        database,
        async (tx: TransactionLike): Promise<OrdinaryBudgetContrast> => {
          assertActor();
          const [receiptSnap, rootSnap] = await Promise.all([
            tx.get(ordinaryReceiptRef(uid, pending.id)),
            tx.get(rootRef),
          ]);
          assertActor();
          const evidence = receiptSnap.data();
          if (
            !receiptSnap.exists() ||
            !isMap(evidence) ||
            Object.keys(evidence).length !== 4 ||
            evidence.id !== pending.id ||
            !positiveInt(evidence.number) ||
            !isStoredDate(evidence.createdAt) ||
            !positiveInt(evidence.chunkCount) ||
            evidence.chunkCount > 8
          )
            return { kind: 'unknown' };
          const number = evidence.number;
          if (!rootSnap.exists()) return { kind: 'deleted', number };
          try {
            const root = readBudgetRoot(rootSnap.data(), pending.id);
            if (!root || !matchesOrdinaryReceipt(evidence, root) || root.revision !== 1)
              return { kind: 'changed', number };
            const document = await readBudgetChunks(sdk, rootRef, root, (ref) => tx.get(ref));
            assertActor();
            return document && exactOrdinaryRoot(pending, root, document)
              ? { kind: 'exact', record: recordFromStored(root, document) }
              : { kind: 'changed', number };
          } catch (error) {
            if (
              error instanceof BudgetReadError &&
              error.code === 'invalid' &&
              ['root.shape', 'sort', 'chunk', 'content'].includes(error.stage)
            )
              return { kind: 'changed', number };
            throw error;
          }
        },
      );
    } catch {
      assertActor();
      return { kind: 'unknown' };
    }
  }

  async function fetchBudget(
    uid: string,
    id: string,
    assertActor?: () => void,
  ): Promise<BudgetRecord | null> {
    const ref = budgetRef(uid, id);
    const server = !!assertActor;
    for (let attempt = 0; attempt < 3; attempt++) {
      assertActor?.();
      const snap = await readBudgetSnapshot(sdk, 'root', ref, server);
      assertActor?.();
      if (!snap.exists()) return null;
      const root = readBudgetRoot(snap.data(), id);
      if (!root) return null;
      const document = await readBudgetContent(sdk, ref, root, server);
      assertActor?.();
      if (document) return recordFromStored(root, document);
    }
    throw new BudgetReadError('chunk', 'inconsistent');
  }

  async function fetchBudgetList(uid: string): Promise<BudgetList> {
    const snap = await readFirestore('list', () => getDocs(budgetsCol(uid)));
    const canonical: { ref: DocumentReferenceLike; root: BudgetRoot }[] = [];
    let legacyCount = 0;
    for (const rootSnap of snap.docs) {
      const root = readBudgetRoot(rootSnap.data(), rootSnap.id);
      if (root) canonical.push({ ref: rootSnap.ref, root });
      else legacyCount++;
    }
    const records = await Promise.all(
      canonical.map(async ({ ref, root }) => {
        const document = await readBudgetContent(sdk, ref, root);
        const record = document ? recordFromStored(root, document) : await fetchBudget(uid, ref.id);
        if (!record) throw new BudgetReadError('chunk', 'inconsistent');
        return record;
      }),
    );
    return { records, legacyCount };
  }

  async function fetchBudgets(uid: string): Promise<BudgetRecord[]> {
    return (await fetchBudgetList(uid)).records;
  }

  function captureReadActor(uid: string) {
    if (currentUid() !== uid) throw new LegacyBudgetReadError('unauthenticated');
    const revision = readAuthRevision();
    return () => {
      if (currentUid() !== uid || readAuthRevision() !== revision)
        throw new LegacyBudgetReadError('unauthenticated');
    };
  }

  function captureCreationActor(uid: string, assertCurrent: () => void) {
    const check = (revision: number) => {
      try {
        assertCurrent();
        if (currentUid() === uid && readAuthRevision() === revision) return;
      } catch {
        // A consumer guard or Auth error may contain private details.
      }
      throw new BudgetReadError('scope', 'stale');
    };
    let revision: number;
    try {
      revision = readAuthRevision();
      if (!Number.isSafeInteger(revision) || revision < 0) throw new Error();
    } catch {
      throw new BudgetReadError('scope', 'stale');
    }
    check(revision);
    return () => check(revision);
  }

  async function readCreationSnapshot(
    stage: 'root' | 'chunk' | 'account',
    ref: DocumentReferenceLike,
    assertActor: () => void,
  ) {
    assertActor();
    const snapshot = await readFirestore(stage, () => sdk.getDocFromServer(ref)).finally(
      assertActor,
    );
    if (snapshot.metadata?.fromCache !== false || snapshot.metadata?.hasPendingWrites !== false)
      throw new BudgetReadError(stage, 'unavailable');
    if (snapshot.id !== ref.id || (snapshot.exists() && snapshot.ref.path !== ref.path))
      throw new BudgetReadError(stage, 'invalid');
    return snapshot;
  }

  async function readCreationAccount(uid: string, assertActor: () => void) {
    const snapshot = await readCreationSnapshot(
      'account',
      doc(database, 'users', uid),
      assertActor,
    );
    assertActor();
    const data = snapshot.exists() ? snapshot.data() : undefined;
    if (!data || data.uid !== uid || !isCreationCount(data.totalBudgetsCreated))
      throw new BudgetReadError('account', 'invalid');
    return data;
  }

  async function readBudgetCreationServerCount(uid: string, assertCurrent: () => void) {
    try {
      if (!creationIdentifier(uid) || uid === 'null') throw new BudgetReadError('scope', 'invalid');
      const assertActor = captureCreationActor(uid, assertCurrent);
      const data = await readCreationAccount(uid, assertActor);
      assertActor();
      return data.totalBudgetsCreated as number;
    } catch (error) {
      if (error instanceof BudgetReadError) throw error;
      throw new BudgetReadError('account', 'invalid');
    }
  }

  /** Strict read-only contrast of the canonical creation; absence never authorizes a write. */
  async function confirmBudgetCreation(
    target: BudgetCreationConfirmationTarget,
    sent: BudgetRecord,
    assertCurrent: () => void,
  ): Promise<BudgetCreationContrast> {
    try {
      const { uid, attemptId, sourceLeadId, draftKey, totalBudgetsCreatedBefore } = target;
      if (
        !creationIdentifier(uid) ||
        uid === 'null' ||
        !creationIdentifier(attemptId) ||
        (sourceLeadId !== undefined &&
          (!creationIdentifier(sourceLeadId) || sourceLeadId.length > 128)) ||
        draftKey !== (sourceLeadId === undefined ? 'budget' : `budget:lead:${sourceLeadId}`) ||
        !isCreationCount(totalBudgetsCreatedBefore) ||
        sent.id !== attemptId ||
        sent.sourceLeadId !== sourceLeadId ||
        sent.revision !== 0 ||
        sent.number !== 0 ||
        sent.createdAt !== '' ||
        sent.updatedAt !== '' ||
        ['legacyConversion', 'acceptedAt', 'projectId'].some((key) => Object.hasOwn(sent, key)) ||
        !isBudgetDocument(sent.document)
      )
        throw new BudgetReadError('contrast', 'invalid');
      const assertActor = captureCreationActor(uid, assertCurrent);
      const expectedChunks = encodeContent(contentOf(sent.document));
      const expectedBusiness = businessFields(sent.document.business);
      const ref = budgetRef(uid, attemptId);
      const snapshot = await readCreationSnapshot('root', ref, assertActor);
      assertActor();
      if (!snapshot.exists()) return { kind: 'absent' };
      const root = readBudgetRoot(snapshot.data(), attemptId);
      if (
        !root ||
        root.revision !== 1 ||
        root.contentRevision !== 1 ||
        root.number <= totalBudgetsCreatedBefore
      )
        throw new BudgetReadError('contrast', 'unverifiable-revision');
      expectedBusiness.budgetNumber = creationBudgetNumber(
        expectedBusiness.budgetNumber,
        root.number,
      );
      const matchesRoot = (candidate: BudgetRoot) =>
        candidate.revision === 1 &&
        candidate.contentRevision === 1 &&
        candidate.number === root.number &&
        candidate.createdAt === root.createdAt &&
        candidate.updatedAt === root.createdAt &&
        candidate.sourceLeadId === sourceLeadId &&
        !Object.hasOwn(candidate, 'acceptedAt') &&
        !Object.hasOwn(candidate, 'projectId') &&
        candidate.chunkCount === expectedChunks.length &&
        JSON.stringify(businessFields(candidate)) === JSON.stringify(expectedBusiness);
      if (!matchesRoot(root)) throw new BudgetReadError('contrast', 'payload-mismatch');

      const chunks = (
        await Promise.all(
          expectedChunks.map((_, index) =>
            readCreationSnapshot('chunk', contentChunkRef(sdk, ref, index), assertActor),
          ),
        )
      ).map((snapshot) => (snapshot.exists() ? { data: snapshot.data() } : null));
      assertActor();
      const document = decodeBudgetChunks(root, chunks);
      if (!document) throw new BudgetReadError('chunk', 'inconsistent');
      if (!chunks.every((chunk, index) => chunk?.data.data === expectedChunks[index]))
        throw new BudgetReadError('contrast', 'payload-mismatch');

      // Check the assigned ordinal without publishing this separate read as account state.
      const account = await readCreationAccount(uid, assertActor);
      assertActor();
      if (
        account.totalBudgetsCreated < root.number ||
        (account.totalBudgetsCreated === root.number && account.lastCreatedBudgetId !== attemptId)
      )
        throw new BudgetReadError('account', 'invalid');

      // A root-only change/deletion while reading chunks or the account invalidates the contrast.
      const latest = await readCreationSnapshot('root', ref, assertActor);
      assertActor();
      const current = latest.exists() && readBudgetRoot(latest.data(), attemptId);
      if (!current || !matchesRoot(current)) throw new BudgetReadError('root', 'inconsistent');
      return {
        kind: 'confirmed',
        record: recordFromStored(root, document),
      };
    } catch (error) {
      const issue =
        error instanceof BudgetReadError
          ? { stage: error.stage, code: error.code }
          : { stage: 'contrast' as const, code: 'invalid' };
      return { kind: 'indeterminate', issue };
    }
  }

  async function fetchBudgetOverlay(uid: string): Promise<BudgetOverlayList> {
    const assertActor = captureReadActor(uid);
    const snapshot = await readFirestore('list', () => sdk.getDocsFromServer(budgetsCol(uid)));
    assertActor();
    assertFromServer('list', snapshot);
    for (const root of snapshot.docs) assertFromServer('root', root);
    const { entries } = summarizeLegacyBudgetSnapshot(snapshot);
    const legacyEntries = entries.filter((entry) => entry.status !== 'canonical');
    const results = await Promise.all(
      snapshot.docs.flatMap((snap, index) =>
        entries[index]?.status === 'canonical' ? [readEntry(snap)] : [],
      ),
    );
    assertActor();
    return {
      records: results.flatMap((result) => ('record' in result ? [result.record] : [])),
      issues: results.flatMap((result) => ('issue' in result ? [result.issue] : [])),
      legacyCount: legacyEntries.length,
      legacyEntries,
    };

    async function readEntry(
      snap: (typeof snapshot.docs)[number],
    ): Promise<{ record: BudgetRecord } | { issue: BudgetListIssue }> {
      try {
        assertActor();
        const root = readBudgetRoot(snap.data(), snap.id);
        if (!root) throw new BudgetReadError('root.shape', 'invalid');
        const document = await readBudgetContent(sdk, snap.ref, root, true);
        assertActor();
        const record = document
          ? recordFromStored(root, document)
          : await fetchBudget(uid, snap.id, assertActor);
        if (!record) throw new BudgetReadError('chunk', 'inconsistent');
        return { record };
      } catch (error) {
        // Permissions and transport are account-wide errors, not corrupt records.
        if (
          error instanceof BudgetReadError &&
          (error.code === 'invalid' || error.code === 'inconsistent')
        )
          return { issue: { stage: error.stage, code: error.code } };
        throw error;
      }
    }
  }

  async function fetchBudgetConsultation(uid: string, id: string) {
    const assertActor = captureReadActor(uid);
    const result = await fetchLegacyBudget({ sdk, database }, uid, id);
    assertActor();
    return result;
  }

  /** Saves a new version of an editable budget. Returns the new server revision. */
  async function saveBudget(uid: string, record: BudgetRecord, expectedRevision: number) {
    return runGuarded(guardMutation, () =>
      saveStoredDocument(
        sdk,
        database,
        budgetRef(uid, record.id),
        record.document,
        expectedRevision,
      ),
    );
  }

  async function deleteBudgetDoc(uid: string, budgetId: string) {
    await runGuarded(guardMutation, () =>
      deleteStoredDocument(sdk, database, budgetRef(uid, budgetId)),
    );
  }

  /**
   * Creates the budget, consumes one quota slot and assigns the next sequential number from
   * the account counter in a single transaction. Retrying the same ID never charges twice.
   */
  async function createBudget(
    uid: string,
    record: BudgetRecord,
    assertCurrent?: () => void,
    contrastOnly = false,
  ): Promise<{ userData: UserData; record: BudgetRecord }> {
    if (Object.hasOwn(record, 'legacyConversion'))
      throw new Error('El alta no admite presupuestos acreditados.');
    const ordinary = record.id.startsWith(ORDINARY_BUDGET_ID_PREFIX);
    if (ordinary && (!isOrdinaryBudgetId(record.id) || record.sourceLeadId || !assertCurrent))
      throw unconfirmedOrdinaryCreation();
    const totals = documentTotals(record.document);
    if (!totals.valid) throw new Error(totals.issues[0]?.message ?? 'Revisa el presupuesto.');
    const assertActor = assertCurrent && captureCreationActor(uid, assertCurrent);
    const invocation: {
      staged: boolean;
      refusal?: { fault: UserFacingError; reason: BudgetCreationNoWriteError['reason'] };
    } = { staged: false };
    const refuse = (reason: BudgetCreationNoWriteError['reason'], message: string): never => {
      const fault = new UserFacingError(message);
      invocation.refusal = { fault, reason };
      throw fault;
    };
    return runGuarded(guardMutation, () =>
      runTransaction(database, async (transaction) => {
        assertActor?.();
        const userRef = doc(database, 'users', uid);
        const rootRef = budgetRef(uid, record.id);
        const receiptRef = ordinary ? ordinaryReceiptRef(uid, record.id) : null;
        const leadRef = record.sourceLeadId
          ? doc(database, 'users', uid, 'leads', record.sourceLeadId)
          : null;
        const [userSnap, existing, leadSnap, receipt] = await Promise.all([
          transaction.get(userRef),
          transaction.get(rootRef),
          leadRef ? transaction.get(leadRef) : Promise.resolve(null),
          receiptRef ? transaction.get(receiptRef) : Promise.resolve(null),
        ]);
        assertActor?.();
        if (!userSnap.exists()) throw new Error('No se ha podido cargar tu cuenta.');
        const user = userSnap.data() as UserData;
        // Neither the absence of the root nor a cached account decides whether to charge again.
        if (receipt && receipt.exists() !== existing.exists()) throw unconfirmedOrdinaryCreation();
        if (existing.exists()) {
          const root = readBudgetRoot(existing.data(), rootRef.id);
          if (!root || root.number === 0 || root.sourceLeadId !== record.sourceLeadId)
            throw new UserFacingError('El presupuesto guardado no corresponde a este borrador.');
          const document = await readBudgetChunks(sdk, rootRef, root, (chunk) =>
            readFirestore('chunk', () => transaction.get(chunk)),
          );
          assertActor?.();
          if (!document) throw new BudgetReadError('content', 'inconsistent');
          if (receipt?.exists()) {
            if (
              !matchesOrdinaryReceipt(receipt.data(), root) ||
              !isCreationCount(user.totalBudgetsCreated) ||
              user.totalBudgetsCreated < root.number ||
              !exactOrdinaryRoot(record, root, document)
            )
              throw unconfirmedOrdinaryCreation();
          }
          return {
            userData: user,
            record: recordFromStored(root, document),
          };
        }
        if (ordinary && contrastOnly)
          throw new UserFacingError(
            'El intento anterior no coincide con los cambios del borrador.',
          );
        if (leadRef && !leadSnap?.exists())
          refuse('lead', 'No se ha encontrado la solicitud de origen.');
        const previousId: unknown = leadSnap?.data()?.budgetId;
        if (previousId != null && previousId !== record.id) {
          // Read the previous root in the transaction's pre-state, before consuming quota.
          if (
            typeof previousId !== 'string' ||
            !previousId ||
            previousId === '.' ||
            previousId === '..' ||
            previousId.includes('/') ||
            (await transaction.get(budgetRef(uid, previousId))).exists()
          )
            refuse('lead', 'La solicitud ya está vinculada a otro presupuesto.');
        }
        const account = user.accountData;
        const premium =
          account.plan === 'premium' &&
          (!account.premiumExpiresAt || Date.parse(account.premiumExpiresAt) > Date.now());
        if (!premium && getBudgetSlotsUsed(user.totalBudgetsCreated) >= FREE_BUDGET_LIMIT)
          refuse('quota', 'Has alcanzado el límite de tu plan.');
        const number = user.totalBudgetsCreated + 1;
        const now = new Date().toISOString();
        const document: ConstructionDocument = {
          ...record.document,
          business: {
            ...record.document.business,
            budgetNumber: creationBudgetNumber(record.document.business.budgetNumber, number),
          },
        };
        const chunks = encodeContent(contentOf(document)).map((data, index) => ({
          index,
          revision: 1,
          data,
        }));
        const fields = {
          ...newRootFields(record.id, document, now),
          contentRevision: 1,
          chunkCount: chunks.length,
          number,
          ...(record.sourceLeadId ? { sourceLeadId: record.sourceLeadId } : {}),
        };
        // Validate the exact values about to be written with the canonical reader, without SDK reads.
        const root = readBudgetRoot(fields, record.id);
        if (!root) throw new BudgetReadError('root.shape', 'invalid');
        const confirmed = decodeBudgetChunks(
          root,
          chunks.map((data) => ({ data })),
        );
        if (!confirmed) throw new BudgetReadError('content', 'invalid');

        // A delayed or retried transaction callback cannot stage writes for an old editor/actor.
        assertActor?.();
        // The SDK may invoke this callback again. A later refusal cannot undo this evidence.
        invocation.staged = true;
        for (const chunk of chunks)
          transaction.set(contentChunkRef(sdk, rootRef, chunk.index), chunk);
        transaction.set(rootRef, fields);
        if (receiptRef) transaction.set(receiptRef, ordinaryBudgetReceipt(root));
        transaction.update(userRef, {
          totalBudgetsCreated: number,
          lastCreatedBudgetId: record.id,
        });
        if (leadRef) transaction.update(leadRef, { budgetId: record.id });
        return {
          userData: { ...user, totalBudgetsCreated: number, lastCreatedBudgetId: record.id },
          record: recordFromStored(root, confirmed),
        };
      }),
    ).catch((error: unknown) => {
      const refusal = invocation.refusal;
      if (!invocation.staged && refusal && error === refusal.fault)
        throw new BudgetCreationNoWriteError(refusal.reason, refusal.fault.message);
      throw error;
    });
  }

  function assertShareScope(scope: BudgetShareScope) {
    if (
      !scope?.uid ||
      currentUid() !== scope.uid ||
      !isShareSessionCurrent(scope.uid, scope.sessionRevision) ||
      readAuthRevision() !== scope.authRevision
    )
      throw new UserFacingError('La sesión ha cambiado. Vuelve a preparar el enlace público.');
  }

  function beginBudgetShare(expected: PriceReviewScope): BudgetShareScope {
    const scope = Object.freeze({ ...expected, authRevision: readAuthRevision() });
    assertShareScope(scope);
    return scope;
  }

  function readBudgetForShare(target: BudgetShareTarget): BudgetRecord {
    const { scope } = target;
    assertShareScope(scope);
    const record = target.currentRecord();
    if (
      !record ||
      record.id !== scope.documentId ||
      record.revision !== scope.documentRevision ||
      record.document !== target.document
    )
      throw new UserFacingError('El presupuesto ha cambiado. Vuelve a preparar el enlace público.');
    if (!positiveInt(record.number) || Object.hasOwn(record, 'legacyConversion'))
      throw new UserFacingError('Solo se puede compartir un presupuesto BC3 ordinario guardado.');
    assertShareScope(scope);
    return record;
  }

  async function shareBudget(
    expected: BudgetShareTarget,
    company: CompanyProfile,
    review?: PriceReviewReceipt,
  ): Promise<string> {
    const target = { ...expected, scope: { ...expected.scope } };
    const { uid, sessionRevision } = target.scope;
    const prepare = () =>
      buildSharedBudget(
        readBudgetForShare(target),
        company,
        uid,
        undefined,
        review,
        sessionRevision,
      );
    prepare();
    return runGuarded(guardMutation, async () => {
      // The guard can defer dispatch. Re-read the active record and revalidate the receipt.
      const shared = prepare();
      readBudgetForShare(target);
      const token = generateId();
      readBudgetForShare(target);
      await setDoc(doc(database, 'sharedBudgets', token), shared);
      readBudgetForShare(target);
      return token;
    });
  }

  async function revokeSharedBudget(token: string) {
    await runGuarded(guardMutation, () => deleteDoc(doc(database, 'sharedBudgets', token)));
  }

  async function fetchSharedBudget(token: string): Promise<SharedBudget | null> {
    const snap = await getDoc(doc(database, 'sharedBudgets', token));
    if (!snap.exists()) return null;
    const shared = snap.data() as SharedBudget;
    if (shared.schemaVersion !== 3 || shared.expiresAt <= Date.now()) return null;
    return shared;
  }

  return {
    budgetRef,
    fetchBudget,
    fetchBudgets,
    fetchBudgetList,
    fetchBudgetOverlay,
    fetchBudgetConsultation,
    saveBudget,
    deleteBudgetDoc,
    createBudget,
    inspectOrdinaryBudgetCreation,
    confirmBudgetCreation,
    readBudgetCreationServerCount,
    beginBudgetShare,
    readBudgetForShare,
    shareBudget,
    revokeSharedBudget,
    fetchSharedBudget,
  };
}

export type BudgetRepository = ReturnType<typeof createBudgetRepository>;

export interface BudgetAcceptanceRepositoryOptions {
  sdk: FirestoreSdk;
  database: FirestoreLike;
  guardMutation?: MutationGuard;
}

/** Acceptance changes only workflow fields, but still bumps the revision for other devices. */
export function createBudgetAcceptanceRepository({
  sdk,
  database,
  guardMutation = unguardedMutation,
}: BudgetAcceptanceRepositoryOptions) {
  const { deleteField, doc, runTransaction } = sdk;

  async function acceptBudget(
    uid: string,
    budgetId: string,
    acceptedAt: string,
    expectedRevision: number,
  ): Promise<number> {
    if (!acceptedAt.trim()) throw new Error('No se ha podido registrar la fecha de aceptación.');
    const budgetRef = doc(database, 'users', uid, 'budgets', budgetId);
    return runTransaction(database, async (transaction) => {
      const snapshot = await transaction.get(budgetRef);
      if (!snapshot.exists()) throw new Error('No se ha encontrado el presupuesto.');
      const budget = parseBudgetRoot(snapshot.data(), budgetRef.id);
      if (budget.number === 0) throw new Error('El presupuesto acreditado no se puede aceptar.');
      if (budget.projectId) throw new Error('El presupuesto ya está cerrado como proyecto.');
      if (budget.acceptedAt) return budget.revision;
      if (budget.revision !== expectedRevision) throw new RevisionConflictError();
      transaction.update(budgetRef, {
        acceptedAt,
        revision: budget.revision + 1,
        updatedAt: new Date().toISOString(),
      });
      return budget.revision + 1;
    });
  }

  async function withdrawBudgetAcceptance(uid: string, budgetId: string): Promise<number> {
    const budgetRef = doc(database, 'users', uid, 'budgets', budgetId);
    return runTransaction(database, async (transaction) => {
      const snapshot = await transaction.get(budgetRef);
      if (!snapshot.exists()) throw new Error('No se ha encontrado el presupuesto.');
      const budget = parseBudgetRoot(snapshot.data(), budgetRef.id);
      if (budget.number === 0) throw new Error('El presupuesto acreditado no se puede aceptar.');
      if (budget.projectId) throw new Error('La aceptación ya está vinculada a un proyecto.');
      if (!budget.acceptedAt) return budget.revision;
      transaction.update(budgetRef, {
        acceptedAt: deleteField(),
        revision: budget.revision + 1,
        updatedAt: new Date().toISOString(),
      });
      return budget.revision + 1;
    });
  }

  return {
    acceptBudget: guardMutation(acceptBudget),
    withdrawBudgetAcceptance: guardMutation(withdrawBudgetAcceptance),
  };
}

export type BudgetAcceptanceRepository = ReturnType<typeof createBudgetAcceptanceRepository>;
