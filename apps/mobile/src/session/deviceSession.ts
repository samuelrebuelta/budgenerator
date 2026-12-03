import { createMMKV, type MMKV } from 'react-native-mmkv';
import { getAuth, signOut } from '@react-native-firebase/auth';
import { sessionRevision, sessionUid } from '@bg/app-core/session';
import { showToast } from '@bg/app-core/toast';
import { createStore } from 'zustand/vanilla';
import { invalidateBc3AtStartup } from '../platform/bc3Files';
import { savePilotUid } from '../platform/firebase';
import { resetSession } from '../platform/sessionReset';
import { coordinator, offlineTasks, repositories } from '../state/stores';
import { nativeSessionAuthority, type AdmittedDeviceSession } from './nativeSessionAuthority';

/**
 * UID of the account whose data this device holds (Firestore disk cache and its MMKV). It lives
 * in its own MMKV, outside every account's storage, so a session that ended without our sign-out
 * (token revoked, app killed mid sign-out) is still wiped on the next auth change (D3).
 */
const LAST_UID_KEY = 'session.lastUid';
const PENDING_WIPE_KEY = 'session.pendingWipe';
/** Save pilot: the foreign account signed out; keep the pilot account's local data (BG-018). */
const FOREIGN_SIGN_OUT_KEY = 'session.foreignSignOut';
type PendingWipe = { uid: string; signOut: boolean };
let deviceState: MMKV | null = null;
function state(): MMKV {
  deviceState ??= createMMKV({ id: 'device-session' });
  return deviceState;
}

export function deviceSessionUid(): string | null {
  return state().getString(LAST_UID_KEY) ?? null;
}

/** Sign-out, account deletion and auth changes run one after another, never interleaved. */
let queue: Promise<unknown> = Promise.resolve();
// Manual operations can fail without an Auth event. The guard must see the failure immediately.
export const deviceWipeFailure = createStore<{ error: unknown } | null>()(() => null);
let wipeGeneration = 0;
let pendingSignOutGuard: (() => boolean) | undefined;

/** An old editor must not resume after an account deletion attempt or device reset. */
export function captureDeviceWipeGuard() {
  const generation = wipeGeneration;
  return () => {
    try {
      return (
        generation === wipeGeneration &&
        !deviceWipeFailure.getState() &&
        !state().getString(PENDING_WIPE_KEY)
      );
    } catch {
      return false;
    }
  };
}

function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

function recordWipe(wipe: PendingWipe, canSignOut?: () => boolean) {
  wipeGeneration++;
  state().set(PENDING_WIPE_KEY, JSON.stringify(wipe));
  pendingSignOutGuard = canSignOut;
}

async function wipeDevice(
  wipe: PendingWipe,
  reportFailure = false,
  canSignOut = pendingSignOutGuard,
) {
  const { uid, signOut } = wipe;
  nativeSessionAuthority.clearAdmission();
  nativeSessionAuthority.invalidateCopy();
  recordWipe(wipe, canSignOut);
  try {
    offlineTasks.stop(uid);
    coordinator.resetSession(null);
    if (signOut) await resetSession(uid, undefined, { canSignOut });
    else await resetSession(uid, undefined, { signOut: false });
    if (deviceSessionUid() === uid) state().remove(LAST_UID_KEY);
    state().remove(PENDING_WIPE_KEY);
    pendingSignOutGuard = undefined;
    deviceWipeFailure.setState(null, true);
  } catch (error) {
    if (reportFailure) deviceWipeFailure.setState({ error }, true);
    throw error;
  }
}

/**
 * Resume any interrupted wipe before admitting even the same UID. A new account change wipes
 * the previous account's data without signing out the currently authenticated user (D3).
 */
export function reconcileDeviceSession(
  nextUid: string | null,
  retry = false,
): Promise<AdmittedDeviceSession | null> {
  const authIsCurrent = nativeSessionAuthority.captureOperation();
  const current = () => authIsCurrent() && (getAuth().currentUser?.uid ?? null) === nextUid;
  return serial(async () => {
    if (!current()) return null;
    const failure = deviceWipeFailure.getState();
    if (failure && !retry) throw failure.error;
    const raw = state().getString(PENDING_WIPE_KEY);
    if (raw) {
      const wipe = JSON.parse(raw) as PendingWipe;
      if (!wipe || typeof wipe.uid !== 'string' || !wipe.uid || typeof wipe.signOut !== 'boolean')
        throw new Error('El borrado pendiente del dispositivo no es válido.');
      await wipeDevice(wipe, failure !== null);
      if (!current()) return null;
    }
    const previous = deviceSessionUid() ?? sessionUid();
    const pilotUid = savePilotUid();
    // Only a pilot build, after the foreign account's own Auth sign-out, keeps the pilot's data.
    const keepPilot =
      nextUid === null &&
      pilotUid !== null &&
      previous === pilotUid &&
      state().getString(FOREIGN_SIGN_OUT_KEY) === pilotUid;
    state().remove(FOREIGN_SIGN_OUT_KEY);
    if (previous && previous !== nextUid && !keepPilot)
      await wipeDevice({ uid: previous, signOut: false });
    if (!current()) return null;
    if (nextUid) nativeSessionAuthority.assertPrivateAdmission();
    invalidateBc3AtStartup();
    if (nextUid) state().set(LAST_UID_KEY, nextUid);
    else if (!keepPilot) state().remove(LAST_UID_KEY);
    return nativeSessionAuthority.admit(nextUid);
  });
}

/**
 * Save pilot build with another account signed in: that account is never admitted, so its only
 * exit is the Auth sign-out. Nothing is flushed or wiped, and the pilot account's data stays.
 */
export function signOutForeignAccount(foreignUid: string): Promise<void> {
  return serial(async () => {
    const pilotUid = savePilotUid();
    if (pilotUid === null || foreignUid === pilotUid) return;
    if (getAuth().currentUser?.uid !== foreignUid) return;
    const previous = deviceSessionUid();
    if (previous === pilotUid) state().set(FOREIGN_SIGN_OUT_KEY, pilotUid);
    try {
      await signOut(getAuth());
    } catch (error) {
      state().remove(FOREIGN_SIGN_OUT_KEY);
      throw error;
    }
  });
}

function captureActingSession(actor: AdmittedDeviceSession) {
  const operationIsCurrent = nativeSessionAuthority.captureOperation();
  const wipeIsCurrent = captureDeviceWipeGuard();
  const authIsCurrent = () =>
    operationIsCurrent() &&
    nativeSessionAuthority.incarnation() === actor.incarnation &&
    getAuth().currentUser?.uid === actor.uid;
  const current = () =>
    nativeSessionAuthority.isAdmitted(actor) && authIsCurrent() && wipeIsCurrent();
  return { authIsCurrent, current };
}

/**
 * Native sign-out (web: `prepareSignOut` + `signOut` in `AppShell`, BG-014 §4.4 and D3):
 * 1. try to send queued tasks briefly and ask for discard if any remain;
 * 2. flush the WriteQueue and reset the in-memory stores, invalidating pending task callbacks;
 * 3. native `resetSession`: Firestore `terminate` + `clearPersistence`, the UID's MMKV and the
 *    Auth sign-out. TODO(BG-014 fase 2): revoke the push device and delete the FCM token first.
 */
export async function signOutAndWipe(
  actor: AdmittedDeviceSession | null,
  confirm?: (pending: boolean) => Promise<boolean>,
): Promise<void> {
  if (!actor) return;
  const { uid } = actor;
  const revision = sessionRevision();
  const acting = captureActingSession(actor);
  const current = () => acting.current() && sessionRevision() === revision;
  if (!current()) return;
  try {
    const pending = await offlineTasks.pauseForSignOut(uid);
    // Do not block reconciliation of a forced auth change on a user-facing dialog.
    if (!current() || !(confirm ? await confirm(pending) : !pending)) return;
    await serial(async () => {
      if (!current()) return;
      nativeSessionAuthority.invalidateCopy();
      await coordinator.prepareSignOut();
      if (!current()) return;
      await wipeDevice({ uid, signOut: true }, true, acting.authIsCurrent);
    });
  } finally {
    if (current()) offlineTasks.resume(uid);
  }
}

/** Wipe locally without flushing the deleted account or ever repeating its RGPD callable. */
export async function deleteAccountAndWipe(actor: AdmittedDeviceSession | null, password: string) {
  const changed = () => new Error('La sesión de la cuenta ha cambiado.');
  if (!actor) throw changed();
  const { uid } = actor;
  const { authIsCurrent, current } = captureActingSession(actor);
  if (!current()) throw changed();
  return serial(async () => {
    if (!current()) throw changed();

    const wipe = { uid, signOut: true };
    let dispatched = false;
    try {
      await repositories.auth.deleteAccount(
        password,
        (target) => {
          if (target !== uid || !current()) throw changed();
          nativeSessionAuthority.invalidateCopy();
          recordWipe(wipe, authIsCurrent);
          dispatched = true;
        },
        { uid, isCurrent: current },
      );
    } catch (error) {
      if (!dispatched) throw error;
      // Only explicit preflight codes/reasons prove the callable made no changes.
      const { code, details } = (error ?? {}) as { code?: unknown; details?: { reason?: unknown } };
      const status = typeof code === 'string' ? code.replace(/^functions\//, '') : null;
      if (
        status === 'unauthenticated' ||
        (status === 'permission-denied' && details?.reason === 'account_uid_mismatch') ||
        (status === 'invalid-argument' && details?.reason === 'account_delete_invalid_payload')
      ) {
        state().remove(PENDING_WIPE_KEY);
        pendingSignOutGuard = undefined;
        throw error;
      }
      showToast({
        tone: 'warning',
        priority: 2,
        message: 'No se ha podido confirmar el borrado de la cuenta.',
      });
      await wipeDevice(wipe, true);
      throw error;
    }

    // Mobile delegates sign-out to D3, with the original Auth authority checked at that step.
    await wipeDevice(wipe, true);
  });
}
