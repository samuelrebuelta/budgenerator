import { create } from 'zustand';
import { dateFromKey, isDateKey, startOfWeek, type DateKey } from '@bg/domain';
import type { DailyAssignmentResourceFilter } from '@bg/domain/project/dailyAssignments';
import { weekdayIndex } from './schedule';

interface TeamScheduleViewState {
  ownerUid: string | null;
  weekStart: Date;
  selectedDayIndex: number;
  selectedResources: DailyAssignmentResourceFilter[];
  /** Whether the user has explicitly navigated to another week in this session. */
  hasNavigatedWeek: boolean;
  /** Bumped after a daily override sheet saves/resets so the weekly screen re-reads memory cache. */
  cacheVersion: number;
  ensureOwner: (uid: string | null) => void;
  setWeek: (weekStart: Date, dayIndex?: number) => void;
  restoreOfflineWeek: (weekStart: Date) => void;
  setSelectedDayIndex: (index: number) => void;
  setSelectedResources: (resources: DailyAssignmentResourceFilter[]) => void;
  anchorToDate: (dateKey: DateKey) => void;
  bumpCacheVersion: () => void;
  reset: (now?: Date) => void;
}

function initialView(now = new Date()) {
  return {
    ownerUid: null as string | null,
    weekStart: startOfWeek(now),
    selectedDayIndex: weekdayIndex(now),
    selectedResources: [] as DailyAssignmentResourceFilter[],
    hasNavigatedWeek: false,
    cacheVersion: 0,
  };
}

/** Shared view state across `/team`, `/team/daily` and `/team/jobs/new`. */
export const useTeamViewStore = create<TeamScheduleViewState>()((set) => ({
  ...initialView(),
  ensureOwner: (uid) =>
    set((state) => {
      if (state.ownerUid === uid) return state;
      if (state.ownerUid === null && uid !== null) return { ownerUid: uid };
      return { ...initialView(), ownerUid: uid };
    }),
  setWeek: (weekStart, dayIndex) =>
    set((state) => ({
      weekStart: startOfWeek(weekStart),
      selectedDayIndex: dayIndex ?? state.selectedDayIndex,
      hasNavigatedWeek: true,
    })),
  restoreOfflineWeek: (weekStart) =>
    set((state) => {
      const normalized = startOfWeek(weekStart);
      if (state.weekStart.getTime() === normalized.getTime()) return state;
      return { weekStart: normalized };
    }),
  setSelectedDayIndex: (selectedDayIndex) => set({ selectedDayIndex }),
  setSelectedResources: (selectedResources) => set({ selectedResources }),
  anchorToDate: (dateKey) => {
    if (!isDateKey(dateKey)) return;
    const date = dateFromKey(dateKey);
    set({
      weekStart: startOfWeek(date),
      selectedDayIndex: weekdayIndex(date),
      hasNavigatedWeek: true,
    });
  },
  bumpCacheVersion: () => set((state) => ({ cacheVersion: state.cacheVersion + 1 })),
  reset: (now) => set(initialView(now)),
}));

export function resetTeamViewState(now?: Date) {
  useTeamViewStore.getState().reset(now);
}
