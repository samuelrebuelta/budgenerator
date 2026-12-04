import { documentTotals } from '@bg/domain/construction-document';
import { money } from '@bg/domain/lib/budgetMath';
import {
  calculateProjectReceiptPending,
  isProjectReceiptPayload,
  type ProjectReceiptPayload,
  type ProjectReceiptPending,
} from '@bg/domain/project/receipts';
import { readBudgetContent, readBudgetRoot } from './budget.js';
import {
  firestoreErrorCode,
  type DocumentReferenceLike,
  type DocumentSnapshotLike,
  type FirestoreLike,
  type FirestoreSdk,
} from './firestorePort.js';

export interface ProjectReceiptAttempt extends ProjectReceiptPayload {
  readonly operationId: string;
}

export interface ProjectReceipt extends ProjectReceiptAttempt {
  readonly createdAt: Readonly<{ seconds: number; nanoseconds: number }>;
}

export type ProjectReceiptSaveResult =
  | { status: 'saved'; receipt: ProjectReceipt }
  | { status: 'uncertain'; attempt: ProjectReceiptAttempt; access?: 'denied' };

export function isProjectReceiptAccessDenied(reason: unknown) {
  const code = firestoreErrorCode(reason);
  return code === 'permission-denied' || code === 'unauthenticated';
}

export interface ProjectReceipts {
  receipts: ProjectReceipt[];
  pending: ProjectReceiptPending;
}

export class ProjectReceiptsError extends Error {
  readonly code:
    | 'receipts/session-changed'
    | 'receipts/offline'
    | 'receipts/invalid-input'
    | 'receipts/project-not-found'
    | 'receipts/unverified-read'
    | 'receipts/invalid-receipt'
    | 'receipts/operation-conflict';

  constructor(code: ProjectReceiptsError['code']) {
    super(code);
    this.name = 'ProjectReceiptsError';
    this.code = code;
  }
}

function documentId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1500 &&
    value !== '.' &&
    value !== '..' &&
    !value.includes('/') &&
    !/^__.*__$/.test(value)
  );
}

function operationId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
  );
}

function assertFromServer({ metadata }: Pick<DocumentSnapshotLike, 'metadata'>) {
  if (metadata?.fromCache !== false || metadata.hasPendingWrites !== false)
    throw new ProjectReceiptsError('receipts/unverified-read');
}

function readReceipt(snapshot: DocumentSnapshotLike): ProjectReceipt | undefined {
  assertFromServer(snapshot);
  if (!snapshot.exists()) return;
  const data = snapshot.data();
  const stamp = data.createdAt;
  if (
    !operationId(snapshot.id) ||
    !isProjectReceiptPayload(data) ||
    !Object.keys(data).every((key) => ['amountCents', 'receivedDay', 'createdAt'].includes(key)) ||
    !stamp ||
    !Number.isSafeInteger(stamp.seconds) ||
    stamp.seconds < -62135596800 ||
    stamp.seconds > 253402300799 ||
    !Number.isInteger(stamp.nanoseconds) ||
    stamp.nanoseconds < 0 ||
    stamp.nanoseconds >= 1_000_000_000
  )
    throw new ProjectReceiptsError('receipts/invalid-receipt');
  return {
    operationId: snapshot.id,
    amountCents: data.amountCents,
    receivedDay: data.receivedDay,
    createdAt: { seconds: stamp.seconds, nanoseconds: stamp.nanoseconds },
  };
}

function matchReceipt(receipt: ProjectReceipt, attempt: ProjectReceiptAttempt) {
  if (
    receipt.operationId !== attempt.operationId ||
    receipt.amountCents !== attempt.amountCents ||
    receipt.receivedDay !== attempt.receivedDay
  )
    throw new ProjectReceiptsError('receipts/operation-conflict');
  return { status: 'saved', receipt } as const;
}

function cents(value: unknown): number | undefined {
  if (typeof value !== 'number') return;
  const amount = Math.round(value * 100);
  if (
    Number.isSafeInteger(amount) &&
    amount >= 0 &&
    amount / 100 === value &&
    (amount - 1) / 100 !== value &&
    (amount + 1) / 100 !== value
  )
    return amount;
}

const projectAmountFields = [
  'id',
  'sourceBudgetId',
  'acceptedAt',
  'ivaRate',
  'subtotal',
  'iva',
  'total',
  'supplementsSubtotal',
  'supplementsIva',
  'updatedTotal',
  'lastSupplementId',
  'lastSupplementAction',
] as const;

export function createProjectReceiptsRepository({
  sdk,
  database,
  uid,
  isSessionCurrent,
  isOnline,
}: {
  sdk: FirestoreSdk;
  database: FirestoreLike;
  uid: string;
  /** Checks the live UID and the captured revision, even if the same UID signs back in. */
  isSessionCurrent: (uid: string) => boolean;
  isOnline: () => boolean;
}) {
  function checkSession() {
    if (!isSessionCurrent(uid)) throw new ProjectReceiptsError('receipts/session-changed');
  }

  function checkOnline() {
    checkSession();
    if (!isOnline()) throw new ProjectReceiptsError('receipts/offline');
  }

  function projectReference(projectId: string) {
    checkOnline();
    if (!documentId(uid) || !documentId(projectId))
      throw new ProjectReceiptsError('receipts/invalid-input');
    return sdk.doc(database, 'users', uid, 'projects', projectId);
  }

  async function serverRead<T extends Pick<DocumentSnapshotLike, 'metadata'>>(
    read: () => Promise<T>,
  ) {
    checkOnline();
    try {
      const snapshot = await read();
      assertFromServer(snapshot);
      return snapshot;
    } finally {
      checkSession();
    }
  }

  const readDoc = (ref: DocumentReferenceLike) => serverRead(() => sdk.getDocFromServer(ref));
  const children = (ref: DocumentReferenceLike, name: string) =>
    serverRead(() => sdk.getDocsFromServer(sdk.collection(ref, name)));

  /** Fail closed for the optional pending amount independently of the receipt history. */
  async function optionalTotal<T>(read: () => Promise<T>): Promise<T | undefined> {
    try {
      return await read();
    } catch {
      checkSession();
    }
  }

  async function get(projectId: string): Promise<ProjectReceipts> {
    const ref = projectReference(projectId);
    const project = (await readDoc(ref)).data();
    if (project?.id !== projectId) throw new ProjectReceiptsError('receipts/project-not-found');
    const sourceId: unknown = project.sourceBudgetId;
    const budgetRef = documentId(sourceId)
      ? sdk.doc(database, 'users', uid, 'budgets', sourceId)
      : undefined;
    const budget =
      budgetRef &&
      (await optionalTotal(async () =>
        readBudgetRoot((await readDoc(budgetRef)).data(), budgetRef.id),
      ));

    const history = await children(ref, 'receipts');
    const receipts = history.docs
      .map((snapshot) => {
        const receipt = readReceipt(snapshot);
        if (!receipt) throw new ProjectReceiptsError('receipts/invalid-receipt');
        return receipt;
      })
      .sort(
        (a, b) =>
          b.receivedDay - a.receivedDay ||
          b.createdAt.seconds - a.createdAt.seconds ||
          b.createdAt.nanoseconds - a.createdAt.nanoseconds ||
          a.operationId.localeCompare(b.operationId),
      );

    const verifiedTotal =
      budgetRef &&
      budget &&
      (await optionalTotal(async () => {
        if (
          budget.projectId !== projectId ||
          !budget.acceptedAt ||
          !Number.isFinite(Date.parse(budget.acceptedAt)) ||
          budget.acceptedAt !== project.acceptedAt ||
          budget.ivaRate !== project.ivaRate ||
          budget.ivaRate < 0 ||
          budget.ivaRate > 1 ||
          (budget.adjustment &&
            (budget.adjustment.multiplier < 0 || budget.adjustment.multiplier > 11))
        )
          return;

        const [document, supplements, voids] = await Promise.all([
          readBudgetContent({ ...sdk, getDocFromServer: readDoc }, budgetRef, budget, true),
          children(ref, 'supplements'),
          children(ref, 'supplementVoids'),
        ]);
        if (!document || document.kind !== 'budget' || document.settings.currency !== 'EUR') return;
        const totals = documentTotals(document);
        const base = cents(totals.subtotal);
        const tax = cents(totals.iva);
        const total = cents(totals.total);
        if (
          !totals.valid ||
          base === undefined ||
          tax === undefined ||
          total === undefined ||
          base + tax !== total ||
          base !== cents(project.subtotal) ||
          tax !== cents(project.iva) ||
          total !== cents(project.total)
        )
          return;

        const voidIds = new Set<string>();
        for (const row of voids.docs) {
          assertFromServer(row);
          if (row.data().supplementId !== row.id) return;
          voidIds.add(row.id);
        }
        const lastId: unknown = project.lastSupplementId;
        const lastAction: unknown = project.lastSupplementAction;
        if (supplements.docs.length === 0) {
          if (lastId !== undefined || lastAction !== undefined) return;
        } else if (
          !documentId(lastId) ||
          !supplements.docs.some(({ id }) => id === lastId) ||
          (lastAction !== 'added' && lastAction !== 'voided') ||
          voidIds.has(lastId) !== (lastAction === 'voided')
        )
          return;
        let extraBase = 0;
        let extraTax = 0;
        for (const row of supplements.docs) {
          assertFromServer(row);
          const item = row.data();
          const lineBase = cents(item.subtotal);
          const lineTax = cents(item.iva);
          if (
            item.id !== row.id ||
            item.vatRate !== budget.ivaRate ||
            typeof item.quantity !== 'number' ||
            !Number.isFinite(item.quantity) ||
            item.quantity <= 0 ||
            item.quantity > 1_000_000 ||
            typeof item.unitPrice !== 'number' ||
            !Number.isFinite(item.unitPrice) ||
            item.unitPrice <= 0 ||
            item.unitPrice > 1_000_000 ||
            lineBase === undefined ||
            lineTax === undefined ||
            lineBase + lineTax !== cents(item.total) ||
            lineBase !== cents(money(item.quantity * item.unitPrice)) ||
            lineTax !== cents(money(item.subtotal * budget.ivaRate))
          )
            return;
          if (voidIds.delete(row.id)) continue;
          extraBase += lineBase;
          extraTax += lineTax;
        }
        const agreed = total + extraBase + extraTax;
        if (
          voidIds.size ||
          !Number.isSafeInteger(agreed) ||
          extraBase !== cents(project.supplementsSubtotal) ||
          extraTax !== cents(project.supplementsIva) ||
          agreed !== cents(project.updatedTotal)
        )
          return;

        // The accepted root is revisioned and each append-only supplement change updates the
        // project marker. Fence the intervening server reads; do not retry an incoherent view.
        const currentBudget = readBudgetRoot((await readDoc(budgetRef)).data(), budgetRef.id);
        const currentProject = (await readDoc(ref)).data();
        if (
          !currentBudget ||
          currentBudget.revision !== budget.revision ||
          currentBudget.contentRevision !== budget.contentRevision ||
          !currentProject ||
          !projectAmountFields.every((key) => currentProject[key] === project[key])
        )
          return;
        return agreed;
      }));
    checkSession();
    return {
      receipts,
      pending: calculateProjectReceiptPending(verifiedTotal ?? undefined, receipts),
    };
  }

  async function record(
    projectId: string,
    input: ProjectReceiptAttempt,
  ): Promise<ProjectReceiptSaveResult> {
    checkOnline();
    if (!isProjectReceiptPayload(input) || !operationId(input.operationId))
      throw new ProjectReceiptsError('receipts/invalid-input');
    const project = projectReference(projectId);
    const { operationId: id, amountCents, receivedDay } = input;
    const attempt = { operationId: id, amountCents, receivedDay };
    const ref = sdk.doc(project, 'receipts', id);
    let prepared = false;
    try {
      const existing = await sdk.runTransaction(
        database,
        async (tx) => {
          const root = await serverRead(() => tx.get(project));
          if (root.data()?.id !== projectId)
            throw new ProjectReceiptsError('receipts/project-not-found');
          const receipt = readReceipt(await serverRead(() => tx.get(ref)));
          if (receipt) return matchReceipt(receipt, attempt);
          const createdAt = sdk.serverTimestamp();
          checkOnline();
          tx.set(ref, { amountCents, receivedDay, createdAt });
          prepared = true;
        },
        { maxAttempts: 1 },
      );
      checkSession();
      if (existing) return existing;
    } catch (error) {
      checkSession();
      if (!prepared) throw error;
    }
    // A write was prepared. An absent, failed or unverified reread is not proof of no commit.
    let receipt: ProjectReceipt | undefined;
    try {
      receipt = readReceipt(await readDoc(ref));
    } catch (reason) {
      checkSession();
      // Losing permission proves neither that the write committed nor that it failed. Report
      // the access loss independently so the client hides old history until a new list succeeds.
      if (isProjectReceiptAccessDenied(reason))
        return { status: 'uncertain', attempt, access: 'denied' };
    }
    checkSession();
    return receipt ? matchReceipt(receipt, attempt) : { status: 'uncertain', attempt };
  }

  return { get, record };
}
