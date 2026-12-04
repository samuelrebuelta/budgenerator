import { Platform } from 'react-native';
import type { Bc3CopyIosNative } from './bc3CopyIos.internal';
import type { Bc3CopyBinding, Bc3CopyRetirement } from './bc3CopyRegistry.internal';

type IosAdapter = typeof import('./bc3CopyIos.internal');

type IosRetirement = Pick<Bc3CopyIosNative, 'fenceCopyProcess' | 'processRetirementStatus'>;

function isIosRetirement(value: unknown): value is IosRetirement {
  if (!value || typeof value !== 'object') return false;
  const module = value as Partial<IosRetirement>;
  return (
    typeof module.fenceCopyProcess === 'function' &&
    typeof module.processRetirementStatus === 'function'
  );
}

function isIosCopyModule(value: unknown): value is Bc3CopyIosNative {
  if (!isIosRetirement(value)) return false;
  const module = value as Partial<Bc3CopyIosNative>;
  return (
    typeof module.reserve === 'function' &&
    typeof module.choose === 'function' &&
    typeof module.write === 'function' &&
    typeof module.isCurrent === 'function' &&
    typeof module.revoke === 'function' &&
    typeof module.isCopyEnabled === 'function' &&
    typeof module.copyRetirementStatus === 'function'
  );
}

function readNativeModule(): unknown {
  // Metro keeps this literal require lazy.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
  return requireOptionalNativeModule<unknown>('BgBc3Copy');
}

function runProcessRetirement(step: keyof IosRetirement): Bc3CopyRetirement {
  if (Platform.OS !== 'ios') return 'unknown';
  try {
    const module = readNativeModule();
    if (isIosRetirement(module)) {
      const status = module[step]();
      if (status === 'drained' || status === 'pending') return status;
    }
  } catch {
    // Neither a missing ABI nor a failed probe is evidence of retirement.
  }
  return 'unknown';
}

export function fenceIosBc3CopyProcess(): Bc3CopyRetirement {
  return runProcessRetirement('fenceCopyProcess');
}

export function readIosBc3CopyProcessRetirement(): Bc3CopyRetirement {
  return runProcessRetirement('processRetirementStatus');
}

/** Probe only; does not reserve a lease, read session state or create a controller. */
export function loadIosBc3CopyBinding(enabled = false): Bc3CopyBinding | null {
  if (!enabled || Platform.OS !== 'ios') return null;

  try {
    const module = readNativeModule();
    if (!isIosCopyModule(module) || module.isCopyEnabled() !== true) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const adapter = require('./bc3CopyIos.internal') as IosAdapter;
    return adapter.createIosBc3CopyPort(module);
  } catch {
    return null;
  }
}
