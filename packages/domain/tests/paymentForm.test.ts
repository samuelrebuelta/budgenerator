import { expect, it } from 'vitest';
import { allocatePaymentCents, parsePaymentEuros } from '../src/project/paymentForm';

const pending = { baseCents: 100, vatCents: 100, totalCents: 200 };

it.each([
  ['0', 0],
  ['0,01', 1],
  ['120.50', 12_050],
  ['90071992547409,91', Number.MAX_SAFE_INTEGER],
  ['90071992547409,92', null],
  ['0,001', null],
  ['1e3', null],
  ['-1', null],
  ['1.234,56', null],
] as const)('interpreta %s sin redondear ni aceptar separadores de miles', (value, cents) => {
  expect(parsePaymentEuros(value)).toBe(cents);
});

it('reparte proporcionalmente con redondeo exacto y el resto en IVA', () => {
  expect(allocatePaymentCents(115, pending, { kind: 'proportional' })).toEqual({
    baseCents: 58,
    vatCents: 57,
  });
  expect(allocatePaymentCents(201, pending, { kind: 'proportional' })).toEqual({
    baseCents: 101,
    vatCents: 100,
  });
  expect(allocatePaymentCents(Number.MAX_SAFE_INTEGER, pending, { kind: 'proportional' })).toEqual({
    baseCents: 4_503_599_627_370_496,
    vatCents: 4_503_599_627_370_495,
  });
});

it('imputa todo a base si se pide expresamente o no queda pendiente', () => {
  expect(allocatePaymentCents(115, pending, { kind: 'base-only' })).toEqual({
    baseCents: 115,
    vatCents: 0,
  });
  const zero = { baseCents: 0, vatCents: 0, totalCents: 0 };
  expect(allocatePaymentCents(1, zero, { kind: 'proportional' })).toEqual({
    baseCents: 1,
    vatCents: 0,
  });
});

it('acepta los extremos del IVA manual pero no un reparto fuera del importe', () => {
  expect(allocatePaymentCents(100, pending, { kind: 'manual', vatCents: 0 })).toEqual({
    baseCents: 100,
    vatCents: 0,
  });
  expect(allocatePaymentCents(100, pending, { kind: 'manual', vatCents: 100 })).toEqual({
    baseCents: 0,
    vatCents: 100,
  });
  for (const vatCents of [-1, 0.1, 101, NaN])
    expect(allocatePaymentCents(100, pending, { kind: 'manual', vatCents })).toBeNull();
});

it('rechaza importes no positivos, fraccionarios o inseguros y pendientes incoherentes', () => {
  for (const total of [0, -1, 0.1, NaN, Number.MAX_SAFE_INTEGER + 1])
    expect(allocatePaymentCents(total, pending, { kind: 'base-only' })).toBeNull();
  expect(
    allocatePaymentCents(1, { ...pending, totalCents: 1 }, { kind: 'proportional' }),
  ).toBeNull();
});
