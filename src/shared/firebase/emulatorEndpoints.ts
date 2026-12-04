export function resolveWebFirebaseEmulatorEndpoints(env: {
  VITE_FIREBASE_AUTH_EMULATOR_URL?: string;
  VITE_FIREBASE_FIRESTORE_EMULATOR_HOST?: string;
  VITE_FIREBASE_FIRESTORE_EMULATOR_PORT?: string;
  VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT?: string;
}) {
  return {
    authUrl: env.VITE_FIREBASE_AUTH_EMULATOR_URL ?? 'http://127.0.0.1:9399',
    firestoreHost: env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST ?? '127.0.0.1',
    firestorePort: env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT ?? '8280',
    // The web Functions adapter never takes a host override.
    functionsHost: '127.0.0.1',
    functionsPort: env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT ?? '5101',
  };
}

type EmulatorEndpoints = ReturnType<typeof resolveWebFirebaseEmulatorEndpoints>;

function isPort(value: string) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 && String(port) === value;
}

export function invalidDemoEmulatorEndpoint(endpoints: EmulatorEndpoints): string | undefined {
  const { authUrl, firestoreHost, firestorePort, functionsHost, functionsPort } = endpoints;
  // Match the exact input the SDK receives before any WHATWG URL rewriting or DNS.
  const auth = /^http:\/\/(?:127\.0\.0\.1|\[::1\]):([0-9]{1,5})\/?$/.exec(authUrl);
  if (!auth || auth[0] !== authUrl || !auth[1] || !isPort(auth[1]))
    return 'VITE_FIREBASE_AUTH_EMULATOR_URL';
  if (firestoreHost !== '127.0.0.1' && firestoreHost !== '[::1]')
    return 'VITE_FIREBASE_FIRESTORE_EMULATOR_HOST';
  if (!isPort(firestorePort)) return 'VITE_FIREBASE_FIRESTORE_EMULATOR_PORT';
  if (functionsHost !== '127.0.0.1') return 'host de Functions';
  if (!isPort(functionsPort)) return 'VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT';
}
