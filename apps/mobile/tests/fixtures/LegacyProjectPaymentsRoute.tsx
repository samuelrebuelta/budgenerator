import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Alert, AppState } from 'react-native';
import {
  useLocalSearchParams,
  useIsFocused,
  useNavigation,
  usePreventRemove,
  useRoute,
  type NativeStackNavigationProp,
} from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { getAuth } from '@react-native-firebase/auth';
import { isBrowserDisconnected, networkStore } from '@bg/app-core/network';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { createProjectPaymentsRepository } from '@bg/firebase-api/projectPayments';
import ProjectDetail from '../../app/(app)/(tabs)/projects/[projectId]/index';
import { CanonicalProjectSheet } from '../../src/features/projects/CanonicalProjectSheet';
import {
  ProjectPaymentsOnline,
  ProjectPaymentsEntry,
  type PaymentsReadPort,
} from '../../src/features/projects/ProjectPayments';
import {
  createProjectPaymentAttempt,
  type PaymentAttemptOptions,
} from '../../src/features/projects/useProjectPaymentAttempt';
import { nativeFunctions } from '../../src/platform/functions';
import { isLocalPaymentsEnabled, useLocalPaymentsEnabled } from '../../src/platform/localPayments';
import { useSession } from '../../src/session';
import { isActiveProjectCurrent, useProjectStore } from '../../src/state/stores';
import { Notice, Screen } from '../../src/ui';

type Owner = PaymentAttemptOptions['owner'];
type Navigation = NativeStackNavigationProp<{ '[projectId]/payments': { projectId: string } }>;

export function LegacyProjectDetail() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return (
    <>
      <ProjectDetail />
      <ProjectPaymentsEntry projectId={projectId} />
    </>
  );
}

function paymentsOnline() {
  const { online, browserOnline } = networkStore.getState();
  return online && browserOnline && !isBrowserDisconnected();
}

function createRoutePayments(owner: Owner, navigation: Navigation) {
  let mounted = false;
  let generation = 0;
  let foreground = AppState.currentState === 'active';
  let focused = false;
  const readPort: { current: PaymentsReadPort | null } = { current: null };
  const isOwnerCurrent = () =>
    mounted &&
    isLocalPaymentsEnabled() &&
    isSessionCurrent(owner.uid, owner.revision) &&
    getAuth().currentUser?.uid === owner.uid &&
    navigation
      .getState()
      ?.routes.some(
        (route) => route.key === owner.routeKey && route.params?.projectId === owner.projectId,
      ) === true;
  const isForeground = () => foreground && AppState.currentState === 'active';
  const canRead = () =>
    isOwnerCurrent() &&
    isForeground() &&
    focused &&
    navigation.isFocused() &&
    paymentsOnline() &&
    isActiveProjectCurrent(owner.uid, owner.revision, owner.projectId) &&
    !useProjectStore.getState().projectReadDenials.has(owner.projectId);
  const repo = createProjectPaymentsRepository({
    functions: nativeFunctions,
    isCurrent: isOwnerCurrent,
    isOnline: paymentsOnline,
  });
  const attempt = createProjectPaymentAttempt({
    owner,
    isOwnerCurrent,
    canInteract: () => canRead() && readPort.current !== null,
    getHead: () => readPort.current?.getHead(),
    invalidateHead: () => readPort.current?.invalidate(),
    refreshHead: () => readPort.current?.refreshHead() ?? Promise.resolve(undefined),
    createOperationId: randomUUID,
    record: repo.record,
    void: repo.void,
  });

  return {
    repo,
    readPort,
    attempt,
    isForeground,
    canRead,
    getGeneration: () => generation,
    mount() {
      mounted = true;
      return () => {
        mounted = false;
        // A real unmount ends ownership immediately; allow React's development effect replay.
        void Promise.resolve().then(() => {
          if (!mounted) attempt.dispose();
        });
      };
    },
    subscribe(listener: () => void) {
      const invalidate = () => {
        // Invalidate synchronously, including blur→focus or offline→online in one React batch.
        generation += 1;
        attempt.invalidateView();
        listener();
      };
      const updateFocus = (next: boolean) => {
        if (next === focused) return;
        focused = next;
        invalidate();
      };
      const updateForeground = (state: typeof AppState.currentState) => {
        const next = state === 'active';
        if (next === foreground) return;
        foreground = next;
        invalidate();
      };
      const blur = navigation.addListener('blur', () => updateFocus(false));
      const focus = navigation.addListener('focus', () => updateFocus(true));
      const app = AppState.addEventListener('change', updateForeground);
      const network = networkStore.subscribe((next, prev) => {
        if (
          next.online !== prev.online ||
          next.browserOnline !== prev.browserOnline ||
          next.recoveryVersion !== prev.recoveryVersion
        )
          invalidate();
      });
      updateForeground(AppState.currentState);
      updateFocus(navigation.isFocused());
      return () => {
        blur();
        focus();
        app.remove();
        network();
      };
    },
  };
}

export default function ProjectPaymentsScreen() {
  const enabled = useLocalPaymentsEnabled();
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const { key: routeKey } = useRoute();
  const { uid, deviceReady } = useSession();
  const revision = sessionRevision();
  if (
    !enabled ||
    !deviceReady ||
    !uid ||
    !isSessionCurrent(uid, revision) ||
    getAuth().currentUser?.uid !== uid ||
    !projectId
  )
    return (
      <Screen edges={[]}>
        <Notice tone="warning">Pagos no está habilitado.</Notice>
      </Screen>
    );

  const owner = { uid, revision, routeKey, projectId };
  return <RoutePayments key={JSON.stringify(owner)} owner={owner} />;
}

function RoutePayments({ owner }: { owner: Owner }) {
  const navigation = useNavigation<Navigation>();
  const focused = useIsFocused();
  const [runtime] = useState(() => createRoutePayments(owner, navigation));
  const generation = useSyncExternalStore(runtime.subscribe, runtime.getGeneration);
  const state = useSyncExternalStore(runtime.attempt.subscribe, runtime.attempt.getSnapshot);
  useLayoutEffect(() => runtime.mount(), [runtime]);

  const hasUnconfirmed =
    state.status === 'sending' ||
    state.status === 'uncertain' ||
    (state.status === 'confirmation-required' && state.recovering);
  usePreventRemove(hasUnconfirmed, ({ repeat }) => {
    Alert.alert(
      '¿Salir de Pagos?',
      'Hay un envío sin confirmar. Si sales, no podrás reintentarlo desde aquí. Revisa el historial antes de anotar otro movimiento.',
      [
        { text: 'Seguir en Pagos', style: 'cancel' },
        { text: 'Salir', style: 'destructive', onPress: repeat },
      ],
    );
  });

  const canRead = useCallback(
    () => runtime.getGeneration() === generation && runtime.canRead(),
    [generation, runtime],
  );
  if (!focused || !runtime.isForeground()) return null;
  if (!paymentsOnline())
    return (
      <Screen edges={[]}>
        <Notice tone="warning">Conéctate para consultar el saldo y el historial de pagos.</Notice>
      </Screen>
    );

  return (
    <CanonicalProjectSheet projectId={owner.projectId}>
      {(project) => (
        <ProjectPaymentsOnline
          key={generation}
          projectId={project.id}
          repo={runtime.repo}
          readPortRef={runtime.readPort}
          attempt={runtime.attempt}
          canRead={canRead}
        />
      )}
    </CanonicalProjectSheet>
  );
}
