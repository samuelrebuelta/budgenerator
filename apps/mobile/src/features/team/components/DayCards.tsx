import { Pressable, StyleSheet, View } from 'react-native';
import type { Project, ProjectAssignment } from '@bg/domain/project/types';
import type { TeamJob } from '@bg/domain/workforce/types';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { TEAM_COPY } from '../copy';
import type { ProjectAssignmentStatus } from '../useTeamSchedule';
import { AssignmentChip } from './AssignmentChip';
import { Card, Icon, isIOS, systemColors, Text, touchTarget } from '../../../ui';

export interface ProjectDayCardProps {
  project: Project;
  assignments: ProjectAssignment[];
  assignmentStatus: ProjectAssignmentStatus;
  hasOverride: boolean;
  onOpenProject: () => void;
  onEditTeam: () => void;
}

/** Project card in the selected day's schedule. */
export function ProjectDayCard({
  project,
  assignments,
  assignmentStatus,
  hasOverride,
  onOpenProject,
  onEditTeam,
}: ProjectDayCardProps) {
  const editable = project.status !== 'completed';

  return (
    <Card style={styles.card} testID={`day-project-${project.id}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Abrir proyecto ${project.title}`}
        onPress={onOpenProject}
        android_ripple={{ color: systemColors.ripple }}
        style={({ pressed }) => [styles.headerPressable, pressed && isIOS && styles.pressed]}
        testID={`day-project-open-${project.id}`}
      >
        <View style={styles.headerText}>
          <Text variant="body" weight="semibold" tone="strong" numberOfLines={2}>
            {project.title}
          </Text>
          {project.clientName ? (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {project.clientName}
            </Text>
          ) : null}
          <View style={styles.badgesRow}>
            {hasOverride ? (
              <View style={styles.overrideBadge} testID={`day-project-override-${project.id}`}>
                <Text variant="caption" weight="semibold" style={styles.overrideBadgeText}>
                  Modificado hoy
                </Text>
              </View>
            ) : null}
            {!project.estimatedEndDate ? (
              <Text variant="caption" weight="medium" style={styles.warningText}>
                Sin fecha estimada
              </Text>
            ) : null}
          </View>
        </View>
        <Icon name="chevron-right" size={16} color={colors['ink-subtle']} />
      </Pressable>

      {assignmentStatus !== 'confirmed' || assignments.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text variant="caption" tone="muted">
            {assignmentStatus === 'loading'
              ? TEAM_COPY.assignmentsLoading
              : assignmentStatus === 'unavailable'
                ? TEAM_COPY.assignmentsUnavailable
                : TEAM_COPY.emptyAssignments}
          </Text>
        </View>
      ) : (
        <View style={styles.chipsWrap}>
          {assignments.map((assignment) => (
            <AssignmentChip key={assignment.id} assignment={assignment} />
          ))}
        </View>
      )}

      {editable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${TEAM_COPY.editDayTeam}: ${project.title}`}
          onPress={onEditTeam}
          android_ripple={{ color: systemColors.ripple }}
          style={({ pressed }) => [styles.actionRow, pressed && isIOS && styles.pressed]}
          testID={`day-project-edit-${project.id}`}
        >
          <Icon name="users" size={15} color={colors.primary} />
          <Text variant="label" weight="semibold" style={styles.actionText}>
            {TEAM_COPY.editDayTeam}
          </Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

export interface TeamJobDayCardProps {
  job: TeamJob;
  onOpenProject?: () => void;
}

/** One-off job (`TeamJob`) card in the selected day's schedule. */
export function TeamJobDayCard({ job, onOpenProject }: TeamJobDayCardProps) {
  return (
    <Card style={styles.card} testID={`day-job-${job.id}`}>
      <View style={styles.jobHeader}>
        <View style={styles.headerText}>
          <View style={styles.jobTagRow}>
            <Icon name="tool" size={12} color={colors['ink-muted']} />
            <Text variant="caption" weight="semibold" tone="muted">
              Trabajo puntual
            </Text>
          </View>
          <Text variant="body" weight="semibold" tone="strong" numberOfLines={2}>
            {job.title}
          </Text>
          {job.projectTitle ? (
            job.projectId && onOpenProject ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Ir al proyecto ${job.projectTitle}`}
                onPress={onOpenProject}
                hitSlop={6}
                style={styles.projectLink}
                testID={`day-job-project-${job.id}`}
              >
                <Icon name="briefcase" size={13} color={colors.primary} />
                <Text variant="caption" weight="semibold" style={styles.actionText}>
                  {job.projectTitle}
                </Text>
              </Pressable>
            ) : (
              <Text variant="caption" tone="muted">
                {job.projectTitle}
              </Text>
            )
          ) : null}
        </View>
      </View>

      {job.description ? (
        <Text variant="label" tone="muted" weight="regular" numberOfLines={4}>
          {job.description}
        </Text>
      ) : null}

      <View style={styles.chipsWrap}>
        {job.assignments.map((assignment) => (
          <AssignmentChip key={assignment.id} assignment={assignment} />
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[3] },
  headerPressable: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
    borderRadius: radii.control,
  },
  jobHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  headerText: { flex: 1, gap: spacing[0.5] },
  jobTagRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[1],
  },
  overrideBadge: {
    backgroundColor: colors['info-surface'],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors['info-line'],
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    borderRadius: radii.pill,
  },
  overrideBadgeText: { color: colors['info-ink'] },
  warningText: { color: colors['warning-ink'] },
  emptyBox: {
    backgroundColor: colors['surface-muted'],
    borderRadius: radii.control,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1.5] },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1.5],
    minHeight: touchTarget,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing[2.5],
    marginBottom: -spacing[1],
  },
  actionText: { color: colors.primary },
  projectLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    alignSelf: 'flex-start',
    marginTop: spacing[0.5],
  },
  pressed: { opacity: 0.75 },
});
