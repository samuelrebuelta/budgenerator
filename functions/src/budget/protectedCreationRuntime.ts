const projectId = 'demo-bg018-protected-creation';

export interface ProtectedCreationRuntime {
  /** Supplied by trusted composition, never by the request. No process.env read on import. */
  env: Readonly<Record<string, string | undefined>>;
  /** Exact, explicitly approved loopback endpoints; no defaults or discovery. */
  endpoints: Readonly<{ firestore: string; auth: string }>;
}

function loopback(endpoint: string) {
  return /^127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(endpoint) && Number(endpoint.slice(10)) <= 65535;
}

export function protectedCreationEnabled(
  { env, endpoints }: ProtectedCreationRuntime,
  operation: 'read' | 'write',
) {
  if (
    env.BG018_PROTECTED_CREATION_READ !== projectId ||
    (operation === 'write' && env.BG018_PROTECTED_CREATION_WRITE !== projectId) ||
    env.FUNCTIONS_EMULATOR !== 'true' ||
    env.GCLOUD_PROJECT !== projectId ||
    (env.GOOGLE_CLOUD_PROJECT !== undefined && env.GOOGLE_CLOUD_PROJECT !== projectId) ||
    !loopback(endpoints.firestore) ||
    !loopback(endpoints.auth) ||
    env.FIRESTORE_EMULATOR_HOST !== endpoints.firestore ||
    env.FIREBASE_AUTH_EMULATOR_HOST !== endpoints.auth
  )
    return false;
  try {
    return JSON.parse(env.FIREBASE_CONFIG ?? '{}')?.projectId === projectId;
  } catch {
    return false;
  }
}
