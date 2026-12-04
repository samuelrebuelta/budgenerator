import { getAuth } from '@react-native-firebase/auth';
import { getSetupBinding, type SetupBinding } from '@mobile/setup-binding';
import { isEmptyBudgetHistory } from '@bg/app-core/budgetConsultation';
import { createEmptyDocument } from '@bg/domain/construction-document';
import { isSessionCurrent, sessionRevision, sessionUid } from '@bg/app-core/session';
import { needsSetup, setupCohort } from '@bg/app-core/setupEligibility';
import type { ProjectDetail } from '@bg/domain/project/types';
import { takeLegalAcceptance } from '@bg/domain/lib/legal';
import {
  isBrowserDisconnected,
  markNetworkAvailable,
  networkStore,
  reportNetworkUnavailable,
} from '@bg/app-core/network';
import { createSessionCoordinator } from '@bg/app-core/sessionCoordinator';
import { createAuthStore } from '@bg/app-core/stores/auth';
import { createBudgetStore } from '@bg/app-core/stores/budget';
import { createCatalogStore } from '@bg/app-core/stores/catalog';
import { createProfileStore } from '@bg/app-core/stores/profile';
import { createProjectStore, type ProjectState } from '@bg/app-core/stores/project';
import { createTemplateStore } from '@bg/app-core/stores/template';
import { createUserStore } from '@bg/app-core/stores/user';
import { createWorkforceStore } from '@bg/app-core/stores/workforce';
import { toastStore } from '@bg/app-core/toast';
import {
  installNativePlatform,
  manipulatorLogoNormalizer,
  mmkvDraftStorage,
  type PickedImage,
} from '../platform/appCore';
import type { NativeUser } from '../platform/authSdk';
import { createNativeRepositories } from '../platform/repositories';
import {
  isOrdinaryBudgetCreationEnabled,
  ordinaryCreationMode,
  savePilotBlockReason,
  savePilotUid,
  hasSaveDescriptor,
} from '../platform/firebase';
import { isBudgetConsultationDemo } from '../platform/legacyBudgetDemo';
import { clearSetupDraft, setupDraftStorage } from '../platform/draftStorage';
import { budgetJournalQa } from '@mobile/budget-journal-qa';
import { resetTeamViewState } from '../features/team/scheduleState';
import { isAppOffline } from '../features/budgets/offline';
import { createOfflineTaskController } from '../features/projects/offlineTasks';
import { userStorage } from '../platform/userStorage';
import { nativeSessionAuthority } from '../session/nativeSessionAuthority';
import { captureDeviceWipeGuard } from '../session/deviceSession';
import { bindStore } from './bindStore';
import { formatStartupError, trackStartupLoads } from './startupDiagnostics';

/*
 * Native binding of the shared client state (`@bg/app-core`), the mobile counterpart of the web's
 * `src/entities/<entity>/model/store.ts` and `src/app/session.ts`. The platform adapters (MMKV,
 * NetInfo, AppState) are installed before any store registers or writes an offline snapshot.
 */
installNativePlatform();

export const repositories = createNativeRepositories();

let publishAuth: ((user: NativeUser | null) => void) | undefined;

async function replaceAuth<T>(action: () => Promise<T>): Promise<T> {
  const listener = publishAuth;
  const previousUid = getAuth().currentUser?.uid ?? null;
  nativeSessionAuthority.beforeAuthReplacement();
  const operationIsCurrent = nativeSessionAuthority.captureOperation();
  const current = () => operationIsCurrent() && listener === publishAuth;
  try {
    const result = await action();
    // RNFB may not emit onAuthStateChanged for a direct login with the same UID.
    if (current()) {
      const user = getAuth().currentUser;
      if (user) listener?.(user);
    }
    return result;
  } catch (error) {
    // Reconcile the same observed identity in a fresh operation, without restoring its old
    // admission or replaying over a newer SDK event/attempt.
    if (current()) {
      const uid = getAuth().currentUser?.uid ?? null;
      // The operation guard also covers Auth observations, including a new login of this UID.
      // RNFB can replace the User snapshot during a token refresh without changing Auth.
      if (listener && uid === previousUid) nativeSessionAuthority.recoverAuthReplacement();
    }
    throw error;
  }
}

export const useAuthStore = bindStore(
  createAuthStore<NativeUser>({
    repository: {
      ...repositories.auth,
      onAuthChange(callback) {
        const publish = (user: NativeUser | null) => {
          if (publishAuth === publish) callback(user);
        };
        publishAuth = publish;
        const stop = repositories.auth.onAuthChange(publish);
        return () => {
          if (publishAuth === publish) {
            publishAuth = undefined;
            nativeSessionAuthority.beforeAuthReplacement();
          }
          stop();
        };
      },
      signInWithEmail: (email, password) =>
        replaceAuth(() => repositories.auth.signInWithEmail(email, password)),
      signUpWithEmail: (email, password) =>
        replaceAuth(() => repositories.auth.signUpWithEmail(email, password)),
    },
    onIdentity: (user) => nativeSessionAuthority.observeAuth(user?.uid ?? null),
    singleFlightCredentials: { pendingMessage: 'Ya hay un intento de acceso en curso.' },
  }),
);

const user = createUserStore({ repository: repositories.user, takeLegalAcceptance });
export const useUserStore = bindStore(user.store);

const nativeBudgetCreationBinding = budgetJournalQa?.binding;
const budget = createBudgetStore({
  repository: budgetJournalQa?.wrapRepository(repositories.budget) ?? repositories.budget,
  fetchBudgetList: repositories.budget.fetchBudgetList,
  overlay: isBudgetConsultationDemo() ? repositories.budget : undefined,
  acceptance: async () => repositories.budgetAcceptance,
  user: {
    canCreateBudget: () => user.store.getState().canCreateBudget(),
    setUserData: (userData) => user.store.setState({ userData }),
  },
  drafts: nativeBudgetCreationBinding?.drafts(mmkvDraftStorage) ?? mmkvDraftStorage,
  ...(!budgetJournalQa &&
    !isBudgetConsultationDemo() && {
      ordinaryCreation: {
        enabled: isOrdinaryBudgetCreationEnabled(),
        blocked: ordinaryCreationMode() === 'blocked',
        blockedReason: savePilotBlockReason() ?? undefined,
        capture(uid: string) {
          const admitted = nativeSessionAuthority.captureAdmission(uid);
          const notWiping = captureDeviceWipeGuard();
          const pilotUid = savePilotUid();
          const defaultTenantOnly = hasSaveDescriptor();
          return () =>
            admitted() &&
            notWiping() &&
            (pilotUid === null || pilotUid === uid) &&
            getAuth().currentUser?.uid === uid &&
            (!defaultTenantOnly || getAuth().currentUser?.tenantId === null);
        },
        acknowledgeBudgetCreation: user.store.getState().acknowledgeBudgetCreation,
        inspect: repositories.budget.inspectOrdinaryBudgetCreation,
      },
    }),
  ...(nativeBudgetCreationBinding && {
    creationJournal: {
      journal: nativeBudgetCreationBinding.journal,
      readServerCount: repositories.budget.readBudgetCreationServerCount,
      confirm: repositories.budget.confirmBudgetCreation,
      noteConfirmedBudgetCount: (uid: string, minimum: number) =>
        user.store.getState().noteConfirmedBudgetCount(uid, minimum),
      acknowledgeBudgetCreation: user.store.getState().acknowledgeBudgetCreation,
    },
  }),
});
export const useBudgetStore = bindStore(budget.store);

const profile = createProfileStore<PickedImage>({
  repository: repositories.profile,
  normalizeLogo: manipulatorLogoNormalizer,
});
export const useProfileStore = bindStore(profile.store);

const catalog = createCatalogStore({
  repository: repositories.catalog,
  applySetupProfile: profile.applySetupProfile,
});
export const useCatalogStore = bindStore(catalog.store);

let setup: ReturnType<SetupBinding['createStore']> | null = null;

export function getSetupStore() {
  // Route modules may be imported before the root layout's Firebase bootstrap runs.
  const binding = getSetupBinding();
  if (!binding) return null;
  return (setup ??= binding.createStore({
    drafts: setupDraftStorage,
    catalog: catalog.store.getState(),
    profile: repositories.profile,
    applySetupProfile: profile.applySetupProfile,
    online: () => Boolean(getSetupBinding() && currentTaskUid() && !isAppOffline()),
  }));
}

function nativeSetupCohort(user: NativeUser) {
  return setupCohort(user.metadata?.creationTime, getSetupBinding()?.autoFromUtc ?? null);
}

let deferredSetupRevision: number | undefined;

export function deferAutomaticSetup(uid: string, revision: number) {
  if (isSessionCurrent(uid, revision)) deferredSetupRevision = revision;
}

/** A deep link preserves normal navigation, but must still be able to read an existing catalog. */
export function readCatalogForSetupDeepLink(uid: string) {
  const user = useAuthStore.getState().user;
  if (!user || user.uid !== uid || nativeSetupCohort(user) !== 'new' || isAppOffline()) return;
  void catalog.store
    .getState()
    .readSetupCatalog(uid)
    .catch(() => undefined);
}

/** One bounded, authoritative decision. A timeout or non-server read never grants entry. */
export async function shouldOpenSetup(
  uid: string,
  revision: number,
  stillAtEntry: () => boolean,
): Promise<boolean> {
  const user = useAuthStore.getState().user;
  if (
    deferredSetupRevision === revision ||
    (isBudgetConsultationDemo() && !isEmptyBudgetHistory(useBudgetStore.getState())) ||
    !user ||
    user.uid !== uid ||
    nativeSetupCohort(user) !== 'new'
  )
    return false;
  let active = true;
  const assertCurrent = () => {
    if (
      !active ||
      deferredSetupRevision === revision ||
      !stillAtEntry() ||
      !isSessionCurrent(uid, revision) ||
      currentTaskUid() !== uid ||
      isAppOffline()
    )
      throw new Error('No se puede confirmar el estado actual de la configuración.');
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    assertCurrent();
    return await Promise.race([
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), 2500);
      }),
      (async () => {
        const [remoteProfile, existingCatalog] = await Promise.all([
          repositories.profile.fetchProfile(uid, 'server', assertCurrent),
          catalog.store.getState().readSetupCatalog(uid, assertCurrent),
        ]);
        assertCurrent();
        if (remoteProfile?.setup !== undefined) return false;
        let remoteCatalog = existingCatalog;
        if (!remoteCatalog) {
          // Both strict reads succeeded. Only a confirmed absence for this session can seed.
          await repositories.catalog.ensureCatalog(
            uid,
            createEmptyDocument('catalog', { name: 'Mi catálogo' }),
            () => {
              try {
                assertCurrent();
                return true;
              } catch {
                return false;
              }
            },
          );
          assertCurrent();
          remoteCatalog = await catalog.store.getState().readSetupCatalog(uid, assertCurrent);
        }
        assertCurrent();
        return needsSetup({
          cohort: 'new',
          source: 'server',
          profile: remoteProfile,
          catalog: remoteCatalog,
        });
      })(),
    ]);
  } catch {
    return false;
  } finally {
    active = false;
    clearTimeout(timer);
  }
}

const project = createProjectStore({
  repository: repositories.project,
  legacySummary: { ownsSession: (uid) => currentTaskUid() === uid },
  budget: {
    linkProject: (budgetId, projectId, revision) =>
      budget.store.getState().linkProject(budgetId, projectId, revision),
    syncLinkedProjectMetadata: (budgetId, metadata, revision) =>
      budget.store.getState().syncLinkedProjectMetadata(budgetId, metadata, revision),
  },
});
export const useProjectStore = bindStore(project.store);

/** Unlike BG-012's best-effort snapshot, a queue acknowledgement needs verified storage. */
function persistConfirmedProjects(
  uid: string,
  projectId: string,
  detail: ProjectDetail | null,
  {
    projects,
    activeProject,
    loaded,
  }: Pick<ProjectState, 'projects' | 'activeProject' | 'loaded'> = project.store.getState(),
) {
  const storage = userStorage(uid);
  const entries = {
    [`resource:private:${uid}:project:${projectId}`]: detail,
    [`session:${uid}:projects`]: { projects, activeProject, loaded },
  };
  for (const [key, value] of Object.entries(entries)) {
    const raw = JSON.stringify({ key, value, savedAt: Date.now() });
    storage.set(key, raw);
    if (storage.getString(key) !== raw) throw new Error('No se ha podido guardar el avance.');
  }
}

function currentTaskUid() {
  const uid = useAuthStore.getState().user?.uid;
  return uid && uid === sessionUid() && uid === getAuth().currentUser?.uid ? uid : null;
}

/** Live source for a future BC3 binding; not consulted by the OFF product getter. */
export function readNativeBc3CopySession() {
  const incarnation = nativeSessionAuthority.readCopyIncarnation();
  const uid = currentTaskUid();
  const session = coordinator.sessionStore.getState();
  if (
    !incarnation ||
    incarnation !== useAuthStore.getState().incarnation ||
    !uid ||
    session.uid !== uid ||
    session.status !== 'ready'
  )
    return null;
  return { uid, incarnation, revision: sessionRevision(), ready: true };
}

/** Use live session and detail, not the snapshot held by a sheet or a deferred callback. */
export function isActiveProjectCurrent(uid: string | null, revision: number, projectId: string) {
  return Boolean(
    uid &&
    currentTaskUid() === uid &&
    isSessionCurrent(uid, revision) &&
    useProjectStore.getState().activeProject?.id === projectId,
  );
}

export const offlineTasks = createOfflineTaskController({
  isDisconnected: isBrowserDisconnected,
  isOffline: isAppOffline,
  currentUid: currentTaskUid,
  // D4's setter is a server transaction. The queue checks both Auth and NetInfo before sending;
  // the service status is an observation to recover from, not a precondition for this request.
  send: repositories.project.setTaskCompletion,
  onSendFailure(error, code) {
    if (code === 'unavailable' || code === 'deadline-exceeded')
      reportNetworkUnavailable({ code: 'unavailable' });
    else reportNetworkUnavailable(error);
  },
  onRecovery(uid, deferred) {
    if (currentTaskUid() !== uid || isBrowserDisconnected()) return;
    const revision = sessionRevision();
    if (!deferred) markNetworkAvailable();
    void project.store
      .getState()
      .loadProjects(uid, true)
      .catch((error: unknown) => {
        if (isSessionCurrent(uid, revision) && currentTaskUid() === uid)
          reportNetworkUnavailable(error);
      });
  },
  captureConfirmation: (projectId) => project.store.getState().captureTaskConfirmation(projectId),
  confirm(uid, projectId, receipt, task, started, canConfirm) {
    return project.store
      .getState()
      .applyConfirmedTaskProgress(
        projectId,
        receipt,
        task,
        started,
        canConfirm,
        (detail, snapshot) => persistConfirmedProjects(uid, projectId, detail, snapshot),
      );
  },
  invalidate(uid, projectId) {
    project.store.getState().invalidateConfirmedProject(projectId);
    persistConfirmedProjects(uid, projectId, null);
  },
});
export const useOfflineTasks = bindStore(offlineTasks.store);

const template = createTemplateStore({ repository: repositories.template });
export const useTemplateStore = bindStore(template.store);

const workforce = createWorkforceStore({ repository: repositories.workforce });
export const useWorkforceStore = bindStore(workforce.store);

/** Same stores, loads and recovery probe as the web's `src/app/session.ts`. */
export const coordinator = createSessionCoordinator<NativeUser>({
  formatStartupError,
  resetStores() {
    nativeSessionAuthority.invalidateCopy();
    offlineTasks.stop();
    budget.reset();
    catalog.reset();
    profile.reset();
    setup?.reset();
    project.reset();
    workforce.reset();
    template.reset();
    user.reset();
    resetTeamViewState();
  },
  loadStores: (signedIn, reportStartupDiagnostic) => {
    const { uid, email } = signedIn;
    const load = trackStartupLoads(reportStartupDiagnostic);
    const cohort = getSetupBinding() ? nativeSetupCohort(signedIn) : 'legacy';
    return Promise.all([
      load('user/loadUserData', () => user.store.getState().loadUserData(uid, email ?? '')),
      load('budget/loadBudgets', () => budget.store.getState().loadBudgets(uid)),
      load('catalog/loadCatalogs', () => {
        const store = catalog.store.getState();
        if (cohort === 'legacy') return store.loadCatalogs(uid, true);
        if (cohort === 'unknown') void store.readSetupCatalog(uid).catch(() => undefined);
        // The new cohort waits for the bounded decision on an ordinary entry. Deep links and
        // unresolved authority must not seed an empty catalog as a side effect of startup.
        return Promise.resolve();
      }),
      load('profile/loadProfile', () => profile.store.getState().loadProfile(uid, email ?? '')),
      load('project/loadProjects', () => project.store.getState().loadProjects(uid, true)),
      load('template/loadTemplates', () => template.store.getState().loadTemplates(uid)),
    ]);
  },
  probe: (signedIn) => project.store.getState().loadProjects(signedIn.uid, true),
  drafts: mmkvDraftStorage,
  clearSetupDraft,
});

export const useSessionStore = bindStore(coordinator.sessionStore);
export const useNetworkStore = bindStore(networkStore);
export const useToastStore = bindStore(toastStore);
