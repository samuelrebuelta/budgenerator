import { createStore } from 'zustand/vanilla';
import {
  addCatalogConcept,
  addChapter,
  contentOf,
  createEmptyDocument,
  documentTotals,
  encodeContent,
  mergeIntoCatalog,
  normalizeText,
  removeCatalogConcept,
  removeNode,
  renameChapter,
  updateCatalogConcept,
  validateConstructionContent,
  type ConstructionDocument,
  type FiebdcConcept,
} from '@bg/domain/construction-document';
import { UserFacingError } from '@bg/domain/lib/errors';
import { hasBc3Items } from '@bg/domain/bc3/importPreview';
import { BASE_CATALOGS, TRADE_CATALOGS } from '@bg/domain/catalog/baseCatalogs';
import { baseCatalogDocument } from '@bg/domain/catalog/bases';
import type { CatalogRecord } from '@bg/domain/catalog/record';
import type { CompanyProfile } from '@bg/domain/types';
import type {
  CatalogRepository,
  SetupCommitResult,
  SetupImportRequest,
} from '@bg/firebase-api/catalog';
import { RevisionConflictError, RevisionTracker } from '@bg/firebase-api/storedDocument';
import { WriteQueue } from '../writeQueue.js';
import { registerOfflineStore } from '../offlineStateCache.js';
import { isBrowserDisconnected } from '../network.js';
import { isSessionCurrent, sessionRevision, sessionUid } from '../session.js';
import { syncStatus, trackConfirmedWrite } from '../sync.js';
import { showToast } from '../toast.js';

export type { SetupCommitResult, SetupImportRequest } from '@bg/firebase-api/catalog';

export type TradeImportScope =
  | { type: 'category' }
  | { type: 'part'; partName: string }
  | { type: 'concept'; partName: string; description: string; unit: string };

export interface TradeImportResult {
  addedParts: number;
  addedConcepts: number;
}

export interface Bc3CatalogImportRequest {
  expectedRevision: number;
}

export interface CatalogConceptInput {
  description: string;
  unit: string;
  basePrice: number;
  cost: number;
}

interface Bc3ExportBlock {
  readonly uid: string;
  readonly sessionRevision: number;
  readonly catalogId: string;
  readonly revision: number;
  readonly minimumRevision: number;
}

export interface CatalogState {
  record: CatalogRecord | null;
  loaded: boolean;
  conflict: boolean;
  /** A server mismatch invalidates export, not the edit queue or its overwrite policy. */
  bc3ExportBlock: Bc3ExportBlock | null;
  /** Seed policy is opt-in; a successful load is not proof of server origin. */
  loadCatalogs: (uid: string, force?: boolean, seedMode?: 'empty' | 'legacy') => Promise<void>;
  addPart: (name: string) => string;
  renamePart: (partId: string, name: string) => void;
  removePart: (partId: string) => void;
  addConcept: (partId: string, concept: CatalogConceptInput) => string;
  updateConcept: (partId: string, conceptId: string, updates: Partial<CatalogConceptInput>) => void;
  removeConcept: (partId: string, conceptId: string) => void;
  importTrade: (tradeId: string, scope?: TradeImportScope) => TradeImportResult;
  importDocument(
    document: ConstructionDocument,
    request: SetupImportRequest,
  ): Promise<SetupCommitResult>;
  /** Merges a BC3 price base and only publishes the result of a confirmed save. */
  importDocument(
    document: ConstructionDocument,
    request?: Bc3CatalogImportRequest,
  ): Promise<TradeImportResult>;
  /** Server-only review read; never cancels pending edits or seeds the catalog. */
  readSetupCatalog: (uid: string, assertActive?: () => void) => Promise<CatalogRecord | null>;
  reloadBc3Catalog: (uid: string, assertActive: () => void) => Promise<void>;
  reloadCatalog: () => Promise<void>;
  overwriteCatalog: () => Promise<void>;
}

const seedId = 'reforma_integral';

/** The account catalog with debounced saves and optimistic revisions. */
export function createCatalogStore({
  repository,
  applySetupProfile,
}: {
  repository: Pick<CatalogRepository, 'ensureCatalog' | 'fetchCatalog' | 'saveCatalog'> &
    Partial<Pick<CatalogRepository, 'commitSetupImport'>>;
  applySetupProfile?: (uid: string, revision: number, profile: CompanyProfile) => void;
}) {
  const revisions = new RevisionTracker();
  let bc3Import: { session: number; jobKey?: string } | undefined;
  const setupImports = new Set<{ session: number }>();
  const isImportingBc3 = () => bc3Import?.session === sessionRevision();
  const assertNotImportingBc3 = () => {
    if (isImportingBc3()) throw new UserFacingError('Espera a que termine la importación BC3.');
  };
  const queue = new WriteQueue<{ record: CatalogRecord; session: number }>(
    'catalog:',
    async (key, { record, session }) => {
      const uid = key.split('/')[0]!;
      if (!isSessionCurrent(uid, session)) return;
      try {
        const revision = await repository.saveCatalog(
          uid,
          record,
          revisions.get(key) ?? record.revision,
        );
        if (isSessionCurrent(uid, session)) {
          revisions.set(key, revision);
          store.setState((state) => ({
            record: state.record ? { ...state.record, revision } : state.record,
            conflict: false,
          }));
        }
      } catch (error) {
        if (isSessionCurrent(uid, session) && error instanceof RevisionConflictError)
          store.setState({ conflict: true });
        throw error;
      }
    },
  );
  const store = createStore<CatalogState>()((set, get) => {
    const canPublishRead = (uid: string, record: CatalogRecord) => {
      const key = `${uid}/${record.id}`;
      return (
        !isImportingBc3() &&
        !queue.hasPending(key) &&
        record.revision >= Math.max(get().record?.revision ?? 0, revisions.get(key) ?? 0)
      );
    };
    const editCatalog = (update: (document: ConstructionDocument) => ConstructionDocument) => {
      assertNotImportingBc3();
      const uid = sessionUid();
      const session = sessionRevision();
      const current = get().record;
      if (!uid || !current) throw new Error('Espera a que se cargue el catálogo.');
      const document = update(current.document);
      if (document === current.document) return current;
      const totals = documentTotals(document);
      if (!totals.valid) throw new Error('Revisa los precios del catálogo.');
      const next = { ...current, document, updatedAt: new Date().toISOString() };
      set({ record: next });
      if (!isSessionCurrent(uid, session)) return next;
      const key = `${uid}/${current.id}`;
      if (revisions.get(key) === undefined) revisions.set(key, current.revision);
      queue.schedule(key, { record: next, session });
      return next;
    };
    const conceptPatch = (updates: Partial<CatalogConceptInput>) => ({
      ...(updates.description !== undefined ? { description: updates.description } : {}),
      ...(updates.unit !== undefined ? { unit: updates.unit } : {}),
      ...(updates.basePrice !== undefined ? { price: updates.basePrice } : {}),
      ...(updates.cost !== undefined ? { cost: updates.cost } : {}),
    });
    async function importDocument(
      source: ConstructionDocument,
      request: SetupImportRequest,
    ): Promise<SetupCommitResult>;
    async function importDocument(
      source: ConstructionDocument,
      request?: Bc3CatalogImportRequest,
    ): Promise<TradeImportResult>;
    async function importDocument(
      source: ConstructionDocument,
      request?: SetupImportRequest | Bc3CatalogImportRequest,
    ): Promise<TradeImportResult | SetupCommitResult> {
      const uid = sessionUid();
      const session = sessionRevision();
      const previous = get().record;
      if (!uid || !previous) throw new Error('Espera a que se cargue el catálogo.');
      const key = `${uid}/${previous.id}`;
      const isCurrent = () => isSessionCurrent(uid, session);
      assertNotImportingBc3();
      if (request && 'mode' in request) {
        if (!repository.commitSetupImport)
          throw new Error('La configuración de oficios no está disponible.');
        // Do not discard an edit or flush unrelated saves to make a stale preview commit.
        if (queue.hasPending(key)) throw new RevisionConflictError();
        const setupImport = { session };
        setupImports.add(setupImport);
        try {
          const { result, catalog, profile } = await repository.commitSetupImport(
            uid,
            source,
            request,
            isCurrent,
          );
          if (isCurrent()) {
            if (
              get().record === previous ||
              (catalog &&
                get().record &&
                catalog.revision >= get().record!.revision &&
                !queue.hasPending(key))
            ) {
              if (catalog) revisions.set(key, catalog.revision);
              set({ record: catalog, conflict: false });
            }
            if (isCurrent() && profile) applySetupProfile?.(uid, session, profile);
          }
          return result;
        } catch (error) {
          if (isCurrent() && error instanceof RevisionConflictError) set({ conflict: true });
          throw error;
        } finally {
          setupImports.delete(setupImport);
        }
      }
      const expectedRevision = request?.expectedRevision ?? previous.revision;
      if (
        expectedRevision !== previous.revision ||
        queue.hasPending(key) ||
        get().conflict ||
        [...setupImports].some((importing) => importing.session === session)
      )
        throw new RevisionConflictError();
      const attempt: NonNullable<typeof bc3Import> = { session };
      bc3Import = attempt;
      const isActive = () => isCurrent() && bc3Import === attempt;
      const assertCurrent = () => {
        if (!isActive()) throw new UserFacingError('La sesión del catálogo ya no está activa.');
      };
      const blockExport = (serverRevision = 0) => {
        if (!isActive() || get().record?.id !== previous.id) return;
        const block = get().bc3ExportBlock;
        const minimumRevision = Math.max(
          expectedRevision + 1,
          serverRevision,
          block?.uid === uid && block.sessionRevision === session && block.catalogId === previous.id
            ? block.minimumRevision
            : 0,
        );
        set({
          bc3ExportBlock: {
            uid,
            sessionRevision: session,
            catalogId: previous.id,
            revision: expectedRevision,
            minimumRevision,
          },
        });
      };
      try {
        if (source.kind !== 'catalog')
          throw new UserFacingError('Selecciona una base de precios BC3.');
        const issue = validateConstructionContent(source)[0];
        if (issue) throw new UserFacingError(issue.message);
        if (!hasBc3Items(source)) throw new UserFacingError('Selecciona al menos una partida.');
        const { document, addedParts, addedConcepts } = mergeIntoCatalog(previous.document, source);
        if (!addedParts && !addedConcepts) {
          const fresh = await repository.fetchCatalog(uid, 'server', assertCurrent);
          assertCurrent();
          if (fresh?.id !== previous.id || fresh.revision !== expectedRevision) {
            blockExport(fresh?.id === previous.id ? fresh.revision : undefined);
            throw new RevisionConflictError();
          }
        } else {
          if (!documentTotals(document).valid)
            throw new UserFacingError('Revisa los precios del catálogo.');
          encodeContent(contentOf(document));
          const next = { ...previous, document, updatedAt: new Date().toISOString() };
          attempt.jobKey = `catalog-bc3:${session}:${key}`;
          await trackConfirmedWrite(attempt.jobKey, isActive, async () => {
            assertCurrent();
            let revision: number;
            try {
              revision = await repository.saveCatalog(uid, next, expectedRevision, assertCurrent);
            } catch (error) {
              // Publish the block before this job ends, so the old record never becomes eligible.
              if (error instanceof RevisionConflictError) blockExport();
              throw error;
            }
            assertCurrent();
            revisions.set(key, revision);
            set({ record: { ...next, revision }, conflict: false });
          });
        }
        return { addedParts, addedConcepts };
      } finally {
        if (bc3Import === attempt) bc3Import = undefined;
      }
    }
    return {
      record: null,
      loaded: false,
      conflict: false,
      bc3ExportBlock: null,
      loadCatalogs: async (uid, force = false, seedMode = 'legacy') => {
        const session = sessionRevision();
        const isCurrent = () => isSessionCurrent(uid, session);
        if (!isCurrent() || (get().loaded && (!force || isBrowserDisconnected()))) return;
        const previous = get().record;
        try {
          const record = await repository.ensureCatalog(
            uid,
            seedMode === 'empty'
              ? createEmptyDocument('catalog', { name: 'Mi catálogo' })
              : baseCatalogDocument(BASE_CATALOGS.find((catalog) => catalog.id === seedId)!),
            isCurrent,
          );
          if (!record || !isCurrent() || !canPublishRead(uid, record)) return;
          revisions.set(`${uid}/${record.id}`, record.revision);
          set({ record, loaded: true });
        } catch (error) {
          if (isCurrent() && get().record === previous) throw error;
        }
      },
      addPart: (name) => {
        let chapterId = '';
        editCatalog((document) => {
          const added = addChapter(document, name);
          chapterId = added.chapterId;
          return added.document;
        });
        return chapterId;
      },
      renamePart: (partId, name) => {
        editCatalog((document) => renameChapter(document, partId, name));
      },
      removePart: (partId) => {
        editCatalog((document) => removeNode(document, partId));
      },
      addConcept: (partId, concept) => {
        let conceptId = '';
        editCatalog((document) => {
          const added = addCatalogConcept(document, partId, conceptPatch(concept));
          conceptId = added.conceptId;
          return added.document;
        });
        return conceptId;
      },
      updateConcept: (_partId, conceptId, updates) => {
        editCatalog((document) => updateCatalogConcept(document, conceptId, conceptPatch(updates)));
      },
      removeConcept: (partId, conceptId) => {
        editCatalog((document) => removeCatalogConcept(document, partId, conceptId));
      },
      importTrade: (tradeId, scope = { type: 'category' }) => {
        const trade = TRADE_CATALOGS.find((item) => item.id === tradeId);
        if (!trade) throw new Error('No se encuentra el oficio que quieres importar.');
        if (!get().record) throw new Error('Espera a que se cargue el catálogo.');
        const source = baseCatalogDocument(trade);
        const include = (chapter: string, item?: FiebdcConcept) => {
          if (scope.type === 'category') return true;
          if (normalizeText(chapter) !== normalizeText(scope.partName)) return false;
          if (scope.type === 'part' || !item) return true;
          return (
            item.unit === scope.unit &&
            normalizeText(item.summary) === normalizeText(scope.description)
          );
        };
        let result: TradeImportResult = { addedParts: 0, addedConcepts: 0 };
        editCatalog((document) => {
          const merged = mergeIntoCatalog(document, source, include);
          result = { addedParts: merged.addedParts, addedConcepts: merged.addedConcepts };
          return merged.addedConcepts || merged.addedParts ? merged.document : document;
        });
        return result;
      },
      importDocument,
      readSetupCatalog: async (uid, assertActive) => {
        const session = sessionRevision();
        const assertCurrent = () => {
          if (!isSessionCurrent(uid, session))
            throw new UserFacingError('La sesión del catálogo ya no está activa.');
          assertActive?.();
        };
        assertCurrent();
        const previous = get().record;
        if (previous && queue.hasPending(`${uid}/${previous.id}`))
          throw new RevisionConflictError();
        const fresh = await repository.fetchCatalog(uid, 'server', assertCurrent);
        assertCurrent();
        if (!fresh) return null;
        if (!canPublishRead(uid, fresh)) throw new RevisionConflictError();
        revisions.set(`${uid}/${fresh.id}`, fresh.revision);
        set({ record: fresh, loaded: true, conflict: false });
        assertCurrent();
        return fresh;
      },
      reloadBc3Catalog: async (uid, assertActive) => {
        const session = sessionRevision();
        const { record: previous, bc3ExportBlock: block } = get();
        const clearsExportBlock =
          block?.uid === uid &&
          block.sessionRevision === session &&
          block.catalogId === previous?.id;
        const assertCurrent = () => {
          if (!isSessionCurrent(uid, session))
            throw new UserFacingError('La sesión del catálogo ya no está activa.');
          assertActive();
        };
        const assertSafeRead = () => {
          if (!previous) throw new UserFacingError('No hay un catálogo cargado.');
          if (
            get().record !== previous ||
            get().bc3ExportBlock !== block ||
            get().conflict ||
            queue.hasPending(`${uid}/${previous.id}`) ||
            isImportingBc3() ||
            [...setupImports].some((importing) => importing.session === session)
          )
            throw new UserFacingError(
              'No se puede recargar mientras haya cambios de catálogo pendientes.',
            );
        };
        assertCurrent();
        assertSafeRead();
        const fresh = await repository.fetchCatalog(uid, 'server', assertCurrent);
        assertCurrent();
        assertSafeRead();
        if (!fresh) throw new UserFacingError('No se encontró el catálogo en el servidor.');
        if (
          fresh.id !== previous?.id ||
          !canPublishRead(uid, fresh) ||
          (clearsExportBlock && fresh.revision < block.minimumRevision)
        )
          throw new UserFacingError('No se ha podido comprobar la revisión actual del catálogo.');
        revisions.set(`${uid}/${fresh.id}`, fresh.revision);
        set({
          record: fresh,
          loaded: true,
          ...(clearsExportBlock ? { bc3ExportBlock: null } : {}),
        });
      },
      reloadCatalog: async () => {
        const uid = sessionUid();
        const current = get().record;
        if (!uid || !current) return;
        const session = sessionRevision();
        await queue.cancel(`${uid}/${current.id}`);
        if (!isSessionCurrent(uid, session)) return;
        const fresh = await repository.fetchCatalog(uid);
        if (!fresh || !isSessionCurrent(uid, session) || !canPublishRead(uid, fresh)) return;
        revisions.set(`${uid}/${fresh.id}`, fresh.revision);
        set({ record: fresh, conflict: false });
      },
      overwriteCatalog: async () => {
        const uid = sessionUid();
        const current = get().record;
        if (!uid || !current) return;
        const session = sessionRevision();
        const key = `${uid}/${current.id}`;
        const generation = queue.pendingGeneration(key);
        if (isImportingBc3() || generation === undefined) return;
        const fresh = await repository.fetchCatalog(uid);
        if (!fresh || !isSessionCurrent(uid, session) || isImportingBc3()) return;
        const pending = queue.pendingGeneration(key);
        if (pending === undefined) return;
        if (pending !== generation) {
          showToast({
            tone: 'warning',
            message: 'Hay cambios nuevos en el catálogo. Vuelve a confirmar el guardado.',
          });
          return;
        }
        revisions.set(key, fresh.revision);
        await queue.flush();
      },
    };
  });

  registerOfflineStore('catalog-record', store, sessionUid, (state) => ({
    record: state.record,
    loaded: state.loaded,
  }));

  return {
    store,
    reset() {
      const jobKey = bc3Import?.jobKey;
      bc3Import = undefined;
      queue.clear();
      revisions.clear();
      store.setState({ record: null, loaded: false, conflict: false, bc3ExportBlock: null });
      if (jobKey) syncStatus(jobKey, false);
    },
    flushWrites: () => queue.flush(),
  };
}
