import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  buildStarterCatalog,
  resolveStarterSelection,
  type StarterProposal,
  type StarterSelection,
} from '@bg/domain/catalog/starter/buildStarterCatalog';
import type { StarterDataset } from '@bg/domain/catalog/starter/version';
import type { CatalogRecord } from '@bg/domain/catalog/record';
import {
  chapterSlots,
  findChapterByName,
  mergeIntoCatalog,
  normalizeText,
  projectCatalogParts,
} from '@bg/domain/construction-document';
import { toUserMessage, UserFacingError } from '@bg/domain/lib/errors';
import type { CompanyProfile } from '@bg/domain/types';
import type { ProfileRepository } from '@bg/firebase-api/profile';
import { RevisionConflictError } from '@bg/firebase-api/storedDocument';
import { OfflineMutationError } from '../networkMutation.js';
import type { DraftStorage } from '../ports.js';
import { isSessionCurrent, sessionRevision, sessionUid } from '../session.js';
import type { CatalogState, SetupCommitResult } from './catalog.js';

export interface SetupDraft {
  datasetKind: StarterDataset['kind'];
  version: number;
  step: 'welcome' | 'trades' | 'review';
  mode: 'onboarding' | 'manual';
  companyName: string;
  selection: StarterSelection;
}

type SetupPreview = StarterProposal & {
  addedParts: number;
  addedConcepts: number;
  overlappingItems: number;
  existingPrices: ReadonlyMap<string, number>;
};

type SkipResult = Awaited<ReturnType<ProfileRepository['skipSetup']>>;

export interface SetupState {
  draft: SetupDraft | null;
  phase: 'editing' | 'submitting' | 'conflict' | 'done' | 'error';
  preview: SetupPreview | null;
  previewRevision: number | null;
  error: string | null;
  notice: string | null;
  start(mode: SetupDraft['mode']): void;
  setStep(step: SetupDraft['step']): void;
  setCompanyName(name: string): void;
  setTradeIds(ids: readonly string[]): void;
  setChapterExcluded(id: string, excluded: boolean): void;
  setItemExcluded(code: string, excluded: boolean): void;
  setPriceAdjustment(value: number): void;
  refreshPreview(): Promise<void>;
  completeSetup(): Promise<SetupCommitResult>;
  skipSetup(): Promise<SkipResult>;
}

export interface SetupStoreOptions {
  /** Edition already authorized by the caller; this store does not select or enable an edition. */
  dataset: StarterDataset;
  drafts: DraftStorage;
  catalog: Pick<CatalogState, 'importDocument' | 'readSetupCatalog'>;
  profile: Pick<ProfileRepository, 'skipSetup' | 'fetchProfile'>;
  /** Use the profile store's setup merge, never replace its editable snapshot. */
  applySetupProfile: (uid: string, revision: number, profile: Partial<CompanyProfile>) => void;
  online: () => boolean;
}

type ActionResults = { refresh: void; complete: SetupCommitResult; skip: SkipResult };
type Action = keyof ActionResults;
type SetupSession = {
  uid: string;
  revision: number;
  savedDraft: string | null;
  snapshot: CatalogRecord | null;
  unacknowledged: 'complete' | 'skip' | null;
};

const draftKey = (uid: string) => `bg-setup-draft:${uid}`;
const emptySelection: StarterSelection = {
  tradeIds: [],
  excludedChapterIds: [],
  excludedItemCodes: [],
  priceAdjustment: 0,
};
const initialState = {
  draft: null,
  phase: 'editing',
  preview: null,
  previewRevision: null,
  error: null,
  notice: null,
} as const;
const updatedEdition = 'La base de precios se ha actualizado. Revísala antes de importar.';
const offline = 'Sin conexión. Tu selección se conserva; vuelve a intentarlo al reconectar.';
const alreadySettled = 'Ya se configuró en otro dispositivo.';
const noAdditions = 'Estas partidas ya están en tu catálogo.';
const reviewAgain = 'Revisar el catálogo actualizado antes de confirmar.';
const staleSession = () => new UserFacingError('La sesión de configuración ya no está activa.');

class ManualReviewRequiredError extends RevisionConflictError {
  override message = 'Tu catálogo ya tiene partidas. Abre la revisión manual para conservarlas.';
}

function setupError(error: unknown) {
  if (error instanceof ManualReviewRequiredError) return error.message;
  if (error instanceof RevisionConflictError) return reviewAgain;
  if (error instanceof OfflineMutationError) return offline;
  return toUserMessage(error, {
    fallback: 'No se ha podido confirmar la configuración de oficios.',
    offline,
  });
}

function validAdjustment(value: number) {
  return value >= -20 && value <= 30 && value % 5 === 0;
}

function readDraft(raw: string | null, kind: StarterDataset['kind']): SetupDraft | null {
  if (!raw) return null;
  const value = JSON.parse(raw) as Partial<SetupDraft> | null;
  const strings = (list: unknown) =>
    Array.isArray(list) && list.every((id) => typeof id === 'string');
  if (
    !value ||
    value.datasetKind !== kind ||
    typeof value.version !== 'number' ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    (value.mode !== 'onboarding' && value.mode !== 'manual') ||
    (value.step !== 'welcome' && value.step !== 'trades' && value.step !== 'review') ||
    typeof value.companyName !== 'string' ||
    !value.selection ||
    !strings(value.selection.tradeIds) ||
    !strings(value.selection.excludedChapterIds) ||
    !strings(value.selection.excludedItemCodes) ||
    typeof value.selection.priceAdjustment !== 'number' ||
    !validAdjustment(value.selection.priceAdjustment)
  )
    return null;
  // Copy only the draft contract, never restore transient fields.
  const { datasetKind, version, mode, step, companyName, selection } = value;
  return { datasetKind, version, mode, step, companyName: companyName.slice(0, 200), selection };
}

function exclude(ids: readonly string[], id: string, excluded: boolean) {
  return excluded ? [...new Set([...ids, id])] : ids.filter((entry) => entry !== id);
}

export function createSetupStore({
  dataset,
  drafts,
  catalog,
  profile,
  applySetupProfile,
  online,
}: SetupStoreOptions) {
  let owner: SetupSession | null = null;
  let attempt: { scope: SetupSession; kind: Action; promise: Promise<unknown> } | null = null;
  const availableTrades = new Set(dataset.trades.map(({ id }) => id));

  function validSelection(selection: StarterSelection): StarterSelection {
    const tradeIds = [...new Set(selection.tradeIds)].filter((id) => availableTrades.has(id));
    const candidates = resolveStarterSelection({ ...selection, tradeIds }, dataset);
    const chapterIds = new Set(candidates.map(({ chapter }) => chapter.id));
    const itemCodes = new Set(
      candidates.flatMap(({ items }) => items.map(({ item }) => item.code)),
    );
    return {
      tradeIds,
      excludedChapterIds: [...new Set(selection.excludedChapterIds)].filter((id) =>
        chapterIds.has(id),
      ),
      excludedItemCodes: [...new Set(selection.excludedItemCodes)].filter((code) =>
        itemCodes.has(code),
      ),
      priceAdjustment: selection.priceAdjustment,
    };
  }

  function current(scope: SetupSession) {
    return owner === scope && isSessionCurrent(scope.uid, scope.revision);
  }

  function assertCurrent(scope: SetupSession) {
    if (!current(scope)) throw staleSession();
  }

  function assertAccess(scope: SetupSession) {
    assertCurrent(scope);
    if (!online()) throw new OfflineMutationError();
  }

  function persist(scope: SetupSession, draft: SetupDraft) {
    try {
      const serialized = JSON.stringify(draft);
      drafts.setItem(draftKey(scope.uid), serialized);
      scope.savedDraft = serialized;
    } catch {
      /* Storage can be disabled. Editing remains available in memory. */
    }
  }

  function clearDraft(uid: string) {
    try {
      drafts.removeItem(draftKey(uid));
    } catch {
      /* Storage can be disabled. */
    }
  }

  function finish(scope: SetupSession, notice: string | null) {
    assertCurrent(scope);
    try {
      // A newer draft from another tab must not be deleted on this tab’s confirmation.
      if (scope.savedDraft !== null && drafts.getItem(draftKey(scope.uid)) === scope.savedDraft)
        clearDraft(scope.uid);
    } catch {
      /* Storage can be disabled. */
    }
    scope.savedDraft = null;
    scope.unacknowledged = null;
    store.setState({ phase: 'done', error: null, notice });
  }

  function reset() {
    owner = null;
    attempt = null;
    store.setState(initialState);
  }

  function restoreDraft(uid: string) {
    const revision = sessionRevision();
    if (!isSessionCurrent(uid, revision) || (owner && current(owner))) return;
    const scope = {
      uid,
      revision,
      savedDraft: null,
      snapshot: null,
      unacknowledged: null,
    } satisfies SetupSession;
    owner = scope;
    attempt = null;
    let raw: string | null = null;
    let draft: SetupDraft | null = null;
    try {
      raw = drafts.getItem(draftKey(uid));
      draft = readDraft(raw, dataset.kind);
    } catch {
      /* A corrupt or inaccessible draft must not prevent setup. */
    }
    const changed = draft !== null && draft.version !== dataset.version;
    owner.savedDraft = draft ? raw : null;
    store.setState({
      ...initialState,
      draft: draft
        ? { ...draft, version: dataset.version, selection: validSelection(draft.selection) }
        : null,
      notice: changed ? updatedEdition : null,
    });
  }

  function buildPreview(selection: StarterSelection, snapshot: CatalogRecord) {
    if (!selection.tradeIds.length) return null;
    const proposal = buildStarterCatalog(selection, dataset);
    const { document } = snapshot;
    const { addedParts, addedConcepts } = mergeIntoCatalog(document, proposal.document);
    const parts = projectCatalogParts(document);
    const existingPrices = new Map<string, number>();
    for (const chapter of proposal.chapters) {
      const existing = findChapterByName(document, chapter.name);
      const part = existing && parts.find(({ id }) => id === existing.id);
      if (!part) continue;
      for (const item of chapter.items) {
        const match = part.concepts.find(
          ({ description, unit }) =>
            unit === item.unit && normalizeText(description) === normalizeText(item.summary),
        );
        if (match) existingPrices.set(item.code, match.basePrice);
      }
    }
    return {
      ...proposal,
      addedParts,
      addedConcepts,
      overlappingItems: proposal.itemCount - addedConcepts,
      existingPrices,
    };
  }

  function edit(update: (draft: SetupDraft) => SetupDraft) {
    const scope = owner;
    const { draft, phase } = store.getState();
    if (!scope || !current(scope) || attempt?.scope === scope || !draft || phase === 'done') return;
    const next = update(draft);
    persist(scope, next);
    store.setState({
      draft: next,
      ...(next.selection !== draft.selection && scope.snapshot
        ? { preview: buildPreview(next.selection, scope.snapshot) }
        : {}),
      ...(phase === 'error' ? { phase: 'editing', error: null } : {}),
    });
  }

  function run<K extends Action>(
    kind: K,
    execute: (
      scope: SetupSession,
      draft: SetupDraft,
      previousPhase: SetupState['phase'],
    ) => Promise<ActionResults[K]>,
  ): Promise<ActionResults[K]> {
    const scope = owner;
    if (!scope || !current(scope)) return Promise.reject(staleSession());
    if (attempt?.scope === scope) {
      // Only a repeated action has the same result contract. The other button never sends a write.
      if (attempt.kind === kind) return attempt.promise as Promise<ActionResults[K]>;
      return Promise.reject(new UserFacingError('Ya hay una acción de configuración en curso.'));
    }
    const { draft, phase } = store.getState();
    if (!draft || phase === 'done')
      return Promise.reject(new UserFacingError('Abre la configuración de oficios.'));
    const promise = Promise.resolve().then(async () => {
      try {
        assertAccess(scope);
        return await execute(scope, draft, phase);
      } catch (error) {
        if (current(scope)) {
          const conflict = phase === 'conflict' || error instanceof RevisionConflictError;
          store.setState({
            phase: conflict ? 'conflict' : 'error',
            error: setupError(error),
          });
        }
        throw error;
      } finally {
        if (current(scope) && attempt?.promise === promise) attempt = null;
      }
    });
    attempt = { scope, kind, promise };
    store.setState({ phase: 'submitting', error: null });
    return promise;
  }

  async function readProfile(scope: SetupSession) {
    assertAccess(scope);
    const value = await profile.fetchProfile(scope.uid, 'server', () => assertAccess(scope));
    assertCurrent(scope);
    return value;
  }

  async function readCatalog(scope: SetupSession) {
    assertAccess(scope);
    const value = await catalog.readSetupCatalog(scope.uid, () => assertAccess(scope));
    assertCurrent(scope);
    return value;
  }

  async function syncTerminalCatalog(scope: SetupSession) {
    // The marker is conclusive even when we cannot refresh the catalog without dropping edits.
    await readCatalog(scope).catch(() => undefined);
    assertCurrent(scope);
  }

  async function applyTerminalOnboarding(scope: SetupSession, remoteProfile: CompanyProfile) {
    await syncTerminalCatalog(scope);
    assertCurrent(scope);
    applySetupProfile(scope.uid, scope.revision, remoteProfile);
  }

  async function confirmImport(
    scope: SetupSession,
    draft: SetupDraft,
  ): Promise<SetupCommitResult | null> {
    const remoteProfile = await readProfile(scope);
    assertCurrent(scope);
    if (draft.mode === 'onboarding' && remoteProfile?.setup) {
      await applyTerminalOnboarding(scope, remoteProfile);
      return { kind: 'already-settled' };
    }
    const snapshot = await readCatalog(scope);
    assertCurrent(scope);
    if (
      draft.mode === 'manual' &&
      snapshot &&
      remoteProfile?.setup?.status === 'completed' &&
      draft.selection.tradeIds.every((id) => remoteProfile.trades?.includes(id))
    ) {
      const preview = buildPreview(draft.selection, snapshot);
      if (preview && !preview.addedParts && !preview.addedConcepts) {
        applySetupProfile(scope.uid, scope.revision, remoteProfile);
        return { kind: 'imported', addedParts: 0, addedConcepts: 0 };
      }
    }
    if (snapshot?.revision !== scope.snapshot?.revision) throw new RevisionConflictError();
    return null;
  }

  /** A failed write is uncertain until a server read proves the outcome or lets us retry safely. */
  async function reconcileOrSend<T>(
    scope: SetupSession,
    kind: 'complete' | 'skip',
    reconcile: () => Promise<T | null>,
    send: () => Promise<T>,
  ) {
    if (scope.unacknowledged === kind) {
      const confirmed = await reconcile();
      assertCurrent(scope);
      scope.unacknowledged = null;
      if (confirmed !== null) return confirmed;
    }
    assertAccess(scope);
    try {
      return await send();
    } catch (error) {
      assertCurrent(scope);
      if (error instanceof RevisionConflictError) throw error;
      scope.unacknowledged = kind;
      let confirmed: T | null;
      try {
        confirmed = await reconcile();
      } catch (readError) {
        assertCurrent(scope);
        if (readError instanceof RevisionConflictError) throw readError;
        throw error;
      }
      assertCurrent(scope);
      scope.unacknowledged = null;
      if (confirmed !== null) return confirmed;
      throw error;
    }
  }

  const store: StoreApi<SetupState> = createStore<SetupState>()(() => ({
    ...initialState,
    start(mode) {
      const uid = sessionUid();
      if (!uid) return;
      if (!owner || !current(owner)) restoreDraft(uid);
      const scope = owner;
      if (!scope || !current(scope) || attempt?.scope === scope) return;
      const { draft, phase, notice } = store.getState();
      if (draft?.mode === mode && (phase !== 'done' || mode === 'onboarding')) return;
      const resumable = phase === 'done' ? null : draft;
      const next: SetupDraft = {
        datasetKind: dataset.kind,
        version: dataset.version,
        step: resumable?.step ?? (mode === 'onboarding' ? 'welcome' : 'trades'),
        mode,
        companyName: resumable?.companyName ?? '',
        selection: resumable?.selection ?? emptySelection,
      };
      scope.snapshot = null;
      scope.unacknowledged = null;
      persist(scope, next);
      store.setState({
        ...initialState,
        draft: next,
        notice: notice === updatedEdition ? notice : null,
      });
    },
    setStep: (step) => edit((draft) => ({ ...draft, step })),
    setCompanyName: (name) => edit((draft) => ({ ...draft, companyName: name.slice(0, 200) })),
    setTradeIds: (tradeIds) =>
      edit((draft) => ({ ...draft, selection: validSelection({ ...draft.selection, tradeIds }) })),
    setChapterExcluded: (id, excluded) =>
      edit((draft) => ({
        ...draft,
        selection: validSelection({
          ...draft.selection,
          excludedChapterIds: exclude(draft.selection.excludedChapterIds, id, excluded),
        }),
      })),
    setItemExcluded: (code, excluded) =>
      edit((draft) => ({
        ...draft,
        selection: validSelection({
          ...draft.selection,
          excludedItemCodes: exclude(draft.selection.excludedItemCodes, code, excluded),
        }),
      })),
    setPriceAdjustment(value) {
      if (validAdjustment(value))
        edit((draft) => ({ ...draft, selection: { ...draft.selection, priceAdjustment: value } }));
    },
    refreshPreview: () =>
      run('refresh', async (scope, draft) => {
        if (draft.mode === 'onboarding') {
          const remoteProfile = await readProfile(scope);
          assertCurrent(scope);
          if (remoteProfile?.setup) {
            await applyTerminalOnboarding(scope, remoteProfile);
            return finish(scope, alreadySettled);
          }
        }
        const snapshot = await readCatalog(scope);
        assertCurrent(scope);
        if (!snapshot) throw new UserFacingError('Espera a que se cargue el catálogo.');
        if (
          draft.mode === 'onboarding' &&
          chapterSlots(snapshot.document).some(({ items }) => items.length)
        ) {
          throw new ManualReviewRequiredError();
        }
        const preview = buildPreview(draft.selection, snapshot);
        scope.snapshot = snapshot;
        store.setState({ phase: 'editing', preview, previewRevision: snapshot.revision });
      }),
    completeSetup: () =>
      run('complete', async (scope, draft, previousPhase) => {
        const { preview, previewRevision } = store.getState();
        if (
          previousPhase === 'conflict' ||
          draft.step !== 'review' ||
          !preview ||
          previewRevision === null
        )
          throw new UserFacingError(reviewAgain);
        if (!preview.itemCount)
          throw new UserFacingError('Incluye al menos una partida antes de importar.');
        if (!preview.addedConcepts) throw new UserFacingError(noAdditions);
        const result = await reconcileOrSend(
          scope,
          'complete',
          () => confirmImport(scope, draft),
          () =>
            catalog.importDocument(preview.document, {
              mode: draft.mode,
              tradeIds: draft.selection.tradeIds,
              version: draft.version,
              ...(draft.mode === 'onboarding' && draft.companyName.trim()
                ? { companyName: draft.companyName.trim() }
                : {}),
              expectedRevision: previewRevision,
            }),
        );
        assertCurrent(scope);
        finish(
          scope,
          result.kind === 'already-settled'
            ? alreadySettled
            : !result.addedConcepts
              ? noAdditions
              : null,
        );
        return result;
      }),
    skipSetup() {
      if (owner && current(owner) && store.getState().phase === 'conflict')
        return Promise.reject(new RevisionConflictError());
      return run('skip', async (scope, draft) => {
        if (draft.mode !== 'onboarding')
          throw new UserFacingError('Solo puedes omitir la configuración inicial.');
        const result = await reconcileOrSend(
          scope,
          'skip',
          async () => {
            const remoteProfile = await readProfile(scope);
            return remoteProfile?.setup ? ('already-settled' as const) : null;
          },
          () =>
            profile.skipSetup(
              scope.uid,
              () => current(scope) && online(),
              scope.snapshot?.revision,
            ),
        );
        assertCurrent(scope);
        if (result === 'skipped') {
          applySetupProfile(scope.uid, scope.revision, { setup: { status: 'skipped' } });
        } else {
          const remoteProfile = await readProfile(scope).catch(() => null);
          if (remoteProfile?.setup) await applyTerminalOnboarding(scope, remoteProfile);
          else await syncTerminalCatalog(scope);
        }
        finish(scope, result === 'already-settled' ? alreadySettled : null);
        return result;
      });
    },
  }));

  return { store, restoreDraft, clearDraft, reset };
}
