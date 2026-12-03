import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { firebaseApp, useFirebaseEmulators, webFirebaseEmulatorEndpoints } from './app';

export const auth = getAuth(firebaseApp);

if (useFirebaseEmulators)
  connectAuthEmulator(auth, webFirebaseEmulatorEndpoints.authUrl, { disableWarnings: true });
