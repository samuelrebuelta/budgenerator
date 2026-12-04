/* Build-time policy shared by Expo and Metro. No edition data is referenced here. */
const localHosts = ['127.0.0.1', '10.0.2.2'];
const portNames = [
  'EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT',
  'EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT',
  'EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT',
];
const defaultPorts = [9399, 8280, 5101];

const isPort = (port) => Number.isInteger(port) && port > 0 && port <= 65535;
const isDemoProject = (projectId) =>
  typeof projectId === 'string' && /^demo-[a-z0-9][a-z0-9-]*$/.test(projectId);

function isLocalSetupEmulator(os, host, ports) {
  return (
    (os === 'ios' ? host === '127.0.0.1' : os === 'android' && host === '10.0.2.2') &&
    ports.length === 3 &&
    ports.every(isPort) &&
    new Set(ports).size === ports.length
  );
}

function assertStarterRelease(env) {
  const mode = env.BG_STARTER_MODE ?? 'off';
  const requestedEdition = env.BG_STARTER_DEMO_EDITION;
  if (
    requestedEdition !== undefined &&
    (mode !== 'demo' || !['v1', 'v2'].includes(requestedEdition))
  ) {
    throw new Error('BG_STARTER_DEMO_EDITION solo admite v1 o v2 en modo demo.');
  }
  if (mode === 'off') return { mode };
  if (mode !== 'demo') throw new Error('BG_STARTER_MODE solo admite off o demo.');
  if (env.APP_VARIANT !== 'development' || !isDemoProject(env.BG_STARTER_PROJECT_ID)) {
    throw new Error('Demo requiere APP_VARIANT=development y un BG_STARTER_PROJECT_ID demo-*.');
  }
  if (env.BG_STARTER_EMBEDDED !== '1' || env.EAS_BUILD || env.EAS_BUILD_PROFILE) {
    throw new Error('Demo requiere BG_STARTER_EMBEDDED=1 para un binario Release local.');
  }
  if (
    env.EXPO_PUBLIC_EMULATOR_HOST !== undefined &&
    !localHosts.includes(env.EXPO_PUBLIC_EMULATOR_HOST)
  ) {
    throw new Error('Demo solo admite un host de emulador local IPv4.');
  }
  const ports = portNames.map((name, index) => {
    const raw = env[name];
    if (raw === undefined) return defaultPorts[index];
    const port = Number(raw);
    if (!isPort(port) || String(port) !== raw)
      throw new Error('Demo requiere puertos de emulador enteros entre 1 y 65535.');
    return port;
  });
  if (new Set(ports).size !== ports.length) throw new Error('Demo requiere puertos distintos.');
  return { mode, projectId: env.BG_STARTER_PROJECT_ID, edition: requestedEdition ?? 'v1', ports };
}

module.exports = { assertStarterRelease, isLocalSetupEmulator };
