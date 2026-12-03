import { createHash } from 'node:crypto';
import { HttpsError, type FunctionsErrorCode } from 'firebase-functions/v2/https';
import {
  PROJECT_PAYMENT_METHODS,
  validateProjectPaymentDate,
  type ProjectPaymentMethod,
} from '../domain.js';

const reasons = [
  'duplicate',
  'wrong_amount',
  'wrong_date',
  'wrong_method',
  'not_received',
  'other',
] as const;
type VoidReason = (typeof reasons)[number];

export type PaymentMovement = {
  id: string;
  revision: number;
  recordedAt: string;
  baseCents: number;
  vatCents: number;
} & (
  | { kind: 'receipt'; method: ProjectPaymentMethod; effectiveDate: string; timeZone: string }
  | { kind: 'void'; paymentId: string; reason: VoidReason }
);

export function paymentError(
  code: FunctionsErrorCode,
  reason: string,
  message: string,
): HttpsError {
  return new HttpsError(code, message, { reason });
}

function invalidInput(): never {
  throw paymentError(
    'invalid-argument',
    'invalid_payment_input',
    'Los datos de Pagos no son válidos.',
  );
}

function fields(data: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).some((key) => !allowed.includes(key))
  )
    invalidInput();
  return data as Record<string, unknown>;
}

export const isDocumentId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value) && !/^__.*__$/.test(value);
export const isMovementId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9]{20}$/.test(value);
export const isOperationId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);

export function isCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function readPaymentQuery(data: unknown) {
  const { projectId, cursor } = fields(data, ['projectId', 'cursor']);
  if (!isDocumentId(projectId) || (cursor !== undefined && !isMovementId(cursor))) invalidInput();
  return { projectId, cursor };
}

export function dayInPaymentZone(now: Date, timeZone: string): string {
  // Intl also accepts numeric offsets on Node 24, which are not IANA zone identifiers.
  if (timeZone.length > 100 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timeZone)) invalidInput();
  try {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const value = (type: 'year' | 'month' | 'day') =>
      parts.find((part) => part.type === type)?.value;
    return `${value('year')}-${value('month')}-${value('day')}`;
  } catch {
    return invalidInput();
  }
}

export function readPaymentReceipt(data: unknown, now: Date) {
  const {
    projectId,
    operationId,
    baseCents,
    vatCents,
    effectiveDate,
    timeZone,
    method,
    confirmationToken,
  } = fields(data, [
    'projectId',
    'operationId',
    'baseCents',
    'vatCents',
    'effectiveDate',
    'timeZone',
    'method',
    'confirmationToken',
  ]);
  if (
    !isDocumentId(projectId) ||
    !isOperationId(operationId) ||
    !isCents(baseCents) ||
    !isCents(vatCents) ||
    !Number.isSafeInteger(baseCents + vatCents) ||
    baseCents + vatCents === 0 ||
    typeof effectiveDate !== 'string' ||
    typeof timeZone !== 'string' ||
    !PROJECT_PAYMENT_METHODS.includes(method as ProjectPaymentMethod) ||
    (confirmationToken !== undefined &&
      (typeof confirmationToken !== 'string' || !/^[a-f0-9]{64}$/.test(confirmationToken)))
  )
    invalidInput();
  try {
    validateProjectPaymentDate(effectiveDate, dayInPaymentZone(now, timeZone));
  } catch {
    throw paymentError(
      'invalid-argument',
      'invalid_payment_date',
      'La fecha o zona horaria del cobro no es válida.',
    );
  }
  return {
    projectId,
    operationId,
    confirmationToken,
    receipt: {
      kind: 'receipt' as const,
      baseCents,
      vatCents,
      method: method as ProjectPaymentMethod,
      effectiveDate,
      timeZone,
    },
  };
}

export function readPaymentVoid(data: unknown) {
  const { projectId, operationId, paymentId, reason } = fields(data, [
    'projectId',
    'operationId',
    'paymentId',
    'reason',
  ]);
  if (
    !isDocumentId(projectId) ||
    !isOperationId(operationId) ||
    !isMovementId(paymentId) ||
    !reasons.includes(reason as VoidReason)
  )
    invalidInput();
  return {
    projectId,
    operationId,
    reversal: { kind: 'void' as const, paymentId, reason: reason as VoidReason },
  };
}

export type PaymentOperation =
  ReturnType<typeof readPaymentReceipt>['receipt'] | ReturnType<typeof readPaymentVoid>['reversal'];

export function paymentOperationFingerprint(operation: PaymentOperation): string {
  const { kind } = operation;
  // Persist the hash of the operation only, in the same fixed field order for append and audit.
  const content =
    kind === 'receipt'
      ? {
          kind,
          baseCents: operation.baseCents,
          vatCents: operation.vatCents,
          method: operation.method,
          effectiveDate: operation.effectiveDate,
          timeZone: operation.timeZone,
        }
      : { kind, paymentId: operation.paymentId, reason: operation.reason };
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export function isPaymentDemoRuntime(env = process.env): boolean {
  const projectId = env.GCLOUD_PROJECT;
  let configuredProject: unknown;
  try {
    configuredProject = JSON.parse(env.FIREBASE_CONFIG ?? '{}')?.projectId;
  } catch {
    // A malformed config cannot enable the local gate.
  }
  return (
    env.FUNCTIONS_EMULATOR === 'true' &&
    projectId === 'demo-bg019-payments' &&
    configuredProject === projectId &&
    env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:58417' &&
    env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:58413'
  );
}

export function requireDemoPayments(env = process.env) {
  if (!isPaymentDemoRuntime(env) || env.BG019_PAYMENTS_DEMO !== env.GCLOUD_PROJECT)
    throw paymentError('failed-precondition', 'payments_disabled', 'Pagos no está habilitado.');
}

function recordedTimestamp(value: unknown): Date | null {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    value.startsWith('0000-')
  )
    return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value ? date : null;
}

function validReceiptDay(effectiveDate: string, timeZone: string, recordedAt: Date) {
  try {
    validateProjectPaymentDate(effectiveDate, dayInPaymentZone(recordedAt, timeZone));
    return true;
  } catch {
    // At reconstruction time this is ledger corruption, not malformed callable input.
    return false;
  }
}

/** Read an allowlisted DTO only; never return a raw Firestore document. */
export function movementDto(
  id: string,
  data: FirebaseFirestore.DocumentData | undefined,
): PaymentMovement {
  const recordedAt = recordedTimestamp(data?.recordedAt);
  if (
    isMovementId(id) &&
    data &&
    isCents(data.revision) &&
    data.revision > 0 &&
    recordedAt &&
    isCents(data.baseCents) &&
    isCents(data.vatCents) &&
    Number.isSafeInteger(data.baseCents + data.vatCents) &&
    data.baseCents + data.vatCents > 0
  ) {
    const common = {
      id,
      revision: data.revision,
      recordedAt: data.recordedAt,
      baseCents: data.baseCents,
      vatCents: data.vatCents,
    };
    if (
      data.kind === 'receipt' &&
      PROJECT_PAYMENT_METHODS.includes(data.method) &&
      typeof data.effectiveDate === 'string' &&
      typeof data.timeZone === 'string' &&
      validReceiptDay(data.effectiveDate, data.timeZone, recordedAt)
    )
      return {
        ...common,
        kind: 'receipt',
        method: data.method,
        effectiveDate: data.effectiveDate,
        timeZone: data.timeZone,
      };
    if (data.kind === 'void' && isMovementId(data.paymentId) && reasons.includes(data.reason))
      return { ...common, kind: 'void', paymentId: data.paymentId, reason: data.reason };
  }
  throw paymentError(
    'failed-precondition',
    'invalid_payments_ledger',
    'No se ha podido verificar el libro de Pagos.',
  );
}
