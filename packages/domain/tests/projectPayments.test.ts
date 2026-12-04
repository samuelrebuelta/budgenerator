import { describe, expect, it } from 'vitest';
import {
  calculateProjectPayments,
  validateProjectPaymentDate,
  type ProjectPayment,
  type ProjectPaymentsInput,
} from '../src/project/payments';

const accepted = { baseCents: 10_000, vatCents: 2_100, totalCents: 12_100 };
const today = '2026-11-29';
const input: ProjectPaymentsInput = {
  snapshot: accepted,
  canonicalAccepted: { ...accepted },
  supplements: [],
  supplementVoids: [],
  payments: [],
  paymentVoids: [],
  today,
};

const payment: ProjectPayment = {
  id: 'deposit',
  baseCents: 5_000,
  vatCents: 1_050,
  method: 'cash',
  receivedOn: '2026-10-01',
};

const supplement = { id: 'extra', baseCents: 2_000, vatCents: 420, totalCents: 2_420 };

describe('project payments', () => {
  it('records an earlier cash deposit directly on the project without changing agreed VAT', () => {
    expect(calculateProjectPayments({ ...input, payments: [payment] })).toMatchObject({
      status: 'verified',
      accepted,
      project: {
        agreed: accepted,
        netReceived: { baseCents: 5_000, vatCents: 1_050, totalCents: 6_050 },
        balance: { baseCents: 5_000, vatCents: 1_050, totalCents: 6_050 },
        pending: { baseCents: 5_000, vatCents: 1_050, totalCents: 6_050 },
        excess: { baseCents: 0, vatCents: 0, totalCents: 0 },
        grossPaidPercent: 50,
        displayPaidPercent: 50,
        isSettled: false,
      },
    });
  });

  it('blocks the historical balance for the synthetic €201.38 vs €201.39 discrepancy', () => {
    expect(
      calculateProjectPayments({
        ...input,
        snapshot: { baseCents: 16_643, vatCents: 3_495, totalCents: 20_138 },
        canonicalAccepted: { baseCents: 16_644, vatCents: 3_495, totalCents: 20_139 },
      }),
    ).toEqual({ status: 'unavailable', reason: 'accepted-mismatch' });
  });

  it('blocks the balance when only the gross total matches', () => {
    expect(
      calculateProjectPayments({
        ...input,
        canonicalAccepted: { baseCents: 9_999, vatCents: 2_101, totalCents: 12_100 },
      }),
    ).toEqual({ status: 'unavailable', reason: 'accepted-mismatch' });
  });

  it('does not infer a balance when the accepted source is unavailable', () => {
    expect(calculateProjectPayments({ ...input, canonicalAccepted: undefined })).toEqual({
      status: 'unavailable',
      reason: 'missing-canonical-accepted',
    });
  });

  it('does not verify a matching pair if base plus VAT does not equal total', () => {
    const invalid = { ...accepted, totalCents: 12_101 };
    expect(
      calculateProjectPayments({ ...input, snapshot: invalid, canonicalAccepted: invalid }),
    ).toEqual({ status: 'unavailable', reason: 'invalid-accepted-amounts' });
  });

  it.each([0.1, -1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])(
    'does not verify an invalid monetary input: %s cents',
    (baseCents) => {
      const invalid = { baseCents, vatCents: 0, totalCents: baseCents };
      expect(
        calculateProjectPayments({ ...input, snapshot: invalid, canonicalAccepted: invalid }),
      ).toEqual({ status: 'unavailable', reason: 'invalid-accepted-amounts' });
    },
  );

  it('voids a supplement only once and keeps the same project receipts', () => {
    const withSupplements = {
      ...input,
      supplements: [supplement, { ...supplement, id: 'voided-extra' }],
      payments: [{ ...payment, baseCents: 13_000, vatCents: 2_730 }],
    };
    expect(calculateProjectPayments(withSupplements)).toMatchObject({
      project: {
        agreed: { baseCents: 14_000, vatCents: 2_940, totalCents: 16_940 },
        netReceived: { baseCents: 13_000, vatCents: 2_730, totalCents: 15_730 },
        pending: { totalCents: 1_210 },
      },
    });
    expect(
      calculateProjectPayments({
        ...withSupplements,
        supplementVoids: [{ supplementId: 'voided-extra' }, { supplementId: 'voided-extra' }],
      }),
    ).toMatchObject({
      accepted,
      activeSupplements: { baseCents: 2_000, vatCents: 420, totalCents: 2_420 },
      project: {
        agreed: { baseCents: 12_000, vatCents: 2_520, totalCents: 14_520 },
        netReceived: { baseCents: 13_000, vatCents: 2_730, totalCents: 15_730 },
        pending: { totalCents: 0 },
        excess: { baseCents: 1_000, vatCents: 210, totalCents: 1_210 },
        balance: { totalCents: -1_210 },
      },
    });
  });

  it('excludes a voided receipt only once and keeps the remaining receipt', () => {
    expect(
      calculateProjectPayments({
        ...input,
        payments: [payment, { ...payment, id: 'retained', baseCents: 2_000, vatCents: 420 }],
        paymentVoids: [
          { paymentId: payment.id, reason: 'Duplicado' },
          { paymentId: payment.id, reason: 'Anotación errónea' },
        ],
      }),
    ).toMatchObject({
      project: {
        netReceived: { baseCents: 2_000, vatCents: 420, totalCents: 2_420 },
        pending: { baseCents: 8_000, vatCents: 1_680, totalCents: 9_680 },
      },
    });
  });

  it('requires a non-blank reason to void a receipt', () => {
    expect(() =>
      calculateProjectPayments({
        ...input,
        payments: [payment],
        paymentVoids: [{ paymentId: payment.id, reason: '   ' }],
      }),
    ).toThrow(/motivo/i);
  });

  it('does not use excess base to cover outstanding VAT even when the gross balance is zero', () => {
    expect(
      calculateProjectPayments({
        ...input,
        supplements: [supplement],
        payments: [{ ...payment, baseCents: 12_100, vatCents: 2_420 }],
      }),
    ).toMatchObject({
      project: {
        balance: { baseCents: -100, vatCents: 100, totalCents: 0 },
        netReceived: { totalCents: 14_520 },
        pending: { baseCents: 0, vatCents: 100, totalCents: 100 },
        excess: { baseCents: 100, vatCents: 0, totalCents: 100 },
        grossPaidPercent: 100,
        displayPaidPercent: 99,
        isSettled: false,
      },
    });
  });

  it.each([
    [9_999, 1, 0, 99, false],
    [10_000, 0, 0, 100, true],
    [10_001, 0, 1, 100, true],
  ])(
    'derives presentation from %s base cents received with VAT fully received',
    (baseCents, pending, excess, percent, settled) => {
      const summary = calculateProjectPayments({
        ...input,
        payments: [{ ...payment, baseCents, vatCents: 2_100 }],
      });
      expect(summary).toMatchObject({
        project: {
          pending: { totalCents: pending },
          excess: { totalCents: excess },
          displayPaidPercent: percent,
          isSettled: settled,
        },
      });
      if (settled) expect(summary).toMatchObject({ project: { grossPaidPercent: 100 } });
    },
  );

  it('does not show a percentage or settled status without a denominator', () => {
    const zero = { baseCents: 0, vatCents: 0, totalCents: 0 };
    expect(
      calculateProjectPayments({
        ...input,
        snapshot: zero,
        canonicalAccepted: zero,
        payments: [{ ...payment, baseCents: 1, vatCents: 0 }],
      }),
    ).toMatchObject({
      project: {
        pending: { totalCents: 0 },
        excess: { totalCents: 1 },
        balance: { totalCents: -1 },
        grossPaidPercent: null,
        displayPaidPercent: null,
        isSettled: false,
      },
    });
  });

  it('settles the original and the supplement with a single unallocated receipt', () => {
    expect(
      calculateProjectPayments({
        ...input,
        supplements: [supplement],
        payments: [{ ...payment, baseCents: 12_000, vatCents: 2_520 }],
      }),
    ).toEqual({
      status: 'verified',
      accepted,
      activeSupplements: { baseCents: 2_000, vatCents: 420, totalCents: 2_420 },
      project: {
        agreed: { baseCents: 12_000, vatCents: 2_520, totalCents: 14_520 },
        netReceived: { baseCents: 12_000, vatCents: 2_520, totalCents: 14_520 },
        balance: { baseCents: 0, vatCents: 0, totalCents: 0 },
        pending: { baseCents: 0, vatCents: 0, totalCents: 0 },
        excess: { baseCents: 0, vatCents: 0, totalCents: 0 },
        grossPaidPercent: 100,
        displayPaidPercent: 100,
        isSettled: true,
      },
    });
  });

  it.each([
    [0, 0],
    [-1, 2],
    [1, -1],
    [1.5, 0],
    [1, 0.1],
    [Number.MAX_SAFE_INTEGER + 1, 0],
    [Number.MAX_SAFE_INTEGER, 1],
  ])('rejects a receipt of %s base and %s VAT cents', (baseCents, vatCents) => {
    expect(() =>
      calculateProjectPayments({ ...input, payments: [{ ...payment, baseCents, vatCents }] }),
    ).toThrow(/céntimos/i);
  });

  it('rejects an overflow when aggregating agreed amounts', () => {
    expect(() =>
      calculateProjectPayments({
        ...input,
        supplements: [
          {
            id: 'large',
            baseCents: Number.MAX_SAFE_INTEGER,
            vatCents: 0,
            totalCents: Number.MAX_SAFE_INTEGER,
          },
        ],
      }),
    ).toThrow(/céntimos/i);
  });

  it('rejects a gross overflow when aggregating individually safe receipts', () => {
    expect(() =>
      calculateProjectPayments({
        ...input,
        supplements: [supplement],
        payments: [
          { ...payment, baseCents: Number.MAX_SAFE_INTEGER, vatCents: 0 },
          { ...payment, id: 'vat-receipt', baseCents: 0, vatCents: 1 },
        ],
      }),
    ).toThrow(/céntimos/i);
  });

  it('rejects an inconsistent supplement instead of assuming its VAT', () => {
    expect(() =>
      calculateProjectPayments({ ...input, supplements: [{ ...supplement, vatCents: 1 }] }),
    ).toThrow(/ampliación/i);
  });

  it.each([
    { supplements: [supplement, supplement] },
    { payments: [payment, payment] },
    { supplementVoids: [{ supplementId: 'missing' }] },
    { paymentVoids: [{ paymentId: 'missing', reason: 'Duplicado' }] },
  ] satisfies Partial<ProjectPaymentsInput>[])(
    'rejects inconsistent ledger data: %j',
    (override) => {
      expect(() => calculateProjectPayments({ ...input, ...override })).toThrow(
        /identificador|no existe/i,
      );
    },
  );

  it.each(['bizum', 'transfer', 'cash', 'external_card', 'other'] as const)(
    'accepts a receipt made by %s',
    (method) => {
      expect(
        calculateProjectPayments({ ...input, payments: [{ ...payment, method }] }),
      ).toMatchObject({
        project: { agreed: accepted, netReceived: { totalCents: 6_050 } },
      });
    },
  );

  it('rejects an unknown payment method', () => {
    expect(() =>
      calculateProjectPayments({
        ...input,
        payments: [{ ...payment, method: 'unknown' as ProjectPayment['method'] }],
      }),
    ).toThrow(/método/i);
  });

  it.each([
    [115, 200, 58],
    [3_467_771_713_075_281, 9_007_199_254_740_990, 38],
  ])('rounds %s / %s to %s with exact integer division', (baseCents, agreedCents, percent) => {
    const amount = { baseCents: agreedCents, vatCents: 0, totalCents: agreedCents };
    expect(
      calculateProjectPayments({
        ...input,
        snapshot: amount,
        canonicalAccepted: amount,
        payments: [{ ...payment, baseCents, vatCents: 0 }],
      }),
    ).toMatchObject({ project: { displayPaidPercent: percent } });
  });
});

describe('project payment dates', () => {
  it.each(['2024-02-29', '2026-10-01', today])(
    'accepts a real day no later than the reference: %s',
    (receivedOn) => {
      expect(validateProjectPaymentDate(receivedOn, today)).toBe(receivedOn);
    },
  );

  it.each([
    '2026-11-30',
    '2026-02-29',
    '1900-02-29',
    '0000-01-01',
    '2026-2-01',
    '2026-01-01T12:00:00Z',
    '2026-01-01\n',
  ])('rejects invalid or future dates: %j', (receivedOn) => {
    expect(() => validateProjectPaymentDate(receivedOn, today)).toThrow(/fecha/i);
  });

  it('rejects an invalid reference date', () => {
    expect(() => validateProjectPaymentDate('2026-01-01', '2026-11-31')).toThrow(/referencia/i);
  });

  it('rejects an invalid reference date even when the ledger is empty', () => {
    expect(() => calculateProjectPayments({ ...input, today: '2026-11-31' })).toThrow(
      /referencia/i,
    );
  });

  it('does not include a future receipt in the ledger', () => {
    expect(() =>
      calculateProjectPayments({
        ...input,
        payments: [{ ...payment, receivedOn: '2026-11-30' }],
      }),
    ).toThrow(/fecha/i);
  });
});
