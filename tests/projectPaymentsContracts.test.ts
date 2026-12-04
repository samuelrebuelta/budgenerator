import { describe, expect, it } from 'vitest';
import {
  dayInPaymentZone,
  readPaymentReceipt,
  requireDemoPayments,
} from '../functions/src/project/paymentContracts';

const demoEnv = {
  FUNCTIONS_EMULATOR: 'true',
  GCLOUD_PROJECT: 'demo-bg019-payments',
  BG019_PAYMENTS_DEMO: 'demo-bg019-payments',
  FIREBASE_CONFIG: '{"projectId":"demo-bg019-payments"}',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:58417',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:58413',
};

describe('project payments demo gate', () => {
  it('only enables explicitly for the dedicated local demo', () => {
    expect(() => requireDemoPayments(demoEnv)).not.toThrow();
  });

  it.each([
    { BG019_PAYMENTS_DEMO: undefined },
    { FUNCTIONS_EMULATOR: undefined },
    { GCLOUD_PROJECT: 'another-project', BG019_PAYMENTS_DEMO: 'another-project' },
    { FIREBASE_CONFIG: '{"projectId":"other-demo"}' },
    { FIREBASE_CONFIG: 'not-json' },
    { FIRESTORE_EMULATOR_HOST: 'somewhere.example:58417' },
    { FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9999' },
  ])('stays closed for %j', (override) => {
    expect(() => requireDemoPayments({ ...demoEnv, ...override })).toThrow(/no está habilitado/);
  });
});

describe('project payments server dates', () => {
  it('takes the effective day from the server clock in the supplied zone at midnight', () => {
    const now = new Date('2026-01-03T23:15:00Z');
    const data = {
      projectId: 'p1',
      operationId: '7f821b3a-3ca4-4fef-84e8-28f73e3fba31',
      method: 'cash',
      baseCents: 150,
      vatCents: 0,
      effectiveDate: '2026-01-04',
    };
    expect(dayInPaymentZone(now, 'Europe/Madrid')).toBe('2026-01-04');
    expect(dayInPaymentZone(now, 'Atlantic/Canary')).toBe('2026-01-03');
    expect(
      readPaymentReceipt({ ...data, timeZone: 'Europe/Madrid' }, now).receipt.effectiveDate,
    ).toBe('2026-01-04');
    expect(() => readPaymentReceipt({ ...data, timeZone: 'Atlantic/Canary' }, now)).toThrow(
      /fecha/,
    );
  });
});
