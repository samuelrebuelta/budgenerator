import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { DailyAssignmentResourceFilter } from '@bg/domain/project/dailyAssignments';
import type { WorkCrew, WorkforceMember } from '@bg/domain/workforce/types';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { crewColor } from '../../projects/team';
import { isResourceSelected, toggleResource } from '../schedule';
import { Card, Icon, systemColors, Text, touchTarget } from '../../../ui';

export interface ResourceFilterBarProps {
  members: WorkforceMember[];
  crews: WorkCrew[];
  selected: DailyAssignmentResourceFilter[];
  onChange: (next: DailyAssignmentResourceFilter[]) => void;
}

/**
 * Filter bar for people and crews: compact «Filtrar» trigger with active count and an inline
 * expandable panel of selectable chips + «Limpiar filtro».
 */
export function ResourceFilterBar({ members, crews, selected, onChange }: ResourceFilterBarProps) {
  const [open, setOpen] = useState(false);
  const activeCount = selected.length;
  const hasResources = members.length > 0 || crews.length > 0;

  if (!hasResources) return null;

  return (
    <View style={styles.container}>
      <View style={styles.triggerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            activeCount > 0 ? `Filtrar equipo, ${activeCount} activos` : 'Filtrar equipo'
          }
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((current) => !current)}
          android_ripple={{ color: systemColors.ripple }}
          style={({ pressed }) => [
            styles.trigger,
            activeCount > 0 && styles.triggerActive,
            pressed && styles.pressed,
          ]}
          testID="team-filter-toggle"
        >
          <Icon
            name="filter"
            size={15}
            color={activeCount > 0 ? colors['on-primary'] : colors.primary}
          />
          <Text
            variant="label"
            weight="semibold"
            style={activeCount > 0 ? styles.triggerActiveText : styles.triggerText}
          >
            {activeCount > 0 ? `Filtrar (${activeCount})` : 'Filtrar'}
          </Text>
          <Icon
            name={open ? 'chevron-up' : 'chevron-down'}
            size={15}
            color={activeCount > 0 ? colors['on-primary'] : colors['ink-muted']}
          />
        </Pressable>

        {activeCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Limpiar filtro"
            onPress={() => onChange([])}
            hitSlop={8}
            style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}
            testID="team-filter-clear"
          >
            <Icon name="x" size={14} color={colors.primary} />
            <Text variant="caption" weight="semibold" style={styles.triggerText}>
              Limpiar filtro
            </Text>
          </Pressable>
        ) : null}
      </View>

      {open ? (
        <Card style={styles.panel} testID="team-filter-panel">
          {crews.length > 0 ? (
            <View style={styles.group}>
              <Text variant="caption" weight="semibold" tone="muted">
                Cuadrillas
              </Text>
              <View style={styles.chips}>
                {crews.map((crew) => {
                  const resource: DailyAssignmentResourceFilter = { type: 'crew', id: crew.id };
                  const checked = isResourceSelected(selected, resource);
                  const palette = crewColor(crew.color);
                  return (
                    <Pressable
                      key={crew.id}
                      accessibilityRole="checkbox"
                      accessibilityLabel={`Filtrar por cuadrilla ${crew.label}`}
                      accessibilityState={{ checked }}
                      onPress={() => onChange(toggleResource(selected, resource))}
                      style={[
                        styles.chip,
                        checked
                          ? { backgroundColor: palette.fill, borderColor: palette.dot }
                          : styles.chipIdle,
                      ]}
                      testID={`team-filter-crew-${crew.id}`}
                    >
                      <View style={[styles.dot, { backgroundColor: palette.dot }]} />
                      <Text
                        variant="caption"
                        weight={checked ? 'semibold' : 'medium'}
                        style={{ color: checked ? palette.ink : colors.ink }}
                      >
                        {crew.label}
                      </Text>
                      {checked ? <Icon name="check" size={13} color={palette.ink} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {members.length > 0 ? (
            <View style={styles.group}>
              <Text variant="caption" weight="semibold" tone="muted">
                Personas
              </Text>
              <View style={styles.chips}>
                {members.map((member) => {
                  const resource: DailyAssignmentResourceFilter = {
                    type: 'member',
                    id: member.id,
                  };
                  const checked = isResourceSelected(selected, resource);
                  return (
                    <Pressable
                      key={member.id}
                      accessibilityRole="checkbox"
                      accessibilityLabel={`Filtrar por ${member.name}`}
                      accessibilityState={{ checked }}
                      onPress={() => onChange(toggleResource(selected, resource))}
                      style={[styles.chip, checked ? styles.chipMemberActive : styles.chipIdle]}
                      testID={`team-filter-member-${member.id}`}
                    >
                      <Text
                        variant="caption"
                        weight={checked ? 'semibold' : 'medium'}
                        style={{ color: checked ? colors.primary : colors.ink }}
                      >
                        {member.name}
                      </Text>
                      {checked ? <Icon name="check" size={13} color={colors.primary} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing[2] },
  triggerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    minHeight: 36,
    paddingHorizontal: spacing[3],
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors['line-strong'],
  },
  triggerActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  triggerText: { color: colors.primary },
  triggerActiveText: { color: colors['on-primary'] },
  clearButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    minHeight: 36,
    paddingHorizontal: spacing[2.5],
    borderRadius: radii.pill,
  },
  panel: { gap: spacing[3] },
  group: { gap: spacing[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1.5],
    minHeight: Math.min(touchTarget, 38),
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1.5],
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  chipIdle: { backgroundColor: colors.canvas, borderColor: colors.line },
  chipMemberActive: { backgroundColor: colors.tint, borderColor: colors.primary },
  dot: { width: 8, height: 8, borderRadius: 4 },
  pressed: { opacity: 0.8 },
});
