import { createHash } from 'node:crypto';
import { HttpsError } from 'firebase-functions/v2/https';
import { adminAuth, firestore } from '../core/firebase.js';
import {
  calculateProjectPayments,
  CONSTRUCTION_SCHEMA_VERSION,
  decodeContent,
  documentTotals,
  emptyBusiness,
  MAX_CONTENT_CHUNKS,
  money,
  type ProjectPaymentAmounts,
  type ProjectPaymentsInput,
  type ProjectPaymentsResult,
} from '../domain.js';
import {
  isCents,
  isDocumentId,
  isMovementId,
  movementDto,
  paymentError,
  paymentOperationFingerprint,
  readPaymentQuery,
  readPaymentReceipt,
  readPaymentVoid,
  type PaymentMovement,
  type PaymentOperation,
} from './paymentContracts.js';
import { paymentDeletionFence } from './paymentDeletionFence.js';
import {
  badLedger,
  MAX_PAYMENT_MOVEMENTS,
  movementRef,
  paymentLedgerLimit,
  readLedger,
  stateRef,
  type PaymentNet as Net,
} from './paymentLedger.js';

type Ref = FirebaseFirestore.DocumentReference;
type Transaction = FirebaseFirestore.Transaction;
type Verified = Extract<ProjectPaymentsResult, { status: 'verified' }>;
type Contract = Omit<ProjectPaymentsInput, 'payments' | 'paymentVoids'>;
type State = Net & { revision: number };
export type PaymentActor = { uid: string; rawToken: string };

const PAGE_SIZE = 20;
const MAX_SUPPLEMENTS = 200;
const AUTH_CHECK_TIMEOUT_MS = 2_000;
const unavailable = { status: 'unavailable', reason: 'unverifiable_amount' } as const;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function requireVerified(value: ProjectPaymentsResult | undefined): Verified {
  if (value?.status !== 'verified')
    throw paymentError(
      'failed-precondition',
      unavailable.reason,
      'No se puede verificar el importe vigente de este proyecto.',
    );
  return value;
}

function legacyCents(value: unknown): number | undefined {
  if (typeof value !== 'number') return;
  const cents = Math.round(value * 100);
  // Only accept exact cent-valued EUR data. Do not repair historic data or accept a tolerance.
  if (
    isCents(cents) &&
    cents / 100 === value &&
    (cents - 1) / 100 !== value &&
    (cents + 1) / 100 !== value
  )
    return cents;
}

function amounts(data: FirebaseFirestore.DocumentData): ProjectPaymentAmounts | undefined {
  const baseCents = legacyCents(data.subtotal);
  const vatCents = legacyCents(data.iva);
  const totalCents = legacyCents(data.total);
  if (baseCents !== undefined && vatCents !== undefined && totalCents === baseCents + vatCents)
    return { baseCents, vatCents, totalCents };
}

async function requireLivePaymentAuth({ uid, rawToken }: PaymentActor) {
  const deadline = performance.now() + AUTH_CHECK_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), AUTH_CHECK_TIMEOUT_MS);
  });
  const verify = async () => {
    try {
      const projectId = process.env.GCLOUD_PROJECT;
      // Admin Auth and Firestore use the same default app. Don't verify against a different project.
      const auth = adminAuth();
      if (!projectId || auth.app.options.projectId !== projectId) return false;
      const verified = await auth.verifyIdToken(rawToken, true);
      return verified.uid === uid && verified.aud === projectId;
    } catch {
      // Never pass SDK errors, claims or credentials to callable observability.
      return false;
    }
  };
  try {
    if (!(await Promise.race([timeout, verify()])) || performance.now() >= deadline)
      throw paymentError(
        'unauthenticated',
        'payment_auth_unverified',
        'No se pudo verificar la sesión de Pagos.',
      );
  } finally {
    clearTimeout(timer);
  }
}

async function loadProject(tx: Transaction, actor: PaymentActor, projectId: string) {
  const { uid } = actor;
  const owner = firestore.collection('users').doc(uid);
  const ref = owner.collection('projects').doc(projectId);
  const [fence, account, project] = await tx.getAll(paymentDeletionFence(uid), owner, ref);
  if (fence.exists)
    throw paymentError(
      'failed-precondition',
      'account_deletion_pending',
      'La cuenta está en proceso de borrado.',
    );
  // This executes after the transactional reads on every attempt, including SDK retries.
  await requireLivePaymentAuth(actor);
  if (!account.exists || project.data()?.id !== projectId)
    throw paymentError('not-found', 'project_not_found', 'No se ha encontrado el proyecto.');
  return { owner, ref, project: project.data()! };
}

async function readContract(
  tx: Transaction,
  { owner, ref, project }: Awaited<ReturnType<typeof loadProject>>,
  today: string,
): Promise<Contract | undefined> {
  const snapshot = amounts(project);
  if (!snapshot || !isDocumentId(project.sourceBudgetId)) return;
  const budgetRef = owner.collection('budgets').doc(project.sourceBudgetId);
  const budget = (await tx.get(budgetRef)).data();
  if (
    !budget ||
    budget.id !== budgetRef.id ||
    budget.kind !== 'budget' ||
    budget.projectId !== ref.id ||
    typeof budget.acceptedAt !== 'string' ||
    !Number.isFinite(Date.parse(budget.acceptedAt)) ||
    project.acceptedAt !== budget.acceptedAt ||
    typeof budget.ivaRate !== 'number' ||
    !Number.isFinite(budget.ivaRate) ||
    budget.ivaRate < 0 ||
    budget.ivaRate > 1 ||
    project.ivaRate !== budget.ivaRate ||
    budget.schemaVersion !== CONSTRUCTION_SCHEMA_VERSION ||
    !isCents(budget.chunkCount) ||
    budget.chunkCount < 1 ||
    budget.chunkCount > MAX_CONTENT_CHUNKS ||
    !isCents(budget.contentRevision) ||
    budget.contentRevision < 1 ||
    !isCents(budget.revision) ||
    budget.revision < budget.contentRevision
  )
    return;
  if (
    budget.adjustment !== undefined &&
    (typeof budget.adjustment?.multiplier !== 'number' ||
      !Number.isFinite(budget.adjustment.multiplier) ||
      budget.adjustment.multiplier < 0 ||
      budget.adjustment.multiplier > 11)
  )
    return;

  const chunks = await tx.getAll(
    ...Array.from({ length: budget.chunkCount }, (_, index) =>
      budgetRef.collection('content').doc(String(index)),
    ),
  );
  const data = chunks.map((chunk, index) => {
    const value = chunk.data();
    return value?.index === index &&
      value.revision === budget.contentRevision &&
      typeof value.data === 'string'
      ? value.data
      : undefined;
  });
  if (data.some((chunk) => chunk === undefined)) return;
  let canonicalAccepted: ProjectPaymentAmounts | undefined;
  try {
    const content = decodeContent(data as string[]);
    if (content.kind !== 'budget' || content.settings.currency !== 'EUR') return;
    const business = emptyBusiness({
      ivaRate: budget.ivaRate,
      ...(budget.adjustment && { adjustment: budget.adjustment }),
    });
    const totals = documentTotals({ ...content, business });
    if (totals.valid) canonicalAccepted = amounts(totals);
  } catch {
    return; // Only decode/calculation errors are unverifiable; Firestore failures propagate.
  }
  if (!canonicalAccepted) return;

  const supplements = await tx.get(ref.collection('supplements').limit(MAX_SUPPLEMENTS + 1));
  const voids = await tx.get(ref.collection('supplementVoids').limit(MAX_SUPPLEMENTS + 1));
  if (
    supplements.size > MAX_SUPPLEMENTS ||
    voids.size > MAX_SUPPLEMENTS ||
    voids.docs.some((doc) => doc.get('supplementId') !== doc.id)
  )
    return;
  const supplementVoids = voids.docs.map(({ id }) => ({ supplementId: id }));
  const prices = [];
  for (const doc of supplements.docs) {
    const row = doc.data();
    const line = amounts(row);
    if (
      !line ||
      row.id !== doc.id ||
      row.vatRate !== budget.ivaRate ||
      typeof row.quantity !== 'number' ||
      !Number.isFinite(row.quantity) ||
      row.quantity <= 0 ||
      row.quantity > 1_000_000 ||
      typeof row.unitPrice !== 'number' ||
      !Number.isFinite(row.unitPrice) ||
      row.unitPrice <= 0 ||
      row.unitPrice > 1_000_000 ||
      line.baseCents !== legacyCents(money(row.quantity * row.unitPrice)) ||
      line.vatCents !== legacyCents(money(row.subtotal * budget.ivaRate))
    )
      return;
    prices.push({ id: doc.id, ...line });
  }

  const contract = { snapshot, canonicalAccepted, supplements: prices, supplementVoids, today };
  let result: ProjectPaymentsResult;
  try {
    result = summarize(contract, { baseCents: 0, vatCents: 0 });
  } catch {
    return; // A malformed supplement or overflow cannot produce a partial balance.
  }
  if (
    result.status !== 'verified' ||
    result.activeSupplements.baseCents !== legacyCents(project.supplementsSubtotal) ||
    result.activeSupplements.vatCents !== legacyCents(project.supplementsIva) ||
    result.project.agreed.totalCents !== legacyCents(project.updatedTotal)
  )
    return;
  return contract;
}

// Reuse the approved calculations over the transactional net, not over a page of history.
// This adapter is never persisted or serialized to clients.
function summarize(contract: Contract, net: Net): ProjectPaymentsResult {
  return calculateProjectPayments({
    ...contract,
    payments:
      net.baseCents || net.vatCents
        ? [{ id: 'net', method: 'other', receivedOn: contract.today, ...net }]
        : [],
    paymentVoids: [],
  });
}

function badCursor(): never {
  throw paymentError(
    'invalid-argument',
    'invalid_payment_cursor',
    'El cursor de Pagos no es válido.',
  );
}

function paymentPage(rows: PaymentMovement[]) {
  const movements = rows.slice(0, PAGE_SIZE);
  return { movements, nextCursor: rows.length > PAGE_SIZE ? movements.at(-1)!.id : null };
}

async function readUnverifiedPage(tx: Transaction, ref: Ref, cursor: string | undefined) {
  const ordered = ref.collection('paymentMovements').orderBy('revision', 'desc');
  let query = ordered;
  if (cursor) {
    const start = await tx.get(movementRef(ref, cursor));
    if (!start.exists) badCursor();
    movementDto(start.id, start.data());
    query = query.startAfter(start);
  }
  const page = await tx.get(query.limit(PAGE_SIZE + 1));
  // The unverified book cannot use paymentState: it was not audited. Read its head in the
  // same snapshot as the page (the first page already contains it).
  const head = cursor ? (await tx.get(ordered.limit(1))).docs[0] : page.docs[0];
  if (!head) badLedger();
  return {
    ledgerRevision: movementDto(head.id, head.data()).revision,
    ...paymentPage(page.docs.map((doc) => movementDto(doc.id, doc.data()))),
  };
}

export async function getProjectPayments(actor: PaymentActor, data: unknown, now = new Date()) {
  const { projectId, cursor } = readPaymentQuery(data);
  return firestore.runTransaction(
    async (tx) => {
      const project = await loadProject(tx, actor, projectId);
      const { ref } = project;
      const ledger = await readLedger(tx, ref);
      if (ledger.status !== 'verified')
        return { summary: ledger, ...(await readUnverifiedPage(tx, ref, cursor)) };
      const contract = await readContract(tx, project, now.toISOString().slice(0, 10));
      const cursorIndex = cursor
        ? ledger.rows.findIndex((row) => row.id === cursor)
        : ledger.rows.length;
      if (cursorIndex < 0) badCursor();
      return {
        ledgerRevision: ledger.state.revision,
        summary: contract ? summarize(contract, ledger.state) : unavailable,
        ...paymentPage(
          ledger.rows.slice(Math.max(0, cursorIndex - PAGE_SIZE - 1), cursorIndex).reverse(),
        ),
      };
    },
    { readOnly: true },
  );
}

async function replay(tx: Transaction, operation: Ref, ref: Ref, fingerprint: string) {
  const stored = (await tx.get(operation)).data();
  if (!stored) return;
  if (stored.fingerprint !== fingerprint)
    throw paymentError(
      'already-exists',
      'operation_conflict',
      'El identificador de operación ya tiene otro contenido.',
    );
  if (!isMovementId(stored.movementId)) badLedger();
  const movement = await tx.get(movementRef(ref, stored.movementId));
  return movementDto(movement.id, movement.data());
}

function append(
  tx: Transaction,
  ref: Ref,
  operation: Ref,
  fingerprint: string,
  movement: PaymentMovement,
  net: Net,
) {
  tx.create(movementRef(ref, movement.id), movement);
  tx.create(operation, { fingerprint, movementId: movement.id });
  tx.set(stateRef(ref), { ...net, revision: movement.revision, lastMovementId: movement.id });
}

function mutate(
  actor: PaymentActor,
  projectId: string,
  operationId: string,
  now: Date,
  content: PaymentOperation,
  run: (args: {
    tx: Transaction;
    ref: Ref;
    state: State;
    contract: Contract;
    summary: Verified;
    newId: string;
    revision: number;
    reversals: ReadonlyMap<string, string>;
  }) => Promise<{ movement: PaymentMovement; net: Net; summary: Verified }>,
) {
  const fingerprint = paymentOperationFingerprint(content);
  return firestore.runTransaction(async (tx) => {
    const project = await loadProject(tx, actor, projectId);
    const { ref } = project;
    const operation = ref.collection('paymentOperations').doc(operationId);
    const ledger = await readLedger(tx, ref);
    if (ledger.status !== 'verified') paymentLedgerLimit();
    const { state, reversals } = ledger;
    const contract = await readContract(tx, project, now.toISOString().slice(0, 10));
    if (!contract)
      throw paymentError(
        'failed-precondition',
        unavailable.reason,
        'No se puede verificar el importe vigente de este proyecto.',
      );
    const summary = requireVerified(summarize(contract, state));
    const existing = await replay(tx, operation, ref, fingerprint);
    if (existing) return { movement: existing, summary };
    if (state.revision >= MAX_PAYMENT_MOVEMENTS) paymentLedgerLimit();
    const revision = state.revision + 1;
    if (!isCents(revision)) badLedger();
    const result = await run({
      tx,
      ref,
      state,
      contract,
      summary,
      revision,
      reversals,
      newId: ref.collection('paymentMovements').doc().id,
    });
    append(tx, ref, operation, fingerprint, result.movement, result.net);
    return { movement: result.movement, summary: result.summary };
  });
}

export function recordProjectPayment(actor: PaymentActor, data: unknown, now = new Date()) {
  const { projectId, operationId, receipt, confirmationToken } = readPaymentReceipt(data, now);
  return mutate(
    actor,
    projectId,
    operationId,
    now,
    receipt,
    async ({ state, contract, summary, revision, newId }) => {
      const net = {
        baseCents: state.baseCents + receipt.baseCents,
        vatCents: state.vatCents + receipt.vatCents,
      };
      if (
        !isCents(net.baseCents) ||
        !isCents(net.vatCents) ||
        !isCents(net.baseCents + net.vatCents)
      )
        throw paymentError(
          'failed-precondition',
          'payment_amount_overflow',
          'El cobro supera el límite seguro de céntimos.',
        );
      const next = requireVerified(summarize(contract, net));
      const { pending, excess, agreed } = next.project;
      if (
        excess.baseCents > summary.project.excess.baseCents ||
        excess.vatCents > summary.project.excess.vatCents
      ) {
        const currentToken = hash([
          actor.uid,
          projectId,
          operationId,
          receipt,
          state.revision,
          agreed,
          summary.project.netReceived,
        ]);
        if (confirmationToken !== currentToken)
          throw new HttpsError('failed-precondition', 'Confirma el exceso del cobro.', {
            reason: 'excess_confirmation_required',
            confirmationToken: currentToken,
            pending,
            excess,
          });
      }
      return {
        movement: { ...receipt, id: newId, revision, recordedAt: now.toISOString() },
        net,
        summary: next,
      };
    },
  );
}

export function voidProjectPayment(actor: PaymentActor, data: unknown, now = new Date()) {
  const { projectId, operationId, reversal } = readPaymentVoid(data);
  return mutate(
    actor,
    projectId,
    operationId,
    now,
    reversal,
    async ({ tx, ref, state, contract, revision, newId, reversals }) => {
      const original = await tx.get(movementRef(ref, reversal.paymentId));
      if (!original.exists)
        throw paymentError('not-found', 'payment_not_found', 'No se ha encontrado el cobro.');
      const { kind, baseCents, vatCents } = movementDto(original.id, original.data());
      if (kind !== 'receipt')
        throw paymentError(
          'invalid-argument',
          'invalid_payment_target',
          'Solo se puede anular una anotación de cobro.',
        );
      const marker = ref.collection('paymentReversals').doc(original.id);
      if (reversals.has(original.id))
        throw paymentError(
          'failed-precondition',
          'payment_already_voided',
          'El cobro ya está anulado.',
        );
      const net = { baseCents: state.baseCents - baseCents, vatCents: state.vatCents - vatCents };
      if (!isCents(net.baseCents) || !isCents(net.vatCents)) badLedger();
      tx.create(marker, { movementId: newId });
      return {
        movement: {
          ...reversal,
          baseCents,
          vatCents,
          id: newId,
          revision,
          recordedAt: now.toISOString(),
        },
        net,
        summary: requireVerified(summarize(contract, net)),
      };
    },
  );
}
