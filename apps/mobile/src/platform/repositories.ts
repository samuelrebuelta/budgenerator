import { getAuth } from '@react-native-firebase/auth';
import { getFirestore } from '@react-native-firebase/firestore';
import { guardNetworkMutation } from '@bg/app-core/networkMutation';
import { isSessionCurrent } from '@bg/app-core/session';
import { createAuthRepository } from '@bg/firebase-api/auth';
import {
  createBudgetAcceptanceRepository,
  createBudgetRepository,
  trackAuthRevision,
} from '@bg/firebase-api/budget';
import { createCatalogRepository } from '@bg/firebase-api/catalog';
import { createNotificationsRepository } from '@bg/firebase-api/notifications';
import { createProfileRepository } from '@bg/firebase-api/profile';
import { createProjectRepository } from '@bg/firebase-api/project';
import { createQuoteEstimatorRepository } from '@bg/firebase-api/quoteEstimator';
import { createTemplateRepository } from '@bg/firebase-api/template';
import { createUserRepository } from '@bg/firebase-api/user';
import { createWorkforceRepository } from '@bg/firebase-api/workforce';
import { nativeAuthSdk, type NativeUser } from './authSdk';
import { nativeFirestoreSdk } from './firestoreSdk';
import { nativeFunctions } from './functions';
import { initFirebase } from './firebase';

/**
 * Shared repositories of `@bg/firebase-api` over React Native Firebase (BG-014 D2), with the
 * offline guard of `@bg/app-core` (BG-012 toast). The Firestore JS instance survives `terminate`
 * (RNFB recreates the native one on the next call), so `resetSession` does not rebuild them.
 */
export function createNativeRepositories() {
  initFirebase();
  const sdk = nativeFirestoreSdk;
  const database = getFirestore();
  const auth = getAuth();
  const guardMutation = guardNetworkMutation;
  return {
    async probeConnection(uid: string) {
      // Unlike getDoc, this never validates the service from the Firestore disk cache.
      await sdk.getDocFromServer(sdk.doc(database, 'users', uid));
    },
    auth: createAuthRepository<NativeUser>({
      sdk: nativeAuthSdk,
      auth,
      functions: nativeFunctions,
      guardMutation,
      signOutAfterDeletion: false,
    }),
    user: createUserRepository({ sdk, database, guardMutation }),
    budget: createBudgetRepository({
      sdk,
      database,
      guardMutation,
      currentUid: () => auth.currentUser?.uid,
      isShareSessionCurrent: isSessionCurrent,
      readAuthRevision: trackAuthRevision(auth.currentUser?.uid, (observe) => {
        nativeAuthSdk.onAuthStateChanged(auth, (user) => observe(user?.uid));
      }),
    }),
    budgetAcceptance: createBudgetAcceptanceRepository({ sdk, database, guardMutation }),
    catalog: createCatalogRepository({ sdk, database, guardMutation }),
    profile: createProfileRepository({ sdk, database, guardMutation }),
    project: createProjectRepository({ sdk, database, guardMutation }),
    quoteEstimator: createQuoteEstimatorRepository({
      sdk,
      database,
      functions: nativeFunctions,
      guardMutation,
    }),
    template: createTemplateRepository({ sdk, database, guardMutation }),
    workforce: createWorkforceRepository({ sdk, database, guardMutation }),
    notifications: createNotificationsRepository({ functions: nativeFunctions, guardMutation }),
  };
}

export type NativeRepositories = ReturnType<typeof createNativeRepositories>;
