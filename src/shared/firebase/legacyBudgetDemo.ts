import { LEGACY_BUDGET_DEMO_PROJECT } from '@bg/app-core/budgetConsultation';
import {
  invalidDemoEmulatorEndpoint,
  resolveWebFirebaseEmulatorEndpoints,
} from './emulatorEndpoints';

export const budgetConsultationEnabled =
  import.meta.env.VITE_BG020_LEGACY_DEMO === 'true' &&
  import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true' &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === LEGACY_BUDGET_DEMO_PROJECT &&
  typeof location !== 'undefined' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
  !invalidDemoEmulatorEndpoint(
    resolveWebFirebaseEmulatorEndpoints({
      VITE_FIREBASE_AUTH_EMULATOR_URL: import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL,
      VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST,
      VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT,
      VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT: import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT,
    }),
  );
