import {
  isCents,
  isMovementId,
  isOperationId,
  movementDto,
  paymentError,
  paymentOperationFingerprint,
  type PaymentMovement,
} from './paymentContracts.js';

type Ref = FirebaseFirestore.DocumentReference;
export type PaymentNet = { baseCents: number; vatCents: number };

export const MAX_PAYMENT_MOVEMENTS = 200;
export const ledgerLimit = { status: 'unavailable', reason: 'payments_ledger_limit' } as const;

export function badLedger(): never {
  throw paymentError(
    'failed-precondition',
    'invalid_payments_ledger',
    'No se ha podido verificar el libro de Pagos.',
  );
}

export function paymentLedgerLimit(): never {
  throw paymentError(
    'failed-precondition',
    ledgerLimit.reason,
    'El libro supera el límite de Pagos en DEMO.',
  );
}

export function movementRef(ref: Ref, id: string) {
  return ref.collection('paymentMovements').doc(id);
}

export function stateRef(ref: Ref) {
  return ref.collection('paymentState').doc('current');
}

export async function readLedger(tx: FirebaseFirestore.Transaction, ref: Ref) {
  // Don't order by revision here: Firestore would silently skip rows missing that field.
  const entries = await tx.get(ref.collection('paymentMovements').limit(MAX_PAYMENT_MOVEMENTS + 1));
  if (entries.size > MAX_PAYMENT_MOVEMENTS) return ledgerLimit;

  const stored = (await tx.get(stateRef(ref))).data();
  const rows = entries.docs
    .map((doc) => movementDto(doc.id, doc.data()))
    .sort((a, b) => a.revision - b.revision);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const receipts = new Map<string, PaymentMovement>();
  const reversals = new Map<string, string>();
  let baseCents = 0;
  let vatCents = 0;
  for (const [index, row] of rows.entries()) {
    if (row.revision !== index + 1) badLedger();
    if (row.kind === 'receipt') {
      receipts.set(row.id, row);
      baseCents += row.baseCents;
      vatCents += row.vatCents;
    } else {
      const original = receipts.get(row.paymentId);
      if (
        !original ||
        reversals.has(row.paymentId) ||
        row.baseCents !== original.baseCents ||
        row.vatCents !== original.vatCents
      )
        badLedger();
      reversals.set(row.paymentId, row.id);
      baseCents -= row.baseCents;
      vatCents -= row.vatCents;
    }
    if (!isCents(baseCents) || !isCents(vatCents) || !isCents(baseCents + vatCents)) badLedger();
  }

  if (rows.length === 0) {
    if (stored) badLedger();
  } else if (
    !stored ||
    stored.revision !== rows.length ||
    !isMovementId(stored.lastMovementId) ||
    stored.lastMovementId !== rows.at(-1)?.id ||
    stored.baseCents !== baseCents ||
    stored.vatCents !== vatCents
  ) {
    badLedger();
  }

  const operations = await tx.get(ref.collection('paymentOperations').limit(rows.length + 1));
  if (operations.size !== rows.length) badLedger();
  const indexed = new Set<string>();
  for (const operation of operations.docs) {
    const { movementId, fingerprint } = operation.data();
    const row = isMovementId(movementId) ? byId.get(movementId) : undefined;
    if (
      !isOperationId(operation.id) ||
      !row ||
      indexed.has(row.id) ||
      fingerprint !== paymentOperationFingerprint(row)
    )
      badLedger();
    indexed.add(row.id);
  }
  const markers = await tx.get(ref.collection('paymentReversals').limit(reversals.size + 1));
  if (
    markers.size !== reversals.size ||
    markers.docs.some(
      (marker) =>
        !reversals.has(marker.id) || reversals.get(marker.id) !== marker.get('movementId'),
    )
  )
    badLedger();

  return {
    status: 'verified' as const,
    state: { revision: rows.length, baseCents, vatCents },
    rows,
    reversals,
  };
}
