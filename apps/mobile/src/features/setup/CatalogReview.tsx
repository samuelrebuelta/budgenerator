import { useState } from 'react';
import { FlatList, Pressable, SectionList, StyleSheet, Switch, View } from 'react-native';
import { colors, spacing } from '@bg/ui-tokens';
import { Icon, isAndroid, Notice, shapes, systemColors, Text, touchTarget } from '../../ui';

export interface CatalogChapter {
  id: string;
  label: string;
  included: boolean;
  /** Count after item exclusions; the chapter remains visible when this reaches zero. */
  itemCount: number;
  /** Already formatted for the current proposal. */
  priceRange?: string;
}

export interface CatalogReviewProps {
  chapters: readonly CatalogChapter[];
  referenceDate: string;
  demo?: boolean;
  /** Loading, refreshing or committing; offline alone is not pending. */
  pending?: boolean;
  adjustmentPercent?: number;
  adjustmentExample?: string;
  onAdjustmentChange?: (percent: number) => void;
  onChapterIncludedChange?: (id: string, included: boolean) => void;
  onOpenChapter?: (id: string) => void;
}

const adjustmentSteps = [-20, -15, -10, -5, 0, 5, 10, 15, 20, 25, 30];

/** Review of a proposed catalog; no prices, exclusions or import state are written here. */
export function CatalogReview({
  chapters,
  referenceDate,
  demo,
  pending = false,
  adjustmentPercent,
  adjustmentExample,
  onAdjustmentChange,
  onChapterIncludedChange,
  onOpenChapter,
}: CatalogReviewProps) {
  const itemCount = chapters.reduce(
    (count, chapter) => (chapter.included ? count + chapter.itemCount : count),
    0,
  );

  return (
    <View style={styles.review}>
      <Notice tone="warning" plain>
        {`Precios orientativos sin IVA (referencia: ${referenceDate}). Revísalos antes de presupuestar.`}
      </Notice>
      <SectionList
        sections={[{ key: 'chapters', data: chapters }]}
        keyExtractor={(chapter) => chapter.id}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.intro}>
            {demo ? (
              <Notice title="Demo">
                Precios sintéticos de demostración. No representan precios de mercado.
              </Notice>
            ) : null}
            {adjustmentPercent !== undefined && onAdjustmentChange ? (
              <View style={styles.adjustment}>
                <Text variant="title" tone="strong">
                  Nivel de precios de tu zona
                </Text>
                <View accessibilityRole="radiogroup" style={styles.steps}>
                  {adjustmentSteps.map((step) => (
                    <AdjustmentOption
                      key={step}
                      percent={step}
                      selected={step === adjustmentPercent}
                      disabled={pending}
                      onPress={() => onAdjustmentChange(step)}
                    />
                  ))}
                </View>
                {adjustmentExample ? (
                  <Text variant="label" tone="muted" accessibilityLiveRegion="polite">
                    {adjustmentExample}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <View style={styles.chapterHeading}>
              <Text variant="title" tone="strong">
                Capítulos
              </Text>
              <Text variant="label" tone="muted" accessibilityLiveRegion="polite">
                {`${itemCount} ${itemCount === 1 ? 'partida incluida' : 'partidas incluidas'}`}
              </Text>
            </View>
            {itemCount === 0 ? (
              <Notice tone="warning" plain>
                Incluye al menos una partida para añadir el catálogo.
              </Notice>
            ) : null}
          </View>
        }
        renderItem={({ item, index }) => (
          <View style={[styles.row, index === 0 && styles.first]}>
            <ChapterTitle
              chapter={item}
              disabled={pending}
              onPress={onOpenChapter && (() => onOpenChapter(item.id))}
            />
            {onChapterIncludedChange ? (
              <InclusionSwitch
                label={item.label}
                included={item.included}
                disabled={pending}
                onChange={(included) => onChapterIncludedChange(item.id, included)}
              />
            ) : null}
          </View>
        )}
      />
    </View>
  );
}

function ChapterTitle({
  chapter,
  disabled,
  onPress,
}: {
  chapter: CatalogChapter;
  disabled: boolean;
  onPress?: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const meta = chapter.included
    ? `${chapter.itemCount} ${chapter.itemCount === 1 ? 'partida' : 'partidas'}${chapter.priceRange ? ` · ${chapter.priceRange}` : ''}`
    : 'Excluido';
  const content = (
    <View style={styles.copy}>
      <Text weight="semibold" tone="strong">
        {chapter.label}
      </Text>
      <Text variant="label" tone="muted">
        {meta}
      </Text>
    </View>
  );
  if (!onPress) return <View style={styles.chapterTitle}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Ver partidas de ${chapter.label}. ${meta}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      android_ripple={isAndroid ? { color: systemColors.ripple } : undefined}
      style={({ pressed }) => [
        styles.chapterTitle,
        pressed && styles.pressed,
        focused && styles.focused,
      ]}
    >
      {content}
      <Icon name="chevron-right" size={16} color={colors[disabled ? 'ink-subtle' : 'ink-muted']} />
    </Pressable>
  );
}

function AdjustmentOption({
  percent,
  selected,
  disabled,
  onPress,
}: {
  percent: number;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const label = `${percent < 0 ? '−' : percent > 0 ? '+' : ''}${Math.abs(percent)} %`;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      android_ripple={isAndroid ? { color: systemColors.ripple } : undefined}
      style={({ pressed }) => [
        styles.option,
        pressed && styles.pressed,
        selected && styles.selected,
        focused && styles.focused,
      ]}
    >
      <Text
        variant="label"
        weight={selected ? 'bold' : 'medium'}
        tone={disabled ? 'muted' : 'strong'}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function InclusionSwitch({
  label,
  included,
  disabled,
  onChange,
}: {
  label: string;
  included: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Switch
      accessibilityRole="switch"
      accessibilityLabel={`Incluir ${label}`}
      accessibilityState={{ checked: included, disabled }}
      disabled={disabled}
      value={included}
      onValueChange={disabled ? undefined : onChange}
      trackColor={{ true: colors.primary }}
      hitSlop={spacing[2]}
    />
  );
}

export interface CatalogReviewItem {
  id: string;
  label: string;
  unit: string;
  price: string;
  included: boolean;
}

export interface CatalogChapterDetailsProps {
  items: readonly CatalogReviewItem[];
  /** Use the same pending state as the catalog review. */
  pending?: boolean;
  onItemIncludedChange?: (id: string, included: boolean) => void;
}

/** Scrollable contents of a future chapter sheet; does not open or own the sheet. */
export function CatalogChapterDetails({
  items,
  pending = false,
  onItemIncludedChange,
}: CatalogChapterDetailsProps) {
  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.id}
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={<Text tone="muted">Este capítulo no tiene partidas.</Text>}
      renderItem={({ item, index }) => (
        <View style={[styles.row, styles.itemRow, index === 0 && styles.first]}>
          <View style={styles.copy}>
            <Text weight="semibold" tone="strong">
              {item.label}
            </Text>
            <Text variant="label" tone="muted" style={styles.amount}>
              {`${item.price} / ${item.unit}${item.included ? '' : ' · Excluida'}`}
            </Text>
          </View>
          {onItemIncludedChange ? (
            <InclusionSwitch
              label={item.label}
              included={item.included}
              disabled={pending}
              onChange={(included) => onItemIncludedChange(item.id, included)}
            />
          ) : null}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  review: { flex: 1, gap: spacing[3] },
  intro: { gap: spacing[4], paddingBottom: spacing[2] },
  adjustment: { gap: spacing[2] },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  option: {
    minWidth: touchTarget,
    minHeight: touchTarget,
    paddingHorizontal: spacing[2],
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.line,
    borderRadius: shapes.field,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  selected: { backgroundColor: colors.highlight, borderColor: colors.primary },
  focused: { borderColor: colors.focus },
  pressed: { backgroundColor: colors['surface-muted'] },
  chapterHeading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingRight: spacing[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  first: { borderTopWidth: StyleSheet.hairlineWidth },
  chapterTitle: {
    flex: 1,
    minHeight: touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    borderWidth: 2,
    borderColor: 'transparent',
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[2],
  },
  itemRow: { minHeight: touchTarget, padding: spacing[3] },
  copy: { flex: 1 },
  amount: { fontVariant: ['tabular-nums'] },
});
