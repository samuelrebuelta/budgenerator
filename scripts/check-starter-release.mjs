import { readFileSync } from 'node:fs';
import {
  isStarterDemoEnvironment,
  resolveStarterDemoEdition,
} from '../packages/domain/src/catalog/starter/releaseEnvironment.ts';
import {
  invalidDemoEmulatorEndpoint,
  resolveWebFirebaseEmulatorEndpoints,
} from '../src/shared/firebase/emulatorEndpoints.ts';

const manifestFile = new URL(
  '../packages/domain/src/catalog/starter/release.json',
  import.meta.url,
);
const acceptedAspects = ['price', 'cost', 'scope', 'reference', 'sources'];

function fail(message) {
  throw new Error(`BG-015: ${message}`);
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isUtcTimestamp(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)
  )
    return false;
  const timestamp = new Date(value);
  return (
    !Number.isNaN(timestamp.getTime()) &&
    timestamp.toISOString().slice(0, 19) === value.slice(0, 19)
  );
}

function isSha256(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export function assertStarterRelease({ mode, projectId, usesEmulators, manifest, contentDigest }) {
  if (mode === 'off') return;
  if (mode === 'demo') {
    if (!isStarterDemoEnvironment({ projectId, usesEmulators }))
      fail('La edición demo requiere un proyecto demo-* y los emuladores activos.');
    return;
  }
  if (mode !== 'official') fail(`Modo de catálogo base desconocido: ${mode}.`);

  if (manifest?.status !== 'approved')
    fail('La edición oficial no está aprobada en el manifiesto.');
  if (!Number.isSafeInteger(manifest.version) || manifest.version < 1)
    fail('La versión oficial no es válida.');
  if (!hasText(manifest.reference)) fail('Falta la referencia oficial.');
  if (!isUtcTimestamp(manifest.autoFromUtc))
    fail('El corte oficial debe ser una fecha UTC válida.');

  const { approval } = manifest;
  if (!approval) fail('Falta la aprobación de la edición oficial.');
  if (!isUtcTimestamp(approval.dateUtc)) fail('La fecha de aprobación debe ser UTC y válida.');
  if (!hasText(approval.responsible)) fail('Falta el responsable de la aprobación.');
  for (const aspect of acceptedAspects)
    if (approval[aspect] !== true) fail(`Falta la aprobación de ${aspect}.`);
  if (
    !isSha256(contentDigest) ||
    !isSha256(approval.contentDigest) ||
    contentDigest !== approval.contentDigest
  )
    fail('El digest SHA-256 de los datos y sus fuentes no coincide con la aprobación.');

  // This pilot ships no official dataset or verified coverage of the 16 trades.
  fail('El piloto no permite publicar una edición oficial.');
}

function readManifest() {
  try {
    return JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch {
    fail('No se pudo leer el manifiesto de la edición oficial.');
  }
}

export function validateWebStarterRelease(env) {
  const mode = env.VITE_STARTER_RELEASE_MODE ?? 'off';
  assertStarterRelease({
    mode,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    usesEmulators: env.VITE_USE_FIREBASE_EMULATORS === 'true',
    manifest: mode === 'official' ? readManifest() : undefined,
    // Not supplied by environment variables: there is no official data/source artifact yet.
    contentDigest: undefined,
  });
  resolveStarterDemoEdition(mode, env.VITE_STARTER_DEMO_EDITION);
  if (mode === 'demo') {
    const invalid = invalidDemoEmulatorEndpoint(resolveWebFirebaseEmulatorEndpoints(env));
    if (invalid) fail(`El endpoint demo de ${invalid} debe usar loopback y un puerto válido.`);
  }
  return mode;
}

export function validateStarterDeploy(env) {
  const mode = validateWebStarterRelease(env);
  if (mode !== 'off') fail('La edición demo es local y no se puede desplegar.');
  return mode;
}
