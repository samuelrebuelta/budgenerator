import { Platform } from 'react-native';
import type { Bc3CopyPort } from './bc3Copy.internal';
import type { Bc3CopyIosNative } from './bc3CopyIos.internal';
import type { Bc3CopyBinding } from './bc3CopyRegistry.internal';

type SharedBridge = Omit<
  Bc3CopyIosNative,
  'choose' | 'copyRetirementStatus' | 'fenceCopyProcess' | 'processRetirementStatus'
>;
type NativeRetirement = 'unknown' | 'revoked' | 'drained' | 'unconfirmed';

interface DownloadsNative extends SharedBridge {
  choose(lease: string, subfolder: string, basename: string): unknown;
  copyRetirementStatus(lease: string): NativeRetirement;
  fenceCopyProcess(): NativeRetirement;
  processRetirementStatus(): NativeRetirement;
}

/** In-app selection seam. No URI, picker grant, default folder or retained destination. */
export interface AndroidBc3DestinationSelection {
  chooseSubfolder(): Promise<string | null>;
  confirmDestination(destination: { subfolder: string; name: string }): Promise<boolean>;
}

const methods = [
  'isCopyEnabled',
  'reserve',
  'choose',
  'write',
  'isCurrent',
  'revoke',
  'copyRetirementStatus',
  'fenceCopyProcess',
  'processRetirementStatus',
] as const satisfies readonly (keyof DownloadsNative)[];

const capability = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const invalidSubfolderCharacter = /[^\p{L}\p{M}\p{N} _.-]/u;
const unavailable = () => new Error('BC3 copy is not available');

/** The common serializer emits an ASCII basename; repair only its Android boundary. */
function androidBasename(fileName: string): string {
  if (!fileName.endsWith('.bc3') || /[^A-Za-z0-9 _.-]/.test(fileName)) throw unavailable();
  const stem = fileName
    .slice(0, -4)
    .replace(/^[. ]+/, '')
    .slice(0, 100)
    .replace(/(?:\.bc3|[. ])+$/i, '');
  return `${stem || 'documento'}.bc3`;
}

function isDownloadsNative(value: unknown): value is DownloadsNative {
  return (
    !!value &&
    typeof value === 'object' &&
    methods.every((method) => typeof (value as Partial<DownloadsNative>)[method] === 'function')
  );
}

function isProposedFile(name: unknown, basename: string): name is string {
  const prefix = `${basename.slice(0, -4)}-`;
  return (
    basename.endsWith('.bc3') &&
    typeof name === 'string' &&
    name.startsWith(prefix) &&
    name.length === prefix.length + 36 &&
    /^[0-9a-f]{32}\.bc3$/.test(name.slice(prefix.length))
  );
}

function createAndroidBinding(
  native: DownloadsNative,
  selection: AndroidBc3DestinationSelection,
): Bc3CopyBinding {
  // The audited lease/retirement adapter can be reused as-is; only destination negotiation differs.
  let binding: Bc3CopyBinding | undefined;
  let active: Parameters<Bc3CopyPort['revoke']>[0] | undefined;
  let stopped = false;
  let reservationRefused = false;
  let quarantined = false;
  function readRetirement(state: NativeRetirement) {
    if (state === 'unconfirmed') quarantined = true;
    return quarantined ? 'unknown' : state === 'revoked' || state === 'drained' ? state : 'unknown';
  }
  // Used only when reserve did not hand JS a verifiable lease. A generic process
  // reply cannot discharge that attempt, even if the answering process is idle.
  const readProcess = (state: NativeRetirement) =>
    readRetirement(state) === 'revoked' ? 'pending' : 'unknown';

  const port: Bc3CopyPort = {
    async chooseDestination(operation, fileName) {
      if (binding || stopped) throw unavailable();
      const adapted = androidBasename(fileName);
      active = operation;
      let basename: string | undefined = adapted;
      const { createIosBc3CopyPort } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('./bc3CopyIos.internal') as typeof import('./bc3CopyIos.internal');
      function ensureCurrent(lease: string) {
        if (stopped || native.isCurrent(lease) !== true) throw unavailable();
      }
      binding = createIosBc3CopyPort({
        isCopyEnabled: () => native.isCopyEnabled(),
        reserve() {
          const lease = native.reserve();
          reservationRefused = lease === null;
          return lease;
        },
        async choose(lease) {
          const requested = basename;
          basename = undefined;
          if (!requested) throw unavailable();
          ensureCurrent(lease);
          const subfolder = await selection.chooseSubfolder();
          ensureCurrent(lease);
          if (subfolder === null) return { status: 'cancelled' };
          if (
            typeof subfolder !== 'string' ||
            !subfolder.length ||
            subfolder.length > 100 ||
            invalidSubfolderCharacter.test(subfolder) ||
            /^[. ]|[. ]$/.test(subfolder) ||
            subfolder !== subfolder.normalize('NFC')
          )
            throw unavailable();
          const chosen = native.choose(lease, subfolder, requested) as {
            status?: unknown;
            token?: unknown;
            name?: unknown;
          } | null;
          if (
            chosen?.status !== 'selected' ||
            typeof chosen.token !== 'string' ||
            !capability.test(chosen.token) ||
            !isProposedFile(chosen.name, requested)
          )
            throw unavailable();
          ensureCurrent(lease);
          const confirmed = await selection.confirmDestination({ subfolder, name: chosen.name });
          ensureCurrent(lease);
          return confirmed === true
            ? { status: 'selected', token: chosen.token }
            : { status: 'cancelled' };
        },
        async write(lease, token, basename, bytes) {
          const result = await native.write(lease, token, basename, bytes);
          if (result === 'cleanupUnconfirmed') quarantined = true;
          return result;
        },
        isCurrent: (lease) => native.isCurrent(lease) === true,
        revoke: (lease) => native.revoke(lease),
        copyRetirementStatus: (lease) => readRetirement(native.copyRetirementStatus(lease)),
        fenceCopyProcess: () => readProcess(native.fenceCopyProcess()),
        processRetirementStatus: () => readProcess(native.processRetirementStatus()),
      });
      try {
        return await binding.port.chooseDestination(operation, adapted);
      } finally {
        basename = undefined;
      }
    },
    async admit(operation, destination) {
      return !stopped && (await binding?.port.admit(operation, destination)) === true;
    },
    async writeAndClose(operation, destination, bytes) {
      if (stopped || !binding) throw unavailable();
      return binding.port.writeAndClose(operation, destination, bytes);
    },
    revoke(operation) {
      if (active === operation) {
        stopped = true;
        active = undefined;
      }
      return binding?.port.revoke(operation) ?? true;
    },
  };

  return {
    port,
    invalidate() {
      stopped = true;
      active = undefined;
      binding?.invalidate();
    },
    retirementStatus() {
      if (quarantined || reservationRefused) return 'unknown';
      // Only local readiness of a binding constructed after the positive admission probe,
      // before it could call reserve. Never retirement evidence for a native process.
      return binding?.retirementStatus() ?? 'drained';
    },
  };
}

/** OFF and absent ABI never reserve, select a destination or write. Not wired to the action. */
export function loadAndroidBc3CopyBinding(
  selection: AndroidBc3DestinationSelection,
  enabled = false,
): Bc3CopyBinding | null {
  if (
    !enabled ||
    Platform.OS !== 'android' ||
    typeof Platform.Version !== 'number' ||
    !Number.isInteger(Platform.Version) ||
    Platform.Version < 33
  )
    return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
    const native = requireOptionalNativeModule<unknown>('Bg018DownloadsCopy');
    if (!isDownloadsNative(native) || native.isCopyEnabled() !== true) return null;
    return createAndroidBinding(native, selection);
  } catch {
    return null;
  }
}
