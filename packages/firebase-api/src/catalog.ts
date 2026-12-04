import {
  chapterSlots,
  mergeIntoCatalog,
  type ConstructionDocument,
} from '@bg/domain/construction-document';
import type { CatalogRecord } from '@bg/domain/catalog/record';
import { STARTER_TRADES } from '@bg/domain/catalog/starter/trades';
import type { CompanyProfile } from '@bg/domain/types';
import {
  runGuarded,
  unguardedMutation,
  type FirestoreLike,
  type FirestoreSdk,
  type MutationGuard,
} from './firestorePort.js';
import {
  createInTransaction,
  newRootFields,
  readContentInTransaction,
  readStoredDocument,
  RevisionConflictError,
  saveStoredDocument,
  updateStoredDocumentInTransaction,
  type StoredRoot,
} from './storedDocument.js';
import { createProfileRepository, readProfileInTransaction } from './profile.js';
import { CATALOG_DOCUMENT_ID, catalogDocumentRef } from './catalogDocument.js';

export { CATALOG_DOCUMENT_ID } from './catalogDocument.js';
const staleEnsure = new Error('La sesión del catálogo ya no está activa.');

export interface CatalogRepositoryOptions {
  sdk: FirestoreSdk;
  database: FirestoreLike;
  guardMutation?: MutationGuard;
}

export interface SetupImportRequest {
  mode: 'onboarding' | 'manual';
  tradeIds: readonly string[];
  version: number;
  companyName?: string;
  expectedRevision: number;
}

export type SetupCommitResult =
  { kind: 'imported'; addedParts: number; addedConcepts: number } | { kind: 'already-settled' };

export interface SetupImportResult {
  result: SetupCommitResult;
  catalog: CatalogRecord | null;
  profile: CompanyProfile | null;
}

type SetupTransactionResult = SetupImportResult & { readProfile?: true };

const productTradeIds = new Set(STARTER_TRADES.map(({ id }) => id));
const hasItems = (document: ConstructionDocument) =>
  chapterSlots(document).some(({ items }) => items.length > 0);

function catalogRecord(root: StoredRoot, document: ConstructionDocument): CatalogRecord {
  return {
    id: root.id,
    revision: root.revision,
    createdAt: root.createdAt,
    updatedAt: root.updatedAt,
    document,
  };
}

/** Catalog of `users/{uid}/catalog/main` (BG-014 D2). */
export function createCatalogRepository({
  sdk,
  database,
  guardMutation = unguardedMutation,
}: CatalogRepositoryOptions) {
  const { runTransaction } = sdk;
  const profiles = createProfileRepository({ sdk, database });

  function catalogRef(uid: string) {
    return catalogDocumentRef(sdk, database, uid);
  }

  async function readCatalog(
    uid: string,
    source: 'default' | 'server',
    assertCurrent?: () => void,
  ): Promise<CatalogRecord | null> {
    const stored = await readStoredDocument(sdk, catalogRef(uid), undefined, source, assertCurrent);
    if (!stored) return null;
    const { root, document } = stored;
    return catalogRecord(root, document);
  }

  function fetchCatalog(
    uid: string,
    source: 'default' | 'server' = 'default',
    assertCurrent?: () => void,
  ) {
    return readCatalog(uid, source, assertCurrent);
  }

  /** Seeds only a missing catalog. A call tied to a stale session returns null. */
  function ensureCatalog(uid: string, seed: ConstructionDocument): Promise<CatalogRecord>;
  function ensureCatalog(
    uid: string,
    seed: ConstructionDocument,
    isCurrent: () => boolean,
  ): Promise<CatalogRecord | null>;
  async function ensureCatalog(
    uid: string,
    seed: ConstructionDocument,
    isCurrent = () => true,
  ): Promise<CatalogRecord | null> {
    const assertCurrent = () => {
      if (!isCurrent()) throw staleEnsure;
    };
    try {
      assertCurrent();
      const existing = await readCatalog(uid, 'default', assertCurrent);
      assertCurrent();
      if (existing) return existing;
      const now = new Date().toISOString();
      const root = catalogRef(uid);
      const created = await runGuarded(guardMutation, () => {
        assertCurrent();
        return runTransaction(database, async (transaction) => {
          assertCurrent(); // The SDK can retry this callback after a session change.
          const snap = await transaction.get(root);
          assertCurrent();
          if (snap.exists()) return false;
          createInTransaction(
            sdk,
            transaction,
            root,
            seed,
            newRootFields(CATALOG_DOCUMENT_ID, seed, now),
          );
          return true;
        });
      });
      assertCurrent();
      if (created)
        return {
          id: CATALOG_DOCUMENT_ID,
          revision: 1,
          createdAt: now,
          updatedAt: now,
          document: seed,
        };
      const record = await readCatalog(uid, 'default', assertCurrent);
      assertCurrent();
      if (!record) throw new Error('No se ha podido preparar el catálogo.');
      return record;
    } catch (error) {
      if (error === staleEnsure || !isCurrent()) return null;
      throw error;
    }
  }

  async function saveCatalog(
    uid: string,
    record: CatalogRecord,
    expectedRevision: number,
    assertCurrent?: () => void,
  ) {
    return runGuarded(guardMutation, () =>
      saveStoredDocument(
        sdk,
        database,
        catalogRef(uid),
        record.document,
        expectedRevision,
        {},
        assertCurrent,
      ),
    );
  }

  async function commitSetupImport(
    uid: string,
    source: ConstructionDocument,
    request: SetupImportRequest,
    isCurrent = () => true,
  ): Promise<SetupImportResult> {
    const assertCurrent = () => {
      if (!isCurrent()) throw new Error('La sesión del catálogo ya no está activa.');
    };
    const ref = catalogRef(uid);
    const { mode, version, companyName, expectedRevision } = request;
    const tradeIds = [...new Set(request.tradeIds)];
    const commit = () =>
      runGuarded(guardMutation, () => {
        assertCurrent();
        return runTransaction(database, async (transaction): Promise<SetupTransactionResult> => {
          const current = await readProfileInTransaction(
            sdk,
            database,
            transaction,
            uid,
            assertCurrent,
          );
          assertCurrent();
          const previous = current.profile;
          const settled = mode === 'onboarding' && previous?.setup !== undefined;
          const snap = await transaction.get(ref);
          assertCurrent();
          const root = snap.exists() ? (snap.data() as StoredRoot) : null;
          if (!settled && root?.revision !== expectedRevision) throw new RevisionConflictError();
          const document =
            root && (await readContentInTransaction(sdk, transaction, ref, root, assertCurrent));
          assertCurrent();
          if (settled)
            return {
              result: { kind: 'already-settled' },
              catalog: root && document ? catalogRecord(root, document) : null,
              profile: previous,
            };
          if (!root || !document || (mode === 'onboarding' && hasItems(document)))
            throw new RevisionConflictError();
          if (
            source.kind !== 'catalog' ||
            !hasItems(source) ||
            !Number.isSafeInteger(version) ||
            version <= 0 ||
            !tradeIds.length ||
            !tradeIds.every((id) => productTradeIds.has(id))
          )
            throw new Error('Revisa la selección de oficios y partidas antes de importar.');

          const {
            document: merged,
            addedParts,
            addedConcepts,
          } = mergeIntoCatalog(document, source);
          // A manual selection with no new items must leave both documents untouched.
          if (!addedConcepts)
            return {
              result: { kind: 'imported', addedParts: 0, addedConcepts: 0 },
              catalog: catalogRecord(root, document),
              profile: previous,
            };
          const trades = [...(previous?.trades ?? [])];
          for (const id of tradeIds) if (!trades.includes(id)) trades.push(id);
          if (trades.length > 20)
            throw new Error('No se pueden guardar más de 20 oficios. Revisa la selección.');
          const complete = previous?.setup?.status !== 'completed';
          const name =
            mode === 'onboarding' && !previous?.name?.trim() ? companyName?.trim() : undefined;
          const patch = {
            ...(trades.length !== previous?.trades?.length ? { trades } : {}),
            ...(name ? { name } : {}),
            ...(complete
              ? { setup: { status: 'completed', version, completedAt: sdk.serverTimestamp() } }
              : {}),
          };
          let catalog = catalogRecord(root, document);
          if (addedParts || addedConcepts) {
            const updated = updateStoredDocumentInTransaction(sdk, transaction, ref, root, merged);
            catalog = { ...catalog, ...updated, document: merged };
          }
          if (Object.keys(patch).length) {
            if (current.exists) transaction.update(current.ref, patch);
            else transaction.set(current.ref, { ...previous, ...patch });
          }
          return {
            result: { kind: 'imported', addedParts, addedConcepts },
            catalog,
            profile: complete ? null : { ...previous!, trades },
            ...(complete ? { readProfile: true } : {}),
          };
        });
      });
    const committed = await commit().catch(
      async (error: unknown): Promise<SetupTransactionResult> => {
        // Rules can reject the losing onboarding write before the SDK retries the transaction.
        // Only a server-confirmed winner makes that rejection terminal; never resend here.
        if (
          mode !== 'onboarding' ||
          !error ||
          typeof error !== 'object' ||
          !('code' in error) ||
          error.code !== 'permission-denied'
        )
          throw error;
        assertCurrent();
        const profile = await profiles.fetchProfile(uid, 'server', assertCurrent).catch(() => null);
        assertCurrent();
        if (!profile?.setup) throw error;
        const catalog = await readCatalog(uid, 'server', assertCurrent).catch(() => {
          throw error;
        });
        assertCurrent();
        return { result: { kind: 'already-settled' }, catalog, profile };
      },
    );
    assertCurrent();
    const { readProfile, ...result } = committed;
    // A server transform is not part of the SDK transaction's return value.
    if (readProfile) result.profile = await profiles.fetchProfile(uid, 'server', assertCurrent);
    assertCurrent();
    return result;
  }

  return { catalogRef, fetchCatalog, ensureCatalog, saveCatalog, commitSetupImport };
}

export type CatalogRepository = ReturnType<typeof createCatalogRepository>;
