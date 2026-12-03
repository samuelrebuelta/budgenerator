import { StyleSheet, View } from 'react-native';
import type { DateKey } from '@bg/domain';
import type { TeamJob } from '@bg/domain/workforce/types';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { TEAM_COPY } from '../copy';
import type { DayScheduleRow } from '../schedule';
import type { ProjectAssignmentStatus } from '../useTeamSchedule';
import { ProjectDayCard, TeamJobDayCard } from './DayCards';
import { Text } from '../../../ui';

export interface DayCardsSectionProps {
  dateKey: DateKey;
  rows: DayScheduleRow[];
  jobs: TeamJob[];
  filtered: boolean;
  canShowEmptyDay: boolean;
  assignmentStatus: ProjectAssignmentStatus;
  onOpenProject: (projectId: string) => void;
  onEditProjectTeam: (projectId: string) => void;
}

export function DayCardsSection({
  rows,
  jobs,
  filtered,
  canShowEmptyDay,
  assignmentStatus,
  onOpenProject,
  onEditProjectTeam,
}: DayCardsSectionProps) {
  if (rows.length === 0 && jobs.length === 0) {
    if (!canShowEmptyDay) return null;
    return (
      <View style={styles.emptyCard} testID="team-day-empty">
        <Text variant="label" tone="muted" weight="regular" style={styles.emptyText}>
          {filtered ? TEAM_COPY.emptyFilteredDay : TEAM_COPY.emptyDay}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.list}>
      {rows.map(({ project, assignments, override }) => (
        <ProjectDayCard
          key={project.id}
          project={project}
          assignments={assignments}
          assignmentStatus={assignmentStatus}
          hasOverride={Boolean(override)}
          onOpenProject={() => onOpenProject(project.id)}
          onEditTeam={() => onEditProjectTeam(project.id)}
        />
      ))}
      {jobs.map((job) => (
        <TeamJobDayCard
          key={job.id}
          job={job}
          onOpenProject={job.projectId ? () => onOpenProject(job.projectId!) : undefined}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing[3] },
  emptyCard: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors['line-strong'],
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    padding: spacing[6],
    alignItems: 'center',
  },
  emptyText: { textAlign: 'center' },
});
