import {
  allocatePaymentCents,
  parsePaymentEuros,
  type PaymentAllocation,
} from '@bg/domain/project/paymentForm';
import {
  PROJECT_PAYMENT_METHODS,
  validateProjectPaymentDate,
  type ProjectPaymentMethod,
} from '@bg/domain/project/payments';
import {
  PAYMENT_VOID_REASONS,
  type createProjectPaymentsRepository,
  type PaymentChallenge,
  type PaymentMovement,
  type PaymentsPage,
  type PaymentVoidReason,
  type RecordPaymentInput,
  type VoidPaymentInput,
} from '@bg/firebase-api/projectPayments';

type PaymentCalendar = { today: string; timeZone: string };

// Known IANA links only: asking the same formatter to canonicalize an unknown alias could
// silently return its fallback again. If we cannot establish equivalence, the receipt stays off.
const calendarZoneLinks = new Map([
  ['us/eastern', 'america/new_york'],
  ['etc/utc', 'utc'],
  ['etc/gmt', 'utc'],
  ['gmt', 'utc'],
]);

function calendarZoneKey(zone: string) {
  const key = zone.toLowerCase();
  return calendarZoneLinks.get(key) ?? key;
}

export function resolvePaymentCalendar(
  now = new Date(),
  getTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone,
): PaymentCalendar | null {
  try {
    const timeZone = getTimeZone();
    if (!timeZone || timeZone.length > 100 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timeZone))
      return null;
    const formatter = new Intl.DateTimeFormat('en', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const resolved = formatter.resolvedOptions();
    if (
      !resolved.timeZone ||
      calendarZoneKey(resolved.timeZone) !== calendarZoneKey(timeZone) ||
      resolved.calendar !== 'gregory' ||
      resolved.numberingSystem !== 'latn'
    )
      return null;
    const parts = formatter.formatToParts(now);
    const part = (type: 'year' | 'month' | 'day') =>
      parts.find((value) => value.type === type)?.value;
    const year = part('year');
    const day = `${year?.padStart(4, '0')}-${part('month')}-${part('day')}`;
    return { today: validateProjectPaymentDate(day, day), timeZone };
  } catch {
    return null;
  }
}

type Owner = Readonly<{ uid: string; revision: number; routeKey: string; projectId: string }>;
type WritePort = Pick<ReturnType<typeof createProjectPaymentsRepository>, 'record' | 'void'>;
export type PaymentAttemptOptions = WritePort & {
  owner: Owner;
  isOwnerCurrent: (owner: Owner) => boolean;
  /** Synchronous auth, gate, canonical project, focus, foreground and online checks. */
  canInteract: () => boolean;
  /** The route's existing read port; no secondary history or optimistic rows. */
  getHead: () => PaymentsPage | undefined;
  invalidateHead: () => void;
  refreshHead: () => Promise<PaymentsPage | undefined>;
  createOperationId: () => string;
  getCalendar?: () => PaymentCalendar | null;
};

type Draft = Readonly<{
  amount: string;
  effectiveDate: string;
  method: ProjectPaymentMethod;
  allocation: PaymentAllocation;
}>;
type Payload = Readonly<RecordPaymentInput | VoidPaymentInput>;
type Attempt =
  | { status: 'idle' }
  | { status: 'rejected'; reason: string }
  | { status: 'sending' | 'uncertain'; input: Payload }
  | {
      status: 'confirmation-required';
      input: Readonly<RecordPaymentInput>;
      challenge: PaymentChallenge;
      recovering: boolean;
    }
  | {
      status: 'saved';
      history: 'refreshing' | 'stale';
      movementRevision: number;
      kind: PaymentMovement['kind'];
    };

const invalidatesHead = [
  'account_deletion_pending',
  'invalid_payments_ledger',
  'payments_disabled',
  'payments_ledger_limit',
  'project_not_found',
  'unverifiable_amount',
];
const preWriteReasons = [
  ...invalidatesHead,
  'invalid_payment_date',
  'invalid_payment_input',
  'payment_amount_overflow',
];
const noSendCodes = ['payments/offline', 'offline/no-connection'];

/** One in-memory instance per mounted route/owner. Losing the view is not disposing the owner. */
export function createProjectPaymentAttempt(options: PaymentAttemptOptions) {
  const owner = Object.freeze({ ...options.owner });
  let state: Attempt = { status: 'idle' };
  let generation = 0;
  let disposed = false;
  let minHeadRevision = 0;
  const listeners = new Set<() => void>();
  const owns = () => !disposed && options.isOwnerCurrent(owner);
  const isAvailable = () => owns() && options.canInteract();

  function publish(next: Attempt) {
    state = next;
    for (const listener of listeners) listener();
  }

  function invalidateView() {
    if (!owns()) return;
    generation += 1;
    options.invalidateHead();
    if (state.status === 'sending') publish({ status: 'uncertain', input: state.input });
    else if (state.status === 'saved' && state.history === 'refreshing')
      publish({ ...state, history: 'stale' });
  }

  function isCurrent(request: number) {
    if (!owns() || generation !== request) return false;
    if (options.canInteract()) return true;
    invalidateView();
    return false;
  }

  function getVerifiedHead() {
    if (!isAvailable()) return undefined;
    const head = options.getHead();
    return head && head.summary.status === 'verified' && head.ledgerRevision >= minHeadRevision
      ? { page: head, summary: head.summary }
      : undefined;
  }

  async function readSavedHead(movementRevision: number, kind: PaymentMovement['kind']) {
    const request = ++generation;
    publish({ status: 'saved', history: 'refreshing', movementRevision, kind });
    options.invalidateHead();
    if (!isCurrent(request)) return;
    let head: PaymentsPage | undefined;
    try {
      head = await options.refreshHead();
    } catch {
      // The write is confirmed even if the single follow-up read fails.
    }
    if (!isCurrent(request)) return;
    publish(
      head?.summary.status === 'verified' && head.ledgerRevision >= minHeadRevision
        ? { status: 'idle' }
        : { status: 'saved', history: 'stale', movementRevision, kind },
    );
  }

  async function send(input: Payload, recovering: boolean) {
    if (!getVerifiedHead()) return;
    const request = ++generation;
    publish({ status: 'sending', input });
    if (!isCurrent(request)) return;
    let result;
    try {
      result = await ('paymentId' in input ? options.void(input) : options.record(input));
    } catch (error) {
      if (!isCurrent(request)) return;
      const failure = error as { code?: string; details?: { reason?: string } } | undefined;
      const reason = failure?.details?.reason ?? '';
      const code = failure?.code ?? '';
      const voidInput = 'paymentId' in input;
      if (voidInput && reason === 'payment_already_voided' && !recovering) {
        options.invalidateHead();
        publish({ status: 'rejected', reason });
        if (isCurrent(request)) {
          try {
            await options.refreshHead();
          } catch {
            // Still a rejection. A failed read must not turn it into a confirmed save.
          }
        }
        return;
      }
      if (invalidatesHead.includes(reason) || code === 'payments/invalid-response')
        options.invalidateHead();
      const rejection =
        preWriteReasons.includes(reason) ||
        (voidInput && ['payment_not_found', 'invalid_payment_target'].includes(reason))
          ? reason
          : noSendCodes.includes(code)
            ? code
            : null;
      if (!recovering && rejection) publish({ status: 'rejected', reason: rejection });
      else publish({ status: 'uncertain', input });
      return;
    }
    if (!isCurrent(request)) return;
    if (result.status === 'confirmation-required') {
      if ('paymentId' in input) publish({ status: 'uncertain', input });
      else publish({ status: 'confirmation-required', input, challenge: result, recovering });
      return;
    }
    minHeadRevision = Math.max(minHeadRevision, result.movement.revision);
    await readSavedHead(result.movement.revision, result.movement.kind);
  }

  function newOperationId() {
    try {
      const id = options.createOperationId();
      if (/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
        return id;
    } catch {
      // Do not send without a canonical UUID from the platform.
    }
    publish({ status: 'rejected', reason: 'operation_id_unavailable' });
    return null;
  }

  async function start(draft: Draft) {
    if (state.status !== 'idle' && state.status !== 'rejected') return;
    const summary = getVerifiedHead()?.summary;
    if (!summary) return;
    let calendar: PaymentCalendar | null;
    try {
      calendar = (options.getCalendar ?? resolvePaymentCalendar)();
      if (calendar) validateProjectPaymentDate(draft.effectiveDate, calendar.today);
    } catch {
      calendar = null;
    }
    if (!calendar) {
      publish({ status: 'rejected', reason: 'invalid_payment_date' });
      return;
    }
    const total = parsePaymentEuros(draft.amount);
    const split =
      total === null
        ? null
        : allocatePaymentCents(total, summary.project.pending, draft.allocation);
    if (!split || !PROJECT_PAYMENT_METHODS.includes(draft.method)) {
      publish({ status: 'rejected', reason: 'invalid_payment_input' });
      return;
    }
    const operationId = newOperationId();
    if (!operationId) return;
    await send(
      Object.freeze({
        projectId: owner.projectId,
        operationId,
        effectiveDate: draft.effectiveDate,
        timeZone: calendar.timeZone,
        method: draft.method,
        ...split,
      }),
      false,
    );
  }

  async function startVoid(paymentId: string, reason: PaymentVoidReason) {
    if (state.status !== 'idle' && state.status !== 'rejected') return;
    const movements = getVerifiedHead()?.page.movements;
    if (
      !movements?.some((row) => row.kind === 'receipt' && row.id === paymentId) ||
      movements.some((row) => row.kind === 'void' && row.paymentId === paymentId) ||
      !PAYMENT_VOID_REASONS.includes(reason)
    )
      return;
    const operationId = newOperationId();
    if (!operationId) return;
    await send(
      Object.freeze({ projectId: owner.projectId, operationId, paymentId, reason }),
      false,
    );
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (!disposed) listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    startVoid,
    async retry() {
      if (state.status === 'uncertain') await send(state.input, true);
    },
    async confirmExcess(operationId: string, confirmationToken: string) {
      if (
        state.status !== 'confirmation-required' ||
        state.input.operationId !== operationId ||
        state.challenge.confirmationToken !== confirmationToken
      )
        return;
      const { input, challenge, recovering } = state;
      await send(
        Object.freeze({ ...input, confirmationToken: challenge.confirmationToken }),
        recovering,
      );
    },
    async retryHead() {
      if (state.status === 'saved' && state.history === 'stale' && isAvailable())
        await readSavedHead(state.movementRevision, state.kind);
    },
    invalidateView,
    dispose() {
      disposed = true;
      listeners.clear();
      state = { status: 'idle' };
    },
  };
}
