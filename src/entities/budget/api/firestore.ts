import type { DocumentReference } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { createBudgetRepository, trackAuthRevision } from '@bg/firebase-api/budget';
import { db, auth } from '@/shared/firebase/config';
import { webFirestoreSdk } from '@/shared/firebase/firestoreSdk';
import { guardNetworkMutation } from '@/shared/lib/networkMutation';
import { isSessionCurrent } from '@/shared/model/session';

export type { BudgetRoot } from '@bg/firebase-api/storedDocument';
export type { SharedBudget } from '@bg/firebase-api/budget';
export { recordFromStored } from '@bg/firebase-api/budget';

let readShareAuthRevision: (() => number) | undefined;

/** Web binding of the shared budget repository (`@bg/firebase-api`, BG-014 D2). */
const repository = createBudgetRepository({
  sdk: webFirestoreSdk,
  database: db,
  guardMutation: guardNetworkMutation,
  currentUid: () => auth.currentUser?.uid,
  isShareSessionCurrent: isSessionCurrent,
  readAuthRevision: () =>
    (readShareAuthRevision ??= trackAuthRevision(auth.currentUser?.uid, (observe) => {
      onAuthStateChanged(auth, (user) => observe(user?.uid));
    }))(),
});

export const budgetRef = repository.budgetRef as (uid: string, id: string) => DocumentReference;
export const {
  fetchBudget,
  fetchBudgets,
  fetchBudgetOverlay,
  fetchBudgetConsultation,
  saveBudget,
  deleteBudgetDoc,
  beginBudgetShare,
  readBudgetForShare,
  createBudget,
  shareBudget,
  revokeSharedBudget,
  fetchSharedBudget,
} = repository;
