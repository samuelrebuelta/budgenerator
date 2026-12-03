import {
  isStarterDemoEnvironment,
  resolveStarterDemoEdition,
} from '@bg/domain/catalog/starter/releaseEnvironment';
import type { StarterDataset } from '@bg/domain/catalog/starter/version';
import {
  firebaseApp,
  useFirebaseEmulators,
  webFirebaseEmulatorEndpoints,
} from '@/shared/firebase/app';
import { invalidDemoEmulatorEndpoint } from '@/shared/firebase/emulatorEndpoints';

export function readDemoStarterDataset(dataset: StarterDataset): StarterDataset | null {
  const edition = resolveStarterDemoEdition(
    import.meta.env.VITE_STARTER_RELEASE_MODE,
    import.meta.env.VITE_STARTER_DEMO_EDITION,
  );
  return edition === `v${dataset.version}` &&
    isStarterDemoEnvironment({
      expectedProjectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '',
      projectId: firebaseApp.options.projectId,
      usesEmulators: useFirebaseEmulators,
    }) &&
    !invalidDemoEmulatorEndpoint(webFirebaseEmulatorEndpoints)
    ? dataset
    : null;
}
