import type { Bc3CopyPort, CopyDestination } from './bc3Copy.internal';

type Selection =
  { status: 'selected'; token: string } | { status: 'cancelled' | 'denied' | 'revoked' };

type WriteResult = 'completed' | 'revoked' | 'collision' | 'failed' | 'cleanupUnconfirmed';
type LeaseRetirement = 'unknown' | 'revoked' | 'drained';
type ProcessRetirement = 'unknown' | 'pending' | 'drained';

/** Internal Expo bridge. No events, destination URLs, identity or review metadata. */
export interface Bc3CopyIosNative {
  isCopyEnabled(): boolean;
  reserve(): string | null;
  choose(lease: string): Promise<Selection>;
  write(lease: string, token: string, fileName: string, bytes: Uint8Array): Promise<WriteResult>;
  isCurrent(lease: string): boolean;
  revoke(lease: string): boolean;
  copyRetirementStatus(lease: string): LeaseRetirement;
  fenceCopyProcess(): ProcessRetirement;
  processRetirementStatus(): ProcessRetirement;
}

type Operation = Parameters<Bc3CopyPort['revoke']>[0];
const capabilityPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** One binding per focus and session generation. Never reuse it after invalidate(). */
export function createIosBc3CopyPort(native: Bc3CopyIosNative) {
  let invalidated = false;
  let reserving = false;
  let reserveUnconfirmed = false;
  let processFenceAcknowledged = false;
  let revoking = false;
  let leaseToRevoke: { operation: Operation; lease: string } | null = null;
  let retiredLease: string | null = null;
  let active: {
    operation: Operation;
    lease: string;
    fileName: string;
    destination?: CopyDestination;
    token?: string;
    admitted?: boolean;
  } | null = null;

  const unavailable = () => new Error('BC3 copy is not available');

  function readRetirement(read: () => unknown): ProcessRetirement {
    try {
      const state = read();
      if (state === 'drained' || state === 'pending') return state;
    } catch {
      // An absent or failed probe is not release evidence.
    }
    return 'unknown';
  }

  function confirmProcessFence(): boolean {
    if (processFenceAcknowledged || revoking) return processFenceAcknowledged;
    revoking = true;
    try {
      processFenceAcknowledged = readRetirement(() => native.fenceCopyProcess()) !== 'unknown';
      return processFenceAcknowledged;
    } finally {
      revoking = false;
    }
  }

  function failReservation(): never {
    invalidated = true;
    reserveUnconfirmed = true;
    confirmProcessFence(); // There may be native work even though JS never got a lease.
    throw unavailable();
  }

  function retirementStatus(): ProcessRetirement {
    if (reserving || leaseToRevoke) return 'unknown';
    if (reserveUnconfirmed)
      return processFenceAcknowledged
        ? readRetirement(() => native.processRetirementStatus())
        : 'unknown';
    const lease = retiredLease;
    if (!lease) return 'drained'; // No lease acquired by this binding. Not process/D3 evidence.
    return readRetirement(() => {
      const exact = native.copyRetirementStatus(lease);
      return exact === 'revoked' ? 'pending' : exact === 'drained' ? 'drained' : 'unknown';
    });
  }

  function revoke(operation: Operation): boolean {
    if (reserving || revoking) return false;
    if (reserveUnconfirmed) return confirmProcessFence();
    const retiring = leaseToRevoke;
    if (!retiring || retiring.operation !== operation) return true;
    active = null; // Drop the filename and destination even if revoke fails.
    revoking = true;
    try {
      if (native.revoke(retiring.lease) !== true) return false;
      retiredLease = retiring.lease;
      leaseToRevoke = null;
      return true;
    } finally {
      revoking = false;
    }
  }

  const port: Bc3CopyPort = {
    async chooseDestination(operation, fileName) {
      if (invalidated || retirementStatus() !== 'drained') throw unavailable();
      reserving = true;
      let lease: unknown;
      try {
        lease = native.reserve();
      } catch {
        failReservation();
      } finally {
        reserving = false;
      }
      if (lease === null) throw unavailable(); // ABI: null never acquired a new lease.
      if (typeof lease !== 'string' || !capabilityPattern.test(lease)) return failReservation();
      leaseToRevoke = { operation, lease };
      if (invalidated) throw unavailable();
      const entry = { operation, lease, fileName };
      active = entry;
      const selection = await native.choose(lease);
      if (invalidated || active !== entry || !native.isCurrent(lease)) throw unavailable();
      if (selection.status === 'cancelled') return null;
      if (
        selection.status !== 'selected' ||
        typeof selection.token !== 'string' ||
        !capabilityPattern.test(selection.token)
      )
        throw unavailable();
      const destination = Object.freeze({}) as CopyDestination;
      active.destination = destination;
      active.token = selection.token;
      return destination;
    },
    async admit(operation, destination) {
      if (
        invalidated ||
        active?.operation !== operation ||
        active.destination !== destination ||
        active.admitted
      )
        return false;
      active.admitted = true;
      return true;
    },
    async writeAndClose(operation, destination, bytes) {
      const entry = active;
      if (
        invalidated ||
        entry?.operation !== operation ||
        entry.destination !== destination ||
        !entry.admitted ||
        !entry.token
      )
        throw unavailable();
      const { token } = entry;
      delete entry.token;
      const result = await native.write(entry.lease, token, entry.fileName, bytes);
      if (invalidated || active !== entry || !native.isCurrent(entry.lease)) throw unavailable();
      if (result === 'completed') return 'closed';
      if (result === 'collision') return 'collision';
      return 'incomplete';
    },
    revoke,
  };

  return {
    port,
    retirementStatus,
    invalidate() {
      invalidated = true;
      if (
        reserving ||
        (reserveUnconfirmed && !confirmProcessFence()) ||
        (leaseToRevoke && !revoke(leaseToRevoke.operation))
      )
        throw unavailable();
    },
  };
}
