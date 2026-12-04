import {
  CONSTRUCTION_SCHEMA_VERSION,
  contentOf,
  decodeContent,
  encodeContent,
  type ConstructionBusiness,
  type ConstructionContent,
  type ConstructionDocument,
  type ConstructionDocumentKind,
} from '@bg/domain/construction-document';
import type { LegacyConversionMark } from '@bg/domain/budget/record';
import type {
  DocumentReferenceLike,
  FirestoreLike,
  FirestoreSdk,
  TransactionLike,
} from './firestorePort.js';

/**
 * Firestore layout shared by budgets, templates and the catalog:
 *
 *   <root>                  light root: id, kind, revision, chunkCount, business fields, workflow
 *   <root>/content/{0..7}   { index, revision, data } — the FIEBDC content as JSON, split by size
 *
 * Every save runs in one transaction that checks the root revision (optimistic concurrency),
 * bumps it and rewrites the chunks with the new revision. Readers verify all chunks carry the
 * root revision, so a read that interleaves with a write retries instead of mixing versions.
 * Each function receives the platform SDK first (BG-014 D2).
 */
export interface StoredRoot {
  id: string;
  kind: ConstructionDocumentKind;
  schemaVersion: typeof CONSTRUCTION_SCHEMA_VERSION;
  revision: number;
  /** Revision of the content chunks; root-only updates (acceptance…) leave it unchanged. */
  contentRevision: number;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
  name: string;
  clientName: string;
  address: string;
  date: string;
  budgetNumber: string;
  ivaRate: number;
  adjustment?: { multiplier: number; reason: string };
}

export interface StoredDocument<R extends StoredRoot = StoredRoot> {
  root: R;
  document: ConstructionDocument;
}

/** Root of `users/{uid}/budgets/{id}`. */
export interface BudgetRoot extends StoredRoot {
  number: number;
  readonly legacyConversion?: LegacyConversionMark;
  acceptedAt?: string;
  projectId?: string;
  sourceLeadId?: string;
}

const budgetRootKeys = new Set([
  'id',
  'kind',
  'schemaVersion',
  'revision',
  'contentRevision',
  'chunkCount',
  'createdAt',
  'updatedAt',
  'name',
  'clientName',
  'address',
  'date',
  'budgetNumber',
  'ivaRate',
  'adjustment',
  'number',
  'acceptedAt',
  'projectId',
  'sourceLeadId',
  'legacyConversion',
]);

export class InvalidBudgetRootError extends Error {
  constructor() {
    super('La raíz del presupuesto no cumple el formato canónico.');
    this.name = 'InvalidBudgetRootError';
  }
}

function fields(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype
    ? (value as Record<string, unknown>)
    : null;
}

function boundedNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

function positiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function text(value: unknown, max = Infinity): value is string {
  return typeof value === 'string' && value.length <= max;
}

function validLegacyConversion(value: unknown): value is LegacyConversionMark {
  const mark = fields(value);
  if (!mark || mark.version !== 1) return false;
  if (mark.ivaOrigin === 'absent') return Object.keys(mark).length === 2;
  return (
    mark.ivaOrigin === 'explicit' &&
    Object.keys(mark).length === 3 &&
    boundedNumber(mark.originalIvaRate, 0, 1)
  );
}

/** Validates the private root before a caller fetches any content chunks. */
export function parseBudgetRoot(value: unknown, id: string): BudgetRoot {
  const root = fields(value);
  if (
    !root ||
    Object.keys(root).some((key) => !budgetRootKeys.has(key)) ||
    root.id !== id ||
    root.kind !== 'budget' ||
    root.schemaVersion !== CONSTRUCTION_SCHEMA_VERSION ||
    !positiveInt(root.revision) ||
    !positiveInt(root.contentRevision) ||
    root.contentRevision > root.revision ||
    !positiveInt(root.chunkCount) ||
    root.chunkCount > 8 ||
    !text(root.createdAt, 40) ||
    !text(root.updatedAt, 40) ||
    !text(root.name, 200) ||
    !text(root.clientName, 200) ||
    !text(root.address, 300) ||
    !text(root.date, 40) ||
    !text(root.budgetNumber, 40) ||
    !boundedNumber(root.ivaRate, 0, 1)
  )
    throw new InvalidBudgetRootError();
  if (Object.hasOwn(root, 'adjustment')) {
    const adjustment = fields(root.adjustment);
    if (
      !adjustment ||
      Object.keys(adjustment).length !== 2 ||
      !boundedNumber(adjustment.multiplier, 0, 11) ||
      !text(adjustment.reason, 300)
    )
      throw new InvalidBudgetRootError();
  }
  if (root.number === 0) {
    if (
      !validLegacyConversion(root.legacyConversion) ||
      root.contentRevision !== root.revision ||
      root.acceptedAt != null ||
      root.projectId != null ||
      root.sourceLeadId != null
    )
      throw new InvalidBudgetRootError();
  } else if (
    !positiveInt(root.number) ||
    Object.hasOwn(root, 'legacyConversion') ||
    (root.acceptedAt != null && !text(root.acceptedAt)) ||
    (root.projectId != null && !text(root.projectId)) ||
    (root.sourceLeadId != null && !text(root.sourceLeadId, 128))
  ) {
    throw new InvalidBudgetRootError();
  }
  return root as unknown as BudgetRoot;
}

export function businessFromRoot(root: StoredRoot): ConstructionBusiness {
  return {
    name: root.name ?? '',
    clientName: root.clientName ?? '',
    address: root.address ?? '',
    date: root.date ?? '',
    budgetNumber: root.budgetNumber ?? '',
    ivaRate: typeof root.ivaRate === 'number' ? root.ivaRate : 0.1,
    ...(root.adjustment ? { adjustment: { ...root.adjustment } } : {}),
  };
}

export function assembleDocument(
  root: StoredRoot,
  content: ConstructionContent,
): ConstructionDocument {
  if (content.kind !== root.kind) throw new Error('El contenido no corresponde a su documento.');
  return { ...content, business: businessFromRoot(root) };
}

/** Reads the root and its chunks; retries when a concurrent save changed the revision. */
export async function readStoredDocument<R extends StoredRoot>(
  sdk: FirestoreSdk,
  root: DocumentReferenceLike,
  attempts = 3,
  source: 'default' | 'server' = 'default',
  assertCurrent?: () => void,
): Promise<StoredDocument<R> | null> {
  const read = async (ref: DocumentReferenceLike) => {
    assertCurrent?.();
    if (source === 'default') return sdk.getDoc(ref);
    const snapshot = await sdk.getDocFromServer(ref);
    if (snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites)
      throw new Error('No se ha podido confirmar el documento en el servidor.');
    return snapshot;
  };
  for (let attempt = 0; attempt < attempts; attempt++) {
    const rootSnap = await read(root);
    if (!rootSnap.exists()) return null;
    const data = rootSnap.data() as R;
    const chunks = await Promise.all(
      Array.from({ length: data.chunkCount }, (_, index) =>
        read(contentChunkRef(sdk, root, index)),
      ),
    );
    const consistent = chunks.every(
      (chunk) => chunk.exists() && chunk.data().revision === data.contentRevision,
    );
    if (!consistent) continue;
    const content = decodeContent(chunks.map((chunk) => chunk.data()!.data as string));
    return { root: data, document: assembleDocument(data, content) };
  }
  throw new Error('No se ha podido leer una versión coherente del documento. Inténtalo de nuevo.');
}

export class RevisionConflictError extends Error {
  constructor() {
    super('Este documento se ha modificado desde otro dispositivo o pestaña.');
    this.name = 'RevisionConflictError';
  }
}

export class StoredDocumentMissingError extends Error {
  constructor() {
    super('El documento ya no existe.');
    this.name = 'StoredDocumentMissingError';
  }
}

/** Load the content of a root already read by the caller, before any transaction writes. */
export async function readContentInTransaction(
  sdk: FirestoreSdk,
  transaction: TransactionLike,
  ref: DocumentReferenceLike,
  root: StoredRoot,
  assertCurrent: () => void,
) {
  const chunks = await Promise.all(
    Array.from({ length: root.chunkCount }, async (_, index) => {
      assertCurrent();
      const snap = await transaction.get(contentChunkRef(sdk, ref, index));
      assertCurrent();
      if (!snap.exists() || snap.data().revision !== root.contentRevision)
        throw new RevisionConflictError();
      return snap.data().data as string;
    }),
  );
  return assembleDocument(root, decodeContent(chunks));
}

export function contentChunkRef(sdk: FirestoreSdk, root: DocumentReferenceLike, index: number) {
  return sdk.doc(root, 'content', String(index));
}

export function businessFields(business: ConstructionBusiness) {
  return {
    name: business.name.slice(0, 200),
    clientName: business.clientName,
    address: business.address,
    date: business.date,
    budgetNumber: business.budgetNumber,
    ivaRate: business.ivaRate,
    ...(business.adjustment
      ? {
          adjustment: {
            multiplier: business.adjustment.multiplier,
            reason: business.adjustment.reason,
          },
        }
      : {}),
  };
}

/** Writes all chunks for `revision` and deletes the ones a shorter version no longer uses. */
export function writeContent(
  sdk: FirestoreSdk,
  transaction: TransactionLike,
  root: DocumentReferenceLike,
  document: ConstructionDocument,
  revision: number,
  previousChunkCount: number,
): number {
  const chunks = encodeContent(contentOf(document));
  chunks.forEach((data, index) =>
    transaction.set(contentChunkRef(sdk, root, index), { index, revision, data }),
  );
  for (let index = chunks.length; index < previousChunkCount; index++)
    transaction.delete(contentChunkRef(sdk, root, index));
  return chunks.length;
}

/** Deletes the root and every chunk atomically. */
export async function deleteStoredDocument(
  sdk: FirestoreSdk,
  database: FirestoreLike,
  root: DocumentReferenceLike,
) {
  const snap = await sdk.getDoc(root);
  if (!snap.exists()) return;
  const chunkCount = (snap.data() as StoredRoot).chunkCount ?? 0;
  const batch = sdk.writeBatch(database);
  for (let index = 0; index < chunkCount; index++) batch.delete(contentChunkRef(sdk, root, index));
  batch.delete(root);
  await batch.commit();
}

/** Root fields shared by every stored kind on creation. */
export function newRootFields(
  id: string,
  document: ConstructionDocument,
  now: string,
): Omit<StoredRoot, 'chunkCount' | 'contentRevision'> {
  return {
    id,
    kind: document.kind,
    schemaVersion: CONSTRUCTION_SCHEMA_VERSION,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    ...businessFields(document.business),
  };
}

/** Creates root + chunks inside an existing transaction (revision 1). */
export function createInTransaction(
  sdk: FirestoreSdk,
  transaction: TransactionLike,
  root: DocumentReferenceLike,
  document: ConstructionDocument,
  rootData: Omit<StoredRoot, 'chunkCount' | 'contentRevision'> & Record<string, unknown>,
) {
  const chunkCount = writeContent(sdk, transaction, root, document, 1, 0);
  transaction.set(root, { ...rootData, revision: 1, contentRevision: 1, chunkCount });
  return chunkCount;
}

/**
 * Saves a new version only if the stored revision is still `expectedRevision`.
 * Returns the new revision. Throws RevisionConflictError when another client saved first.
 */
export async function saveStoredDocument(
  sdk: FirestoreSdk,
  database: FirestoreLike,
  root: DocumentReferenceLike,
  document: ConstructionDocument,
  expectedRevision: number,
  extra: Record<string, unknown> = {},
  assertCurrent?: () => void,
): Promise<number> {
  return sdk.runTransaction(database, async (transaction) => {
    assertCurrent?.();
    const snap = await transaction.get(root);
    assertCurrent?.();
    if (!snap.exists()) throw new StoredDocumentMissingError();
    const current = snap.data() as StoredRoot;
    if (current.revision !== expectedRevision) throw new RevisionConflictError();
    return updateStoredDocumentInTransaction(sdk, transaction, root, current, document, extra)
      .revision;
  });
}

export function updateStoredDocumentInTransaction(
  sdk: FirestoreSdk,
  transaction: TransactionLike,
  ref: DocumentReferenceLike,
  current: StoredRoot,
  document: ConstructionDocument,
  extra: Record<string, unknown> = {},
) {
  const revision = current.revision + 1;
  const chunkCount = writeContent(sdk, transaction, ref, document, revision, current.chunkCount);
  const updatedAt = new Date().toISOString();
  transaction.update(ref, {
    ...businessFields(document.business),
    adjustment: document.business.adjustment
      ? { ...document.business.adjustment }
      : sdk.deleteField(),
    revision,
    contentRevision: revision,
    chunkCount,
    updatedAt,
    ...extra,
  });
  return { revision, updatedAt };
}

/** Tracks the last revision this client confirmed for each stored document. */
export class RevisionTracker {
  private revisions = new Map<string, number>();
  get(key: string) {
    return this.revisions.get(key);
  }
  set(key: string, revision: number) {
    this.revisions.set(key, revision);
  }
  delete(key: string) {
    this.revisions.delete(key);
  }
  clear() {
    this.revisions.clear();
  }
}
