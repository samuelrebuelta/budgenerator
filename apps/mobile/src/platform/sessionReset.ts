import { getAuth, signOut } from '@react-native-firebase/auth';
import { clearPersistence, getFirestore, terminate } from '@react-native-firebase/firestore';
import { connectFirestoreToEmulator } from './firebase';
import { deleteUserStorage } from './userStorage';
import { purgeBc3Files } from './bc3Files';
import { budgetJournalQa } from '@mobile/budget-journal-qa';

/**
 * Native operations that `resetSession` runs, injectable for tests. The order matters:
 * Firestore only clears its disk cache once terminated, and React Native Firebase drops the
 * native instance (and its emulator binding) on `terminate`, so development has to attach the
 * emulator again before the next read (spike D3, docs/specs/plans/2026-11-14-bg-014-spikes.md).
 */
export interface SessionResetPort {
  purgeBc3Files(uid: string): Promise<void>;
  purgeBudgetCreationJournal?(uid: string): void | Promise<void>;
  terminateFirestore(): Promise<void>;
  clearFirestorePersistence(): Promise<void>;
  /** Development: binds the fresh Firestore instance to the emulator again. */
  reattachFirestore(): void;
  deleteUserStorage(uid: string): void | Promise<void>;
  signOut(uid: string | null): Promise<void>;
}

export const nativeSessionResetPort: SessionResetPort = {
  purgeBc3Files,
  purgeBudgetCreationJournal: budgetJournalQa?.binding.purgeUid,
  terminateFirestore: () => terminate(getFirestore()),
  clearFirestorePersistence: () => clearPersistence(getFirestore()),
  reattachFirestore: connectFirestoreToEmulator,
  deleteUserStorage: async (uid) => {
    if (!(await deleteUserStorage(uid)))
      throw new Error('No se ha podido borrar el almacenamiento de la cuenta.');
  },
  // RNFB rejects `signOut` without a user (auth/no-current-user), unlike the web SDK.
  signOut: async (uid) => {
    const auth = getAuth();
    if (auth.currentUser && (!uid || auth.currentUser.uid === uid)) await signOut(auth);
  },
};

export type SessionResetStep =
  | 'purgeBc3Files'
  | 'purgeBudgetCreationJournal'
  | 'terminateFirestore'
  | 'clearFirestorePersistence'
  | 'reattachFirestore'
  | 'deleteUserStorage'
  | 'signOut';

export class SessionResetError extends Error {
  constructor(readonly failures: { step: SessionResetStep; error: unknown }[]) {
    super(
      `No se ha podido borrar por completo la sesión anterior (${failures
        .map(({ step }) => step)
        .join(', ')}).`,
    );
    this.name = 'SessionResetError';
  }
}

/**
 * Closes the session without leaving the previous account's data on the device (BG-014 D3,
 * BG-012 criterion 7): invalidate BC3 operations, then clean Firestore, MMKV and sign out.
 * Every step runs even if an earlier one fails, and sign-out always runs last; failures are
 * reported together so the caller can block the next sign-in until the device is clean.
 * The earlier steps of `prepareSignOut` (WriteQueue; push device and FCM token in phase 2) run
 * before it in `src/session/deviceSession.ts`. With `signOut: false` it only wipes the device:
 * used when another account is already signed in and the previous one left data behind.
 */
export async function resetSession(
  uid: string | null,
  port: SessionResetPort = nativeSessionResetPort,
  {
    signOut: endSession = true,
    canSignOut,
  }: { signOut?: boolean; canSignOut?: () => boolean } = {},
): Promise<void> {
  const failures: { step: SessionResetStep; error: unknown }[] = [];
  const run = async (step: SessionResetStep, action: () => unknown) => {
    try {
      await action();
    } catch (error) {
      failures.push({ step, error });
    }
  };

  if (uid) await run('purgeBc3Files', () => port.purgeBc3Files(uid));
  if (uid && port.purgeBudgetCreationJournal)
    await run('purgeBudgetCreationJournal', () => port.purgeBudgetCreationJournal?.(uid));
  await run('terminateFirestore', () => port.terminateFirestore());
  // Clearing needs a terminated instance; skip it if terminate failed (it would throw anyway).
  if (!failures.some(({ step }) => step === 'terminateFirestore'))
    await run('clearFirestorePersistence', () => port.clearFirestorePersistence());
  await run('reattachFirestore', () => port.reattachFirestore());
  if (uid) await run('deleteUserStorage', () => port.deleteUserStorage(uid));
  if (endSession && (!canSignOut || canSignOut())) await run('signOut', () => port.signOut(uid));

  if (failures.length) throw new SessionResetError(failures);
}
