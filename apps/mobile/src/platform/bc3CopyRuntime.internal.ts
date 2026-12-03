import type { Bc3CopyRetirement, Bc3CopySource } from './bc3CopyRegistry.internal';

type RegistryModule = typeof import('./bc3CopyRegistry.internal');
type BindingModule = typeof import('./bc3CopyBinding.internal');

let registry: ReturnType<RegistryModule['createBc3CopyRegistry']> | undefined;

/** No UI caller until the session authority and native retirement ABI are integrated. */
export function openMobileBc3Copy(source: Bc3CopySource, enabled = false) {
  if (!enabled) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { loadIosBc3CopyBinding } = require('./bc3CopyBinding.internal') as BindingModule;
  if (registry) return registry.open(source, () => loadIosBc3CopyBinding(true));
  const binding = loadIosBc3CopyBinding(true);
  if (!binding) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createBc3CopyRegistry } = require('./bc3CopyRegistry.internal') as RegistryModule;
  registry = createBc3CopyRegistry();
  return registry.open(source, () => binding);
}

/** Android «Compartir copia BC3»: same registry, review and D3 fence; no picker or folder. */
export function openAndroidBc3Share(source: Bc3CopySource, enabled = false) {
  if (!enabled) return null;
  const { loadAndroidBc3ShareBinding } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('./bc3ShareAndroid.internal') as typeof import('./bc3ShareAndroid.internal');
  if (!registry) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createBc3CopyRegistry } = require('./bc3CopyRegistry.internal') as RegistryModule;
    registry = createBc3CopyRegistry();
  }
  return registry.open(source, () => loadAndroidBc3ShareBinding(true));
}

/** Local lifecycle only, not process evidence. OFF does not load any exporter dependency. */
export function fenceMobileBc3Copy(): Bc3CopyRetirement {
  return registry?.fence() ?? 'unknown';
}

/** Terminal native fence. Do not use for blur/background; not wired into D3. */
export function fenceMobileBc3CopyProcess(): Bc3CopyRetirement {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { fenceIosBc3CopyProcess } = require('./bc3CopyBinding.internal') as BindingModule;
  const status = fenceIosBc3CopyProcess();
  registry?.fence(); // Also silence any current JS delivery, without waiting for native I/O.
  return status;
}

/** Evidence for this process only, not for a journal recovered after losing continuity. */
export function readMobileBc3CopyProcessRetirement(): Bc3CopyRetirement {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readIosBc3CopyProcessRetirement } = require('./bc3CopyBinding.internal') as BindingModule;
  return readIosBc3CopyProcessRetirement();
}
