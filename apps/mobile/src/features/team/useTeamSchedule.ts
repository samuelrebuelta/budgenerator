import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  getMemoryResource,
  loadMemoryResource,
  OfflineReadUnavailableError,
  setMemoryResource,
} from '@bg/app-core/memoryResourceCache';
import {
  isBrowserDisconnected,
  markNetworkAvailable,
  reportNetworkUnavailable,
} from '@bg/app-core/network';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { dateFromKey, shiftWeeks, startOfWeek, type DateKey } from '@bg/domain';
import { getWeekDateKeys } from '@bg/domain/project/dailyAssignments';
import type {
  ProjectAssignment,
  ProjectDailyAssignmentOverride,
  ProjectTeamScheduleData,
} from '@bg/domain/project/types';
import type { TeamJob } from '@bg/domain/workforce/types';
import {
  useAuthStore,
  useNetworkStore,
  useProjectStore,
  useWorkforceStore,
} from '../../state/stores';
import { TEAM_COPY, teamErrorMessage } from './copy';
import { useTeamViewStore } from './scheduleState';

export const EMPTY_TEAM_SCHEDULE: ProjectTeamScheduleData = {
  assignmentsByProjectId: {},
  overridesByProjectDate: {},
};

export interface LastTeamSchedule {
  dateKeys: DateKey[];
  data: ProjectTeamScheduleData;
}

export type ProjectAssignmentStatus = 'confirmed' | 'loading' | 'unavailable';

let scheduleMutationVersion = 0;

export function getScheduleMutationVersion(): number {
  return scheduleMutationVersion;
}

export function bumpScheduleMutationVersion(): number {
  scheduleMutationVersion += 1;
  return scheduleMutationVersion;
}

/** Verifies that `uid` and `revision` still match the active signed-in session (D3). */
export function isActiveTeamSession(uid: string | undefined, revision: number): boolean {
  if (!uid) return false;
  return isSessionCurrent(uid, revision) && useAuthStore.getState().user?.uid === uid;
}

/** Last schedule shown, used to open the same week offline. */
export function lastScheduleKey(uid: string) {
  return `private:${uid}:team-schedule:last`;
}

export function scheduleResourceKey(uid: string, projectIdsKey: string, dateKeys: DateKey[]) {
  return `private:${uid}:team-schedule:${projectIdsKey}:${dateKeys.join('|')}`;
}

export function teamJobsResourceKey(uid: string, startDate: string, endDate: string) {
  return `private:${uid}:team-jobs:${startDate}:${endDate}`;
}

/** Reads only the exact cached week schedule (never falls back to another week). */
export function readExactWeekSchedule(
  uid: string | undefined,
  projectIds: string[],
  dateKeys: DateKey[],
): ProjectTeamScheduleData | undefined {
  if (!uid || dateKeys.length === 0) return undefined;
  const projectIdsKey = [...projectIds].sort().join('|');
  return getMemoryResource<ProjectTeamScheduleData>(
    scheduleResourceKey(uid, projectIdsKey, dateKeys),
  );
}

/** Whether any data for this exact week can be shown offline. */
export function hasCachedTeamWeek(uid: string, projectIds: string[], dateKeys: DateKey[]): boolean {
  return (
    readExactWeekSchedule(uid, projectIds, dateKeys) !== undefined ||
    getMemoryResource<TeamJob[]>(teamJobsResourceKey(uid, dateKeys[0]!, dateKeys.at(-1)!)) !==
      undefined
  );
}

/** Reads the last viewed week schedule, used solely to recover the last week on offline entry. */
export function readLastWeekSchedule(uid: string | undefined): LastTeamSchedule | undefined {
  if (!uid) return undefined;
  return getMemoryResource<LastTeamSchedule>(lastScheduleKey(uid));
}

/** Updates the cached week schedule after a daily override is saved or removed from the sheet. */
export function patchCachedWeekSchedule(
  uid: string,
  projectIds: string[],
  dateKeys: DateKey[],
  update: (current: ProjectTeamScheduleData) => ProjectTeamScheduleData,
  revision?: number,
) {
  if (revision !== undefined && !isActiveTeamSession(uid, revision)) return;
  bumpScheduleMutationVersion();
  const projectIdsKey = [...projectIds].sort().join('|');
  const key = scheduleResourceKey(uid, projectIdsKey, dateKeys);
  const current = getMemoryResource<ProjectTeamScheduleData>(key) ?? EMPTY_TEAM_SCHEDULE;
  const next = update(current);
  void setMemoryResource(key, next);
  void setMemoryResource(lastScheduleKey(uid), { dateKeys, data: next });
  useTeamViewStore.getState().bumpCacheVersion();
}

/**
 * Weekly plan of the visible week: project snapshots, daily overrides and one-off jobs. Shows
 * cached weeks immediately, revalidates them, prefetches adjacent weeks when online and shares
 * in-flight requests between prefetch and navigation (parity with web `useTeamSchedule.ts`).
 */
export function useTeamSchedule(uid: string | undefined, dateKeys: DateKey[]) {
  const online = useNetworkStore((state) => state.online);
  // Service availability can change on each read. Only a physical change should restart reads.
  const browserOnline = useNetworkStore((state) => state.browserOnline);
  const dataRefreshVersion = useNetworkStore((state) => state.dataRefreshVersion);
  const cacheVersion = useTeamViewStore((state) => state.cacheVersion);
  const projects = useProjectStore((state) => state.projects);
  const projectsLoaded = useProjectStore((state) => state.loaded);
  const loadProjects = useProjectStore((state) => state.loadProjects);
  const loadTeamSchedule = useProjectStore((state) => state.loadTeamSchedule);
  const saveDailyAssignments = useProjectStore((state) => state.saveDailyAssignments);
  const removeDailyAssignmentOverride = useProjectStore(
    (state) => state.removeDailyAssignmentOverride,
  );
  // Subscribe to store updates so `createTeamJob` triggers a re-read of the range cache.
  const storeTeamJobs = useWorkforceStore((state) => state.teamJobs);
  const storeTeamJobsRange = useWorkforceStore((state) => state.teamJobsRange);
  const loadTeamJobs = useWorkforceStore((state) => state.loadTeamJobs);
  const loadWorkforce = useWorkforceStore((state) => state.loadWorkforce);

  const [scheduleData, setScheduleData] = useState<ProjectTeamScheduleData>(EMPTY_TEAM_SCHEDULE);
  const [scheduleAttempt, setScheduleAttempt] = useState(0);
  const [failedProjectsKey, setFailedProjectsKey] = useState('');
  const [scheduleFailure, setScheduleFailure] = useState<{ key: string; error: string } | null>(
    null,
  );
  const [loadedScheduleKey, setLoadedScheduleKey] = useState('');
  const [jobsByRange, setJobsByRange] = useState<Record<string, TeamJob[]>>({});
  const [jobsAttempt, setJobsAttempt] = useState(0);
  const [jobsFailure, setJobsFailure] = useState<{ key: string; error: string } | null>(null);
  const [loadedJobsKey, setLoadedJobsKey] = useState('');
  const inFlight = useRef(new Map<string, Promise<ProjectTeamScheduleData | null>>());
  const visibleScheduleRead = useRef<symbol | undefined>(undefined);
  const visibleJobsRead = useRef<symbol | undefined>(undefined);

  // Drop in-flight tracking when switching accounts or signing out (all state keys are uid-scoped).
  useEffect(() => {
    inFlight.current.clear();
  }, [uid]);

  const projectIds = useMemo(() => projects.map((project) => project.id).sort(), [projects]);
  const projectIdsKey = projectIds.join('|');
  const dateKeysKey = dateKeys.join('|');
  const startDate = dateKeys[0]!;
  const endDate = dateKeys[dateKeys.length - 1]!;
  const resourceKey = scheduleResourceKey(uid ?? '', projectIdsKey, dateKeys);
  const jobsRangeKey = uid ? `${uid}:${startDate}:${endDate}` : '';
  void cacheVersion;

  const cachedSchedule =
    uid && projectsLoaded ? getMemoryResource<ProjectTeamScheduleData>(resourceKey) : undefined;
  const cachedJobsFromResource = uid
    ? getMemoryResource<TeamJob[]>(teamJobsResourceKey(uid, startDate, endDate))
    : undefined;
  const hasStoreJobsForRange = Boolean(
    uid &&
    storeTeamJobsRange &&
    storeTeamJobsRange.uid === uid &&
    storeTeamJobsRange.startDate === startDate &&
    storeTeamJobsRange.endDate === endDate,
  );
  const rangeJobs =
    cachedJobsFromResource ??
    (jobsRangeKey ? jobsByRange[jobsRangeKey] : undefined) ??
    (hasStoreJobsForRange ? storeTeamJobs : undefined);

  const scheduleKey = `${uid ?? ''}:${scheduleAttempt}:${projectIdsKey}:${dateKeysKey}`;
  const jobsKey = `${uid ?? ''}:${jobsAttempt}:${startDate}:${endDate}`;
  const projectsKey = `${uid ?? ''}:${scheduleAttempt}:${dataRefreshVersion}`;
  const projectsError = !projectsLoaded && failedProjectsKey === projectsKey;
  const scheduleError = projectsError
    ? TEAM_COPY.projectsLoadFailed
    : scheduleFailure?.key === scheduleKey
      ? scheduleFailure.error
      : '';
  const jobsError = jobsFailure?.key === jobsKey ? jobsFailure.error : '';
  const hasCachedSchedule = Boolean(cachedSchedule);
  const hasCachedJobs = rangeJobs !== undefined;
  const hasAnyCachedData = hasCachedSchedule || hasCachedJobs;
  const scheduleLoading =
    online &&
    !hasCachedSchedule &&
    (projectsLoaded ? loadedScheduleKey !== scheduleKey : !projectsError);
  const jobsLoading = online && loadedJobsKey !== jobsKey && !hasCachedJobs;
  const scheduleUnavailable = !online && !hasCachedSchedule;
  const jobsUnavailable = !online && !hasCachedJobs;

  const loadScheduleResource = useCallback(
    (key: string, keys: DateKey[], refresh: boolean) => {
      const pending = inFlight.current.get(key);
      if (pending) return pending;
      const cached = getMemoryResource<ProjectTeamScheduleData>(key);
      if (!refresh && cached !== undefined) return Promise.resolve(cached);
      if (!uid) return Promise.reject(new Error('No hay una sesión activa.'));
      const activeUid = uid;
      const revision = sessionRevision();
      const mutationVersion = getScheduleMutationVersion();
      const request = (async (): Promise<ProjectTeamScheduleData | null> => {
        if (isBrowserDisconnected()) {
          return loadMemoryResource<ProjectTeamScheduleData | null>(key, () =>
            loadTeamSchedule(activeUid, projectIds, keys),
          );
        }
        try {
          const data = await loadTeamSchedule(activeUid, projectIds, keys);
          if (!isActiveTeamSession(activeUid, revision)) return null;
          if (mutationVersion !== getScheduleMutationVersion()) {
            return getMemoryResource<ProjectTeamScheduleData>(key) ?? data;
          }
          if (data) await setMemoryResource(key, data);
          markNetworkAvailable();
          return data;
        } catch (error) {
          if (!isActiveTeamSession(activeUid, revision)) return null;
          if (!reportNetworkUnavailable(error)) throw error;
          // Keep the exact-week cache visible, but do not treat it as a successful refresh.
          throw new OfflineReadUnavailableError(error);
        }
      })().finally(() => {
        if (inFlight.current.get(key) === request) inFlight.current.delete(key);
      });
      inFlight.current.set(key, request);
      return request;
    },
    [loadTeamSchedule, projectIds, uid],
  );

  // A read may still fill its range cache after navigation, but only the latest read for the
  // committed view may update its loading/error state or the last viewed schedule.
  useLayoutEffect(() => {
    return () => {
      visibleScheduleRead.current = undefined;
    };
  }, [scheduleKey, projectsLoaded, browserOnline, loadScheduleResource, dataRefreshVersion]);
  useLayoutEffect(() => {
    return () => {
      visibleJobsRead.current = undefined;
    };
  }, [jobsKey, browserOnline, loadTeamJobs, dataRefreshVersion]);

  // Load workforce (members + crews) once per uid or on refresh.
  useEffect(() => {
    if (!uid) return;
    void loadWorkforce(uid).catch((error: unknown) => {
      reportNetworkUnavailable(error);
    });
  }, [uid, loadWorkforce, dataRefreshVersion]);

  // The session can start without the project snapshot when offline; recover it independently.
  useEffect(() => {
    if (!uid || !browserOnline || projectsLoaded) return;
    let current = true;
    const revision = sessionRevision();
    void loadProjects(uid).catch((error: unknown) => {
      if (!current || !isActiveTeamSession(uid, revision)) return;
      reportNetworkUnavailable(error);
      setFailedProjectsKey(projectsKey);
    });
    return () => {
      current = false;
    };
  }, [uid, browserOnline, projectsLoaded, projectsKey, loadProjects]);

  // Runs offline too so loadTeamJobs can read the persisted week from the resource cache.
  useEffect(() => {
    if (!uid) return;
    const request = Symbol();
    visibleJobsRead.current = request;
    const activeUid = uid;
    const revision = sessionRevision();
    const targetRangeKey = `${activeUid}:${startDate}:${endDate}`;
    void loadTeamJobs(activeUid, startDate, endDate)
      .then((jobs) => {
        if (visibleJobsRead.current !== request || !isActiveTeamSession(activeUid, revision))
          return;
        setJobsByRange((prev) => ({ ...prev, [targetRangeKey]: jobs }));
        setJobsFailure(null);
        setLoadedJobsKey(jobsKey);
      })
      .catch((error: unknown) => {
        reportNetworkUnavailable(error);
        if (visibleJobsRead.current !== request || !isActiveTeamSession(activeUid, revision))
          return;
        setJobsFailure({ key: jobsKey, error: teamErrorMessage(error) });
        setLoadedJobsKey(jobsKey);
      });
  }, [uid, browserOnline, startDate, endDate, jobsKey, loadTeamJobs, dataRefreshVersion]);

  useEffect(() => {
    if (!uid || !projectsLoaded) return;
    const request = Symbol();
    visibleScheduleRead.current = request;
    const activeUid = uid;
    const revision = sessionRevision();
    const mutationVersion = getScheduleMutationVersion();
    const keys = dateKeysKey.split('|');
    void loadScheduleResource(resourceKey, keys, true)
      .then((data) => {
        if (visibleScheduleRead.current !== request || !isActiveTeamSession(activeUid, revision))
          return;
        if (data && mutationVersion === getScheduleMutationVersion()) {
          setScheduleData(data);
          void setMemoryResource(lastScheduleKey(activeUid), { dateKeys: keys, data });
        }
        setScheduleFailure(null);
        setLoadedScheduleKey(scheduleKey);
      })
      .catch((error: unknown) => {
        reportNetworkUnavailable(error);
        if (visibleScheduleRead.current !== request || !isActiveTeamSession(activeUid, revision))
          return;
        setScheduleFailure({ key: scheduleKey, error: teamErrorMessage(error) });
        setLoadedScheduleKey(scheduleKey);
      });
  }, [
    uid,
    projectsLoaded,
    browserOnline,
    dateKeysKey,
    loadScheduleResource,
    resourceKey,
    scheduleKey,
    dataRefreshVersion,
  ]);

  // Prefetch the previous and next weeks when online so switching weeks is instant.
  useEffect(() => {
    if (!uid || !projectsLoaded || !browserOnline || projectIds.length === 0) return;
    const weekStart = startOfWeek(dateFromKey(dateKeysKey.split('|')[0]!));
    for (const offset of [-1, 1]) {
      const adjacentDateKeys = getWeekDateKeys(shiftWeeks(weekStart, offset));
      const adjacentKey = scheduleResourceKey(uid, projectIdsKey, adjacentDateKeys);
      if (
        getMemoryResource<ProjectTeamScheduleData>(adjacentKey) !== undefined ||
        inFlight.current.has(adjacentKey)
      )
        continue;
      void loadScheduleResource(adjacentKey, adjacentDateKeys, false).catch(() => {
        // Navigation keeps its own read and shows the error only if that week is opened.
      });
    }
  }, [
    uid,
    projectsLoaded,
    browserOnline,
    projectIds,
    projectIdsKey,
    dateKeysKey,
    dataRefreshVersion,
    loadScheduleResource,
  ]);

  const replaceSchedule = (
    activeUid: string,
    revision: number,
    update: (current: ProjectTeamScheduleData) => ProjectTeamScheduleData,
  ) => {
    if (!isActiveTeamSession(activeUid, revision)) return;
    bumpScheduleMutationVersion();
    const current = getMemoryResource<ProjectTeamScheduleData>(resourceKey) ?? EMPTY_TEAM_SCHEDULE;
    const next = update(current);
    setScheduleData(next);
    void setMemoryResource(resourceKey, next);
    void setMemoryResource(lastScheduleKey(activeUid), { dateKeys, data: next });
  };

  const saveDay = async (projectId: string, dateKey: DateKey, assignments: ProjectAssignment[]) => {
    if (!uid) return;
    const activeUid = uid;
    const revision = sessionRevision();
    const override = await saveDailyAssignments(projectId, dateKey, assignments);
    if (!override || !isActiveTeamSession(activeUid, revision)) return;
    replaceSchedule(activeUid, revision, (current) => ({
      ...current,
      overridesByProjectDate: {
        ...current.overridesByProjectDate,
        [`${projectId}:${dateKey}`]: override,
      },
    }));
  };

  const resetDay = async (projectId: string, dateKey: DateKey) => {
    if (!uid) return;
    const activeUid = uid;
    const revision = sessionRevision();
    await removeDailyAssignmentOverride(projectId, dateKey);
    if (!isActiveTeamSession(activeUid, revision)) return;
    replaceSchedule(activeUid, revision, (current) => {
      const overrides = { ...current.overridesByProjectDate };
      delete overrides[`${projectId}:${dateKey}`];
      return { ...current, overridesByProjectDate: overrides };
    });
  };

  const refresh = useCallback(async () => {
    if (!uid) return;
    const activeUid = uid;
    const revision = sessionRevision();
    const mutationVersion = getScheduleMutationVersion();
    const keys = dateKeysKey.split('|');
    const targetRangeKey = `${activeUid}:${startDate}:${endDate}`;
    const scheduleRead = Symbol();
    const jobsRead = Symbol();
    if (projectsLoaded) visibleScheduleRead.current = scheduleRead;
    else if (browserOnline) setScheduleAttempt((attempt) => attempt + 1);
    visibleJobsRead.current = jobsRead;
    const [scheduleResult, , , jobsResult] = await Promise.allSettled([
      projectsLoaded ? loadScheduleResource(resourceKey, keys, true) : null,
      loadWorkforce(activeUid),
      projectsLoaded ? loadProjects(activeUid, true) : null,
      loadTeamJobs(activeUid, startDate, endDate),
    ]);
    if (!isActiveTeamSession(activeUid, revision)) return;
    if (visibleScheduleRead.current === scheduleRead) {
      if (scheduleResult.status === 'fulfilled') {
        if (scheduleResult.value && mutationVersion === getScheduleMutationVersion()) {
          setScheduleData(scheduleResult.value);
          void setMemoryResource(lastScheduleKey(activeUid), {
            dateKeys: keys,
            data: scheduleResult.value,
          });
        }
        setScheduleFailure(null);
      } else {
        setScheduleFailure({ key: scheduleKey, error: teamErrorMessage(scheduleResult.reason) });
      }
      setLoadedScheduleKey(scheduleKey);
    }
    if (visibleJobsRead.current === jobsRead) {
      if (jobsResult.status === 'fulfilled') {
        setJobsByRange((prev) => ({ ...prev, [targetRangeKey]: jobsResult.value }));
        setJobsFailure(null);
      } else {
        setJobsFailure({ key: jobsKey, error: teamErrorMessage(jobsResult.reason) });
      }
      setLoadedJobsKey(jobsKey);
    }
  }, [
    uid,
    browserOnline,
    projectsLoaded,
    dateKeysKey,
    resourceKey,
    scheduleKey,
    jobsKey,
    startDate,
    endDate,
    loadScheduleResource,
    loadWorkforce,
    loadProjects,
    loadTeamJobs,
  ]);

  const visibleSchedule =
    cachedSchedule ?? (loadedScheduleKey === scheduleKey ? scheduleData : EMPTY_TEAM_SCHEDULE);
  const assignmentStatus: ProjectAssignmentStatus = hasCachedSchedule
    ? 'confirmed'
    : scheduleLoading
      ? 'loading'
      : 'unavailable';

  const partialOfflineNotice =
    !online && hasCachedSchedule && jobsUnavailable
      ? TEAM_COPY.offlineJobsUnavailable
      : !online && !hasCachedSchedule && hasCachedJobs
        ? TEAM_COPY.weekScheduleUnavailable
        : '';

  const partialOnlineNotice =
    browserOnline && hasAnyCachedData
      ? scheduleError && jobsError
        ? TEAM_COPY.weekLoadFailed
        : projectsError
          ? TEAM_COPY.projectsLoadFailed
          : scheduleError
            ? TEAM_COPY.scheduleLoadFailed
            : jobsError
              ? TEAM_COPY.jobsLoadFailed
              : ''
      : '';

  const blockingError =
    scheduleUnavailable && jobsUnavailable
      ? TEAM_COPY.weekScheduleUnavailable
      : !hasAnyCachedData
        ? scheduleError || jobsError
        : '';

  return {
    projects,
    teamJobs: rangeJobs ?? [],
    assignmentsByProjectId: visibleSchedule.assignmentsByProjectId,
    overridesByProjectDate: visibleSchedule.overridesByProjectDate,
    assignmentStatus,
    loading: (scheduleLoading || jobsLoading) && !hasAnyCachedData,
    hasCachedWeek: hasAnyCachedData,
    hasCachedSchedule,
    hasCachedJobs,
    scheduleUnavailable,
    jobsUnavailable,
    partialOfflineNotice,
    partialOnlineNotice,
    canShowEmptyDay: hasCachedSchedule && hasCachedJobs && !partialOnlineNotice,
    offline: !online,
    error: blockingError,
    retry: () => {
      setScheduleAttempt((attempt) => attempt + 1);
      setJobsAttempt((attempt) => attempt + 1);
    },
    refresh,
    saveDay,
    resetDay,
  };
}

export type DailyOverridePatch = ProjectDailyAssignmentOverride;
