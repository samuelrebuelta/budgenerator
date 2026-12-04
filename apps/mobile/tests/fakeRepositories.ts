import type { BudgetRecord } from '@bg/domain/budget/record';
import { isSessionCurrent } from '@bg/app-core/session';
import { createBudgetRepository, trackAuthRevision } from '@bg/firebase-api/budget';
import { memoryFirestore } from '../../../packages/firebase-api/tests/memoryFirestore';

/**
 * In-memory stand-ins for the RNFB repositories (`src/platform/repositories.ts`) so the screens
 * run the real `@bg/app-core` stores and session coordinator under Jest. Auth is driven by
 * `setMockUser`/`emitAuthUser`; the shared repositories are tested against Firestore in
 * `packages/firebase-api/tests` and on the simulator.
 */
export interface FakeUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  reload: () => Promise<void>;
  getIdToken: () => Promise<string>;
  getIdTokenResult: () => Promise<{ claims: Record<string, unknown> }>;
}

export function fakeUser(uid: string, overrides: Partial<FakeUser> = {}): FakeUser {
  return {
    uid,
    email: `${uid}@example.com`,
    emailVerified: false,
    reload: async () => undefined,
    getIdToken: async () => 'token',
    getIdTokenResult: async () => ({ claims: {} }),
    ...overrides,
  };
}

const listeners = new Set<(user: FakeUser | null) => void>();
export const authState: { user: FakeUser | null } = { user: null };

/** Changes the signed-in user and notifies the auth store, like `onAuthStateChanged`. */
export function emitAuthUser(user: FakeUser | null) {
  authState.user = user;
  for (const listener of listeners) listener(user);
}

export function createFakeRepositories() {
  const shareGuards = createBudgetRepository({
    ...memoryFirestore(),
    currentUid: () => authState.user?.uid,
    isShareSessionCurrent: isSessionCurrent,
    readAuthRevision: trackAuthRevision(authState.user?.uid, (observe) => {
      listeners.add((user) => observe(user?.uid));
    }),
  });
  const auth = {
    signInWithEmail: jest.fn(async (email: string) => {
      emitAuthUser(fakeUser(email.split('@')[0] ?? 'user', { email }));
    }),
    signUpWithEmail: jest.fn(async (email: string) => {
      const user = fakeUser(`new-${email.split('@')[0] ?? 'user'}`, { email });
      emitAuthUser(user);
      return { user };
    }),
    signOut: jest.fn(async () => emitAuthUser(null)),
    onAuthChange: (callback: (user: FakeUser | null) => void) => {
      listeners.add(callback);
      callback(authState.user);
      return () => {
        listeners.delete(callback);
      };
    },
    readAdminClaim: jest.fn(async () => false),
    refreshEmailVerification: jest.fn(async () => authState.user?.emailVerified ?? false),
    resendVerificationEmail: jest.fn(async () => undefined),
    sendPasswordReset: jest.fn(async () => undefined),
    changePassword: jest.fn(async () => undefined),
    deleteAccount: jest.fn(async (_password: string, beforeDispatch?: (uid: string) => void) => {
      if (authState.user) beforeDispatch?.(authState.user.uid);
    }),
    exportAccountData: jest.fn(async () => ({})),
  };
  const now = '2026-11-14T00:00:00.000Z';
  const fetchBudgets = jest.fn<Promise<BudgetRecord[]>, [uid: string]>(async () => []);
  return {
    probeConnection: jest.fn(async () => undefined),
    auth,
    user: {
      fetchUserData: jest.fn(async () => null),
      saveUserData: jest.fn(async () => undefined),
      fetchAllUsers: jest.fn(async () => []),
      adminUpdateUserPlan: jest.fn(async () => undefined),
      adminUpdatePremiumExpiry: jest.fn(async () => undefined),
    },
    budget: {
      fetchBudgets,
      fetchBudgetList: jest.fn(async (uid: string) => ({
        records: await fetchBudgets(uid),
        legacyCount: 0,
      })),
      fetchBudgetOverlay: jest.fn(),
      fetchBudgetConsultation: jest.fn(),
      fetchBudget: jest.fn(async () => null),
      saveBudget: jest.fn(async () => 1),
      createBudget: jest.fn(),
      inspectOrdinaryBudgetCreation: jest.fn(),
      deleteBudgetDoc: jest.fn(async () => undefined),
      beginBudgetShare: shareGuards.beginBudgetShare,
      readBudgetForShare: shareGuards.readBudgetForShare,
      shareBudget: jest.fn(async () => 'shared-token'),
      revokeSharedBudget: jest.fn(async () => undefined),
    },
    budgetAcceptance: { acceptBudget: jest.fn(), withdrawBudgetAcceptance: jest.fn() },
    catalog: {
      ensureCatalog: jest.fn(async (_uid: string, document: unknown) => ({
        id: 'main',
        revision: 1,
        createdAt: now,
        updatedAt: now,
        document,
      })),
      fetchCatalog: jest.fn(async () => null),
      commitSetupImport: jest.fn(),
      saveCatalog: jest.fn(async () => 2),
    },
    profile: {
      fetchProfile: jest.fn(async () => null),
      saveProfile: jest.fn(async () => undefined),
      skipSetup: jest.fn(async () => 'skipped'),
    },
    project: {
      fetchProjects: jest.fn(async () => []),
      fetchProject: jest.fn(async () => null),
      fetchTeamSchedule: jest.fn(async () => ({
        assignmentsByProjectId: {},
        overridesByProjectDate: {},
      })),
      saveDailyAssignments: jest.fn(
        async (_uid: string, projectId: string, dateKey: string, assignments: unknown[]) => ({
          date: dateKey,
          projectId,
          assignments,
          updatedAt: now,
        }),
      ),
      removeDailyAssignmentOverride: jest.fn(async () => undefined),
      convertBudgetToProject: jest.fn(),
      toggleTask: jest.fn(),
      setTaskCompletion: jest.fn(),
      fetchProjectForTaskConfirmation: jest.fn(),
      completeWorkItem: jest.fn(),
      setTaskCompletionDate: jest.fn(),
      setWorkItemCompletionDate: jest.fn(),
      setEstimatedEndDate: jest.fn(async () => undefined),
      addSupplement: jest.fn(),
      voidSupplement: jest.fn(),
      updateProjectMetadata: jest.fn(),
      addAssignment: jest.fn(),
      removeAssignment: jest.fn(async () => undefined),
    },
    quoteEstimator: {
      fetchLeads: jest.fn(async () => []),
      fetchLead: jest.fn(async () => null),
      deleteLead: jest.fn(async () => undefined),
      fetchEstimatorLinkStatus: jest.fn(async () => ({ published: false })),
      setEstimatorPaused: jest.fn(async (paused: boolean) => ({ paused })),
      fetchQuoteEstimatorSettings: jest.fn(async () => null),
      saveQuoteEstimatorSettings: jest.fn(async () => undefined),
      publishEstimatorLink: jest.fn(async () => ({
        token: 'estimator-token',
        slug: 'mi-empresa',
      })),
      revokeEstimatorLink: jest.fn(async () => ({ revoked: true })),
      publishHostedPrivacyNotice: jest.fn(async () => ({
        id: 'notice-1',
        url: 'https://budgenerator.web.app/aviso/notice-1',
      })),
    },
    template: {
      fetchTemplates: jest.fn(async () => []),
      createTemplate: jest.fn(async (_uid: string, id: string, document: unknown) => ({
        id,
        revision: 1,
        createdAt: now,
        updatedAt: now,
        document,
      })),
      saveTemplate: jest.fn(async () => 2),
      deleteTemplateDoc: jest.fn(async () => undefined),
    },
    workforce: {
      fetchMembers: jest.fn(async () => []),
      fetchCrews: jest.fn(async () => []),
      fetchTeamJobs: jest.fn(async () => []),
      createTeamJob: jest.fn(async (_uid: string, job: unknown) => job),
      saveMember: jest.fn(async () => undefined),
      saveCrew: jest.fn(async () => undefined),
      setMemberStatus: jest.fn(async () => undefined),
      setCrewStatus: jest.fn(async () => undefined),
    },
    notifications: {
      getNotificationSettings: jest.fn(async () => ({
        preferences: { pushEnabled: false },
        devices: [],
      })),
      setNotificationPreferences: jest.fn(async (preferences: { pushEnabled: boolean }) => ({
        preferences,
      })),
      registerPushDevice: jest.fn(async () => ({ registered: true as const })),
      revokePushDevice: jest.fn(async () => ({ revoked: true })),
    },
  };
}
