import {
  PROJECT_PAYMENT_METHODS,
  type ProjectPaymentAmounts,
  type ProjectPaymentBalance,
  type ProjectPaymentMethod,
  type ProjectPaymentsResult,
} from '@bg/domain/project/payments';
import { runGuarded, unguardedMutation, type MutationGuard } from './firestorePort.js';
import type { FunctionsPort } from './functionsPort.js';

export const PAYMENT_VOID_REASONS = [
  'duplicate',
  'wrong_amount',
  'wrong_date',
  'wrong_method',
  'not_received',
  'other',
] as const;
export type PaymentVoidReason = (typeof PAYMENT_VOID_REASONS)[number];
export type VerifiedPayments = Extract<ProjectPaymentsResult, { status: 'verified' }>;
export type PaymentsSummary =
  | VerifiedPayments
  | { status: 'unavailable'; reason: 'unverifiable_amount' | 'payments_ledger_limit' };
export type PaymentMovement = {
  id: string;
  revision: number;
  recordedAt: string;
  baseCents: number;
  vatCents: number;
} & (
  | { kind: 'receipt'; method: ProjectPaymentMethod; effectiveDate: string; timeZone: string }
  | { kind: 'void'; paymentId: string; reason: PaymentVoidReason }
);
export interface RecordPaymentInput {
  projectId: string;
  operationId: string;
  effectiveDate: string;
  timeZone: string;
  method: ProjectPaymentMethod;
  baseCents: number;
  vatCents: number;
  confirmationToken?: string;
}
export interface VoidPaymentInput {
  projectId: string;
  operationId: string;
  paymentId: string;
  reason: PaymentVoidReason;
}
export interface PaymentsPage {
  ledgerRevision: number;
  summary: PaymentsSummary;
  movements: PaymentMovement[];
  nextCursor: string | null;
}

/** A cursor from a different revision cannot extend the current history. */
export function appendPaymentsPage(head: PaymentsPage, next: PaymentsPage): PaymentsPage | null {
  if (head.ledgerRevision !== next.ledgerRevision) return null;
  return {
    ...next,
    movements: [
      ...new Map([...head.movements, ...next.movements].map((row) => [row.id, row])).values(),
    ],
  };
}
export type PaymentSaved = {
  status: 'saved';
  summary: VerifiedPayments;
  movement: PaymentMovement;
};
export type PaymentChallenge = {
  status: 'confirmation-required';
  confirmationToken: string;
  pending: ProjectPaymentAmounts;
  excess: ProjectPaymentAmounts;
};

class PaymentsResponseError extends Error {
  readonly code: 'payments/invalid-response' | 'payments/session-changed' | 'payments/offline';
  constructor(code: PaymentsResponseError['code']) {
    super(code);
    this.code = code;
  }
}
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const fields = (data: Record<string, unknown>, names: readonly string[]) =>
  Object.keys(data).length === names.length && names.every((name) => Object.hasOwn(data, name));
const cents = (value: unknown, min = 0): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
const movementId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9]{20}$/.test(value);
function amounts(value: unknown, signed = false): value is ProjectPaymentAmounts {
  const data = object(value);
  const min = signed ? Number.MIN_SAFE_INTEGER : 0;
  return (
    !!data &&
    fields(data, ['baseCents', 'vatCents', 'totalCents']) &&
    cents(data.baseCents, min) &&
    cents(data.vatCents, min) &&
    cents(data.totalCents, min) &&
    data.baseCents + data.vatCents === data.totalCents
  );
}
function balance(value: unknown): value is ProjectPaymentBalance {
  const data = object(value);
  if (
    !data ||
    !fields(data, [
      'agreed',
      'netReceived',
      'balance',
      'pending',
      'excess',
      'grossPaidPercent',
      'displayPaidPercent',
      'isSettled',
    ]) ||
    !amounts(data.agreed) ||
    !amounts(data.netReceived) ||
    !amounts(data.balance, true) ||
    !amounts(data.pending) ||
    !amounts(data.excess)
  )
    return false;
  for (const component of ['baseCents', 'vatCents'] as const) {
    const difference = data.agreed[component] - data.netReceived[component];
    if (
      data.balance[component] !== difference ||
      data.pending[component] !== Math.max(0, difference) ||
      data.excess[component] !== Math.max(0, -difference)
    )
      return false;
  }
  const { agreed, pending, isSettled, grossPaidPercent, displayPaidPercent } = data;
  if (agreed.totalCents === 0)
    return isSettled === false && grossPaidPercent === null && displayPaidPercent === null;
  return (
    isSettled === (pending.totalCents === 0) &&
    typeof grossPaidPercent === 'number' &&
    grossPaidPercent >= 0 &&
    grossPaidPercent <= 100 &&
    cents(displayPaidPercent) &&
    displayPaidPercent <= (pending.totalCents ? 99 : 100)
  );
}
function verified(value: unknown): value is VerifiedPayments {
  const data = object(value);
  return (
    !!data &&
    fields(data, ['status', 'accepted', 'activeSupplements', 'project']) &&
    data.status === 'verified' &&
    amounts(data.accepted) &&
    amounts(data.activeSupplements) &&
    balance(data.project)
  );
}
function unverified(value: unknown): value is Extract<PaymentsSummary, { status: 'unavailable' }> {
  const data = object(value);
  return (
    !!data &&
    fields(data, ['status', 'reason']) &&
    data.status === 'unavailable' &&
    (data.reason === 'unverifiable_amount' || data.reason === 'payments_ledger_limit')
  );
}
function movement(value: unknown): value is PaymentMovement {
  const data = object(value);
  const common = ['id', 'revision', 'recordedAt', 'baseCents', 'vatCents', 'kind'];
  if (
    !data ||
    !movementId(data.id) ||
    !cents(data.revision, 1) ||
    typeof data.recordedAt !== 'string' ||
    !Number.isFinite(Date.parse(data.recordedAt)) ||
    !cents(data.baseCents) ||
    !cents(data.vatCents) ||
    !cents(data.baseCents + data.vatCents, 1)
  )
    return false;
  return (
    (data.kind === 'receipt' &&
      fields(data, [...common, 'method', 'effectiveDate', 'timeZone']) &&
      PROJECT_PAYMENT_METHODS.includes(data.method as ProjectPaymentMethod) &&
      typeof data.effectiveDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(data.effectiveDate) &&
      typeof data.timeZone === 'string') ||
    (data.kind === 'void' &&
      fields(data, [...common, 'paymentId', 'reason']) &&
      movementId(data.paymentId) &&
      PAYMENT_VOID_REASONS.includes(data.reason as PaymentVoidReason))
  );
}

export function createProjectPaymentsRepository({
  functions,
  isCurrent,
  isOnline,
  guardMutation = unguardedMutation,
}: {
  functions: FunctionsPort;
  isCurrent: () => boolean;
  isOnline: () => boolean;
  guardMutation?: MutationGuard;
}) {
  function checkSession() {
    if (!isCurrent()) throw new PaymentsResponseError('payments/session-changed');
  }
  async function invoke(name: string, input: object) {
    checkSession();
    if (!isOnline()) throw new PaymentsResponseError('payments/offline');
    try {
      return (await functions.httpsCallable(name)(input)).data;
    } finally {
      checkSession();
    }
  }
  async function get(projectId: string, cursor?: string): Promise<PaymentsPage> {
    const data = object(
      await invoke('getProjectPayments', cursor ? { projectId, cursor } : { projectId }),
    );
    const ledgerRevision = data?.ledgerRevision;
    if (
      !data ||
      !cents(ledgerRevision) ||
      !(verified(data.summary) || unverified(data.summary)) ||
      !Array.isArray(data.movements) ||
      data.movements.length > 20 ||
      !data.movements.every((row) => movement(row) && row.revision <= ledgerRevision) ||
      !(data.nextCursor === null || movementId(data.nextCursor))
    )
      throw new PaymentsResponseError('payments/invalid-response');
    return {
      ledgerRevision,
      summary: data.summary,
      movements: data.movements,
      nextCursor: data.nextCursor,
    };
  }
  async function save(
    name: string,
    input: object,
    kind: PaymentMovement['kind'],
  ): Promise<PaymentSaved> {
    const data = object(await runGuarded(guardMutation, () => invoke(name, input)));
    if (!data || !verified(data.summary) || !movement(data.movement) || data.movement.kind !== kind)
      throw new PaymentsResponseError('payments/invalid-response');
    return { status: 'saved', summary: data.summary, movement: data.movement };
  }
  async function record(input: RecordPaymentInput): Promise<PaymentSaved | PaymentChallenge> {
    try {
      return await save('recordProjectPayment', input, 'receipt');
    } catch (error) {
      const details = object(object(error)?.details);
      if (
        details?.reason === 'excess_confirmation_required' &&
        typeof details.confirmationToken === 'string' &&
        /^[a-f0-9]{64}$/.test(details.confirmationToken) &&
        amounts(details.pending) &&
        amounts(details.excess)
      )
        return {
          status: 'confirmation-required',
          confirmationToken: details.confirmationToken,
          pending: details.pending,
          excess: details.excess,
        };
      throw error;
    }
  }
  return {
    get,
    record,
    void: (input: VoidPaymentInput) => save('voidProjectPayment', input, 'void'),
  };
}
