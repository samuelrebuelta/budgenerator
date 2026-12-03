import { expect, it } from 'vitest';
import {
  calculateProjectReceiptPending,
  isProjectReceiptPayload,
  projectReceiptDate,
  projectReceiptDay,
} from '../src/project/receipts';

it('convierte fechas gregorianas de ida y vuelta sin depender de la zona local', () => {
  expect(projectReceiptDay('1970-01-01')).toBe(0);
  expect(projectReceiptDay('1969-12-31')).toBe(-1);
  expect(projectReceiptDay('2024-02-29')).toBe(19782);
  expect(projectReceiptDate(19782)).toBe('2024-02-29');
  expect(projectReceiptDate(-719162)).toBe('0001-01-01');
  expect(projectReceiptDate(2932896)).toBe('9999-12-31');
});

it.each(['2026-02-29', '2026-04-31', '0000-01-01', '2026-1-01', '2026-01-01T00:00Z'])(
  'rechaza el día no canónico %s',
  (date) => expect(projectReceiptDay(date)).toBeUndefined(),
);

it.each([0, -1, 0.1, '100', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
  'rechaza un importe inválido %s',
  (amountCents) => expect(isProjectReceiptPayload({ amountCents, receivedDay: 0 })).toBe(false),
);

it.each([-719163, 2932897, 0.5, '0'])('rechaza un ordinal inválido %s', (receivedDay) =>
  expect(isProjectReceiptPayload({ amountCents: 1, receivedDay })).toBe(false),
);

it('solo devuelve cero si puede verificar el pendiente', () => {
  const receipts = [{ amountCents: 200 }, { amountCents: 55 }];
  expect(calculateProjectReceiptPending(300, receipts)).toEqual({
    status: 'verified',
    pendingCents: 45,
  });
  expect(calculateProjectReceiptPending(200, receipts)).toEqual({
    status: 'verified',
    pendingCents: 0,
  });
  expect(calculateProjectReceiptPending(0, [])).toEqual({ status: 'verified', pendingCents: 0 });
  expect(calculateProjectReceiptPending(undefined, receipts)).toEqual({ status: 'unavailable' });
  expect(calculateProjectReceiptPending(-1, receipts)).toEqual({ status: 'unavailable' });
  expect(
    calculateProjectReceiptPending(300, [
      { amountCents: Number.MAX_SAFE_INTEGER },
      { amountCents: 1 },
    ]),
  ).toEqual({ status: 'unavailable' });
});
