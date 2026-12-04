import { createStore } from 'zustand/vanilla';

export interface SyncState {
  jobs: Record<string, { pending: boolean; error?: string }>;
}

/** Pending and failed writes by queue key; the web binds it as `useSyncStore`. */
export const syncStore = createStore<SyncState>()(() => ({ jobs: {} }));
export function syncStatus(key: string, pending: boolean, error?: unknown) {
  syncStore.setState((s) => ({
    jobs: {
      ...s.jobs,
      [key]: {
        pending,
        error: error
          ? 'No se han podido guardar los cambios. Comprueba la conexión y reintenta.'
          : undefined,
      },
    },
  }));
}
const flushers = new Set<() => Promise<void>>();
const confirmedWrites = new Set<{ promise: Promise<unknown>; isCurrent: () => boolean }>();
let scheduledFlush: ReturnType<typeof setTimeout> | null = null;
export function registerFlusher(flush: () => Promise<void>) {
  flushers.add(flush);
}

/** Flush joins this attempt, but cannot replay it or retain a retryable error. */
export function trackConfirmedWrite<T>(
  key: string,
  isCurrent: () => boolean,
  write: () => Promise<T>,
): Promise<T> {
  const promise = Promise.resolve()
    .then(write)
    .finally(() => {
      confirmedWrites.delete(attempt);
      if (isCurrent()) syncStatus(key, false);
    });
  const attempt = { promise, isCurrent };
  confirmedWrites.add(attempt);
  syncStatus(key, true);
  return promise;
}

export async function flushWrites() {
  const inFlight = [...confirmedWrites].filter(({ isCurrent }) => isCurrent());
  await Promise.all([
    ...[...flushers].map((flush) => flush()),
    ...inFlight.map(({ promise }) => promise),
  ]);
}
export function scheduleFlushWrites() {
  if (scheduledFlush !== null) return;
  scheduledFlush = setTimeout(() => {
    scheduledFlush = null;
    void flushWrites().catch(() => {});
  }, 0);
}
export function hasPendingWrites() {
  return Object.values(syncStore.getState().jobs).some((j) => j.pending || j.error);
}
