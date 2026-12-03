import { Platform } from 'react-native';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';
import type { Bc3CopyPort, CopyDestination } from './bc3Copy.internal';
import type { Bc3CopyBinding } from './bc3CopyRegistry.internal';

/** Native ABI of `modules/bg-bc3-share` (Android only). */
export interface Bc3ShareNative {
  isShareAvailable(): boolean;
  prepare(basename: string, bytes: Uint8Array, sha256: string): Promise<string | null>;
  discard(token: string): boolean;
  discardAll(): boolean;
  /** Exact evidence: no pending copy left that no live token owns. */
  isolation(): string;
  share(token: string, title: string): 'launched' | 'failed';
}

type Operation = Parameters<Bc3CopyPort['revoke']>[0];

const methods = [
  'isShareAvailable',
  'prepare',
  'discard',
  'discardAll',
  'isolation',
  'share',
] as const;
const token = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const SHARE_TITLE = 'Compartir copia BC3';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes)));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isShareNative(value: unknown): value is Bc3ShareNative {
  return (
    !!value &&
    typeof value === 'object' &&
    methods.every((method) => typeof (value as Record<string, unknown>)[method] === 'function')
  );
}

/** Same ASCII boundary as the native store: `^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}\.bc3$`. */
export function shareBasename(fileName: string): string {
  if (!fileName.endsWith('.bc3') || /[^A-Za-z0-9 _.-]/.test(fileName))
    throw new Error('BC3 share is not available');
  const stem = fileName
    .slice(0, -4)
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 96)
    .replace(/[. ]+$/, '')
    .replace(/\.\.+/g, '.');
  return `${stem || 'documento'}.bc3`;
}

/**
 * «Compartir copia BC3». The controller's `writeAndClose` hands the exact serialized bytes to
 * native code, which writes them to a new private file and verifies them before the share sheet
 * opens. `closed` means «verified and offered», never «saved»: the receiving app decides.
 * A revoked operation (session, document, focus or background change) never opens the sheet.
 */
export function createAndroidBc3ShareBinding(native: Bc3ShareNative): Bc3CopyBinding {
  let active: Operation | undefined;
  let stopped = false;
  let pending: string | undefined;
  const destinations = new WeakMap<object, string>();

  const discardPending = () => {
    const prepared = pending;
    pending = undefined;
    if (!prepared) return true;
    try {
      return native.discard(prepared) === true;
    } catch {
      return false;
    }
  };
  const isLive = (operation: Operation) => !stopped && active === operation;

  const port: Bc3CopyPort = {
    async chooseDestination(operation, fileName) {
      if (stopped || active) throw new Error('BC3 share is not available');
      const basename = shareBasename(fileName);
      active = operation;
      // No picker, folder or URI: the only destination is the share sheet opened after writing.
      const destination = Object.freeze({}) as CopyDestination;
      destinations.set(destination, basename);
      return destination;
    },
    async admit(operation, destination) {
      return isLive(operation) && destinations.has(destination);
    },
    async writeAndClose(operation, destination, bytes) {
      const basename = destinations.get(destination);
      if (!isLive(operation) || !basename) return 'incomplete';
      destinations.delete(destination);
      const expected = await sha256Hex(bytes);
      if (!isLive(operation)) return 'incomplete';
      const prepared = await native.prepare(basename, bytes, expected);
      if (typeof prepared !== 'string' || !token.test(prepared)) return 'incomplete';
      pending = prepared;
      if (!isLive(operation)) {
        discardPending();
        return 'incomplete';
      }
      pending = undefined;
      return native.share(prepared, SHARE_TITLE) === 'launched' ? 'closed' : 'incomplete';
    },
    revoke(operation) {
      if (active === operation) active = undefined;
      return discardPending();
    },
  };
  return {
    port,
    invalidate() {
      stopped = true;
      active = undefined;
      if (!discardPending()) throw new Error('BC3 share cleanup is not confirmed');
    },
    retirementStatus: () => (pending ? 'pending' : 'drained'),
  };
}

function readShareNative(): Bc3ShareNative | null {
  if (Platform.OS !== 'android') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
    const native = requireOptionalNativeModule<unknown>('Bg018Bc3Share');
    return isShareNative(native) && native.isShareAvailable() === true ? native : null;
  } catch {
    return null;
  }
}

/** Android 8+ with the native module present. OFF unless the caller enables it explicitly. */
export function loadAndroidBc3ShareBinding(enabled = false): Bc3CopyBinding | null {
  if (!enabled) return null;
  const native = readShareNative();
  return native ? createAndroidBc3ShareBinding(native) : null;
}

/** Whether this binary ships the share module: decides if its isolation port is installed. */
export function hasAndroidBc3Share(): boolean {
  return readShareNative() !== null;
}

/**
 * Durable isolation evidence from native storage, read without waiting for I/O of another app.
 * Anything but an exact `clear` (missing module, exception, malformed answer) is `unknown`.
 */
export function readAndroidBc3ShareIsolation(): 'clear' | 'unknown' {
  try {
    return readShareNative()?.isolation() === 'clear' ? 'clear' : 'unknown';
  } catch {
    return 'unknown';
  }
}
