import { useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from '@bg/ui-tokens';
import { Button, GlassSurface, isIOS, Notice, shapes, Text } from '../../ui';

export interface SetupAction {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  requiresConnection?: boolean;
}

export interface SetupFrameProps {
  title: string;
  stepLabel?: string;
  demo?: boolean;
  children: ReactNode;
  /** Use false when the child owns scrolling (e.g. CatalogReview). */
  scroll?: boolean;
  offline?: boolean;
  /** User-facing message, never a raw repository error. */
  error?: string;
  /** Replaces the primary action until the caller has refreshed and reconciled the review. */
  conflict?: { onReview: () => void; loading?: boolean };
  onBack?: () => void;
  primaryAction?: SetupAction;
  secondaryAction?: SetupAction;
}

const offlineMessage = 'Sin conexión. Puedes seguir revisando; conéctate para añadir el catálogo.';
const conflictOfflineMessage = 'Sin conexión. Conéctate para revisar el catálogo actualizado.';
const conflictMessage =
  'El catálogo ha cambiado. Revisa el catálogo actualizado antes de añadir la propuesta.';

/** Props-only chrome for the wizard; the caller owns the current step and every action. */
export function SetupFrame({
  title,
  stepLabel,
  demo,
  children,
  scroll = true,
  offline = false,
  error,
  conflict,
  onBack,
  primaryAction,
  secondaryAction,
}: SetupFrameProps) {
  const alert = error || (conflict ? conflictMessage : undefined);
  const networkNotice = conflict ? conflictOfflineMessage : offlineMessage;
  const previous = useRef<{ offline?: boolean; alert?: string }>({});
  useEffect(() => {
    if (!isIOS) return;
    const messages = [];
    if (alert && alert !== previous.current.alert) messages.push(alert);
    if (offline && !previous.current.offline) messages.push(networkNotice);
    previous.current = { offline, alert };
    if (messages.length) AccessibilityInfo.announceForAccessibility(messages.join(' '));
  }, [alert, networkNotice, offline]);
  const action: SetupAction | undefined = conflict
    ? {
        label: 'Revisar catálogo actualizado',
        onPress: conflict.onReview,
        loading: conflict.loading,
        requiresConnection: true,
      }
    : primaryAction;

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView style={styles.fill} behavior={isIOS ? 'padding' : undefined}>
        <View style={styles.header}>
          {onBack || stepLabel || demo ? (
            <View style={styles.stepRow}>
              {onBack ? (
                <Button label="Atrás" icon="arrow-left" variant="ghost" onPress={onBack} />
              ) : null}
              {stepLabel ? (
                <Text variant="label" tone="muted" style={styles.stepLabel}>
                  {stepLabel}
                </Text>
              ) : null}
              {demo ? (
                <Text variant="label" weight="bold" style={styles.demo}>
                  Demo
                </Text>
              ) : null}
            </View>
          ) : null}
          <Text variant="display" tone="strong">
            {title}
          </Text>
        </View>
        {scroll ? (
          <KeyboardAwareScrollView
            testID="setup-scroll"
            style={styles.fill}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            bottomOffset={spacing[4]}
          >
            {children}
          </KeyboardAwareScrollView>
        ) : (
          <View style={[styles.fill, styles.content]}>{children}</View>
        )}
        {action || secondaryAction || offline || alert ? (
          <GlassSurface style={styles.footer}>
            {offline ? (
              <Notice tone="warning" plain>
                {networkNotice}
              </Notice>
            ) : null}
            {alert ? (
              <Text
                variant="label"
                tone="danger"
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
              >
                {alert}
              </Text>
            ) : null}
            {action ? renderAction(action, offline, 'primary') : null}
            {secondaryAction ? renderAction(secondaryAction, offline, 'ghost') : null}
          </GlassSurface>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function renderAction(
  action: SetupAction,
  offline: boolean | undefined,
  variant: 'primary' | 'ghost',
) {
  return (
    <Button
      label={action.label}
      onPress={action.onPress}
      loading={action.loading}
      disabled={action.disabled || (offline && action.requiresConnection)}
      variant={variant}
      fullWidth
    />
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.canvas },
  fill: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingVertical: spacing[3], gap: spacing[1] },
  stepRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  stepLabel: { flexGrow: 1 },
  demo: {
    color: colors['warning-ink'],
    backgroundColor: colors['warning-surface'],
    paddingHorizontal: spacing[2],
    borderRadius: shapes.field,
  },
  content: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[4] },
  footer: {
    marginHorizontal: spacing[2],
    marginBottom: spacing[2],
    padding: spacing[3],
    gap: spacing[2],
    borderRadius: shapes.group,
  },
});
