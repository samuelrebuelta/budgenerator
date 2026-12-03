import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Alert, AppState, StyleSheet, View } from 'react-native';
import { getFirestore } from '@react-native-firebase/firestore';
import { randomUUID } from 'expo-crypto';
import {
  useIsFocused,
  useNavigation,
  usePreventRemove,
  useRouter,
  type NativeStackNavigationProp,
} from 'expo-router';
import { networkStore } from '@bg/app-core/network';
import { openProjectReceipts } from '@bg/app-core/projectReceiptBinding';
import {
  createProjectReceiptFlow,
  formatReceiptCents,
  formatReceiptDay,
  projectReceiptsOnline,
} from '@bg/app-core/projectReceiptFlow';
import { sessionRevision } from '@bg/app-core/session';
import { colors, spacing } from '@bg/ui-tokens';
import { nativeFirestoreSdk } from '../../platform/firestoreSdk';
import {
  isNativeProjectReceiptScopeCurrent,
  type NativeReceiptScope,
} from '../../platform/projectReceiptProductBinding';
import { useSession } from '../../session';
import { Button, Card, DateField, Notice, Screen, Text, TextField } from '../../ui';

type Flow = ReturnType<typeof createProjectReceiptFlow>;
type Navigation = NativeStackNavigationProp<{ '[projectId]/payments': { projectId: string } }>;

function useProjectReceiptScope(projectId: string): NativeReceiptScope | null {
  const { admitted } = useSession();
  const revision = sessionRevision();
  const scope = useMemo(
    () =>
      admitted && projectId ? { actor: admitted, uid: admitted.uid, projectId, revision } : null,
    [admitted, projectId, revision],
  );
  return scope && isNativeProjectReceiptScopeCurrent(scope) ? scope : null;
}

export function ProjectReceiptsEntry({ projectId }: { projectId: string }) {
  const scope = useProjectReceiptScope(projectId);
  const router = useRouter();
  if (!scope) return null;
  return (
    <Card style={styles.group}>
      <Text variant="title" tone="strong">
        Cobros
      </Text>
      <Button
        label="Consultar cobros"
        variant="secondary"
        onPress={() => {
          if (!isNativeProjectReceiptScopeCurrent(scope)) return;
          router.push({ pathname: '/projects/[projectId]/payments', params: { projectId } });
        }}
      />
    </Card>
  );
}

export function ProjectReceiptsRoute({
  projectId,
  routeKey,
}: {
  projectId: string;
  routeKey: string;
}) {
  const scope = useProjectReceiptScope(projectId);
  return scope ? (
    <BoundProjectReceipts
      key={JSON.stringify([scope.uid, scope.revision, projectId, routeKey])}
      scope={scope}
      routeKey={routeKey}
    />
  ) : (
    <Screen edges={[]}>
      <Notice tone="warning">Cobros no está habilitado.</Notice>
    </Screen>
  );
}

function createReceiptRuntime(
  scope: NativeReceiptScope,
  routeKey: string,
  navigation: Navigation,
  onForeground: (active: boolean) => void,
) {
  let active = AppState.currentState === 'active';
  let routeFocused = false;
  const flow = createProjectReceiptFlow({
    open: (guard) => openProjectReceipts(nativeFirestoreSdk, getFirestore(), scope, guard),
    isCurrent: () =>
      isNativeProjectReceiptScopeCurrent(scope) &&
      navigation
        .getState()
        ?.routes.some(
          (route) => route.key === routeKey && route.params?.projectId === scope.projectId,
        ) === true,
    isAvailable: () =>
      active &&
      AppState.currentState === 'active' &&
      routeFocused &&
      navigation.isFocused() &&
      projectReceiptsOnline(),
    createId: randomUUID,
  });
  return {
    flow,
    mount() {
      routeFocused = navigation.isFocused();
      const dispose = flow.mount();
      const focus = navigation.addListener('focus', () => {
        routeFocused = true;
        flow.sync();
      });
      const blur = navigation.addListener('blur', () => {
        routeFocused = false;
        flow.sync();
      });
      const state = navigation.addListener('state', flow.sync);
      const app = AppState.addEventListener('change', (next) => {
        active = next === 'active';
        flow.sync();
        onForeground(active);
      });
      const net = networkStore.subscribe(flow.sync);
      return () => {
        dispose();
        focus();
        blur();
        state();
        app.remove();
        net();
      };
    },
  };
}

function BoundProjectReceipts({
  scope,
  routeKey,
}: {
  scope: NativeReceiptScope;
  routeKey: string;
}) {
  const navigation = useNavigation<Navigation>();
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  // A fresh admission can have the same UID and revision. Discard the preceding flow.
  const runtime = useMemo(
    () => createReceiptRuntime(scope, routeKey, navigation, setForeground),
    [navigation, routeKey, scope],
  );
  const { flow } = runtime;
  useLayoutEffect(() => runtime.mount(), [runtime]);
  const { history, view, sending, saved, error, attempt, revision } = useSyncExternalStore(
    flow.subscribe,
    flow.getSnapshot,
  );
  usePreventRemove(attempt !== null, ({ repeat }) => {
    Alert.alert(
      '¿Salir de Cobros?',
      'Hay un registro sin confirmar. Si sales, comprueba el historial antes de registrarlo de nuevo.',
      [
        { text: 'Seguir en Cobros', style: 'cancel' },
        { text: 'Salir', style: 'destructive', onPress: repeat },
      ],
    );
  });
  if (!focused || !foreground) return null;
  return (
    <Screen edges={[]}>
      {view === 'paused' && !projectReceiptsOnline() ? (
        <Notice tone="warning">Conéctate para consultar el historial de cobros.</Notice>
      ) : null}
      {view === 'loading' ? (
        <Text tone="muted" accessibilityLiveRegion="polite">
          Consultando historial…
        </Text>
      ) : null}
      {view === 'unavailable' || view === 'denied' ? (
        <>
          <Notice tone="warning">
            {view === 'denied'
              ? 'No tienes acceso al historial de cobros.'
              : 'No se ha podido consultar el historial. Vuelve a consultarlo antes de registrar otro cobro.'}
          </Notice>
          <Button
            label="Consultar historial"
            variant="secondary"
            onPress={() => void flow.refresh(revision)}
          />
        </>
      ) : null}
      {saved ? <Notice tone="success">Cobro registrado.</Notice> : null}
      {error === 'conflict' ? (
        <Notice tone="warning">
          No se pudo confirmar este registro. Revisa el historial antes de anotar otro cobro.
        </Notice>
      ) : null}
      {error === 'start' ? (
        <Notice tone="warning">No se pudo iniciar el registro. Vuelve a intentarlo.</Notice>
      ) : null}
      {attempt ? (
        <>
          <Notice
            tone={sending ? 'info' : 'warning'}
            title={sending ? 'Registrando cobro…' : 'No se pudo confirmar el cobro'}
          >
            {`${formatReceiptCents(attempt.amountCents)} · ${formatReceiptDay(attempt.receivedDay)}`}
          </Notice>
          {!sending ? (
            <Button
              label="Reintentar registro"
              variant="secondary"
              disabled={view !== 'ready'}
              onPress={() => void flow.retry(revision)}
            />
          ) : null}
        </>
      ) : null}
      {history ? (
        <Card style={styles.group}>
          <Text weight="semibold" tone="strong">
            {history.pending.status === 'verified'
              ? `Pendiente: ${formatReceiptCents(history.pending.pendingCents)}`
              : 'Pendiente no disponible'}
          </Text>
          <Text variant="title" tone="strong" accessibilityRole="header">
            Historial
          </Text>
          {history.receipts.length === 0 ? (
            <Text tone="muted">Todavía no hay cobros registrados.</Text>
          ) : null}
          {history.receipts.map(({ operationId, amountCents, receivedDay }) => (
            <View key={operationId} style={styles.row}>
              <Text>{formatReceiptDay(receivedDay)}</Text>
              <Text weight="semibold">{formatReceiptCents(amountCents)}</Text>
            </View>
          ))}
        </Card>
      ) : null}
      {view === 'ready' && !attempt ? (
        <ReceiptForm flow={flow} error={error} revision={revision} />
      ) : null}
    </Screen>
  );
}

function ReceiptForm({
  flow,
  error,
  revision,
}: {
  flow: Flow;
  error: ReturnType<Flow['getSnapshot']>['error'];
  revision: number;
}) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  return (
    <Card style={styles.group}>
      <Text tone="muted">
        Si un cobro quedó sin confirmar, comprueba el historial antes de registrarlo de nuevo.
      </Text>
      <TextField
        label="Importe (€)"
        keyboardType="decimal-pad"
        value={amount}
        onChangeText={setAmount}
      />
      {error === 'amount' ? (
        <Notice tone="warning">
          Introduce un importe mayor que cero, con hasta dos decimales.
        </Notice>
      ) : null}
      <Text variant="label" weight="medium">
        Fecha del cobro
      </Text>
      <DateField label="Fecha del cobro" value={date} testID="receipt-date" onChange={setDate} />
      {error === 'date' ? <Notice tone="warning">Selecciona la fecha del cobro.</Notice> : null}
      <Button label="Registrar cobro" onPress={() => void flow.submit(amount, date, revision)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing[3] },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing[2],
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing[2],
  },
});
