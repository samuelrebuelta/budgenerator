import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
  type Functions,
} from 'firebase/functions';
import type { FunctionsPort } from '@bg/firebase-api/functionsPort';
import { firebaseApp, useFirebaseEmulators, webFirebaseEmulatorEndpoints } from './app';

/** Must match `FUNCTION_REGION` in functions/src/core/config.ts (same region as Firestore). */
export const FUNCTIONS_REGION =
  (import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION as string | undefined) || 'europe-southwest1';

function createFunctions(): Functions {
  const functions = getFunctions(firebaseApp, FUNCTIONS_REGION);
  if (useFirebaseEmulators)
    connectFunctionsEmulator(
      functions,
      webFirebaseEmulatorEndpoints.functionsHost,
      Number(webFirebaseEmulatorEndpoints.functionsPort),
    );
  return functions;
}

export const functions = /* @__PURE__ */ createFunctions();

/** Callables of the web Functions instance for the shared repositories (`@bg/firebase-api`). */
export const webFunctions: FunctionsPort = {
  httpsCallable: (name, options) => httpsCallable(functions, name, options),
};
