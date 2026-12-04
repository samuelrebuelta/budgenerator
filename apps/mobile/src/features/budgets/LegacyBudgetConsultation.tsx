import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useFocusEffect, useIsFocused, useNavigation, useRouter } from 'expo-router';
import {
  budgetConsultationFailure,
  budgetConsultationNotice,
  formatLegacyBudgetDate,
  legacyBudgetAmounts,
  LEGACY_BUDGET_LABEL,
  type BudgetConsultationState,
} from '@bg/app-core/budgetConsultation';
import { formatEuros, formatNumber } from '@bg/domain';
import { spacing } from '@bg/ui-tokens';
import { useBudgetStore, useNetworkStore } from '../../state/stores';
import { Button, Card, LoadingScreen, Notice, Screen, Text } from '../../ui';

export function LegacyBudgetConsultation({ uid, id }: { uid: string; id: string }) {
  const router = useRouter();
  const focused = useIsFocused();
  const online = useNetworkStore((state) => state.online && state.browserOnline);
  const [attempt, setAttempt] = useState(0);
  if (!focused) return null;
  if (online)
    return (
      <OnlineConsultation
        key={attempt}
        uid={uid}
        id={id}
        onRetry={() => setAttempt((value) => value + 1)}
      />
    );
  return (
    <Screen edges={[]}>
      <Notice tone="warning" title="Contenido no disponible sin conexión">
        Conéctate a internet para consultar este presupuesto.
      </Notice>
      <Button
        label="Volver a presupuestos"
        variant="secondary"
        onPress={() => router.dismissTo('/budgets')}
      />
    </Screen>
  );
}

function OnlineConsultation({
  uid,
  id,
  onRetry,
}: {
  uid: string;
  id: string;
  onRetry: () => void;
}) {
  const router = useRouter();
  const navigation = useNavigation<{ isFocused(): boolean }>();
  const read = useBudgetStore((state) => state.readBudgetConsultation);
  const [result, setResult] = useState<BudgetConsultationState | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const current = () => {
        const { online, browserOnline } = useNetworkStore.getState();
        return active && navigation.isFocused() && online && browserOnline;
      };
      void read(uid, id).then(
        (data) => {
          if (current() && data) setResult(data);
        },
        (error: unknown) => {
          if (current()) setResult(budgetConsultationFailure(error));
        },
      );
      return () => {
        active = false;
      };
    }, [read, uid, id, navigation]),
  );

  const title =
    result?.status === 'legacy-readable' || result?.status === 'legacy-unreadable'
      ? LEGACY_BUDGET_LABEL
      : 'Presupuesto';
  return (
    <>
      <Stack.Screen options={{ title }} />
      {!result ? (
        <LoadingScreen />
      ) : (
        <Screen edges={[]}>
          {result.status !== 'legacy-readable' ? (
            <Notice
              tone={result.status === 'failed' ? 'danger' : 'warning'}
              title={budgetConsultationNotice(result)}
            >
              {result.status === 'failed' ? (
                <Button label="Reintentar" variant="secondary" onPress={onRetry} />
              ) : null}
            </Notice>
          ) : (
            <>
              <Notice title="Solo lectura">Se muestran los importes del formato anterior.</Notice>
              <Card>
                <Text variant="title" tone="strong">
                  {result.budget.info.clientName || 'Sin cliente'}
                </Text>
                <Text tone="muted">{`${result.budget.info.budgetNumber || 'Sin número'} · ${formatLegacyBudgetDate(result.budget.info.date)}`}</Text>
                {result.budget.info.address ? <Text>{result.budget.info.address}</Text> : null}
              </Card>
              {result.budget.chapters.map((chapter, index) => (
                <Card key={`${index}:${chapter.id}`} style={styles.group}>
                  <Text variant="title" tone="strong">
                    {chapter.name || 'Capítulo sin nombre'}
                  </Text>
                  {chapter.lines.map((line, lineIndex) => (
                    <View key={`${lineIndex}:${line.id}`}>
                      <Text weight="semibold">{line.description || 'Partida sin descripción'}</Text>
                      <Text>{`${formatNumber(line.quantity, { maximumFractionDigits: 20 })} ${line.unit} · Precio unitario: ${formatEuros(line.unitPrice)} · Importe: ${formatEuros(line.amount)}`}</Text>
                      {line.price !== line.unitPrice ? (
                        <Text>{`Precio original: ${formatEuros(line.price)}`}</Text>
                      ) : null}
                    </View>
                  ))}
                  <Text weight="semibold">{`Importe del capítulo: ${formatEuros(chapter.amount)}`}</Text>
                </Card>
              ))}
              <Card style={styles.group}>
                <Text variant="title" tone="strong">
                  Importes históricos
                </Text>
                {legacyBudgetAmounts(result.budget).map(({ label, amount }) => (
                  <View key={label} style={styles.amountRow}>
                    <Text style={styles.amountLabel}>{label}</Text>
                    <Text weight="semibold">{formatEuros(amount)}</Text>
                  </View>
                ))}
              </Card>
            </>
          )}
          <Button
            label="Volver a presupuestos"
            variant="secondary"
            onPress={() => router.dismissTo('/budgets')}
          />
        </Screen>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing[3] },
  amountRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing[2] },
  amountLabel: { flexShrink: 1 },
});
