export interface ProjectPaymentAmounts {
  baseCents: number;
  vatCents: number;
  totalCents: number;
}

export const PROJECT_PAYMENT_METHODS = [
  'bizum',
  'transfer',
  'cash',
  'external_card',
  'other',
] as const;
export type ProjectPaymentMethod = (typeof PROJECT_PAYMENT_METHODS)[number];

/** A receipt in a single project's ledger; the enclosing ledger provides the project ID. */
export interface ProjectPayment {
  id: string;
  baseCents: number;
  vatCents: number;
  method: ProjectPaymentMethod;
  receivedOn: string;
}

export interface ProjectPaymentVoid {
  paymentId: string;
  reason: string;
}

export interface ProjectPaymentSupplement extends ProjectPaymentAmounts {
  id: string;
}

export interface ProjectPaymentsInput {
  snapshot: ProjectPaymentAmounts;
  canonicalAccepted: ProjectPaymentAmounts | undefined;
  supplements: readonly ProjectPaymentSupplement[];
  supplementVoids: readonly { supplementId: string }[];
  payments: readonly ProjectPayment[];
  paymentVoids: readonly ProjectPaymentVoid[];
  today: string;
}

export interface ProjectPaymentBalance {
  agreed: ProjectPaymentAmounts;
  netReceived: ProjectPaymentAmounts;
  /** Signed differences. A zero gross balance may still leave base or VAT outstanding. */
  balance: ProjectPaymentAmounts;
  pending: ProjectPaymentAmounts;
  excess: ProjectPaymentAmounts;
  /** Gross ratio for analysis only; does not distinguish base and VAT. */
  grossPaidPercent: number | null;
  /** Whole percentage safe to present alongside pending and excess amounts. */
  displayPaidPercent: number | null;
  isSettled: boolean;
}

export type ProjectPaymentsResult =
  | {
      status: 'unavailable';
      reason: 'missing-canonical-accepted' | 'invalid-accepted-amounts' | 'accepted-mismatch';
    }
  | {
      status: 'verified';
      accepted: ProjectPaymentAmounts;
      activeSupplements: ProjectPaymentAmounts;
      project: ProjectPaymentBalance;
    };

function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function assertReferenceDay(today: string): void {
  if (!isCalendarDay(today)) throw new Error('La fecha de referencia no es válida.');
}

function assertReceivedDay(receivedOn: string, today: string): void {
  if (!isCalendarDay(receivedOn) || receivedOn > today)
    throw new Error('La fecha del cobro no es válida o es futura.');
}

export function validateProjectPaymentDate(receivedOn: string, today: string): string {
  assertReferenceDay(today);
  assertReceivedDay(receivedOn, today);
  return receivedOn;
}

const ZERO_AMOUNTS: ProjectPaymentAmounts = { baseCents: 0, vatCents: 0, totalCents: 0 };

function isSafeCents(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validAmounts({ baseCents, vatCents, totalCents }: ProjectPaymentAmounts): boolean {
  return (
    isSafeCents(baseCents) &&
    isSafeCents(vatCents) &&
    isSafeCents(totalCents) &&
    baseCents + vatCents === totalCents
  );
}

function addCents(left: number, right: number): number {
  const sum = left + right;
  if (!isSafeCents(sum)) throw new Error('La suma supera el límite seguro de céntimos.');
  return sum;
}

function amountsFromParts(baseCents: number, vatCents: number): ProjectPaymentAmounts {
  return { baseCents, vatCents, totalCents: addCents(baseCents, vatCents) };
}

function addAmounts(
  left: ProjectPaymentAmounts,
  right: ProjectPaymentAmounts,
): ProjectPaymentAmounts {
  return amountsFromParts(
    addCents(left.baseCents, right.baseCents),
    addCents(left.vatCents, right.vatCents),
  );
}

function displayPaidPercent(
  receivedCents: number,
  agreedCents: number,
  hasPending: boolean,
): number | null {
  if (agreedCents === 0) return null;
  const denominator = BigInt(agreedCents);
  const received = BigInt(Math.min(receivedCents, agreedCents));
  // Round to the nearest integer (ties up) without losing precision near a half point.
  const rounded = Number((received * 200n + denominator) / (denominator * 2n));
  return Math.min(rounded, hasPending ? 99 : 100);
}

function summarizeBalance(
  agreed: ProjectPaymentAmounts,
  netReceived: ProjectPaymentAmounts,
): ProjectPaymentBalance {
  const balance = {
    baseCents: agreed.baseCents - netReceived.baseCents,
    vatCents: agreed.vatCents - netReceived.vatCents,
    totalCents: agreed.totalCents - netReceived.totalCents,
  };
  const pending = amountsFromParts(Math.max(0, balance.baseCents), Math.max(0, balance.vatCents));
  const excess = amountsFromParts(Math.max(0, -balance.baseCents), Math.max(0, -balance.vatCents));
  const grossPaidPercent =
    agreed.totalCents === 0 ? null : Math.min(1, netReceived.totalCents / agreed.totalCents) * 100;

  return {
    agreed,
    netReceived,
    balance,
    pending,
    excess,
    grossPaidPercent,
    displayPaidPercent: displayPaidPercent(
      netReceived.totalCents,
      agreed.totalCents,
      pending.totalCents > 0,
    ),
    isSettled: agreed.totalCents > 0 && pending.totalCents === 0,
  };
}

/** Inputs must represent the linked accepted document and the complete project ledger. */
export function calculateProjectPayments({
  snapshot,
  canonicalAccepted,
  supplements,
  supplementVoids,
  payments,
  paymentVoids,
  today,
}: ProjectPaymentsInput): ProjectPaymentsResult {
  assertReferenceDay(today);
  if (!canonicalAccepted) return { status: 'unavailable', reason: 'missing-canonical-accepted' };
  if (!validAmounts(snapshot) || !validAmounts(canonicalAccepted))
    return { status: 'unavailable', reason: 'invalid-accepted-amounts' };
  if (
    snapshot.baseCents !== canonicalAccepted.baseCents ||
    snapshot.vatCents !== canonicalAccepted.vatCents ||
    snapshot.totalCents !== canonicalAccepted.totalCents
  )
    return { status: 'unavailable', reason: 'accepted-mismatch' };

  const voidedSupplements = new Set(supplementVoids.map(({ supplementId }) => supplementId));
  const supplementIds = new Set<string>();
  let activeSupplements = { ...ZERO_AMOUNTS };
  for (const supplement of supplements) {
    if (!supplement.id.trim() || supplementIds.has(supplement.id))
      throw new Error('Las ampliaciones necesitan identificadores únicos.');
    if (!validAmounts(supplement)) throw new Error('El importe de la ampliación no es válido.');
    supplementIds.add(supplement.id);
    if (!voidedSupplements.has(supplement.id))
      activeSupplements = addAmounts(activeSupplements, supplement);
  }

  for (const supplementId of voidedSupplements) {
    if (!supplementIds.has(supplementId)) throw new Error('La ampliación anulada no existe.');
  }

  const voidedPayments = new Set<string>();
  for (const { paymentId, reason } of paymentVoids) {
    if (!reason.trim()) throw new Error('Indica el motivo de la anulación del cobro.');
    voidedPayments.add(paymentId);
  }

  let netReceived = { ...ZERO_AMOUNTS };
  const paymentIds = new Set<string>();
  for (const { id, baseCents, vatCents, method, receivedOn } of payments) {
    if (!id.trim() || paymentIds.has(id))
      throw new Error('Los cobros necesitan identificadores únicos.');
    paymentIds.add(id);
    if (!isSafeCents(baseCents) || !isSafeCents(vatCents) || (baseCents === 0 && vatCents === 0))
      throw new Error(
        'La base y el IVA del cobro deben ser céntimos seguros y sumar un importe positivo.',
      );
    const receipt = amountsFromParts(baseCents, vatCents);
    if (!PROJECT_PAYMENT_METHODS.includes(method))
      throw new Error('El método de cobro no es válido.');
    assertReceivedDay(receivedOn, today);
    if (!voidedPayments.has(id)) netReceived = addAmounts(netReceived, receipt);
  }

  for (const paymentId of voidedPayments) {
    if (!paymentIds.has(paymentId)) throw new Error('El cobro anulado no existe.');
  }

  const accepted = amountsFromParts(snapshot.baseCents, snapshot.vatCents);
  return {
    status: 'verified',
    accepted,
    activeSupplements,
    project: summarizeBalance(addAmounts(accepted, activeSupplements), netReceived),
  };
}
