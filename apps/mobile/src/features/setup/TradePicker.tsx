import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { colors, radii, spacing } from '@bg/ui-tokens';
import { Icon, isAndroid, isIOS, shapes, systemColors, Text, touchTarget } from '../../ui';
import { tradeImage } from './tradeImages';

export interface TradeOption {
  id: string;
  label: string;
  description?: string;
}

export interface TradePickerProps {
  trades: readonly TradeOption[];
  selectedIds: readonly string[];
  /** Already deduplicated by the caller; never sum counts per trade here. */
  itemCount: number;
  onToggle: (id: string) => void;
  /** Can suppress the press animation additionally; an OS preference is always honored. */
  reduceMotion?: boolean;
}

export function TradePicker({
  trades,
  selectedIds,
  itemCount,
  onToggle,
  reduceMotion,
}: TradePickerProps) {
  const { fontScale } = useWindowDimensions();
  const [systemReduceMotion, setSystemReduceMotion] = useState(true);
  useEffect(() => {
    let active = true;
    let hasChange = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      hasChange = true;
      setSystemReduceMotion(value);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (active && !hasChange) setSystemReduceMotion(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const count = selectedIds.length;
  const counter = `${count} ${count === 1 ? 'oficio' : 'oficios'} · ${itemCount} ${itemCount === 1 ? 'partida' : 'partidas'}`;
  const previous = useRef(counter);
  useEffect(() => {
    if (isIOS && previous.current !== counter) {
      AccessibilityInfo.announceForAccessibility(counter);
    }
    previous.current = counter;
  }, [counter]);

  return (
    <View style={styles.picker}>
      <Text tone="muted">Elige todos los oficios que realiza tu empresa.</Text>
      <Text variant="label" weight="bold" accessibilityLiveRegion="polite" style={styles.counter}>
        {counter}
      </Text>
      <View style={styles.grid}>
        {trades.map((trade) => (
          <TradeCard
            key={trade.id}
            trade={trade}
            checked={selectedIds.includes(trade.id)}
            onPress={() => {
              onToggle(trade.id);
              void Haptics.selectionAsync().catch(() => undefined);
            }}
            fullWidth={fontScale >= 1.4}
            reduceMotion={systemReduceMotion || !!reduceMotion}
          />
        ))}
      </View>
    </View>
  );
}

function TradeCard({
  trade,
  checked,
  onPress,
  fullWidth,
  reduceMotion,
}: {
  trade: TradeOption;
  checked: boolean;
  onPress: () => void;
  fullWidth: boolean;
  reduceMotion: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [scale] = useState(() => new Animated.Value(1));
  const image = tradeImage(trade.id);
  function animate(toValue: number) {
    if (reduceMotion) return;
    Animated.timing(scale, { toValue, duration: 120, useNativeDriver: true }).start();
  }

  return (
    <Animated.View
      style={[
        styles.cell,
        fullWidth && styles.fullWidth,
        !reduceMotion && { transform: [{ scale }] },
      ]}
    >
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={
          trade.description ? `${trade.label}, ${trade.description}` : trade.label
        }
        accessibilityState={{ checked }}
        onPress={onPress}
        onPressIn={() => animate(0.97)}
        onPressOut={() => animate(1)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        android_ripple={isAndroid ? { color: systemColors.ripple, foreground: true } : undefined}
        style={[styles.card, checked && styles.selected, focused && styles.focused]}
      >
        {image ? (
          <Image
            source={image}
            accessible={false}
            resizeMode="contain"
            style={styles.illustration}
          />
        ) : null}
        <View style={styles.labelRow}>
          <Text weight="bold" tone="strong" style={styles.label}>
            {trade.label}
          </Text>
          <View style={[styles.check, checked && styles.checked]}>
            {checked ? <Icon name="check" size={14} color={colors['on-primary']} /> : null}
          </View>
        </View>
        {trade.description ? (
          <Text variant="label" tone="muted">
            {trade.description}
          </Text>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  picker: { gap: spacing[3] },
  counter: { alignSelf: 'flex-start', color: colors.primary },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: spacing[3],
  },
  cell: { width: '48.5%' },
  fullWidth: { width: '100%' },
  card: {
    flex: 1,
    minHeight: touchTarget,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.line,
    borderRadius: shapes.card,
    borderCurve: 'continuous',
    padding: spacing[2],
    gap: spacing[2],
    overflow: 'hidden',
  },
  selected: { backgroundColor: colors.highlight, borderColor: colors.primary },
  focused: { borderColor: colors.focus },
  illustration: {
    width: '100%',
    maxHeight: spacing[16] * 1.5,
    aspectRatio: 160 / 96,
    alignSelf: 'center',
  },
  labelRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[1] },
  label: { flex: 1 },
  check: {
    width: spacing[5],
    height: spacing[5],
    marginTop: spacing[0.5],
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderRadius: radii.control / 2,
    borderColor: colors['line-strong'],
    backgroundColor: colors.surface,
  },
  checked: { backgroundColor: colors.primary, borderColor: colors.primary },
});
