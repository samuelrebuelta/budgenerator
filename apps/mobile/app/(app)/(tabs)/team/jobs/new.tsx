import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { generateId, isDateKey, todayKey } from '@bg/domain';
import { buildTeamJobAssignment, validateTeamJobDraft } from '@bg/domain/workforce/teamJobs';
import type { TeamJob, TeamJobDraft, WorkCrew, WorkforceMember } from '@bg/domain/workforce/types';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { allowSavedMutation } from '../../../../../src/features/budgets/offline';
import { haptic } from '../../../../../src/features/projects/mutations';
import { crewColor } from '../../../../../src/features/projects/team';
import { teamErrorMessage } from '../../../../../src/features/team/copy';
import { useTeamViewStore } from '../../../../../src/features/team/scheduleState';
import { useProjectStore, useWorkforceStore } from '../../../../../src/state/stores';
import {
  Button,
  Card,
  Checkbox,
  DateField,
  Icon,
  Notice,
  Text,
  TextField,
} from '../../../../../src/ui';

/**
 * «Nuevo trabajo» (web `NewTeamJobPage` / `NewTeamJobForm`): one-off job with optional linked
 * project and anti-overlap resource selection. Anchors the weekly schedule to the job's date on save.
 */
export default function NewTeamJobScreen() {
  const router = useRouter();
  const { date: paramDate = '' } = useLocalSearchParams<{ date?: string }>();
  const members = useWorkforceStore((state) => state.members);
  const crews = useWorkforceStore((state) => state.crews);
  const projects = useProjectStore((state) => state.projects);

  const [date, setDate] = useState(() => (isDateKey(paramDate) ? paramDate : todayKey()));
  const [title, setTitle] = useState('');
  const [titleEdited, setTitleEdited] = useState(false);
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [selectedCrewIds, setSelectedCrewIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const savingRef = useRef(false);
  const assignmentDate = useMemo(() => new Date().toISOString(), []);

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
        .filter((crew) => crew.status === 'active')
        .sort((a, b) => a.label.localeCompare(b.label, 'es')),
    [crews],
  );
  const activeMembersById = useMemo(
    () => new Map(activeMembers.map((member) => [member.id, member])),
    [activeMembers],
  );
  const crewMembersById = useMemo(
    () =>
      new Map(
        activeCrews.map((crew) => [
          crew.id,
          [...new Set(crew.memberIds)]
            .map((id) => activeMembersById.get(id))
            .filter((member): member is WorkforceMember => Boolean(member)),
        ]),
      ),
    [activeCrews, activeMembersById],
  );
  const selectedCrews = useMemo(
    () => activeCrews.filter((crew) => selectedCrewIds.includes(crew.id)),
    [activeCrews, selectedCrewIds],
  );
  const invalidSelectedCrews = useMemo(
    () => selectedCrews.filter((crew) => (crewMembersById.get(crew.id)?.length ?? 0) === 0),
    [selectedCrews, crewMembersById],
  );
  const validSelectedCrews = useMemo(
    () => selectedCrews.filter((crew) => (crewMembersById.get(crew.id)?.length ?? 0) > 0),
    [selectedCrews, crewMembersById],
  );
  const selectedCrewMemberIds = useMemo(
    () =>
      new Set(
        validSelectedCrews.flatMap((crew) =>
          (crewMembersById.get(crew.id) ?? []).map((member) => member.id),
        ),
      ),
    [validSelectedCrews, crewMembersById],
  );
  const projectOptions = useMemo(
    () => [...projects].sort((a, b) => a.title.localeCompare(b.title, 'es')),
    [projects],
  );
  const selectedProject = projects.find((project) => project.id === projectId);

  const assignments = useMemo(() => {
    const crewAssignments = validSelectedCrews.map((crew) =>
      buildTeamJobAssignment(
        { type: 'crew', resource: crew, members: crewMembersById.get(crew.id) ?? [] },
        assignmentDate,
      ),
    );
    const memberAssignments = selectedMemberIds
      .filter((id) => !selectedCrewMemberIds.has(id))
      .flatMap((id) => {
        const member = activeMembersById.get(id);
        return member
          ? [buildTeamJobAssignment({ type: 'member', resource: member }, assignmentDate)]
          : [];
      });
    return [...memberAssignments, ...crewAssignments];
  }, [
    activeMembersById,
    assignmentDate,
    crewMembersById,
    selectedCrewMemberIds,
    validSelectedCrews,
    selectedMemberIds,
  ]);

  const chooseProject = (nextProjectId: string) => {
    setProjectId(nextProjectId);
    setProjectPickerOpen(false);
    if (!titleEdited) {
      setTitle(projects.find((project) => project.id === nextProjectId)?.title ?? '');
    }
  };

  const toggleMember = (member: WorkforceMember, checked: boolean) => {
    if (selectedCrewMemberIds.has(member.id)) return;
    setSelectedMemberIds((current) =>
      checked ? [...new Set([...current, member.id])] : current.filter((id) => id !== member.id),
    );
  };

  const toggleCrew = (crew: WorkCrew, checked: boolean) => {
    const crewMembers = crewMembersById.get(crew.id) ?? [];
    if (checked) {
      const overlaps = crewMembers.some(
        (member) => selectedCrewMemberIds.has(member.id) || selectedMemberIds.includes(member.id),
      );
      if (overlaps || crewMembers.length === 0) return;
      setSelectedCrewIds((current) => [...new Set([...current, crew.id])]);
    } else {
      setSelectedCrewIds((current) => current.filter((id) => id !== crew.id));
    }
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    setError('');
    if (invalidSelectedCrews.length > 0) {
      setError('Quita las cuadrillas sin integrantes activos antes de guardar.');
      haptic('warning');
      return;
    }
    if (!allowSavedMutation()) {
      haptic('warning');
      return;
    }

    const input: TeamJobDraft = {
      title,
      description,
      date,
      assignments,
      ...(selectedProject
        ? { projectId: selectedProject.id, projectTitle: selectedProject.title }
        : {}),
    };

    let draft: TeamJobDraft;
    try {
      draft = validateTeamJobDraft(input);
    } catch (validationError) {
      setError(
        teamErrorMessage(validationError, 'Revisa los datos del trabajo e inténtalo de nuevo.'),
      );
      haptic('warning');
      return;
    }

    const now = new Date().toISOString();
    const job: TeamJob = { ...draft, id: generateId(), createdAt: now, updatedAt: now };
    savingRef.current = true;
    setSaving(true);
    try {
      await useWorkforceStore.getState().createTeamJob(job);
      useTeamViewStore.getState().anchorToDate(draft.date);
      haptic('success');
      router.back();
    } catch (saveError) {
      setError(
        teamErrorMessage(saveError, 'No se ha podido guardar el trabajo. Vuelve a intentarlo.'),
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <KeyboardAwareScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      bottomOffset={24}
      testID="new-team-job-screen"
    >
      <Text tone="muted">Programa una visita puntual sin cambiar el avance de la obra.</Text>

      <Card style={styles.card}>
        <Text variant="body" weight="semibold" tone="strong">
          Datos del trabajo
        </Text>

        <View style={styles.fieldGroup}>
          <Text variant="label" weight="medium" tone="strong">
            Fecha
          </Text>
          <DateField
            value={date}
            label="Fecha del trabajo"
            onChange={(next) => {
              if (next) setDate(next);
            }}
            disabled={saving}
            testID="new-job-date"
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text variant="label" weight="medium" tone="strong">
            Proyecto (opcional)
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Seleccionar proyecto opcional"
            accessibilityState={{ expanded: projectPickerOpen }}
            disabled={saving}
            onPress={() => setProjectPickerOpen((open) => !open)}
            style={styles.selector}
            testID="new-job-project-selector"
          >
            <Text
              variant="body"
              tone={selectedProject ? 'default' : 'muted'}
              numberOfLines={1}
              style={styles.flex}
            >
              {selectedProject
                ? `${selectedProject.title}${selectedProject.status === 'completed' ? ' · Finalizado' : ''}`
                : 'Sin proyecto'}
            </Text>
            <Icon
              name={projectPickerOpen ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={colors['ink-muted']}
            />
          </Pressable>
          {selectedProject ? (
            <Text variant="caption" tone="muted">
              El trabajo queda enlazado a la obra sin reabrirla ni modificar su avance.
            </Text>
          ) : null}

          {projectPickerOpen ? (
            <View style={styles.pickerList} testID="new-job-project-list">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sin proyecto"
                onPress={() => chooseProject('')}
                style={[styles.pickerOption, !projectId && styles.pickerOptionSelected]}
                testID="new-job-project-none"
              >
                <Text variant="label" weight={!projectId ? 'semibold' : 'regular'}>
                  Sin proyecto
                </Text>
                {!projectId ? <Icon name="check" size={16} color={colors.primary} /> : null}
              </Pressable>
              {projectOptions.map((project) => {
                const isSelected = project.id === projectId;
                return (
                  <Pressable
                    key={project.id}
                    accessibilityRole="button"
                    accessibilityLabel={project.title}
                    onPress={() => chooseProject(project.id)}
                    style={[
                      styles.pickerOption,
                      styles.pickerDivider,
                      isSelected && styles.pickerOptionSelected,
                    ]}
                    testID={`new-job-project-option-${project.id}`}
                  >
                    <Text
                      variant="label"
                      weight={isSelected ? 'semibold' : 'regular'}
                      style={styles.flex}
                      numberOfLines={1}
                    >
                      {`${project.title}${project.status === 'completed' ? ' · Finalizado' : ''}`}
                    </Text>
                    {isSelected ? <Icon name="check" size={16} color={colors.primary} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>

        <TextField
          label="Título del trabajo"
          value={title}
          onChangeText={(value) => {
            setTitleEdited(true);
            setTitle(value);
          }}
          maxLength={120}
          placeholder={
            selectedProject ? 'Por ejemplo, Repaso final' : 'Por ejemplo, Remate de cocina'
          }
          editable={!saving}
          returnKeyType="next"
          testID="new-job-title"
        />

        <TextField
          label="Descripción (opcional)"
          value={description}
          onChangeText={setDescription}
          maxLength={2_000}
          placeholder="Describe qué hay que revisar o rematar."
          multiline
          numberOfLines={4}
          editable={!saving}
          testID="new-job-description"
        />
      </Card>

      <Card style={styles.card}>
        <View style={styles.sectionHeader}>
          <Text variant="body" weight="semibold" tone="strong">
            Equipo asignado
          </Text>
          <Text variant="caption" tone="muted">
            Elige una o más personas o cuadrillas activas.
          </Text>
        </View>

        {activeMembers.length === 0 && activeCrews.length === 0 ? (
          <View style={styles.emptyTeam}>
            <Text variant="label" tone="muted" weight="regular">
              No hay personas ni cuadrillas activas.
            </Text>
            <Button
              label="Gestionar equipo"
              variant="secondary"
              onPress={() => router.push('/team/manage')}
              testID="new-job-manage-link"
            />
          </View>
        ) : (
          <View style={styles.teamSections}>
            {activeMembers.length > 0 ? (
              <View style={styles.resourceGroup}>
                <Text variant="label" weight="semibold" tone="strong">
                  Personas
                </Text>
                {activeMembers.map((member) => {
                  const includedInCrew = selectedCrewMemberIds.has(member.id);
                  const checked = includedInCrew || selectedMemberIds.includes(member.id);
                  return (
                    <View
                      key={member.id}
                      style={[styles.checkRow, includedInCrew && styles.disabledRow]}
                      testID={`new-job-member-${member.id}`}
                    >
                      <Checkbox
                        checked={checked}
                        accessibilityLabel={
                          includedInCrew
                            ? `${member.name} (en cuadrilla)`
                            : `Asignar a ${member.name}`
                        }
                        onChange={(next) => {
                          if (!includedInCrew && !saving) toggleMember(member, next);
                        }}
                      >
                        <View style={styles.checkLabelRow}>
                          <Text variant="label" weight="medium" style={styles.flex}>
                            {member.name}
                          </Text>
                          {includedInCrew ? (
                            <Text variant="caption" tone="muted">
                              En cuadrilla
                            </Text>
                          ) : null}
                        </View>
                      </Checkbox>
                    </View>
                  );
                })}
              </View>
            ) : null}

            {activeCrews.length > 0 ? (
              <View style={[styles.resourceGroup, activeMembers.length > 0 && styles.groupDivider]}>
                <Text variant="label" weight="semibold" tone="strong">
                  Cuadrillas
                </Text>
                {activeCrews.map((crew) => {
                  const selected = selectedCrewIds.includes(crew.id);
                  const crewMembers = crewMembersById.get(crew.id) ?? [];
                  const invalidSelection = selected && crewMembers.length === 0;
                  const overlaps =
                    !selected &&
                    crewMembers.some(
                      (member) =>
                        selectedCrewMemberIds.has(member.id) ||
                        selectedMemberIds.includes(member.id),
                    );
                  const disabled = overlaps || (!selected && crewMembers.length === 0);
                  const palette = crewColor(crew.color);
                  return (
                    <View
                      key={crew.id}
                      style={[styles.checkRow, disabled && styles.disabledRow]}
                      testID={`new-job-crew-${crew.id}`}
                    >
                      <Checkbox
                        checked={selected}
                        disabled={disabled || saving}
                        accessibilityLabel={
                          invalidSelection
                            ? `Quitar cuadrilla ${crew.label} sin integrantes activos`
                            : overlaps
                              ? `Cuadrilla ${crew.label} (recurso repetido)`
                              : `Asignar cuadrilla ${crew.label}`
                        }
                        onChange={(next) => {
                          if (!disabled && !saving) toggleCrew(crew, next);
                        }}
                      >
                        <View style={styles.crewOptionBody}>
                          <View style={[styles.crewBadge, { backgroundColor: palette.fill }]}>
                            <View style={[styles.dot, { backgroundColor: palette.dot }]} />
                            <Text
                              variant="caption"
                              weight="semibold"
                              style={{ color: palette.ink }}
                            >
                              {crew.label}
                            </Text>
                          </View>
                          {invalidSelection ? (
                            <Text
                              variant="caption"
                              style={styles.warningText}
                              testID={`new-job-crew-invalid-${crew.id}`}
                            >
                              Sin integrantes activos — quítala para guardar
                            </Text>
                          ) : (
                            <Text variant="caption" tone="muted">
                              {crewMembers.map((member) => member.name).join(', ') ||
                                'Sin integrantes activos'}
                            </Text>
                          )}
                          {overlaps ? (
                            <Text variant="caption" style={styles.warningText}>
                              Recurso repetido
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
        )}
      </Card>

      {error ? (
        <Notice tone="danger" plain testID="new-job-error">
          {error}
        </Notice>
      ) : null}

      <Button
        label="Guardar trabajo"
        fullWidth
        disabled={saving || invalidSelectedCrews.length > 0}
        loading={saving}
        onPress={() => void handleSave()}
        testID="new-job-save"
      />
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing[4], gap: spacing[4], paddingBottom: spacing[12] },
  card: { gap: spacing[3] },
  fieldGroup: { gap: spacing[1.5] },
  selector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 44,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: 1,
    borderColor: colors['line-strong'],
    backgroundColor: colors.canvas,
  },
  pickerList: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.control,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  pickerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
    minHeight: 44,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  pickerOptionSelected: { backgroundColor: colors.tint },
  pickerDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  sectionHeader: { gap: 2 },
  emptyTeam: { gap: spacing[3], paddingVertical: spacing[2] },
  teamSections: { gap: spacing[3] },
  resourceGroup: { gap: spacing[2] },
  groupDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing[3],
  },
  checkRow: { paddingVertical: spacing[1] },
  disabledRow: { opacity: 0.55 },
  checkLabelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingTop: 2 },
  crewOptionBody: { gap: 4 },
  crewBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing[1.5],
    paddingHorizontal: spacing[2.5],
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  warningText: { color: colors['warning-ink'] },
  flex: { flex: 1 },
});
