import { createStore } from 'zustand/vanilla';
import type { BudgetInfo } from '@bg/domain/types';
import type {
  NewProjectSupplement,
  Project,
  ProjectAssignment,
  ProjectDailyAssignmentOverride,
  ProjectDetail,
  ProjectProgressMutation,
  ProjectSupplementMutation,
  ProjectSupplementVoidMutation,
  ProjectTeamScheduleData,
} from '@bg/domain/project/types';
import { normalizeEstimatedEndDate } from '@bg/domain/project/estimatedEndDate';
import { workItemsWithCompletion } from '@bg/domain/project/structure';
import {
  LegacyProjectReadError,
  ProjectReadError,
  unverifiedTaskProgress,
  type ProjectRepository,
  type TaskCompletionReceipt,
} from '@bg/firebase-api/project';
import { firestoreErrorCode } from '@bg/firebase-api/firestorePort';
import { isSessionCurrent, sessionRevision, sessionUid } from '../session.js';
import {
  deleteMemoryResource,
  getMemoryResource,
  loadMemoryResource,
  OfflineReadUnavailableError,
  setMemoryResource,
} from '../memoryResourceCache.js';
import { registerOfflineStore } from '../offlineStateCache.js';
import { isBrowserDisconnected, isNetworkUnavailable, markNetworkAvailable } from '../network.js';

export interface ProjectState {
  projects: Project[];
  activeProject: ProjectDetail | null;
  projectReadDenials: ReadonlyMap<string, ProjectReadError>;
  loaded: boolean;
  loadProjects: (uid: string, force?: boolean) => Promise<void>;
  loadProject: (uid: string, projectId: string) => Promise<ProjectDetail | null>;
  captureTaskConfirmation: (projectId: string) => ProjectConfirmationVersion;
  applyConfirmedTaskProgress: (
    projectId: string,
    receipt: TaskCompletionReceipt,
    task: { workItemId: string; taskId: string; completed: boolean },
    started: ProjectConfirmationVersion,
    canConfirm: () => boolean,
    persist: (detail: ProjectDetail, snapshot: ProjectSnapshot) => void,
  ) => Promise<void>;
  invalidateConfirmedProject: (projectId: string) => void;
  loadTeamSchedule: (
    uid: string,
    projectIds: string[],
    dateKeys: string[],
  ) => Promise<ProjectTeamScheduleData | null>;
  saveDailyAssignments: (
    projectId: string,
    dateKey: string,
    assignments: ProjectAssignment[],
  ) => Promise<ProjectDailyAssignmentOverride | undefined>;
  removeDailyAssignmentOverride: (projectId: string, dateKey: string) => Promise<void>;
  setEstimatedEndDate: (projectId: string, date: string) => Promise<void>;
  updateProjectMetadata: (projectId: string, title: string, clientName: string) => Promise<void>;
  addAssignment: (
    projectId: string,
    resourceType: ProjectAssignment['resourceType'],
    resourceId: string,
  ) => Promise<void>;
  removeAssignment: (projectId: string, assignmentId: string) => Promise<void>;
  convertBudgetToProject: (budgetId: string) => Promise<string>;
  toggleTask: (projectId: string, workItemId: string, taskId: string) => Promise<void>;
  completeWorkItem: (projectId: string, workItemId: string) => Promise<void>;
  setTaskCompletionDate: (
    projectId: string,
    workItemId: string,
    taskId: string,
    completedAt: string,
  ) => Promise<void>;
  setWorkItemCompletionDate: (
    projectId: string,
    workItemId: string,
    completedAt: string,
  ) => Promise<void>;
  addSupplement: (
    projectId: string,
    supplementId: string,
    input: NewProjectSupplement,
  ) => Promise<void>;
  voidSupplement: (projectId: string, supplementId: string, reason: string) => Promise<void>;
}

const initial = {
  projects: [] as Project[],
  activeProject: null as ProjectDetail | null,
  projectReadDenials: new Map<string, ProjectReadError>(),
  loaded: false,
};

type ProjectSnapshot = Pick<ProjectState, 'projects' | 'activeProject' | 'loaded'>;

export interface ProjectConfirmationVersion {
  uid: string | null;
  revision: number;
  publication: number;
}

function applyMutation(
  current: ProjectState,
  mutation: ProjectProgressMutation,
  projectId: string,
): Partial<ProjectState> {
  const projects = current.projects.some((project) => project.id === projectId)
    ? current.projects.map((project) => (project.id === projectId ? mutation.project : project))
    : [...current.projects, mutation.project];
  const activeProject =
    current.activeProject?.id === projectId
      ? {
          ...current.activeProject,
          ...mutation.project,
          workItems: current.activeProject.workItems.map((item) =>
            item.id === mutation.workItem.id ? mutation.workItem : item,
          ),
        }
      : current.activeProject;
  return { projects, activeProject };
}

function structureSignature({
  workItems,
  supplements,
  supplementVoids,
}: TaskCompletionReceipt['structure']) {
  // Firestore and local snapshots need not enumerate fields in the same order.
  return JSON.stringify(
    {
      workItems: workItemsWithCompletion(workItems, {}),
      supplements: [...supplements].sort((a, b) => a.id.localeCompare(b.id)),
      supplementVoids: [...supplementVoids].sort((a, b) =>
        a.supplementId.localeCompare(b.supplementId),
      ),
    },
    (_key, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
        : value,
  );
}

function withConfirmedProgress(
  detail: ProjectDetail,
  receipt: TaskCompletionReceipt,
): ProjectDetail | null {
  if (
    detail.sourceBudgetId !== receipt.project.sourceBudgetId ||
    detail.lastSupplementId !== receipt.project.lastSupplementId ||
    detail.lastSupplementAction !== receipt.project.lastSupplementAction ||
    structureSignature(detail) !== structureSignature(receipt.structure)
  )
    return null;
  const next = {
    ...detail,
    ...receipt.project,
    workItems: workItemsWithCompletion(detail.workItems, receipt.completed),
  };
  if (!receipt.project.completedAt) delete next.completedAt;
  return next;
}

function mergeById<T>(items: T[], item: T, getId: (value: T) => string): T[] {
  return items.some((existing) => getId(existing) === getId(item))
    ? items.map((existing) => (getId(existing) === getId(item) ? item : existing))
    : [...items, item];
}

function applySupplementMutation(
  current: ProjectState,
  mutation: ProjectSupplementMutation,
  projectId: string,
): Partial<ProjectState> {
  const projects = current.projects.some((project) => project.id === projectId)
    ? current.projects.map((project) => (project.id === projectId ? mutation.project : project))
    : [mutation.project, ...current.projects];
  const activeProject =
    current.activeProject?.id === projectId
      ? {
          ...current.activeProject,
          ...mutation.project,
          workItems: mergeById(
            current.activeProject.workItems,
            mutation.workItem,
            (item) => item.id,
          ),
          supplements: mergeById(
            current.activeProject.supplements,
            mutation.supplement,
            (supplement) => supplement.id,
          ),
        }
      : current.activeProject;
  return { projects, activeProject };
}

function applySupplementVoidMutation(
  current: ProjectState,
  mutation: ProjectSupplementVoidMutation,
  projectId: string,
): Partial<ProjectState> {
  const projects = current.projects.some((project) => project.id === projectId)
    ? current.projects.map((project) => (project.id === projectId ? mutation.project : project))
    : [mutation.project, ...current.projects];
  const activeProject =
    current.activeProject?.id === projectId
      ? {
          ...current.activeProject,
          ...mutation.project,
          workItems: mergeById(
            current.activeProject.workItems,
            mutation.workItem,
            (item) => item.id,
          ),
          supplementVoids: mergeById(
            current.activeProject.supplementVoids,
            mutation.supplementVoid,
            (supplementVoid) => supplementVoid.supplementId,
          ),
        }
      : current.activeProject;
  return { projects, activeProject };
}

export interface ProjectStoreOptions {
  repository: ProjectRepository;
  /** Native read-only summary, kept apart from the canonical detail and D4 cache. */
  legacySummary?: { ownsSession(uid: string): boolean };
  /** Budget store links: conversion and metadata changes update the source budget. */
  budget: {
    linkProject(budgetId: string, projectId: string, revision?: number): void;
    syncLinkedProjectMetadata(
      budgetId: string,
      metadata: Pick<BudgetInfo, 'address' | 'clientName'>,
      revision?: number,
    ): void;
  };
}

/** Projects, the open project and its mutations (all transactional, blocked offline). */
export function createProjectStore({
  repository: api,
  budget,
  legacySummary,
}: ProjectStoreOptions) {
  // Local confirmation order, independent of client clocks and scoped to this store/session.
  let confirmation = 0;
  const confirmedByProject = new Map<string, number>();
  let detailRequest = 0;
  const detailRequests = new Map<string, number>();
  const detailAuthority = new Map<string, number>();
  // Unlike the read guard above, receipt freshness also depends on published reads.
  const publications = new Map<string, number>();
  const publicationOf = (id: string) => publications.get(id) ?? 0;
  const recordPublication = (id: string) => publications.set(id, publicationOf(id) + 1);
  const recordConfirmation = (id: string) => {
    confirmedByProject.set(id, ++confirmation);
    recordPublication(id);
  };
  const store = createStore<ProjectState>()((set, get) => ({
    ...initial,
    loadProjects: async (uid, force = false) => {
      if (get().loaded && sessionUid() === uid && (!force || isBrowserDisconnected())) return;
      const revision = sessionRevision();
      const started = confirmation;
      const projects = [...(await api.fetchProjects(uid))];
      if (!isSessionCurrent(uid, revision)) return;
      for (const [id, version] of confirmedByProject) {
        if (version <= started) continue;
        const index = projects.findIndex((project) => project.id === id);
        const current = get().projects.find((project) => project.id === id);
        if (index >= 0) projects.splice(index, 1, ...(current ? [current] : []));
        else if (current) projects.push(current);
      }
      set({ projects, loaded: true });
    },
    loadProject: async (uid, projectId) => {
      const revision = sessionRevision();
      const current = () =>
        isSessionCurrent(uid, revision) && (legacySummary?.ownsSession(uid) ?? true);
      if (legacySummary && !current()) return null;
      const started = confirmation;
      const key = `private:${uid}:project:${projectId}`;
      const legacyKey = `private:${uid}:project-legacy:${projectId}`;
      const request = ++detailRequest;
      if (legacySummary) detailRequests.set(key, request);
      const latestRequest = () => !legacySummary || detailRequests.get(key) === request;
      const superseded = () => (confirmedByProject.get(projectId) ?? 0) > started;
      const confirmed = () => getMemoryResource<ProjectDetail | null>(key) ?? null;
      const denial = () => get().projectReadDenials.get(projectId);
      // Order by request start, but only server-verified outcomes advance this fence. Neither
      // starting a new request nor an unavailable response can supersede an explicit denial.
      const canSetAuthority = () =>
        current() && !superseded() && request >= (detailAuthority.get(key) ?? 0);
      let verifiedCanonical = false;
      const canPublish = () =>
        current() &&
        !superseded() &&
        (verifiedCanonical ? detailAuthority.get(key) === request : latestRequest() && !denial());
      const setAuthority = (error?: ProjectReadError) => {
        detailAuthority.set(key, request);
        if (!error && !denial()) return;
        const projectReadDenials = new Map(get().projectReadDenials);
        if (error) projectReadDenials.set(projectId, error);
        else projectReadDenials.delete(projectId);
        set({
          projectReadDenials,
          ...(error && get().activeProject?.id === projectId ? { activeProject: null } : {}),
        });
      };
      const read = async () => {
        try {
          const value = await api.fetchProject(uid, projectId);
          if (legacySummary && canSetAuthority()) {
            verifiedCanonical = true;
            void deleteMemoryResource(legacyKey);
            setAuthority();
          }
          return value;
        } catch (error) {
          if (legacySummary) {
            const code = firestoreErrorCode(error);
            const denied = code === 'permission-denied' || code === 'unauthenticated';
            if (denied) {
              // A denial is authoritative even when the SDK text mentions the network.
              const reason =
                error instanceof ProjectReadError ? error : new ProjectReadError('root', code);
              if (canSetAuthority()) {
                void deleteMemoryResource(legacyKey);
                void deleteMemoryResource(key);
                recordPublication(projectId);
                setAuthority(reason);
              }
              throw reason;
            }
            if (error instanceof LegacyProjectReadError && canSetAuthority()) {
              void setMemoryResource(legacyKey, error.summary);
              void deleteMemoryResource(key);
              if (get().activeProject?.id === projectId) set({ activeProject: null });
              setAuthority();
              markNetworkAvailable();
            } else if (
              !(error instanceof LegacyProjectReadError) &&
              canPublish() &&
              !isNetworkUnavailable(error)
            ) {
              void deleteMemoryResource(legacyKey);
            }
          }
          throw error;
        }
      };
      let project: ProjectDetail | null;
      try {
        project = await loadMemoryResource(key, read, canPublish, () =>
          recordPublication(projectId),
        );
      } catch (error) {
        if (!current()) return null;
        if (!latestRequest()) return null;
        if (!superseded()) {
          const revoked = denial();
          if (revoked) throw revoked;
          const saved =
            legacySummary && error instanceof OfflineReadUnavailableError
              ? getMemoryResource<Project>(legacyKey)
              : undefined;
          if (saved?.id === projectId) throw new LegacyProjectReadError(saved);
          throw error;
        }
        project = null;
      }
      if (!current()) return null;
      if (!latestRequest()) return null;
      const revoked = denial();
      if (revoked) throw revoked;
      const latest = superseded() || (legacySummary && !verifiedCanonical) ? confirmed() : project;
      if (get().activeProject !== latest) set({ activeProject: latest });
      return latest;
    },
    captureTaskConfirmation: (projectId) => ({
      uid: sessionUid(),
      revision: sessionRevision(),
      publication: publicationOf(projectId),
    }),
    applyConfirmedTaskProgress: async (projectId, receipt, task, started, canConfirm, persist) => {
      const { uid, revision } = started;
      if (!canConfirm()) return;
      if (!uid || !isSessionCurrent(uid, revision) || receipt.project.id !== projectId)
        throw unverifiedTaskProgress();
      const publication = publicationOf(projectId);
      const key = `private:${uid}:project:${projectId}`;
      const active = get().activeProject;
      const base = active?.id === projectId ? active : getMemoryResource<ProjectDetail | null>(key);
      let detail =
        publication === started.publication && base ? withConfirmedProgress(base, receipt) : null;
      if (!detail) {
        try {
          detail = await api.fetchProjectForTaskConfirmation(uid, projectId);
        } catch {
          throw unverifiedTaskProgress();
        }
      }
      if (!canConfirm()) return;
      const item = detail.workItems.find(({ id }) => id === task.workItemId);
      const confirmedTask = item?.tasks.find(({ id }) => id === task.taskId);
      if (
        !isSessionCurrent(uid, revision) ||
        publicationOf(projectId) !== publication ||
        detail.id !== projectId ||
        item?.voidedAt ||
        !confirmedTask ||
        !!confirmedTask.completedAt !== task.completed
      )
        throw unverifiedTaskProgress();
      const current = get();
      const snapshot = {
        projects: mergeById(current.projects, projectSummary(detail), (project) => project.id),
        activeProject: current.activeProject?.id === projectId ? detail : current.activeProject,
        loaded: current.loaded,
      };
      persist(detail, snapshot);
      recordConfirmation(projectId);
      void setMemoryResource(key, detail);
      set(snapshot);
    },
    invalidateConfirmedProject: (projectId) => {
      const uid = sessionUid();
      if (!uid) return;
      recordConfirmation(projectId);
      void setMemoryResource(`private:${uid}:project:${projectId}`, null);
      set((current) => ({
        projects: current.projects.filter((project) => project.id !== projectId),
        activeProject: current.activeProject?.id === projectId ? null : current.activeProject,
      }));
    },
    loadTeamSchedule: async (uid, projectIds, dateKeys) => {
      const revision = sessionRevision();
      const schedule = await api.fetchTeamSchedule(uid, projectIds, dateKeys);
      if (!isSessionCurrent(uid, revision)) return null;
      return schedule;
    },
    saveDailyAssignments: async (projectId, dateKey, assignments) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const override = await api.saveDailyAssignments(uid, projectId, dateKey, assignments);
      if (!isSessionCurrent(uid, revision)) return undefined;
      return override;
    },
    removeDailyAssignmentOverride: async (projectId, dateKey) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      await api.removeDailyAssignmentOverride(uid, projectId, dateKey);
      if (!isSessionCurrent(uid, revision)) return;
    },
    setEstimatedEndDate: async (projectId, date) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const estimatedEndDate = normalizeEstimatedEndDate(date);
      await api.setEstimatedEndDate(uid, projectId, estimatedEndDate);
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => ({
        projects: state.projects.map((project) =>
          project.id === projectId ? { ...project, estimatedEndDate } : project,
        ),
        activeProject:
          state.activeProject?.id === projectId
            ? { ...state.activeProject, estimatedEndDate }
            : state.activeProject,
      }));
    },
    updateProjectMetadata: async (projectId, title, clientName) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const { budgetRevision, ...metadata } = await api.updateProjectMetadata(
        uid,
        projectId,
        title,
        clientName,
      );
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      const sourceBudgetId = get().projects.find(
        (project) => project.id === projectId,
      )?.sourceBudgetId;
      if (sourceBudgetId)
        budget.syncLinkedProjectMetadata(
          sourceBudgetId,
          { address: metadata.address, clientName: metadata.clientName },
          budgetRevision,
        );
      set((state) => ({
        projects: state.projects.map((project) =>
          project.id === projectId ? { ...project, ...metadata } : project,
        ),
        activeProject:
          state.activeProject?.id === projectId
            ? { ...state.activeProject, ...metadata }
            : state.activeProject,
      }));
      const cacheKey = `private:${uid}:project:${projectId}`;
      const cachedProject = getMemoryResource<ProjectDetail>(cacheKey);
      if (cachedProject?.id === projectId)
        await setMemoryResource(cacheKey, { ...cachedProject, ...metadata });
    },
    addAssignment: async (projectId, resourceType, resourceId) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const assignment = await api.addAssignment(uid, projectId, resourceType, resourceId);
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => ({
        activeProject:
          state.activeProject?.id === projectId
            ? {
                ...state.activeProject,
                assignments: mergeById(
                  state.activeProject.assignments,
                  assignment,
                  (item) => item.id,
                ),
              }
            : state.activeProject,
      }));
    },
    removeAssignment: async (projectId, assignmentId) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      await api.removeAssignment(uid, projectId, assignmentId);
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => ({
        activeProject:
          state.activeProject?.id === projectId
            ? {
                ...state.activeProject,
                assignments: state.activeProject.assignments.filter(
                  (item) => item.id !== assignmentId,
                ),
              }
            : state.activeProject,
      }));
    },
    convertBudgetToProject: async (budgetId) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const { projectId, budgetRevision } = await api.convertBudgetToProject(uid, budgetId);
      if (!isSessionCurrent(uid, revision)) return projectId;
      recordPublication(projectId);
      budget.linkProject(budgetId, projectId, budgetRevision);
      const project = await api.fetchProject(uid, projectId);
      if (project && isSessionCurrent(uid, revision)) {
        set((state) => ({
          activeProject: project,
          projects: state.projects.some((item) => item.id === projectId)
            ? state.projects.map((item) => (item.id === projectId ? projectSummary(project) : item))
            : [projectSummary(project), ...state.projects],
          loaded: true,
        }));
      }
      return projectId;
    },
    toggleTask: async (projectId, workItemId, taskId) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const mutation = await api.toggleTask(uid, projectId, workItemId, taskId);
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => applyMutation(state, mutation, projectId));
    },
    completeWorkItem: async (projectId, workItemId) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const mutation = await api.completeWorkItem(uid, projectId, workItemId);
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => applyMutation(state, mutation, projectId));
    },
    setTaskCompletionDate: async (projectId, workItemId, taskId, completedAt) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const mutation = await api.setTaskCompletionDate(
        uid,
        projectId,
        workItemId,
        taskId,
        completedAt,
      );
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => applyMutation(state, mutation, projectId));
    },
    setWorkItemCompletionDate: async (projectId, workItemId, completedAt) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const mutation = await api.setWorkItemCompletionDate(uid, projectId, workItemId, completedAt);
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => applyMutation(state, mutation, projectId));
    },
    addSupplement: async (projectId, supplementId, input) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const mutation = await api.addSupplement(uid, projectId, supplementId, input);
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => applySupplementMutation(state, mutation, projectId));
    },
    voidSupplement: async (projectId, supplementId, reason) => {
      const uid = sessionUid();
      if (!uid) throw new Error('Inicia sesión para continuar.');
      const revision = sessionRevision();
      const mutation = await api.voidSupplement(uid, projectId, supplementId, reason);
      if (!isSessionCurrent(uid, revision)) return;
      recordPublication(projectId);
      set((state) => applySupplementVoidMutation(state, mutation, projectId));
    },
  }));

  store.subscribe((state, previous) => {
    const uid = sessionUid();
    if (!uid) return;
    if (state.projects !== previous.projects) {
      const before = new Map(previous.projects.map((project) => [project.id, project]));
      for (const project of state.projects) {
        if (before.get(project.id) !== project) recordPublication(project.id);
        before.delete(project.id);
      }
      for (const id of before.keys()) recordPublication(id);
    }
    const active = state.activeProject;
    if (active && active !== previous.activeProject) {
      recordPublication(active.id);
      setMemoryResource(`private:${uid}:project:${active.id}`, active);
    }
  });

  registerOfflineStore('projects', store, sessionUid, (state) => ({
    projects: state.projects,
    activeProject: state.activeProject,
    loaded: state.loaded,
  }));

  return {
    store,
    reset() {
      confirmedByProject.clear();
      detailRequests.clear();
      detailAuthority.clear();
      store.setState(initial);
      publications.clear();
    },
  };
}

function projectSummary(project: ProjectDetail): Project {
  const summary = { ...project };
  Reflect.deleteProperty(summary, 'workItems');
  Reflect.deleteProperty(summary, 'assignments');
  Reflect.deleteProperty(summary, 'supplements');
  Reflect.deleteProperty(summary, 'supplementVoids');
  return summary;
}
