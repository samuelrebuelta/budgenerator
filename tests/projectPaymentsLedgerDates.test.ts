import { expect, it } from 'vitest';
import {
  paymentOperationFingerprint,
  type PaymentMovement,
} from '../functions/src/project/paymentContracts';
import { readLedger } from '../functions/src/project/paymentLedger';

const id = 'A'.repeat(20);
const receipt = {
  kind: 'receipt',
  id,
  revision: 1,
  baseCents: 101,
  vatCents: 21,
  method: 'cash',
  recordedAt: '2026-06-01T22:30:00.000Z',
  effectiveDate: '2026-06-01',
  timeZone: 'Europe/Madrid',
} as const satisfies PaymentMovement;

function audit(override: Partial<Record<'recordedAt' | 'effectiveDate' | 'timeZone', string>>) {
  const movement = { ...receipt, ...override };
  const { baseCents, vatCents, revision } = movement;
  const docs = (entries: { id: string; data: () => object }[]) => ({
    size: entries.length,
    docs: entries,
  });
  const reads = new Map<string, unknown>([
    ['paymentMovements', docs([{ id, data: () => movement }])],
    [
      'paymentState/current',
      { data: () => ({ revision, lastMovementId: id, baseCents, vatCents }) },
    ],
    [
      'paymentOperations',
      docs([
        {
          id: '550e8400-e29b-41d4-a716-446655440000',
          data: () => ({ movementId: id, fingerprint: paymentOperationFingerprint(movement) }),
        },
      ]),
    ],
    ['paymentReversals', docs([])],
  ]);
  const tx = { get: async (path: string) => reads.get(path) };
  const ref = {
    collection: (name: string) => ({ limit: () => name, doc: (key: string) => `${name}/${key}` }),
  };
  return readLedger(
    tx as unknown as Parameters<typeof readLedger>[0],
    ref as unknown as Parameters<typeof readLedger>[1],
  );
}

it.each([
  { recordedAt: '2026-06-01T22:30:00Z' },
  { recordedAt: '2026-02-30T22:30:00.000Z' },
  { effectiveDate: '2026-02-30' },
  { effectiveDate: '2026-06-03' },
  { timeZone: '+01:00' },
  { timeZone: 'Europe/DoesNotExist' },
])(
  'rechaza reconstruir un libro de fechas corruptas aunque coincida el índice: %j',
  async (override) => {
    await expect(audit(override)).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { reason: 'invalid_payments_ledger' },
    });
  },
);

it.each(['2026-05-20', '2026-06-02'])(
  'conserva los céntimos si la fecha %s no es futura en la zona',
  async (effectiveDate) => {
    await expect(audit({ effectiveDate })).resolves.toMatchObject({
      status: 'verified',
      state: { revision: 1, baseCents: 101, vatCents: 21 },
    });
  },
);
