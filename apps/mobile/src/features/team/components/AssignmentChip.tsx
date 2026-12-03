import { StyleSheet, View } from 'react-native';
import type { ProjectAssignment } from '@bg/domain/project/types';
import type { TeamJobAssignment } from '@bg/domain/workforce/types';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { crewColor } from '../../projects/team';
import { Text } from '../../../ui';

export interface AssignmentChipProps {
  assignment: ProjectAssignment | TeamJobAssignment;
  showCrewMembers?: boolean;
}

/**
 * Resource chip for a person or crew (parity with web `DayCards.tsx` `AssignmentChip`), using
 * the `crew-*` palette tokens from `@bg/ui-tokens`.
 */
export function AssignmentChip({ assignment, showCrewMembers = true }: AssignmentChipProps) {
  if (assignment.resourceType === 'crew') {
    const palette = crewColor(assignment.color);
    return (
      <View style={[styles.chip, { backgroundColor: palette.fill }]}>
        <View style={styles.crewHeader}>
          <View
            style={[styles.dot, { backgroundColor: palette.dot }]}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
          <Text variant="caption" weight="semibold" style={{ color: palette.ink }}>
            {assignment.label}
          </Text>
        </View>
        {showCrewMembers && assignment.members.length > 0 ? (
          <Text variant="caption" style={[styles.crewMembers, { color: palette.ink }]}>
            {assignment.members.map((member) => member.name).join(', ')}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View style={[styles.chip, styles.memberChip]}>
      <Text variant="caption" weight="medium" style={styles.memberText}>
        {assignment.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderRadius: radii.control,
    borderCurve: 'continuous',
    paddingHorizontal: spacing[2.5],
    paddingVertical: spacing[1.5],
    gap: 2,
  },
  crewHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing[1.5] },
  dot: { width: 8, height: 8, borderRadius: 4 },
  crewMembers: { opacity: 0.85 },
  memberChip: { backgroundColor: colors.tint },
  memberText: { color: colors['ink-soft'] },
});
