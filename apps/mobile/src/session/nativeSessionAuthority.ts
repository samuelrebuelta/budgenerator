import { createStore } from 'zustand/vanilla';
import { fenceMobileBc3Copy } from '../platform/bc3CopyRuntime.internal';

type CopyIsolation = 'clear' | 'isolated' | 'unknown';

export type AdmittedDeviceSession = Readonly<{ uid: string; incarnation: symbol }>;

interface NativeSessionAuthorityPorts {
  /** Synchronous logical invalidation only: its return is not retirement evidence. */
  fenceCopy(): void;
  /** Optional exact, durable evidence. Never install a process/PID/timeout-based probe here. */
  readCopyIsolation?(): CopyIsolation;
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

  function isolation(): CopyIsolation {
    try {
      const status = !copyFenceFailed && readCopyIsolation?.();
      if (status === 'clear' || status === 'isolated') return status;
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
      // Product has never admitted a copy. No durable port is composed, and OFF is not evidence
      // that an installed port's debt disappeared. An installed but unreadable port fails closed.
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

// Reuse the local registry. Do not mount the detector, read a process status or install a debt
// backend until the native protocol can prove exact settlement. Product export stays OFF.
export const nativeSessionAuthority = createNativeSessionAuthority({
  fenceCopy: () => fenceMobileBc3Copy(),
});
