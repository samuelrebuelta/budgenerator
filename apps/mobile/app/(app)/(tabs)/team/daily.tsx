import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { setMemoryResource } from '@bg/app-core/memoryResourceCache';
import { reportNetworkUnavailable } from '@bg/app-core/network';
import { sessionRevision } from '@bg/app-core/session';
import { dateFromKey, isDateKey } from '@bg/domain';
import {
  findAssignmentWithOverlappingMember,
  findCrewAssignmentForMember,
} from '@bg/domain/project/assignments';
import { getEffectiveDayAssignments, getWeekDateKeys } from '@bg/domain/project/dailyAssignments';
import type { ProjectAssignment, ProjectTeamScheduleData } from '@bg/domain/project/types';
import type { WorkCrew, WorkforceMember } from '@bg/domain/workforce/types';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { allowSavedMutation } from '../../../../src/features/budgets/offline';
import { haptic } from '../../../../src/features/projects/mutations';
import { activeCrewMembers, crewColor } from '../../../../src/features/projects/team';
import { useCanonicalProjectAccess } from '../../../../src/features/projects/useCanonicalProjectAccess';
import { AssignmentChip } from '../../../../src/features/team/components/AssignmentChip';
import { TEAM_COPY, teamErrorMessage } from '../../../../src/features/team/copy';
import { crewAssignment, memberAssignment } from '../../../../src/features/team/schedule';
import {
  bumpScheduleMutationVersion,
  getScheduleMutationVersion,
  isActiveTeamSession,
  patchCachedWeekSchedule,
  readExactWeekSchedule,
  scheduleResourceKey,
} from '../../../../src/features/team/useTeamSchedule';
import {
  useAuthStore,
  useNetworkStore,
  useProjectStore,
  useWorkforceStore,
} from '../../../../src/state/stores';
import { Button, Card, Checkbox, formatLongDate, Icon, Notice, Text } from '../../../../src/ui';

/**
 * Daily project override sheet (`formSheet` on iOS, modal on Android). Changes only affect the
 * selected date; respects anti-overlap rules and blocks mutations offline (BG-012 / D4).
 */
export default function DailyOverrideSheet() {
  const router = useRouter();
  const { projectId = '', date = '' } = useLocalSearchParams<{ projectId: string; date: string }>();
  const uid = useAuthStore((state) => state.user?.uid);
  const online = useNetworkStore((state) => state.online);
  const projects = useProjectStore((state) => state.projects);
  const members = useWorkforceStore((state) => state.members);
  const crews = useWorkforceStore((state) => state.crews);

  const project = projects.find((item) => item.id === projectId);
  const validDate = isDateKey(date) ? date : '';
  const access = useCanonicalProjectAccess(project && validDate ? projectId : '');
  const dateKeys = useMemo(
    () => (validDate ? getWeekDateKeys(dateFromKey(validDate)) : []),
    [validDate],
  );
  const projectIds = useMemo(() => projects.map((item) => item.id).sort(), [projects]);
  const projectIdsKey = projectIds.join('|');
  const dateKeysKey = dateKeys.join('|');

  const initialExactSchedule = useMemo(
    () => (validDate ? readExactWeekSchedule(uid, projectIds, dateKeys) : undefined),
    [uid, projectIds, dateKeys, validDate],
  );

  const [weekSchedule, setWeekSchedule] = useState<ProjectTeamScheduleData | undefined>(
    initialExactSchedule,
  );
  const [loadFailure, setLoadFailure] = useState<{ attempt: number; message: string } | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const loadSeqRef = useRef(0);
  const mutationVersionRef = useRef(0);
  const hydratedRef = useRef(Boolean(initialExactSchedule));

  const existingOverride =
    project && validDate
      ? weekSchedule?.overridesByProjectDate[`${project.id}:${validDate}`]
      : undefined;

  const initialAssignments = useMemo(() => {
    if (!project || !weekSchedule) return [];
    const defaults =
      project.status === 'completed' ? [] : (weekSchedule.assignmentsByProjectId[project.id] ?? []);
    return getEffectiveDayAssignments(defaults, existingOverride);
  }, [project, weekSchedule, existingOverride]);

  const [draft, setDraft] = useState<ProjectAssignment[]>(initialAssignments);
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);
  const [error, setError] = useState('');

  // Require real data from the exact week before enabling edits or saves.
  useEffect(() => {
    if (!uid || !project || !validDate || weekSchedule !== undefined || !online) return;
    const activeUid = uid;
    const revision = sessionRevision();
    const seq = ++loadSeqRef.current;
    const localMutationVersion = mutationVersionRef.current;
    const globalMutationVersion = getScheduleMutationVersion();
    const keys = dateKeysKey.split('|');

    void useProjectStore
      .getState()
      .loadTeamSchedule(activeUid, projectIds, keys)
      .then((data) => {
        if (
          seq !== loadSeqRef.current ||
          localMutationVersion !== mutationVersionRef.current ||
          globalMutationVersion !== getScheduleMutationVersion() ||
          !isActiveTeamSession(activeUid, revision)
        ) {
          return;
        }
        if (data) {
          void setMemoryResource(scheduleResourceKey(activeUid, projectIdsKey, keys), data);
          setWeekSchedule(data);
          setLoadFailure(null);
          if (!hydratedRef.current) {
            const defaults =
              project.status === 'completed' ? [] : (data.assignmentsByProjectId[project.id] ?? []);
            const override = data.overridesByProjectDate[`${project.id}:${validDate}`];
            setDraft(getEffectiveDayAssignments(defaults, override));
            hydratedRef.current = true;
          }
        }
      })
      .catch((reason: unknown) => {
        reportNetworkUnavailable(reason);
        if (seq !== loadSeqRef.current || !isActiveTeamSession(activeUid, revision)) return;
        setLoadFailure({
          attempt: loadAttempt,
          message: teamErrorMessage(reason, 'No se pudo cargar la planificación de esta semana.'),
        });
      });
  }, [
    uid,
    project,
    validDate,
    weekSchedule,
    online,
    projectIds,
    projectIdsKey,
    dateKeysKey,
    loadAttempt,
  ]);

  const hasWeekData = weekSchedule !== undefined;
  const loadError = loadFailure?.attempt === loadAttempt ? loadFailure.message : '';
  const loadingWeek = Boolean(uid && project && validDate && !hasWeekData && online && !loadError);

  const activeMembers = useMemo(
    () =>
      members
        .filter((member) => member.status === 'active')
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    [members],
  );
  const activeCrews = useMemo(
    () =>
      crews
        .filter((crew) => crew.status === 'active' && activeCrewMembers(crew, members).length > 0)
        .sort((a, b) => a.label.localeCompare(b.label, 'es')),
    [crews, members],
  );

  const removeAssignment = (assignmentId: string) => {
    setDraft((current) => current.filter((item) => item.id !== assignmentId));
  };

  const addMember = (member: WorkforceMember) => {
    setDraft((current) => {
      if (findCrewAssignmentForMember(member.id, current)) return current;
      if (current.some((item) => item.id === `member_${member.id}`)) return current;
      return [...current, memberAssignment(member)];
    });
  };

  const toggleCrew = (crew: WorkCrew, selected: boolean) => {
    if (!selected) {
      removeAssignment(`crew_${crew.id}`);
      return;
    }
    const crewMembers = activeCrewMembers(crew, members);
    if (!crewMembers.length) return;
    setDraft((current) => {
      const overlap = findAssignmentWithOverlappingMember(
        crewMembers.map((member) => member.id),
        current,
        `crew_${crew.id}`,
      );
      if (overlap) return current;
      return [...current, crewAssignment(crew, crewMembers)];
    });
  };

  const toggleCrewMember = (crewId: string, member: WorkforceMember, selected: boolean) => {
    setDraft((current) => {
      if (selected) {
        const conflict = findAssignmentWithOverlappingMember(
          [member.id],
          current,
          `crew_${crewId}`,
        );
        if (conflict) return current;
      }
      return current.flatMap((assignment) => {
        if (assignment.id !== `crew_${crewId}`) return [assignment];
        const nextMembers = selected
          ? [
              ...assignment.members.filter((item) => item.id !== member.id),
              { id: member.id, name: member.name },
            ]
          : assignment.members.filter((item) => item.id !== member.id);
        return nextMembers.length ? [{ ...assignment, members: nextMembers }] : [];
      });
    });
  };

  const handleSave = async () => {
    if (!project || !validDate || !hasWeekData || busy) return;
    if (!allowSavedMutation()) {
      haptic('warning');
      return;
    }
    if (!access.canUse()) return;
    const activeUid = uid;
    const revision = sessionRevision();
    mutationVersionRef.current += 1;
    bumpScheduleMutationVersion();
    setBusy('save');
    setError('');
    try {
      const override = await useProjectStore
        .getState()
        .saveDailyAssignments(project.id, validDate, draft);
      if (!activeUid || !isActiveTeamSession(activeUid, revision)) return;
      if (override) {
        patchCachedWeekSchedule(
          activeUid,
          projectIds,
          dateKeys,
          (current) => ({
            ...current,
            overridesByProjectDate: {
              ...current.overridesByProjectDate,
              [`${project.id}:${validDate}`]: override,
            },
          }),
          revision,
        );
      }
      haptic('success');
      router.back();
    } catch (saveError) {
      if (!activeUid || !isActiveTeamSession(activeUid, revision)) return;
      setError(
        teamErrorMessage(saveError, 'No se ha podido guardar la planificación de este día.'),
      );
    } finally {
      if (!activeUid || isActiveTeamSession(activeUid, revision)) {
        setBusy(null);
      }
    }
  };

  const handleReset = async () => {
    if (!project || !validDate || !hasWeekData || busy) return;
    if (!allowSavedMutation()) {
      haptic('warning');
      return;
    }
    if (!access.canUse()) return;
    const activeUid = uid;
    const revision = sessionRevision();
    mutationVersionRef.current += 1;
    bumpScheduleMutationVersion();
    setBusy('reset');
    setError('');
    try {
      await useProjectStore.getState().removeDailyAssignmentOverride(project.id, validDate);
      if (!activeUid || !isActiveTeamSession(activeUid, revision)) return;
      patchCachedWeekSchedule(
        activeUid,
        projectIds,
        dateKeys,
        (current) => {
          const overrides = { ...current.overridesByProjectDate };
          delete overrides[`${project.id}:${validDate}`];
          return { ...current, overridesByProjectDate: overrides };
        },
        revision,
      );
      haptic('success');
      router.back();
    } catch (resetError) {
      if (!activeUid || !isActiveTeamSession(activeUid, revision)) return;
      setError(
        teamErrorMessage(resetError, 'No se han podido restaurar las asignaciones del proyecto.'),
      );
    } finally {
      if (!activeUid || isActiveTeamSession(activeUid, revision)) {
        setBusy(null);
      }
    }
  };

  if (!project || !validDate) {
    return (
      <View style={styles.fallback} testID="daily-override-missing">
        <Notice tone="danger">No se encontró el proyecto o la fecha seleccionada.</Notice>
        <Button label="Cerrar" variant="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  if (hasWeekData && !access.project) {
    return (
      <View style={styles.fallback}>
        {access.loading ? (
          <Text tone="muted">Verificando proyecto…</Text>
        ) : (
          <>
            <Notice tone="warning" testID="daily-override-project-unavailable">
              {access.error}
            </Notice>
            <Button label={TEAM_COPY.retry} variant="secondary" onPress={access.retry} />
          </>
        )}
        <Button label="Cerrar" variant="ghost" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      testID="daily-override-sheet"
    >
      <View style={styles.header}>
        <Text variant="title" tone="strong">
          {project.title}
        </Text>
        <Text variant="label" tone="muted" weight="regular">
          {`${formatLongDate(validDate)} · Este cambio solo afecta a este día.`}
        </Text>
      </View>

      {!hasWeekData ? (
        loadingWeek ? (
          <View style={styles.loadingBox} testID="daily-override-loading">
            <ActivityIndicator color={colors.primary} />
            <Text variant="label" tone="muted">
              Cargando planificación de esta semana…
            </Text>
          </View>
        ) : !online ? (
          <Notice tone="warning" icon="wifi-off" testID="daily-override-offline-missing">
            {TEAM_COPY.weekScheduleUnavailable}
          </Notice>
        ) : (
          <View style={styles.actions} testID="daily-override-load-error">
            <Notice tone="danger">
              {loadError || 'No se pudo cargar la planificación de esta semana.'}
            </Notice>
            <Button
              label={TEAM_COPY.retry}
              variant="secondary"
              onPress={() => setLoadAttempt((attempt) => attempt + 1)}
              testID="daily-override-retry"
            />
          </View>
        )
      ) : (
        <>
          <View style={styles.section}>
            <Text variant="label" weight="semibold" tone="strong" accessibilityRole="header">
              Equipo asignado este día
            </Text>
            <Card style={styles.currentCard}>
              {draft.length === 0 ? (
                <Text
                  variant="label"
                  tone="muted"
                  weight="regular"
                  testID="daily-empty-assignments"
                >
                  Sin equipo asignado para este día.
                </Text>
              ) : (
                <View style={styles.currentList}>
                  {draft.map((assignment) => (
                    <View
                      key={assignment.id}
                      style={styles.currentRow}
                      testID={`daily-assigned-${assignment.id}`}
                    >
                      <View style={styles.flex}>
                        <AssignmentChip assignment={assignment} />
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Quitar ${assignment.label}`}
                        disabled={!!busy}
                        onPress={() => removeAssignment(assignment.id)}
                        hitSlop={8}
                        style={styles.removeButton}
                        testID={`daily-remove-${assignment.id}`}
                      >
                        <Icon name="x" size={16} color={colors['ink-muted']} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}
            </Card>
          </View>

          {activeCrews.length > 0 ? (
            <View style={styles.section}>
              <Text variant="label" weight="semibold" tone="strong" accessibilityRole="header">
                Cuadrillas
              </Text>
              <Card style={styles.listCard}>
                {activeCrews.map((crew, index) => {
                  const crewMembers = activeCrewMembers(crew, members);
                  const assignedItem = draft.find(
                    (item) => item.resourceType === 'crew' && item.resourceId === crew.id,
                  );
                  const isSelected = Boolean(assignedItem);
                  const overlapping = !isSelected
                    ? findAssignmentWithOverlappingMember(
                        crewMembers.map((member) => member.id),
                        draft,
                        `crew_${crew.id}`,
                      )
                    : undefined;
                  const palette = crewColor(crew.color);

                  return (
                    <View
                      key={crew.id}
                      style={[styles.optionBlock, index > 0 && styles.divider]}
                      testID={`daily-crew-${crew.id}`}
                    >
                      <View style={styles.optionRow}>
                        <View style={[styles.dot, { backgroundColor: palette.dot }]} />
                        <View style={styles.flex}>
                          <Text weight="medium">{crew.label}</Text>
                          <Text variant="caption" tone="muted">
                            {crewMembers.map((member) => member.name).join(', ')}
                          </Text>
                          {overlapping ? (
                            <Text variant="caption" style={styles.warningText}>
                              {overlapping.resourceType === 'member'
                                ? `Incluye a ${overlapping.label}, ya asignada`
                                : `Comparte integrantes con ${overlapping.label}`}
                            </Text>
                          ) : null}
                        </View>
                        <Button
                          label={isSelected ? 'Quitar' : 'Añadir'}
                          variant="secondary"
                          accessibilityLabel={`${isSelected ? 'Quitar' : 'Añadir'} cuadrilla ${crew.label}`}
                          disabled={Boolean(overlapping) || !!busy}
                          onPress={() => toggleCrew(crew, !isSelected)}
                          testID={`daily-crew-toggle-${crew.id}`}
                        />
                      </View>

                      {isSelected && crewMembers.length > 1 ? (
                        <View style={styles.subMembers}>
                          {crewMembers.map((member) => {
                            const included =
                              assignedItem?.members.some((item) => item.id === member.id) ?? false;
                            const memberConflict = !included
                              ? findAssignmentWithOverlappingMember(
                                  [member.id],
                                  draft,
                                  `crew_${crew.id}`,
                                )
                              : undefined;
                            return (
                              <View
                                key={member.id}
                                style={memberConflict ? styles.disabledRow : undefined}
                              >
                                <Checkbox
                                  checked={included}
                                  disabled={Boolean(memberConflict) || !!busy}
                                  accessibilityLabel={`Incluir ${member.name} en ${crew.label}`}
                                  onChange={(checked) => toggleCrewMember(crew.id, member, checked)}
                                >
                                  <View style={styles.flex}>
                                    <Text variant="label" weight="regular">
                                      {member.name}
                                    </Text>
                                    {memberConflict ? (
                                      <Text
                                        variant="caption"
                                        style={styles.warningText}
                                        testID={`daily-crew-member-conflict-${crew.id}-${member.id}`}
                                      >
                                        {memberConflict.resourceType === 'member'
                                          ? 'Ya asignada individualmente'
                                          : `Ya incluida en ${memberConflict.label}`}
                                      </Text>
                                    ) : null}
                                  </View>
                                </Checkbox>
                              </View>
                            );
                          })}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </Card>
            </View>
          ) : null}

          {activeMembers.length > 0 ? (
            <View style={styles.section}>
              <Text variant="label" weight="semibold" tone="strong" accessibilityRole="header">
                Personas
              </Text>
              <Card style={styles.listCard}>
                {activeMembers.map((member, index) => {
                  const isSelected = draft.some(
                    (item) => item.resourceType === 'member' && item.resourceId === member.id,
                  );
                  const inCrew = findCrewAssignmentForMember(member.id, draft);

                  return (
                    <View
                      key={member.id}
                      style={[styles.optionRow, styles.optionBlock, index > 0 && styles.divider]}
                      testID={`daily-member-${member.id}`}
                    >
                      <View style={styles.flex}>
                        <Text weight="medium">{member.name}</Text>
                        {!isSelected && inCrew ? (
                          <Text variant="caption" tone="muted">
                            {`Incluida en ${inCrew.label}`}
                          </Text>
                        ) : null}
                      </View>
                      <Button
                        label={isSelected ? 'Quitar' : inCrew ? 'En cuadrilla' : 'Añadir'}
                        variant="secondary"
                        accessibilityLabel={
                          !isSelected && inCrew
                            ? `${member.name} ya está en ${inCrew.label}`
                            : `${isSelected ? 'Quitar' : 'Añadir'} ${member.name}`
                        }
                        disabled={Boolean(inCrew) || !!busy}
                        onPress={() =>
                          isSelected ? removeAssignment(`member_${member.id}`) : addMember(member)
                        }
                        testID={`daily-member-toggle-${member.id}`}
                      />
                    </View>
                  );
                })}
              </Card>
            </View>
          ) : null}
        </>
      )}

      {error ? (
        <Notice tone="danger" plain testID="daily-override-error">
          {error}
        </Notice>
      ) : null}

      <View style={styles.actions}>
        <Button
          label="Guardar cambios"
          fullWidth
          disabled={!hasWeekData || !!busy}
          loading={busy === 'save'}
          onPress={() => void handleSave()}
          testID="daily-override-save"
        />
        {hasWeekData && existingOverride ? (
          <Button
            label="Restablecer predeterminados"
            variant="secondary"
            fullWidth
            disabled={!!busy}
            loading={busy === 'reset'}
            onPress={() => void handleReset()}
            testID="daily-override-reset"
          />
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing[4], gap: spacing[4], paddingBottom: spacing[12] },
  fallback: { flex: 1, backgroundColor: colors.canvas, padding: spacing[4], gap: spacing[4] },
  header: { gap: spacing[1] },
  loadingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    paddingVertical: spacing[8],
  },
  section: { gap: spacing[2] },
  currentCard: { gap: spacing[2] },
  currentList: { gap: spacing[2] },
  currentRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  removeButton: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors['surface-muted'],
    alignItems: 'center',
    justifyContent: 'center',
  },
  listCard: { paddingVertical: 0 },
  optionBlock: { paddingVertical: spacing[3], gap: spacing[2] },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  subMembers: {
    marginLeft: spacing[5],
    paddingLeft: spacing[3],
    borderLeftWidth: 1,
    borderLeftColor: colors.line,
    gap: spacing[2],
  },
  disabledRow: { opacity: 0.55 },
  flex: { flex: 1, gap: 2 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  warningText: { color: colors['warning-ink'] },
  actions: { gap: spacing[2.5], marginTop: spacing[1] },
});
