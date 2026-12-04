import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, StyleSheet, useAnimatedValue, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from '@bg/ui-tokens';
import { Button } from './Button';
import { Text } from './Text';
import { useReduceMotion } from './useReduceMotion';

export interface LoadingScreenProps {
  /** Message shown instead of the spinner, with a retry button when `onRetry` is given. */
  error?: string | null;
  /** Sanitized support detail, shown only alongside an error. */
  diagnostic?: string | null;
  onRetry?: () => void;
  /** Label of the `onRetry` button. */
  retryLabel?: string;
  /** Status text without a spinner (the web's «Abriendo la última copia guardada…»). */
  message?: string;
}

/** Equivalent of the web's `LoadingScreen` and offline restore status of `AuthGuard`. */
export function LoadingScreen({
  error,
  diagnostic,
  onRetry,
  retryLabel = 'Reintentar',
  message,
}: LoadingScreenProps) {
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.content} accessibilityLiveRegion="polite">
        {error ? (
          <>
            <Text tone="danger" style={styles.center} accessibilityRole="alert">
              {error}
            </Text>
            {diagnostic ? (
              <Text tone="muted" variant="caption" style={styles.center} selectable>
                Diagnóstico: {diagnostic}
              </Text>
            ) : null}
            {onRetry ? <Button label={retryLabel} variant="secondary" onPress={onRetry} /> : null}
          </>
        ) : message ? (
          <Text tone="muted" variant="label" style={styles.center}>
            {message}
          </Text>
        ) : (
          <LoadingStatus />
        )}
      </View>
    </SafeAreaView>
  );
}

function LoadingStatus() {
  const [sustained, setSustained] = useState(false);
  const reduceMotion = useReduceMotion();
  const opacity = useAnimatedValue(1);
  const entered = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setSustained(true), 160);
    return () => clearTimeout(timer);
  }, []);

  useLayoutEffect(() => {
    if (!sustained || entered.current) return;
    entered.current = true;
    if (reduceMotion) return;

    opacity.setValue(0);
    const animation = Animated.timing(opacity, {
      toValue: 1,
      duration: 100,
      useNativeDriver: true,
    });
    animation.start();
    return () => {
      animation.stop();
      opacity.setValue(1);
    };
  }, [opacity, reduceMotion, sustained]);

  return (
    <>
      <Text tone="muted" variant="label" style={styles.center}>
        Cargando…
      </Text>
      <View style={styles.indicatorSlot}>
        {sustained && !reduceMotion ? (
          <Animated.View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ opacity }}
          >
            <ActivityIndicator color={colors.primary} testID="loading-indicator" />
          </Animated.View>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing[6],
    gap: spacing[4],
  },
  center: { textAlign: 'center' },
  indicatorSlot: { height: spacing[6], justifyContent: 'center' },
});
