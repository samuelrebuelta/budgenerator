import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { firebaseApp, useFirebaseEmulators, webFirebaseEmulatorEndpoints } from './app';

function createFirestore(): Firestore {
  const db = getFirestore(firebaseApp);
  if (useFirebaseEmulators)
    connectFirestoreEmulator(
      db,
      webFirebaseEmulatorEndpoints.firestoreHost,
      Number(webFirebaseEmulatorEndpoints.firestorePort),
    );
  return db;
}

// Pure so that modules which only need Auth (login, public routes) do not pull Firestore.
export const db = /* @__PURE__ */ createFirestore();
