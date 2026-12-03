import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { isBrowserDisconnected } from '@bg/app-core/network';
import { dateFromKey, shiftWeeks, startOfWeek, todayKey as getTodayKey } from '@bg/domain';
import { getWeekDateKeys } from '@bg/domain/project/dailyAssignments';
import { colors, spacing } from '@bg/ui-tokens';
import { haptic } from '../../../../src/features/projects/mutations';
import { DayCardsSection } from '../../../../src/features/team/components/DayCardsSection';
import { ResourceFilterBar } from '../../../../src/features/team/components/ResourceFilterBar';
import { WeekStrip } from '../../../../src/features/team/components/WeekStrip';
import { TEAM_COPY } from '../../../../src/features/team/copy';
import {
  buildWeekSchedule,
  dayAssignments,
  dayConflicts,
  filterConflictsForResources,
  formatLongDay,
  visibleProjectsForWeek,
  weekdayIndex,
} from '../../../../src/features/team/schedule';
import { useTeamViewStore } from '../../../../src/features/team/scheduleState';
import {
  hasCachedTeamWeek,
  readLastWeekSchedule,
  useTeamSchedule,
} from '../../../../src/features/team/useTeamSchedule';
import { AccountMenuButton } from '../../../../src/navigation/AccountMenuButton';
import { HeaderIconButton } from '../../../../src/navigation/HeaderIconButton';
import { useAuthStore, useWorkforceStore } from '../../../../src/state/stores';
import { Button, Notice, Text } from '../../../../src/ui';

export default function TeamScreen() {
  const router = useRouter();
  const uid = useAuthStore((state) => state.user?.uid);
  const members = useWorkforceStore((state) => state.members);
  const crews = useWorkforceStore((state) => state.crews);

  const weekStart = useTeamViewStore((state) => state.weekStart);
  const selectedDayIndex = useTeamViewStore((state) => state.selectedDayIndex);
  const selectedResources = useTeamViewStore((state) => state.selectedResources);
  const hasNavigatedWeek = useTeamViewStore((state) => state.hasNavigatedWeek);
  const ensureOwner = useTeamViewStore((state) => state.ensureOwner);
  const setWeek = useTeamViewStore((state) => state.setWeek);
  const restoreOfflineWeek = useTeamViewStore((state) => state.restoreOfflineWeek);
  const setSelectedDayIndex = useTeamViewStore((state) => state.setSelectedDayIndex);
  const setSelectedResources = useTeamViewStore((state) => state.setSelectedResources);

  useEffect(() => {
    ensureOwner(uid ?? null);
  }, [uid, ensureOwner]);

  const [refreshing, setRefreshing] = useState(false);
  const [everFocused, setEverFocused] = useState(false);

  const dateKeys = useMemo(() => getWeekDateKeys(weekStart), [weekStart]);
  const selectedDateKey = dateKeys[selectedDayIndex] ?? dateKeys[0]!;
  const todayKey = getTodayKey();
  const today = dateFromKey(todayKey);
  const currentWeekDateKeys = getWeekDateKeys(today);
  const isCurrentWeek = dateKeys[0] === currentWeekDateKeys[0];

  const schedule = useTeamSchedule(everFocused ? uid : undefined, dateKeys);
  const canGoToToday =
    isCurrentWeek ||
    !schedule.offline ||
    (uid !== undefined &&
      hasCachedTeamWeek(
        uid,
        schedule.projects.map(({ id }) => id),
        currentWeekDateKeys,
      ));

  // On focus, probe with a physical link even if the last read marked Firebase unavailable.
  const hasFocusedOnce = useRef(false);
  const refreshRef = useRef(schedule.refresh);
  useEffect(() => {
    refreshRef.current = schedule.refresh;
  });
  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedOnce.current) {
        hasFocusedOnce.current = true;
        setEverFocused(true);
        return;
      }
      if (!isBrowserDisconnected()) {
        void refreshRef.current();
      }
    }, []),
  );

  // Recover the last viewed week when entering offline before any manual week navigation.
  useEffect(() => {
    if (!everFocused || !uid || !schedule.offline || hasNavigatedWeek) return;
    if (schedule.hasCachedSchedule) return;
    const last = readLastWeekSchedule(uid);
    const lastStartKey = last?.dateKeys[0];
    if (!lastStartKey || lastStartKey === dateKeys[0]) return;
    restoreOfflineWeek(dateFromKey(lastStartKey));
  }, [
    everFocused,
    uid,
    schedule.offline,
    schedule.hasCachedSchedule,
    hasNavigatedWeek,
    dateKeys,
    restoreOfflineWeek,
  ]);

  const week = useMemo(
    () =>
      buildWeekSchedule(dateKeys, {
        projects: schedule.projects,
        assignmentsByProjectId: schedule.assignmentsByProjectId,
        overridesByProjectDate: schedule.overridesByProjectDate,
        teamJobs: schedule.teamJobs,
        selectedResources,
      }),
    [
      dateKeys,
      schedule.projects,
      schedule.assignmentsByProjectId,
      schedule.overridesByProjectDate,
      schedule.teamJobs,
      selectedResources,
    ],
  );

  const dayRows = useMemo(() => week.rowsByDate[selectedDateKey] ?? [], [week, selectedDateKey]);
  const dayJobs = useMemo(() => week.jobsByDate[selectedDateKey] ?? [], [week, selectedDateKey]);

  // Compute conflicts over the full unfiltered day schedule, then narrow to filtered resources.
  const conflicts = useMemo(() => {
    const visibleProjects = visibleProjectsForWeek(
      schedule.projects,
      dateKeys,
      schedule.overridesByProjectDate,
    );
    const fullDayRows = dayAssignments(
      selectedDateKey,
      visibleProjects,
      schedule.assignmentsByProjectId,
      schedule.overridesByProjectDate,
      [],
    );
    const fullDayJobs = schedule.teamJobs.filter((job) => job.date === selectedDateKey);
    const allConflicts = dayConflicts(fullDayRows, fullDayJobs);
    return filterConflictsForResources(
      allConflicts,
      selectedResources,
      crews,
      fullDayRows,
      fullDayJobs,
    );
  }, [
    schedule.projects,
    schedule.assignmentsByProjectId,
    schedule.overridesByProjectDate,
    schedule.teamJobs,
    dateKeys,
    selectedDateKey,
    selectedResources,
    crews,
  ]);

  const handlePreviousWeek = () => {
    if (schedule.offline) return;
    haptic('selection');
    setWeek(shiftWeeks(weekStart, -1));
  };

  const handleNextWeek = () => {
    if (schedule.offline) return;
    haptic('selection');
    setWeek(shiftWeeks(weekStart, 1));
  };

  const handleToday = () => {
    if (!canGoToToday) return;
    const todayIdx = weekdayIndex(today);
    haptic('selection');
    if (isCurrentWeek) {
      setSelectedDayIndex(todayIdx);
      return;
    }
    setWeek(startOfWeek(today), todayIdx);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await schedule.refresh();
    } finally {
      setRefreshing(false);
    }
  };

  const openManage = () => router.push('/team/manage');
  const openNewJob = () =>
    router.push({ pathname: '/team/jobs/new', params: { date: selectedDateKey } });

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={styles.headerActions}>
              <HeaderIconButton
                icon="sliders"
                label="Gestionar equipo"
                onPress={openManage}
                testID="team-manage-button"
              />
              <HeaderIconButton
                icon="plus"
                label="Nuevo trabajo"
                onPress={openNewJob}
                testID="team-new-job-button"
              />
              <AccountMenuButton />
            </View>
          ),
        }}
      />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        testID="team-screen"
      >
        {/* Preserves testID="team-placeholder" expected by navigation.test.tsx */}
        <View style={styles.body} testID="team-placeholder">
          {everFocused ? (
            <>
              <WeekStrip
                dateKeys={dateKeys}
                week={week}
                selectedDayIndex={selectedDayIndex}
                todayKey={todayKey}
                isCurrentWeek={isCurrentWeek}
                offline={schedule.offline}
                canGoToToday={canGoToToday}
                onPreviousWeek={handlePreviousWeek}
                onNextWeek={handleNextWeek}
                onToday={handleToday}
                onSelectDay={(index) => {
                  haptic('selection');
                  setSelectedDayIndex(index);
                }}
              />

              <ResourceFilterBar
                members={members}
                crews={crews}
                selected={selectedResources}
                onChange={setSelectedResources}
              />

              {schedule.partialOnlineNotice ? (
                <View style={styles.errorBox}>
                  <Notice tone="warning" testID="team-partial-online-notice">
                    {schedule.partialOnlineNotice}
                  </Notice>
                  <Button
                    label={TEAM_COPY.retry}
                    variant="secondary"
                    onPress={schedule.retry}
                    testID="team-retry-button"
                  />
                </View>
              ) : schedule.offline && schedule.partialOfflineNotice && !schedule.error ? (
                <Notice tone="warning" icon="wifi-off" testID="team-partial-offline-notice">
                  {schedule.partialOfflineNotice}
                </Notice>
              ) : schedule.offline && schedule.hasCachedWeek && !schedule.error ? (
                <Notice tone="warning" icon="wifi-off" testID="team-offline-notice">
                  Sin conexión. Estás viendo los datos guardados de esta semana.
                </Notice>
              ) : null}

              <View style={styles.dayHeadingRow}>
                <View style={styles.dayHeadingText}>
                  <Text variant="title" tone="strong" testID="team-selected-day-title">
                    {formatLongDay(selectedDateKey)}
                  </Text>
                  {selectedDateKey === todayKey ? (
                    <Text variant="caption" weight="semibold" style={styles.todayTag}>
                      Hoy
                    </Text>
                  ) : null}
                </View>
              </View>

              {conflicts.length > 0 ? (
                <Notice tone="warning" title="Conflicto de equipo" testID="team-conflicts-notice">
                  <View style={styles.conflictsList}>
                    {conflicts.map((conflict) => (
                      <Text
                        key={conflict.memberId}
                        variant="label"
                        weight="regular"
                        style={styles.conflictText}
                      >
                        {`${conflict.memberName} figura en ${conflict.items.map((item) => item.title).join(' y ')}.`}
                      </Text>
                    ))}
                  </View>
                </Notice>
              ) : null}

              {schedule.loading ? (
                <View style={styles.loadingBox} testID="team-loading">
                  <ActivityIndicator color={colors.primary} />
                  <Text variant="label" tone="muted">
                    Cargando planificación semanal…
                  </Text>
                </View>
              ) : schedule.error ? (
                <View style={styles.errorBox} testID="team-error">
                  <Notice tone="danger">{schedule.error}</Notice>
                  <Button
                    label={TEAM_COPY.retry}
                    variant="secondary"
                    onPress={schedule.retry}
                    testID="team-retry-button"
                  />
                </View>
              ) : (
                <DayCardsSection
                  dateKey={selectedDateKey}
                  rows={dayRows}
                  jobs={dayJobs}
                  filtered={selectedResources.length > 0}
                  canShowEmptyDay={schedule.canShowEmptyDay}
                  assignmentStatus={schedule.assignmentStatus}
                  onOpenProject={(projectId) => router.push(`/projects/${projectId}`)}
                  onEditProjectTeam={(projectId) =>
                    router.push({
                      pathname: '/team/daily',
                      params: { projectId, date: selectedDateKey },
                    })
                  }
                />
              )}
            </>
          ) : null}
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing[4], paddingBottom: spacing[12] },
  body: { gap: spacing[3] },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  dayHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing[1],
  },
  dayHeadingText: { flexDirection: 'row', alignItems: 'baseline', gap: spacing[2] },
  todayTag: { color: colors.primary },
  conflictsList: { gap: spacing[1] },
  conflictText: { color: colors['warning-ink'] },
  loadingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    paddingVertical: spacing[8],
  },
  errorBox: { gap: spacing[3] },
});
