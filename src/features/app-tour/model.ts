const PENDING_KEY = 'budgenerator:welcome-tour:pending-uid';
const afterSetupKey = (uid: string) => `budgenerator:welcome-tour:after-setup:${uid}`;
const COMPLETED_PREFIX = 'budgenerator:welcome-tour:completed:';

type StorageReader = Pick<Storage, 'getItem'>;
type StorageWriter = Pick<Storage, 'setItem' | 'removeItem'>;

let memoryPendingUid: string | null = null;
const memoryAfterSetup = new Set<string>();

/** Record intent without making the legacy tour or its redirects eligible. */
export function markAfterSetupTourPending(uid: string, storage?: StorageReader & StorageWriter) {
  if (memoryPendingUid === uid) memoryPendingUid = null;
  try {
    const session = storage ?? window.sessionStorage;
    if (session.getItem(PENDING_KEY) === uid) session.removeItem(PENDING_KEY);
    session.setItem(afterSetupKey(uid), 'true');
  } catch {
    memoryAfterSetup.add(uid);
  }
}

export function isAfterSetupTourPending(uid: string, storage?: StorageReader): boolean {
  try {
    if ((storage ?? window.sessionStorage).getItem(afterSetupKey(uid)) === 'true') return true;
  } catch {
    // The marker may still be available in memory.
  }
  return memoryAfterSetup.has(uid);
}

export function consumeAfterSetupTourPending(uid: string, storage?: StorageReader & StorageWriter) {
  if (!isAfterSetupTourPending(uid, storage)) return false;
  memoryAfterSetup.delete(uid);
  try {
    (storage ?? window.sessionStorage).removeItem(afterSetupKey(uid));
  } catch {
    // If storage was blocked, only the in-memory marker was written.
  }
  return true;
}

export function markWelcomeTourPending(uid: string, storage?: StorageWriter) {
  memoryPendingUid = uid;
  try {
    (storage ?? window.sessionStorage).setItem(PENDING_KEY, uid);
  } catch {
    // In-memory fallback covers the registration flow in restricted browsers.
  }
}

export function isWelcomeTourPending(
  uid: string,
  session?: StorageReader,
  local?: StorageReader,
): boolean {
  let completed = false;
  try {
    completed = (local ?? window.localStorage).getItem(`${COMPLETED_PREFIX}${uid}`) === 'true';
  } catch {
    // A blocked localStorage must not hide a valid session marker.
  }
  let pending: string | null = null;
  try {
    pending = (session ?? window.sessionStorage).getItem(PENDING_KEY);
  } catch {
    // In-memory state covers the immediate registration flow in restricted browsers.
  }
  return !completed && (pending === uid || memoryPendingUid === uid);
}

export function markWelcomeTourComplete(
  uid: string,
  session?: StorageReader & StorageWriter,
  local?: StorageWriter,
) {
  if (memoryPendingUid === uid) memoryPendingUid = null;
  try {
    const store = session ?? window.sessionStorage;
    if (store.getItem(PENDING_KEY) === uid) store.removeItem(PENDING_KEY);
  } catch {
    // Storage may be unavailable in private browsing.
  }
  try {
    (local ?? window.localStorage).setItem(`${COMPLETED_PREFIX}${uid}`, 'true');
  } catch {
    // The session marker is still cleared, so the tour will not loop in this tab.
  }
}
