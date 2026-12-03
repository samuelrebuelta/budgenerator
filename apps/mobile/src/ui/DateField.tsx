import { useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { NavigationContext, NavigationRouteContext } from 'expo-router/react-navigation';
import { dateFromKey, isDateKey, toDateKey } from '@bg/domain';
import { colors, spacing } from '@bg/ui-tokens';
import { formatCompactDate, formatLongDate } from './dateFormat';
import { Icon } from './Icon';
import { isIOS, touchTarget } from './platform';
import { Text } from './Text';
import { systemColors } from './theme';

const CHIP_HEIGHT = 36;
const COMPACT_HEIGHT = 28;
const CLEAR_SIZE = 32;
const chipHitSlop = {
  top: Math.ceil((touchTarget - CHIP_HEIGHT) / 2),
  bottom: Math.ceil((touchTarget - CHIP_HEIGHT) / 2),
  left: 0,
  right: 0,
};
const compactHitSlop = {
  top: Math.ceil((touchTarget - COMPACT_HEIGHT) / 2),
  bottom: Math.ceil((touchTarget - COMPACT_HEIGHT) / 2),
  left: 0,
  right: 0,
};
const clearHitSlop = Math.ceil((touchTarget - CLEAR_SIZE) / 2);

export interface DateFieldProps {
  /** `YYYY-MM-DD` or empty/undefined (no date yet). */
  value?: string;
  /** Accessible name of the control (e.g. «Fecha estimada de fin del proyecto»). */
  label: string;
  onChange: (dateKey: string) => void;
  /** Latest selectable day (`YYYY-MM-DD`), e.g. today for completion dates. */
  maximumDate?: string;
  disabled?: boolean;
  loading?: boolean;
  /** Chip («14 nov») instead of the full date, for compact item rows. */
  compact?: boolean;
  /** Shows an accessible «Quitar fecha» button when a date is set and the field is enabled. */
  clearable?: boolean;
  /** Changing the caller's action context invalidates an already open Android dialog. */
  dialogScope?: string;
  testID?: string;
}

/**
 * Native date picker (`@react-native-community/datetimepicker`, registro BG-014 paso 9):
 * - iOS with a date: the system compact date button, which opens the calendar in a popover.
 * - iOS without a date: a «Sin fecha» button that expands the inline calendar below it (the
 *   Calendar and Reminders pattern), so no fake date is shown before choosing one.
 * - Android: a Material 3 chip that opens the M3 date picker dialog.
 */
export function DateField({
  value,
  label,
  onChange,
  maximumDate,
  disabled = false,
  loading = false,
  compact = false,
  clearable = false,
  dialogScope,
  testID,
}: DateFieldProps) {
  const [expanded, setExpanded] = useState(false);
  const navigation = useContext(NavigationContext);
  const route = useContext(NavigationRouteContext);
  const androidDialog = useRef<symbol | null>(null);
  const validValue = isDateKey(value) ? value : undefined;
  const current = dateFromKey(validValue ?? toDateKey(new Date()));
  const max = isDateKey(maximumDate) ? dateFromKey(maximumDate) : undefined;
  const inactive = disabled || loading;
  const latest = useRef({ inactive, validValue, onChange });
  useLayoutEffect(() => {
    latest.current = { inactive, validValue, onChange };
  });

  const dismissAndroidDialog = useCallback(() => {
    if (!androidDialog.current) return;
    // Dismiss can itself deliver a native callback. Invalidate this opening first.
    androidDialog.current = null;
    void DateTimePickerAndroid.dismiss('date', 'material').catch(() => undefined);
  }, []);

  useLayoutEffect(() => {
    if (isIOS) return;
    const unsubscribe = navigation?.addListener('blur', dismissAndroidDialog);
    return () => {
      unsubscribe?.();
      dismissAndroidDialog();
    };
  }, [
    dismissAndroidDialog,
    navigation,
    route?.key,
    route?.params,
    disabled,
    loading,
    value,
    maximumDate,
    label,
    testID,
    dialogScope,
  ]);

  if (inactive && expanded) setExpanded(false);
  const isOpen = expanded && !inactive;

  const select = (date: Date | undefined) => {
    setExpanded(false);
    if (inactive || !date) return;
    const key = toDateKey(date);
    if (key !== validValue) onChange(key);
  };

  const clear = () => {
    setExpanded(false);
    if (inactive || !validValue) return;
    onChange('');
  };

  const showClear = clearable && !disabled && Boolean(validValue);
  const clearButton = showClear ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Quitar fecha"
      accessibilityState={{ disabled: inactive }}
      disabled={inactive}
      onPress={clear}
      hitSlop={clearHitSlop}
      android_ripple={{ color: systemColors.ripple, borderless: true }}
      style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}
      testID={testID ? `${testID}-clear` : undefined}
    >
      <Icon name="x" size={compact ? 14 : 16} color={colors['ink-muted']} />
    </Pressable>
  ) : null;

  const spoken = validValue ? formatLongDate(validValue) : 'sin fecha';
  const pickerProps = {
    value: current,
    mode: 'date' as const,
    locale: 'es-ES',
    accentColor: colors.primary,
    themeVariant: 'light' as const,
    maximumDate: max,
    accessibilityLabel: label,
    onValueChange: (_event: unknown, date: Date) => select(date),
    testID: testID ? `${testID}-picker` : undefined,
  };

  if (isIOS && validValue)
    return (
      <View style={styles.inline} testID={testID}>
        <DateTimePicker {...pickerProps} display="compact" disabled={inactive} />
        {clearButton}
        {loading ? <ActivityIndicator color={colors.primary} /> : null}
      </View>
    );

  const press = () => {
    if (inactive) return;
    if (isIOS) {
      setExpanded((open) => !open);
      return;
    }

    if (androidDialog.current || navigation?.isFocused() === false) return;
    const currentRoute = () => navigation?.getState().routes.find(({ key }) => key === route?.key);
    const routeAtOpen = currentRoute();
    const dialog = Symbol();
    androidDialog.current = dialog;
    const finish = () => {
      if (androidDialog.current !== dialog) return false;
      androidDialog.current = null;
      return true;
    };

    DateTimePickerAndroid.open({
      value: current,
      mode: 'date',
      design: 'material',
      maximumDate: max,
      onDismiss: finish,
      onError: finish,
      onValueChange: (_event, date) => {
        if (!finish() || navigation?.isFocused() === false) return;
        const activeRoute = currentRoute();
        if (route && (!activeRoute || activeRoute.params !== routeAtOpen?.params)) return;
        const field = latest.current;
        const key = toDateKey(date);
        if (!field.inactive && key !== field.validValue) field.onChange(key);
      },
    });
  };

  return (
    <View style={styles.box}>
      <View style={styles.inline}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${spoken}`}
          accessibilityState={{ disabled: inactive, busy: loading, expanded: isIOS && isOpen }}
          disabled={inactive}
          onPress={press}
          hitSlop={compact ? compactHitSlop : chipHitSlop}
          android_ripple={{ color: systemColors.ripple }}
          style={({ pressed }) => [
            styles.chip,
            compact && styles.compact,
            pressed && styles.pressed,
            inactive && styles.disabled,
          ]}
          testID={testID}
        >
          {loading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Icon name="calendar" size={compact ? 13 : 16} color={colors.primary} />
          )}
          <Text variant={compact ? 'caption' : 'label'} weight="medium" style={styles.text}>
            {validValue
              ? compact
                ? formatCompactDate(validValue)
                : formatLongDate(validValue)
              : 'Sin fecha'}
          </Text>
        </Pressable>
        {clearButton}
      </View>
      {isIOS && isOpen ? (
        <DateTimePicker {...pickerProps} display="inline" style={styles.calendar} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing[2] },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing[1.5],
    minHeight: CHIP_HEIGHT,
    paddingHorizontal: spacing[3],
    borderRadius: isIOS ? 10 : 8,
    borderWidth: 1,
    borderColor: colors['brand-200'],
    backgroundColor: colors.surface,
  },
  compact: { minHeight: COMPACT_HEIGHT, paddingHorizontal: spacing[2], borderRadius: 999 },
  clearButton: {
    width: CLEAR_SIZE,
    height: CLEAR_SIZE,
    borderRadius: CLEAR_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: colors['surface-muted'] },
  disabled: { opacity: 0.6 },
  text: { color: colors.primary },
  // UIKit does not report the inline calendar's height to Yoga: without it the calendar overlaps
  // the content below and its month arrows fall outside the hit area.
  calendar: { height: 340, alignSelf: 'stretch' },
});
