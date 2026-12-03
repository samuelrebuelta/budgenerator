import type { ProjectPaymentAmounts } from './payments.js';

export type PaymentAllocation =
  { kind: 'proportional' } | { kind: 'base-only' } | { kind: 'manual'; vatCents: number | null };

export function parsePaymentEuros(value: string): number | null {
  const match = /^(\d{1,14})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!match?.[1]) return null;
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}

const isCents = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function allocatePaymentCents(
  totalCents: number,
  pending: ProjectPaymentAmounts,
  allocation: PaymentAllocation,
): Pick<ProjectPaymentAmounts, 'baseCents' | 'vatCents'> | null {
  if (!isCents(totalCents) || totalCents === 0) return null;
  if (allocation.kind === 'manual') {
    const { vatCents } = allocation;
    if (vatCents === null || !isCents(vatCents) || vatCents > totalCents) return null;
    return { baseCents: totalCents - vatCents, vatCents };
  }
  if (allocation.kind === 'base-only') return { baseCents: totalCents, vatCents: 0 };
  if (
    !isCents(pending.baseCents) ||
    !isCents(pending.vatCents) ||
    !isCents(pending.totalCents) ||
    pending.totalCents !== pending.baseCents + pending.vatCents
  )
    return null;
  if (pending.totalCents === 0) return { baseCents: totalCents, vatCents: 0 };
  const divisor = BigInt(pending.totalCents);
  const doubled = 2n * BigInt(totalCents) * BigInt(pending.baseCents);
  const baseCents = Number((doubled + divisor) / (2n * divisor));
  return { baseCents, vatCents: totalCents - baseCents };
}
