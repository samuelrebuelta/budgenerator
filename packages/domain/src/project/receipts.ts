const DAY_MS = 86_400_000;
const FIRST_RECEIPT_DAY = -719162; // 0001-01-01
const LAST_RECEIPT_DAY = 2932896; // 9999-12-31

export interface ProjectReceiptPayload {
  readonly amountCents: number;
  /** Gregorian calendar day as an ordinal relative to 1970-01-01, not a local instant. */
  readonly receivedDay: number;
}

function isNonnegativeCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isReceiptDay(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= FIRST_RECEIPT_DAY &&
    value <= LAST_RECEIPT_DAY
  );
}

export function projectReceiptDay(date: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  const day = Date.parse(`${date}T00:00:00.000Z`) / DAY_MS;
  if (projectReceiptDate(day) === date) return day;
}

export function projectReceiptDate(day: number): string | undefined {
  if (isReceiptDay(day)) return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function isProjectReceiptPayload(value: unknown): value is ProjectReceiptPayload {
  if (!value || typeof value !== 'object') return false;
  const { amountCents, receivedDay } = value as Record<string, unknown>;
  return isNonnegativeCents(amountCents) && amountCents > 0 && isReceiptDay(receivedDay);
}

export type ProjectReceiptPending =
  { status: 'verified'; pendingCents: number } | { status: 'unavailable' };

/** Use only the verified project total and the complete server history, never a partial sum. */
export function calculateProjectReceiptPending(
  verifiedTotalCents: number | undefined,
  receipts: readonly Pick<ProjectReceiptPayload, 'amountCents'>[],
): ProjectReceiptPending {
  if (!isNonnegativeCents(verifiedTotalCents)) return { status: 'unavailable' };
  let receivedCents = 0;
  for (const { amountCents } of receipts) {
    if (!isNonnegativeCents(amountCents) || amountCents === 0) return { status: 'unavailable' };
    receivedCents += amountCents;
    if (!isNonnegativeCents(receivedCents)) return { status: 'unavailable' };
  }
  return { status: 'verified', pendingCents: Math.max(0, verifiedTotalCents - receivedCents) };
}
