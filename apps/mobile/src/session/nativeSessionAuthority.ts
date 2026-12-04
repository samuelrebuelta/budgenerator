import { Platform } from 'react-native';
import { createStore } from 'zustand/vanilla';
import { fenceMobileBc3Copy } from '../platform/bc3CopyRuntime.internal';

type CopyIsolation = 'clear' | 'isolated' | 'unknown';
/** `none`: this binary composes no copy port, so there is no copy debt to prove or fence. */
type CopyPortIsolation = CopyIsolation | 'none';

export type AdmittedDeviceSession = Readonly<{ uid: string; incarnation: symbol }>;

interface NativeSessionAuthorityPorts {
  /** Synchronous logical invalidation only: its return is not retirement evidence. */
  fenceCopy(): void;
  /** Optional exact, durable evidence. Never install a process/PID/timeout-based probe here. */
  readCopyIsolation?(): CopyPortIsolation;
}

export function createNativeSessionAuthority({
  fenceCopy,
  readCopyIsolation,
}: NativeSessionAuthorityPorts) {
  let incarnation: symbol | undefined;
  let uid: string | null = null;
  let operation = Symbol();
  let replacing = false;
  let admitted: AdmittedDeviceSession | null = null;
  let reconciled: symbol | undefined;
  let copyFenceFailed = false;
  const recovery = createStore<symbol>()(() => Symbol());

  function invalidateCopy() {
    reconciled = undefined;
    try {
      fenceCopy();
      copyFenceFailed = false;
    } catch {
      copyFenceFailed = true;
    }
  }

  function isolation(): CopyPortIsolation {
    try {
      const status = readCopyIsolation?.();
      if (status === 'none') return status;
      if (!copyFenceFailed && (status === 'clear' || status === 'isolated')) return status;
    } catch {
      // Do not surface native diagnostics or infer clean from an unavailable probe.
    }
    return 'unknown';
  }

  return {
    incarnation: () => incarnation,
    captureOperation() {
      const captured = operation;
      return () => captured === operation;
    },
    beforeAuthReplacement() {
      operation = Symbol();
      replacing = true;
      admitted = null;
      invalidateCopy();
    },
    recoverAuthReplacement() {
      operation = Symbol();
      replacing = false;
      recovery.setState(operation, true);
    },
    subscribeRecovery: recovery.subscribe,
    recovery: recovery.getState,
    observeAuth(nextUid: string | null) {
      operation = Symbol();
      incarnation = Symbol();
      uid = nextUid;
      replacing = false;
      admitted = null;
      invalidateCopy();
      return incarnation;
    },
    canReconcile: () => !replacing,
    admit(nextUid: string | null): AdmittedDeviceSession | null {
      if (replacing || !nextUid || uid !== nextUid || !incarnation) return null;
      return (admitted ??= Object.freeze({ uid, incarnation }));
    },
    clearAdmission() {
      admitted = null;
    },
    captureAdmission(expectedUid: string) {
      const actor = admitted;
      const captured = operation;
      return () =>
        !!actor && actor.uid === expectedUid && actor === admitted && captured === operation;
    },
    isAdmitted: (session: AdmittedDeviceSession) => admitted === session,
    invalidateCopy,
    assertPrivateAdmission() {
      // OFF is not evidence that an installed port's debt disappeared: an installed but
      // unreadable port fails closed.
      if (readCopyIsolation && isolation() === 'unknown')
        throw new Error('No se puede confirmar el aislamiento de la copia BC3 anterior.');
    },
    markReconciled(expected: symbol | undefined) {
      if (uid && expected === incarnation) reconciled = expected;
    },
    readCopyIncarnation() {
      return reconciled && isolation() === 'clear' ? reconciled : null;
    },
  };
}

/**
 * Android «Compartir copia BC3» is the only composed copy port: its native store proves that no
 * pending copy survives outside a live token, so its isolation is exact. iOS keeps no port, so
 * its copy stays OFF (`readCopyIncarnation` is always null there).
 */
function readAndroidShareIsolation(): CopyPortIsolation {
  if (Platform.OS !== 'android') return 'none';
  const share =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../platform/bc3ShareAndroid.internal') as typeof import('../platform/bc3ShareAndroid.internal');
  // Probed on demand (admission, copy session), never while the module graph loads.
  return share.hasAndroidBc3Share() ? share.readAndroidBc3ShareIsolation() : 'none';
}

export const nativeSessionAuthority = createNativeSessionAuthority({
  fenceCopy: () => fenceMobileBc3Copy(),
  readCopyIsolation: readAndroidShareIsolation,
});
