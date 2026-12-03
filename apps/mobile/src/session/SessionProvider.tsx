import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { toUserMessage } from '@bg/domain/lib/errors';
import { getAuth } from '@react-native-firebase/auth';
import { AppState } from 'react-native';
import { markNetworkAvailable, networkStore } from '@bg/app-core/network';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { fenceMobileBc3Copy } from '../platform/bc3CopyRuntime.internal';
import { coordinator, offlineTasks, repositories, useAuthStore } from '../state/stores';
import { SessionContext, type Session } from './context';
import { savePilotUid } from '../platform/firebase';
import { deviceWipeFailure, reconcileDeviceSession, signOutForeignAccount } from './deviceSession';
import { nativeSessionAuthority, type AdmittedDeviceSession } from './nativeSessionAuthority';

const RESET_ERROR = 'No se ha podido borrar la sesión anterior de este dispositivo.';
const FOREIGN_ACCOUNT =
  'Esta compilación de prueba solo admite la cuenta del piloto. Cierra esta sesión para continuar.';
const FOREIGN_SIGN_OUT_ERROR = 'No se ha podido cerrar la sesión. Vuelve a intentarlo.';

function isForeignAccount(uid: string | null) {
  const pilotUid = savePilotUid();
  return uid !== null && pilotUid !== null && uid !== pilotUid;
}

/**
 * Mobile counterpart of the web's `App` session effects: one auth subscription (`@bg/app-core`
 * auth store over RNFB), the D3 device check on every account change and then the shared
 * coordinator (`loadSession` / `resetSession`).
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const incarnation = useAuthStore((state) => state.incarnation);
  const [resolved, setResolved] = useState(false);
  /** Result of the D3 check for an account: ready, or the error that blocks it. */
  const [device, setDevice] = useState<{
    uid: string | null;
    incarnation: symbol | undefined;
    admitted: AdmittedDeviceSession | null;
    error: string | null;
  } | null>(null);
  const [foreignSignOutFailed, setForeignSignOutFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retryRequested = useRef(false);
  const failure = useSyncExternalStore(deviceWipeFailure.subscribe, deviceWipeFailure.getState);
  const recovery = useSyncExternalStore(
    nativeSessionAuthority.subscribeRecovery,
    nativeSessionAuthority.recovery,
  );

  useEffect(() => {
    // `loading` also turns on while signing in; only the first auth answer resolves the session.
    const unsubscribe = useAuthStore.subscribe((state, previous) => {
      if (state.incarnation !== previous.incarnation || state.user?.uid !== previous.user?.uid) {
        offlineTasks.stop();
        setDevice(null);
      }
      if (!state.loading) setResolved(true);
    });
    let linkGeneration = 0;
    const unwatch = networkStore.subscribe((state, previous) => {
      // NetInfo drives browserOnline; individual Firebase reads can flip online independently.
      if (state.browserOnline === previous.browserOnline) return;
      const link = ++linkGeneration;
      if (!state.browserOnline) return;
      void offlineTasks.kick();
      if (state.online) return;
      const { uid, status } = coordinator.sessionStore.getState();
      if (!uid || status !== 'ready' || getAuth().currentUser?.uid !== uid) return;
      const revision = sessionRevision();
      const current = () =>
        linkGeneration === link &&
        isSessionCurrent(uid, revision) &&
        getAuth().currentUser?.uid === uid;
      void repositories.probeConnection(uid).then(
        () => {
          if (current()) markNetworkAvailable();
        },
        // The service was already marked unavailable. An older probe failure must not undo a
        // successful transaction or read from another source.
        () => undefined,
      );
    });
    let appState = AppState.currentState;
    const lifecycle = AppState.addEventListener('change', (state) => {
      const foreground = state === 'active' && appState !== 'active';
      if (state === 'background' && appState !== 'background') fenceMobileBc3Copy();
      appState = state;
      if (foreground) void offlineTasks.kick();
    });
    const stop = useAuthStore.getState().init();
    return () => {
      linkGeneration += 1;
      unsubscribe();
      unwatch();
      lifecycle.remove();
      offlineTasks.stop();
      stop();
    };
  }, []);

  useEffect(() => {
    if (!resolved) return;
    let mounted = true;
    const authIsCurrent = nativeSessionAuthority.captureOperation();
    const current = () =>
      mounted &&
      authIsCurrent() &&
      nativeSessionAuthority.canReconcile() &&
      incarnation === nativeSessionAuthority.incarnation() &&
      (getAuth().currentUser?.uid ?? null) === uid;
    if (!current()) return;
    // Never admit, load or wipe for a foreign account in a save pilot build.
    if (isForeignAccount(uid)) return;
    const retry = retryRequested.current;
    retryRequested.current = false;
    reconcileDeviceSession(uid, retry).then(
      (admitted) => {
        if (!current() || (uid && !admitted)) return;
        const user = useAuthStore.getState().user;
        if (user && user.uid === uid) {
          // loadSession sets the shared UID synchronously; wait for its saved base before sending.
          const loading = coordinator.loadSession(user);
          nativeSessionAuthority.markReconciled(incarnation);
          offlineTasks.hydrate(uid, false);
          void loading.then(() => {
            if (current()) offlineTasks.resume(uid);
          });
        }
        setDevice({ uid, incarnation, admitted, error: null });
      },
      (error: unknown) => {
        if (!current()) return;
        setDevice({
          uid,
          incarnation,
          admitted: null,
          error: toUserMessage(error, RESET_ERROR),
        });
      },
    );
    return () => {
      mounted = false;
    };
  }, [resolved, uid, incarnation, attempt, recovery]);

  const retryReset = useCallback(() => {
    retryRequested.current = true;
    setDevice(null);
    setAttempt((value) => value + 1);
  }, []);
  const foreignUid = resolved && isForeignAccount(uid) ? uid : null;
  const current =
    !foreignUid && device?.uid === uid && device.incarnation === incarnation ? device : null;
  const signOutForeign = useCallback(() => {
    if (!foreignUid) return;
    setForeignSignOutFailed(null);
    signOutForeignAccount(foreignUid).catch(() => setForeignSignOutFailed(foreignUid));
  }, [foreignUid]);
  const resetError = foreignUid
    ? foreignSignOutFailed === foreignUid
      ? FOREIGN_SIGN_OUT_ERROR
      : FOREIGN_ACCOUNT
    : failure
      ? toUserMessage(failure.error, RESET_ERROR)
      : (current?.error ?? null);
  const value = useMemo<Session>(
    () => ({
      status: !resolved ? 'loading' : uid ? 'signedIn' : 'signedOut',
      uid,
      admitted: resetError ? null : (current?.admitted ?? null),
      deviceReady: resolved && current !== null && resetError === null,
      resetError,
      retryReset: foreignUid ? signOutForeign : retryReset,
      ...(foreignUid ? { retryLabel: 'Cerrar sesión' } : {}),
    }),
    [resolved, uid, current, resetError, retryReset, foreignUid, signOutForeign],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}
