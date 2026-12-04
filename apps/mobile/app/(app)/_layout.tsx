import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  Redirect,
  Stack,
  useGlobalSearchParams,
  usePathname,
  useRouter,
  type Href,
  type NativeStackNavigationOptions,
} from 'expo-router';
import { isBrowserDisconnected } from '@bg/app-core/network';
import { sessionRevision } from '@bg/app-core/session';
import { getSetupBinding } from '@mobile/setup-binding';
import { safeNotificationLoginReturnPath } from '@bg/domain/notifications/navigation';
import { colors } from '@bg/ui-tokens';
import { useSession } from '../../src/session';
import { isBudgetConsultationDemo } from '../../src/platform/legacyBudgetDemo';
import {
  coordinator,
  deferAutomaticSetup,
  readCatalogForSetupDeepLink,
  shouldOpenSetup,
  useAuthStore,
  useNetworkStore,
  useSessionStore,
} from '../../src/state/stores';
import { LoadingScreen } from '../../src/ui';

const OFFLINE_RESTORE = 'Abriendo la última copia guardada…';

// A direct link to /menu still needs the tabs underneath the modal.
export const unstable_settings = { anchor: '(tabs)' };

/**
 * Account menu (§4.2) as a native sheet. iOS: `formSheet` with medium and large detents and the
 * grabber (Liquid Glass sheet on iOS 26). Android: full-screen modal, because react-native-screens
 * does not support a nested stack (Mi cuenta, placeholders) inside its Material bottom sheet.
 */
const menuPresentation: NativeStackNavigationOptions = Platform.select({
  ios: {
    presentation: 'formSheet',
    sheetAllowedDetents: [0.6, 1],
    sheetGrabberVisible: true,
    sheetInitialDetentIndex: 0,
    contentStyle: { backgroundColor: 'transparent' },
  },
  default: { presentation: 'modal' },
});

function returnPathFromRoute(
  pathname: string,
  params: Record<string, string | string[] | undefined>,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const item of value) query.append(key, item);
    } else if (typeof value === 'string') {
      query.append(key, value);
    }
  }
  const search = query.toString();
  return safeNotificationLoginReturnPath(search ? `${pathname}?${search}` : pathname);
}

/**
 * Session guard, equivalent to the web's `AuthGuard`: no user → login (preserving a safe
 * notification deep link via `returnTo`); the workspace opens when the shared coordinator has this
 * account `ready` (offline it opens the last saved copy, BG-012). It also waits for the D3 check
 * that the device holds no other account's data.
 */
export default function AppLayout() {
  const pathname = usePathname();
  const searchParams = useGlobalSearchParams<Record<string, string | string[]>>();
  const { status, uid, deviceReady, resetError, retryReset, retryLabel } = useSession();
  const session = useSessionStore();
  const online = useNetworkStore((state) => state.online);
  const browserOnline = useNetworkStore((state) => state.browserOnline);
  if (status === 'loading')
    return online ? <LoadingScreen /> : <LoadingScreen message={OFFLINE_RESTORE} />;
  if (resetError)
    return <LoadingScreen error={resetError} onRetry={retryReset} retryLabel={retryLabel} />;
  if (status === 'signedOut') {
    if (!deviceReady) return <LoadingScreen />;
    const returnTo = returnPathFromRoute(pathname, searchParams);
    return <Redirect href={returnTo ? { pathname: '/login', params: { returnTo } } : '/login'} />;
  }
  const ready = session.status === 'ready';
  const savedBudget = /^\/budgets\/([^/]+)\/?$/.exec(pathname)?.[1];
  const directConsultation =
    isBudgetConsultationDemo() && online && browserOnline && !!savedBudget && savedBudget !== 'new';
  if (!uid || !deviceReady || session.uid !== uid || (!ready && !directConsultation)) {
    const error = deviceReady && session.uid === uid ? session.error : null;
    // The link can return before Firebase is reachable. Keep the current error retryable then.
    if (!online && !(browserOnline && error)) return <LoadingScreen message={OFFLINE_RESTORE} />;
    return (
      <LoadingScreen
        error={error}
        diagnostic={error ? session.startupDiagnostic : null}
        onRetry={() => {
          const user = useAuthStore.getState().user;
          if (user && user.uid === uid && !isBrowserDisconnected())
            void coordinator.loadSession(user, true);
        }}
      />
    );
  }
  return (
    <ReadyWorkspace
      key={`${uid}:${sessionRevision()}`}
      uid={uid}
      pathname={pathname}
      ready={ready}
      ordinaryEntry={
        ['/budgets', '/projects', '/team', '/leads'].includes(pathname) &&
        Object.keys(searchParams).length === 0
      }
    />
  );
}

/** Only a plain workspace entry may be intercepted. An existing or newly opened link wins. */
function ReadyWorkspace({
  uid,
  pathname,
  ordinaryEntry,
  ready,
}: {
  uid: string;
  pathname: string;
  ordinaryEntry: boolean;
  ready: boolean;
}) {
  const binding = getSetupBinding();
  const router = useRouter();
  const [entry] = useState(binding && ordinaryEntry ? pathname : null);
  const [decision, setDecision] = useState<'pending' | 'open' | 'closed'>(
    entry ? 'pending' : 'closed',
  );
  const [destination, setDestination] = useState<Href | null>(null);
  const navigated = useRef(false);
  const revision = sessionRevision();
  const stillAtEntry = ordinaryEntry && entry === pathname;
  const readOnDirectLink = !stillAtEntry && pathname !== '/menu/catalog';
  if (!stillAtEntry && decision !== 'closed') setDecision('closed');

  useEffect(() => {
    if (!stillAtEntry || decision !== 'pending') return;
    let active = true;
    void shouldOpenSetup(uid, revision, () => active).then((eligible) => {
      if (active) setDecision(eligible ? 'open' : 'closed');
    });
    return () => {
      active = false;
    };
  }, [decision, revision, stillAtEntry, uid]);

  useEffect(() => {
    // The catalog screen owns its retries and distinguishes server absence from a failed read.
    if (ready && binding && readOnDirectLink && decision === 'closed')
      readCatalogForSetupDeepLink(uid);
  }, [binding, decision, readOnDirectLink, ready, uid]);

  useEffect(() => {
    if (!destination || navigated.current) return;
    navigated.current = true;
    // The catalog is a sheet: keep the newly mounted tabs underneath so Cerrar can pop it.
    if (destination === '/menu/catalog') router.push(destination);
    else if (
      typeof destination === 'object' &&
      destination.pathname === '/budgets/[budgetId]' &&
      destination.params?.budgetId === 'new'
    ) {
      // From another tab, the budget stack must start with its list below the draft.
      router.push(destination, { withAnchor: true });
    } else router.replace(destination);
  }, [router, destination]);

  if (binding && stillAtEntry && decision === 'pending') return <LoadingScreen />;
  if (binding && stillAtEntry && decision === 'open') {
    const Wizard = binding.Wizard;
    return (
      <Wizard
        uid={uid}
        mode="onboarding"
        onExit={(target) => {
          deferAutomaticSetup(uid, revision);
          setDestination(target ?? null);
          setDecision('closed');
        }}
      />
    );
  }
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="menu" options={menuPresentation} />
      <Stack.Protected guard={Boolean(binding)}>
        <Stack.Screen
          name="setup"
          options={{ presentation: 'fullScreenModal', gestureEnabled: false }}
        />
      </Stack.Protected>
    </Stack>
  );
}
