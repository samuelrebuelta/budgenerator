import { formatNumber } from '@bg/domain/lib/format';
import { parsePaymentEuros } from '@bg/domain/project/paymentForm';
import { projectReceiptDate, projectReceiptDay } from '@bg/domain/project/receipts';
import {
  isProjectReceiptAccessDenied,
  type ProjectReceiptAttempt,
  type ProjectReceipts,
} from '@bg/firebase-api/projectReceipts';
import { isBrowserDisconnected, networkStore } from './network.js';
import type { ProjectReceiptGuard, ProjectReceiptPort } from './projectReceiptBinding.js';

export function projectReceiptsOnline() {
  const { online, browserOnline } = networkStore.getState();
  return online && browserOnline && !isBrowserDisconnected();
}

export function formatReceiptCents(cents: number) {
  const amount = BigInt(cents);
  return `${formatNumber(Number(amount / 100n))},${String(amount % 100n).padStart(2, '0')}\u00a0€`;
}

export function formatReceiptDay(day: number) {
  const date = projectReceiptDate(day);
  return date ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : '';
}

interface ReceiptView {
  revision: number;
  view: 'paused' | 'loading' | 'ready' | 'unavailable' | 'denied';
  history: ProjectReceipts | null;
  attempt: ProjectReceiptAttempt | null;
  sending: boolean;
  saved: boolean;
  error: 'amount' | 'date' | 'conflict' | 'start' | null;
}

const initial: ReceiptView = {
  revision: 0,
  view: 'paused',
  history: null,
  attempt: null,
  sending: false,
  saved: false,
  error: null,
};

const sameReceipt = (a: ProjectReceiptAttempt, b: ProjectReceiptAttempt) =>
  a.operationId === b.operationId &&
  a.amountCents === b.amountCents &&
  a.receivedDay === b.receivedDay;

/** One mounted project view. In-flight work may finish, but only its live view can use the result. */
export function createProjectReceiptFlow({
  isCurrent,
  isAvailable,
  open,
  createId,
}: {
  isCurrent: () => boolean;
  isAvailable: () => boolean;
  open: (guard: ProjectReceiptGuard) => ProjectReceiptPort;
  createId: () => string;
}) {
  let state = initial;
  let mounted = false;
  let available = false;
  let viewRevision = 0;
  // After a confirmed write, require its exact row in a fresh server history before another write.
  let confirmed: ProjectReceiptAttempt | null = null;
  const listeners = new Set<() => void>();

  function set(patch: Partial<ReceiptView>) {
    state = { ...state, ...patch, revision: viewRevision };
    listeners.forEach((listener) => listener());
  }

  const canUse = () => mounted && isCurrent() && isAvailable();
  const currentView = (revision: number) => canUse() && revision === viewRevision;
  const port = (revision: number) =>
    open({
      isCurrent: () => currentView(revision),
      isOnline: isAvailable,
    });

  async function refresh(expectedRevision = viewRevision) {
    if (!currentView(expectedRevision) || state.sending) return;
    const revision = ++viewRevision;
    set({ view: 'loading', history: null });
    try {
      if (!currentView(revision)) return;
      const history = await port(revision).get();
      if (!currentView(revision)) return;
      const expected = confirmed;
      if (expected && !history.receipts.some((receipt) => sameReceipt(receipt, expected))) {
        set({ view: 'unavailable' });
        return;
      }
      confirmed = null;
      set({ view: 'ready', history });
    } catch (reason) {
      if (currentView(revision))
        set({ view: isProjectReceiptAccessDenied(reason) ? 'denied' : 'unavailable' });
    }
  }

  function sync() {
    if (!isCurrent()) {
      if (available || state.attempt || state.history) {
        available = false;
        confirmed = null;
        ++viewRevision;
        set(initial);
      }
      return;
    }
    const next = canUse();
    if (next === available) return;
    available = next;
    ++viewRevision;
    if (!next) {
      set({ view: 'paused', history: null, saved: false, error: null });
    } else {
      void refresh();
    }
  }

  async function save(attempt: ProjectReceiptAttempt) {
    const revision = viewRevision;
    set({ attempt, sending: true, saved: false, error: null });
    let result;
    let conflict = false;
    let accessDenied = false;
    try {
      if (currentView(revision)) result = await port(revision).record(attempt);
    } catch (error) {
      conflict = (error as { code?: unknown } | null)?.code === 'receipts/operation-conflict';
      accessDenied = isProjectReceiptAccessDenied(error);
    }
    if (!mounted || !isCurrent()) return;
    if (!currentView(revision)) {
      set({ sending: false });
      // The write may have reached Firestore. Do not turn a later history read into an ACK.
      if (canUse()) void refresh();
      return;
    }
    if (accessDenied || (result?.status === 'uncertain' && result.access === 'denied')) {
      set({ sending: false, view: 'denied', history: null });
    } else if (conflict || (result?.status === 'saved' && !sameReceipt(result.receipt, attempt))) {
      set({ sending: false, attempt: null, view: 'loading', history: null, error: 'conflict' });
      await refresh();
    } else if (result?.status === 'saved') {
      confirmed = attempt;
      set({ sending: false, attempt: null, view: 'loading', history: null, saved: true });
      await refresh();
    } else {
      set({ sending: false });
    }
  }

  return {
    sync,
    refresh,
    mount() {
      mounted = true;
      sync();
      return () => {
        mounted = false;
        available = false;
        ++viewRevision;
      };
    },
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async submit(amount: string, date: string, revision: number) {
      if (!currentView(revision) || state.view !== 'ready' || state.attempt || state.sending)
        return;
      const amountCents = parsePaymentEuros(amount);
      const receivedDay = projectReceiptDay(date);
      if (!amountCents || receivedDay === undefined) {
        set({ error: !amountCents ? 'amount' : 'date', saved: false });
        return;
      }
      let operationId: string;
      try {
        operationId = createId();
      } catch {
        set({ error: 'start', saved: false });
        return;
      }
      await save(Object.freeze({ operationId, amountCents, receivedDay }));
    },
    async retry(revision: number) {
      if (!currentView(revision) || state.view !== 'ready' || !state.attempt || state.sending)
        return;
      await save(state.attempt);
    },
  };
}
