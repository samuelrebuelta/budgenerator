import { Pressable, StyleSheet, View } from 'react-native';
import type { DateKey } from '@bg/domain';
import { colors, radii, spacing } from '@bg/ui-tokens';
import {
  formatDayLabel,
  formatLongDay,
  formatShortWeekday,
  formatWeekRange,
  scheduledItemCount,
  type WeekScheduleData,
} from '../schedule';
import { Card, Icon, isIOS, systemColors, Text, touchTarget } from '../../../ui';

export interface WeekStripProps {
  dateKeys: DateKey[];
  week: WeekScheduleData;
  selectedDayIndex: number;
  todayKey: DateKey;
  isCurrentWeek: boolean;
  offline: boolean;
  canGoToToday: boolean;
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  onToday: () => void;
  onSelectDay: (index: number) => void;
}

/**
 * Native week navigation + interactive 7-day strip (Mon–Sun) with today indicator, active day
 * highlight and 1–3 volume dots per day.
 */
export function WeekStrip({
  dateKeys,
  week,
  selectedDayIndex,
  todayKey,
  isCurrentWeek,
  offline,
  canGoToToday,
  onPreviousWeek,
  onNextWeek,
  onToday,
  onSelectDay,
}: WeekStripProps) {
  const { range, year } = formatWeekRange(dateKeys);
  const selectedKey = dateKeys[selectedDayIndex];
  const isTodaySelected = selectedKey === todayKey;

  return (
    <Card style={styles.card}>
      <View style={styles.headerRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Semana anterior"
          accessibilityState={{ disabled: offline }}
          disabled={offline}
          onPress={onPreviousWeek}
          android_ripple={{ color: systemColors.ripple, borderless: true, radius: 22 }}
          style={({ pressed }) => [
            styles.navButton,
            pressed && isIOS && styles.pressed,
            offline && styles.disabled,
          ]}
          testID="team-prev-week"
        >
          <Icon name="chevron-left" size={20} color={colors.primary} />
        </Pressable>

        <View style={styles.rangeBox}>
          <Text variant="body" weight="semibold" tone="strong" testID="team-week-range">
            {`${range} · ${year}`}
          </Text>
          {!isCurrentWeek || !isTodaySelected ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isCurrentWeek ? 'Ir a hoy' : 'Ir a esta semana'}
              accessibilityState={{ disabled: !canGoToToday }}
              disabled={!canGoToToday}
              onPress={onToday}
              hitSlop={8}
              style={({ pressed }) => [
                styles.todayPill,
                pressed && styles.pressed,
                !canGoToToday && styles.disabled,
              ]}
              testID="team-today-button"
            >
              <Text variant="caption" weight="semibold" style={styles.todayText}>
                {isCurrentWeek ? 'Hoy' : 'Esta semana'}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Semana siguiente"
          accessibilityState={{ disabled: offline }}
          disabled={offline}
          onPress={onNextWeek}
          android_ripple={{ color: systemColors.ripple, borderless: true, radius: 22 }}
          style={({ pressed }) => [
            styles.navButton,
            pressed && isIOS && styles.pressed,
            offline && styles.disabled,
          ]}
          testID="team-next-week"
        >
          <Icon name="chevron-right" size={20} color={colors.primary} />
        </Pressable>
      </View>

      <View style={styles.daysRow} accessibilityRole="tablist">
        {dateKeys.map((dateKey, index) => {
          const selected = index === selectedDayIndex;
          const isToday = dateKey === todayKey;
          const count = scheduledItemCount(dateKey, week);
          const dotCount = Math.min(count, 3);
          const dayNumber = formatDayLabel(dateKey, { day: 'numeric' });
          const weekday = formatShortWeekday(dateKey);

          return (
            <Pressable
              key={dateKey}
              accessibilityRole="tab"
              accessibilityLabel={`${formatLongDay(dateKey)}${isToday ? ', hoy' : ''}${count > 0 ? `, ${count} asignados` : ''}`}
              accessibilityState={{ selected }}
              onPress={() => onSelectDay(index)}
              android_ripple={{ color: systemColors.ripple, borderless: false }}
              style={({ pressed }) => [
                styles.dayCell,
                selected && styles.daySelected,
                !selected && isToday && styles.dayToday,
                pressed && !selected && styles.pressed,
              ]}
              testID={`team-day-${dateKey}`}
            >
              <Text
                variant="caption"
                weight="semibold"
                style={[styles.weekday, selected && styles.selectedText]}
              >
                {weekday}
              </Text>
              <Text
                variant="label"
                weight="semibold"
                style={[
                  styles.dayNumber,
                  isToday && !selected && styles.todayNumber,
                  selected && styles.selectedText,
                ]}
              >
                {dayNumber}
              </Text>
              <View
                style={styles.dotsRow}
                accessibilityElementsHidden
                importantForAccessibility="no"
              >
                {Array.from({ length: dotCount }, (_, dotIndex) => (
                  <View
                    key={dotIndex}
                    style={[styles.dot, selected ? styles.dotSelected : styles.dotDefault]}
                  />
                ))}
              </View>
            </Pressable>
          );
        })}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[3], paddingVertical: spacing[3], paddingHorizontal: spacing[2] },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  navButton: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: touchTarget / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rangeBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
  },
  todayPill: {
    paddingHorizontal: spacing[2.5],
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.tint,
  },
  todayText: { color: colors.primary },
  daysRow: { flexDirection: 'row', gap: spacing[0.5] },
  dayCell: {
    flex: 1,
    minHeight: Math.max(touchTarget, 60),
    borderRadius: radii.control,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[1.5],
    gap: 2,
  },
  daySelected: { backgroundColor: colors.primary },
  dayToday: { backgroundColor: colors.tint },
  weekday: { textTransform: 'uppercase', fontSize: 10, color: colors['ink-subtle'] },
  dayNumber: { color: colors['ink-strong'] },
  todayNumber: { color: colors.primary },
  selectedText: { color: colors['on-primary'] },
  dotsRow: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 6, marginTop: 1 },
  dot: { width: 4.5, height: 4.5, borderRadius: 2.25 },
  dotDefault: { backgroundColor: colors.primary },
  dotSelected: { backgroundColor: colors['on-primary'] },
  pressed: { backgroundColor: colors['surface-muted'] },
  disabled: { opacity: 0.4 },
});
