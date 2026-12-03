import { createHash, randomUUID } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { deleteApp as deleteWebApp, initializeApp as initializeWebApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth as getWebAuth,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createProjectPaymentsRepository } from '../../packages/firebase-api/src/projectPayments';
import { paymentOperationFingerprint } from '../src/project/paymentContracts';
import {
  addChapter,
  addItem,
  contentOf,
  createEmptyDocument,
  encodeContent,
} from '../../packages/domain/src/construction-document/index';

const demo = 'demo-bg019-payments';
const enabled = process.env.BG019_PAYMENTS_DEMO === demo;
const date = '2026-01-01';

function assertDemo() {
  if (
    process.env.GCLOUD_PROJECT !== demo ||
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:58417' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:58413'
  )
    throw new Error('Tests de Pagos: se requiere el emulador BG-019 dedicado.');
}

beforeAll(() => {
  assertDemo();
  if (!getApps().length) initializeApp({ projectId: demo });
});

async function login(admin = false) {
  const uid = randomUUID();
  const email = `${uid}@example.test`;
  const password = 'Synthetic-demo-password1';
  await getAuth().createUser({ uid, email, password });
  if (admin) await getAuth().setCustomUserClaims(uid, { admin: true });
  const response = await fetch(
    'http://127.0.0.1:58413/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  if (!response.ok) throw new Error('No se pudo iniciar sesión en Auth DEMO.');
  const { idToken } = (await response.json()) as { idToken: string };
  return { uid, idToken };
}

async function fixture() {
  const { uid, idToken } = await login();
  const db = getFirestore();
  const projectId = randomUUID();
  const user = db.doc(`users/${uid}`);
  const project = user.collection('projects').doc(projectId);
  const budget = user.collection('budgets').doc('b1');
  const original = createEmptyDocument('budget', { ivaRate: 0.21, clientName: 'Cliente ficticio' });
  const chapter = addChapter(original, 'Capítulo');
  const document = addItem(chapter.document, chapter.chapterId, {
    description: 'Trabajo',
    quantity: 1,
    unit: 'ud',
    price: 100,
  }).document;
  const chunks = encodeContent(contentOf(document));
  const acceptedAt = '2026-02-01T10:00:00.000Z';
  const projectData = {
    id: projectId,
    sourceBudgetId: budget.id,
    acceptedAt,
    ivaRate: 0.21,
    subtotal: 100,
    iva: 21,
    total: 121,
    supplementsSubtotal: 0,
    supplementsIva: 0,
    updatedTotal: 121,
    clientName: 'Cliente ficticio',
    address: 'Dirección ficticia',
  };
  const budgetData = {
    ...document.business,
    id: budget.id,
    kind: 'budget',
    schemaVersion: 1,
    revision: 3,
    chunkCount: chunks.length,
    contentRevision: 1,
    projectId,
    acceptedAt,
  };
  const batch = db.batch();
  batch.set(user, { uid, accountData: { plan: 'free' }, totalBudgetsCreated: 1 });
  batch.set(project, projectData);
  batch.set(budget, budgetData);
  chunks.forEach((data, index) =>
    batch.set(budget.collection('content').doc(String(index)), { index, revision: 1, data }),
  );
  await batch.commit();
  return { uid, idToken, user, project, projectId, projectData, budget, budgetData };
}

async function call(name: string, data: unknown, idToken?: string) {
  assertDemo();
  const response = await fetch(`http://127.0.0.1:58415/${demo}/europe-southwest1/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    },
    body: JSON.stringify({ data }),
  });
  const text = await response.text();
  return response.headers.get('content-type')?.includes('application/json')
    ? JSON.parse(text)
    : { httpStatus: response.status };
}

const query = 'getProjectPayments';
const record = 'recordProjectPayment';
const reverse = 'voidProjectPayment';
const receipt = (projectId: string, baseCents = 1_000, vatCents = 0) => ({
  projectId,
  operationId: randomUUID(),
  method: 'bizum',
  effectiveDate: date,
  timeZone: 'Europe/Madrid',
  baseCents,
  vatCents,
});

async function seedMovementRange(project: FirebaseFirestore.DocumentReference, count: number) {
  const batch = getFirestore().batch();
  const ids = Array.from({ length: count }, (_, index) => {
    const ref = project.collection('paymentMovements').doc();
    const body = {
      kind: 'receipt',
      baseCents: 2,
      vatCents: 1,
      method: 'bizum',
      effectiveDate: date,
      timeZone: 'Europe/Madrid',
    };
    batch.create(ref, {
      ...body,
      id: ref.id,
      revision: index + 1,
      recordedAt: '2026-03-01T10:00:00.000Z',
    });
    batch.create(project.collection('paymentOperations').doc(randomUUID()), {
      movementId: ref.id,
      fingerprint: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
    });
    return ref;
  });
  batch.set(project.collection('paymentState').doc('current'), {
    revision: count,
    lastMovementId: ids.at(-1)!.id,
    baseCents: count * 2,
    vatCents: count,
  });
  await batch.commit();
  return ids;
}

it.skipIf(enabled)('rejects all three actual callables with the flag off', async () => {
  const { idToken } = await login();
  for (const name of [query, record, reverse]) {
    expect(await call(name, {}, idToken)).toMatchObject({
      error: { status: 'FAILED_PRECONDITION', details: { reason: 'payments_disabled' } },
    });
  }
});

describe.skipIf(!enabled)(
  'project payments callable protocol (Auth, Firestore and Functions emulated)',
  () => {
    it.each(['success', 'failure and retry'] as const)(
      'fences writes after the descendant sweep with %s and leaves no residue',
      async (outcome) => {
        const { uid, idToken, project, projectId, user } = await fixture();
        const db = getFirestore();
        expect(await call(record, receipt(projectId), idToken)).toHaveProperty('result');
        const { deleteAccountData } = await import('../src/account/account');
        const realDelete = db.recursiveDelete.bind(db);
        const swept = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        vi.stubEnv('FUNCTIONS_EMULATOR', 'true');
        const hook = vi.spyOn(db, 'recursiveDelete').mockImplementationOnce(async () => {
          try {
            // Model BulkWriter having scanned and deleted the payment descendants while the
            // account, project and budget still exist. A later write would escape the scan.
            for (const child of await project.listCollections()) await realDelete(child);
            swept.resolve();
          } catch (error) {
            swept.reject(error);
            throw error;
          }
          await resume.promise;
          if (outcome === 'failure and retry') throw new Error('partial teardown');
          // Finish the simulated first scan without revisiting the payment collections.
          await realDelete(user.collection('budgets'));
          await project.delete();
          await user.delete();
        });
        const deletion = deleteAccountData(uid).catch((error: unknown) => error);
        let during: Awaited<ReturnType<typeof call>>;
        try {
          try {
            await swept.promise;
            expect((await project.get()).exists).toBe(true);
            during = await call(record, receipt(projectId), idToken);
          } finally {
            resume.resolve();
            await deletion;
            hook.mockRestore();
          }
          if (outcome === 'failure and retry') {
            expect(await deletion).toMatchObject({ message: 'partial teardown' });
            expect(await call(record, receipt(projectId), idToken)).toMatchObject({
              error: { details: { reason: 'account_deletion_pending' } },
            });
            expect(await deleteAccountData(uid)).toMatchObject({ deleted: true });
          } else {
            expect(await deletion).toMatchObject({ deleted: true });
          }
        } finally {
          vi.unstubAllEnvs();
        }
        expect(during).toMatchObject({
          error: { details: { reason: 'account_deletion_pending' } },
        });
        expect(await call(record, receipt(projectId), idToken)).not.toHaveProperty('result');
        expect((await user.get()).exists).toBe(false);
        expect(await user.listCollections()).toEqual([]);
        expect(await project.listCollections()).toEqual([]);
        expect((await db.collection('paymentAccountDeletionFences').get()).empty).toBe(true);
        await expect(getAuth().getUser(uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });
      },
    );

    it('does not verify a book whose operation index or reversal marker was lost', async () => {
      const { project, projectId, idToken } = await fixture();
      const payload = receipt(projectId);
      const saved = (await call(record, payload, idToken)).result.movement;
      const op = project.collection('paymentOperations').doc(payload.operationId);
      const originalOp = (await op.get()).data()!;
      await op.delete();
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        error: { details: { reason: 'invalid_payments_ledger' } },
      });
      expect(await call(record, payload, idToken)).toMatchObject({
        error: { details: { reason: 'invalid_payments_ledger' } },
      });
      await op.create(originalOp);
      const reversal = {
        projectId,
        operationId: randomUUID(),
        paymentId: saved.id,
        reason: 'duplicate',
      };
      expect(await call(reverse, reversal, idToken)).toHaveProperty('result');
      await project.collection('paymentReversals').doc(saved.id).delete();
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        error: { details: { reason: 'invalid_payments_ledger' } },
      });
      expect(
        await call(reverse, { ...reversal, operationId: randomUUID() }, idToken),
      ).toMatchObject({ error: { details: { reason: 'invalid_payments_ledger' } } });
    });

    it.each(['gap', 'duplicate', 'sum', 'unindexed'] as const)(
      'rejects a corrupt book outside its first page: %s',
      async (corruption) => {
        const { project, projectId, idToken } = await fixture();
        const entries = await seedMovementRange(project, 23);
        if (corruption === 'gap') await entries[0]!.delete();
        if (corruption === 'duplicate') await entries[0]!.update({ revision: 2 });
        if (corruption === 'sum') await entries[0]!.update({ vatCents: 2 });
        if (corruption === 'unindexed')
          await project.collection('paymentMovements').doc().set({ kind: 'receipt' });
        for (const reply of [
          await call(query, { projectId }, idToken),
          await call(record, receipt(projectId), idToken),
        ]) {
          expect(reply).toMatchObject({
            error: { details: { reason: 'invalid_payments_ledger' } },
          });
          expect(reply).not.toHaveProperty('result');
        }
        expect(
          (await project.collection('paymentState').doc('current').get()).get('revision'),
        ).toBe(23);
      },
    );

    it('verifies 200 movements, denies new writes at the limit and shows only history beyond it', async () => {
      const { project, projectId, idToken } = await fixture();
      await seedMovementRange(project, 199);
      const lastAllowed = receipt(projectId, 2, 1);
      const saved = await call(record, lastAllowed, idToken);
      expect(saved).toMatchObject({ result: { movement: { revision: 200 } } });
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        result: {
          summary: {
            status: 'verified',
            project: { netReceived: { baseCents: 400, vatCents: 200 } },
          },
        },
      });
      expect(await call(record, lastAllowed, idToken)).toMatchObject({
        result: { movement: { id: saved.result.movement.id } },
      });
      expect(await call(record, receipt(projectId), idToken)).toMatchObject({
        error: { details: { reason: 'payments_ledger_limit' } },
      });
      expect(
        await call(
          reverse,
          {
            projectId,
            operationId: randomUUID(),
            paymentId: saved.result.movement.id,
            reason: 'duplicate',
          },
          idToken,
        ),
      ).toMatchObject({ error: { details: { reason: 'payments_ledger_limit' } } });
      const next = project.collection('paymentMovements').doc();
      const row = (await project.collection('paymentMovements').limit(1).get()).docs[0]!.data();
      await next.create({ ...row, id: next.id, revision: 201 });
      await project
        .collection('paymentState')
        .doc('current')
        .update({ revision: 201, lastMovementId: next.id, baseCents: 402, vatCents: 201 });
      const result = await call(query, { projectId }, idToken);
      expect(result).toMatchObject({
        result: {
          summary: { status: 'unavailable', reason: 'payments_ledger_limit' },
          ledgerRevision: 201,
          movements: [{ id: next.id }, ...Array.from({ length: 19 }, () => expect.any(Object))],
          nextCursor: expect.any(String),
        },
      });
      expect(
        await call(query, { projectId, cursor: result.result.nextCursor }, idToken),
      ).toMatchObject({
        result: {
          ledgerRevision: 201,
          movements: [{ revision: 181 }, ...Array.from({ length: 19 }, () => expect.any(Object))],
        },
      });
      expect(await call(record, receipt(projectId), idToken)).toMatchObject({
        error: { details: { reason: 'payments_ledger_limit' } },
      });
      expect(
        await call(
          reverse,
          { projectId, operationId: randomUUID(), paymentId: next.id, reason: 'duplicate' },
          idToken,
        ),
      ).toMatchObject({ error: { details: { reason: 'payments_ledger_limit' } } });
    });

    it.each([0, 1, 200, 201])(
      'verifies a full discount with %s supplements up to the DEMO boundary',
      async (count) => {
        const { project, budget, projectId, idToken } = await fixture();
        const batch = getFirestore().batch();
        batch.update(budget, { adjustment: { multiplier: 0, reason: 'Descuento de prueba' } });
        batch.update(project, {
          subtotal: 0,
          iva: 0,
          total: 0,
          supplementsSubtotal: count * 100,
          supplementsIva: count * 21,
          updatedTotal: count * 121,
        });
        for (let index = 0; index < count; index++) {
          const id = `extra-${index}`;
          batch.create(project.collection('supplements').doc(id), {
            id,
            quantity: 1,
            unitPrice: 100,
            vatRate: 0.21,
            subtotal: 100,
            iva: 21,
            total: 121,
          });
        }
        await batch.commit();
        const reply = await call(query, { projectId }, idToken);
        if (count === 201) {
          expect(reply).toMatchObject({
            result: { summary: { status: 'unavailable', reason: 'unverifiable_amount' } },
          });
          expect(await call(record, receipt(projectId), idToken)).toMatchObject({
            error: { details: { reason: 'unverifiable_amount' } },
          });
        } else {
          expect(reply).toMatchObject({
            result: {
              summary: {
                status: 'verified',
                accepted: { totalCents: 0 },
                project: {
                  agreed: { totalCents: count * 12_100 },
                  displayPaidPercent: count ? 0 : null,
                },
              },
            },
          });
          if (count) {
            expect(await call(record, receipt(projectId), idToken)).toHaveProperty('result');
          } else {
            const payload = receipt(projectId);
            const { error } = await call(record, payload, idToken);
            expect(error.details).toMatchObject({
              reason: 'excess_confirmation_required',
              excess: { baseCents: 1_000 },
            });
            expect(
              await call(
                record,
                { ...payload, confirmationToken: error.details.confirmationToken },
                idToken,
              ),
            ).toMatchObject({
              result: {
                summary: {
                  project: {
                    displayPaidPercent: null,
                    isSettled: false,
                    excess: { baseCents: 1_000 },
                  },
                },
              },
            });
          }
        }
      },
    );

    it('records an earlier base-only receipt, replays identical contents and never changes project, budget or quota', async () => {
      const { user, projectId, project, projectData, budget, budgetData, idToken } =
        await fixture();
      const payload = receipt(projectId);
      const saved = await call(record, payload, idToken);
      expect(saved).toMatchObject({
        result: {
          movement: { kind: 'receipt', baseCents: 1_000, vatCents: 0, effectiveDate: date },
          summary: {
            project: {
              netReceived: { baseCents: 1_000, vatCents: 0 },
              pending: { baseCents: 9_000, vatCents: 2_100 },
            },
          },
        },
      });
      expect(JSON.stringify(saved)).not.toMatch(/Cliente ficticio|Dirección ficticia/);
      expect(await call(record, payload, idToken)).toMatchObject({
        result: { movement: { id: saved.result.movement.id } },
      });
      expect(await call(record, { ...payload, vatCents: 1 }, idToken)).toMatchObject({
        error: { status: 'ALREADY_EXISTS', details: { reason: 'operation_conflict' } },
      });
      expect((await project.get()).data()).toEqual(projectData);
      expect((await budget.get()).data()).toEqual(budgetData);
      expect((await user.get()).get('totalBudgetsCreated')).toBe(1);
    });

    it('does not trust caller UID or let a foreign admin read or mutate', async () => {
      const { projectId, idToken, uid } = await fixture();
      const admin = await login(true);
      expect(await call(query, { projectId })).toMatchObject({
        error: { status: 'UNAUTHENTICATED' },
      });
      expect(await call(query, { projectId, uid }, admin.idToken)).toMatchObject({
        error: { status: 'INVALID_ARGUMENT' },
      });
      expect(await call(query, { projectId }, admin.idToken)).toMatchObject({
        error: { status: 'NOT_FOUND' },
      });
      expect(await call(record, receipt(projectId), admin.idToken)).toMatchObject({
        error: { status: 'NOT_FOUND' },
      });
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        result: { summary: { status: 'verified' }, movements: [] },
      });
    });

    it.each([
      { subtotal: 100.01, total: 121.01, updatedTotal: 121.01 },
      { updatedTotal: 121.01 },
      { supplementsIva: 0.01 },
    ])('does not tolerate a cent discrepancy: %j', async (change) => {
      const { project, projectId, idToken } = await fixture();
      await project.update(change);
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        result: { summary: { status: 'unavailable' } },
      });
      expect(await call(record, receipt(projectId), idToken)).toMatchObject({
        error: { details: { reason: 'unverifiable_amount' } },
      });
      expect((await project.collection('paymentMovements').get()).empty).toBe(true);
    });

    it('keeps online history but blocks writes when the accepted source loses its link or chunks', async () => {
      const { projectId, budget, idToken } = await fixture();
      const saved = (await call(record, receipt(projectId), idToken)).result.movement;
      await budget.collection('content').doc('0').update({ revision: 0 });
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        result: { summary: { status: 'unavailable' }, movements: [{ id: saved.id }] },
      });
      await budget.update({ projectId: 'another-project' });
      expect(
        await call(
          reverse,
          { projectId, operationId: randomUUID(), paymentId: saved.id, reason: 'duplicate' },
          idToken,
        ),
      ).toMatchObject({ error: { details: { reason: 'unverifiable_amount' } } });
    });

    it('does not present a missing ledger summary as an empty book after a receipt exists', async () => {
      const { projectId, project, idToken } = await fixture();
      expect(await call(record, receipt(projectId), idToken)).toHaveProperty('result');
      await project.collection('paymentState').doc('current').delete();
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        error: { details: { reason: 'invalid_payments_ledger' } },
      });
      expect(await call(record, receipt(projectId), idToken)).toMatchObject({
        error: { details: { reason: 'invalid_payments_ledger' } },
      });
    });

    it('excludes a voided supplement without touching the received principal or VAT', async () => {
      const { projectId, project, idToken } = await fixture();
      const db = getFirestore();
      const add = db.batch();
      add.create(project.collection('supplements').doc('extra'), {
        id: 'extra',
        quantity: 1,
        unitPrice: 10,
        vatRate: 0.21,
        subtotal: 10,
        iva: 2.1,
        total: 12.1,
      });
      add.update(project, { supplementsSubtotal: 10, supplementsIva: 2.1, updatedTotal: 133.1 });
      await add.commit();
      expect(await call(record, receipt(projectId, 11_000, 2_310), idToken)).toMatchObject({
        result: { summary: { project: { isSettled: true } } },
      });
      const remove = db.batch();
      remove.create(project.collection('supplementVoids').doc('extra'), {
        supplementId: 'extra',
        reason: 'Error',
        voidedAt: '2026-03-01T10:00:00.000Z',
      });
      remove.update(project, { supplementsSubtotal: 0, supplementsIva: 0, updatedTotal: 121 });
      await remove.commit();
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        result: {
          summary: {
            project: {
              netReceived: { baseCents: 11_000, vatCents: 2_310 },
              excess: { baseCents: 1_000, vatCents: 210 },
            },
          },
          movements: [{ kind: 'receipt' }],
        },
      });
    });

    it('reconfirms an excess after the contractual amount changes and changes no funds', async () => {
      const { projectId, idToken, project } = await fixture();
      const payload = receipt(projectId, 20_000, 0);
      const first = await call(record, payload, idToken);
      expect(first).toMatchObject({
        error: {
          details: {
            reason: 'excess_confirmation_required',
            excess: { baseCents: 10_000, vatCents: 0 },
            confirmationToken: expect.any(String),
          },
        },
      });
      expect((await project.collection('paymentMovements').get()).empty).toBe(true);
      const batch = getFirestore().batch();
      batch.create(project.collection('supplements').doc('extra'), {
        id: 'extra',
        quantity: 1,
        unitPrice: 10,
        vatRate: 0.21,
        subtotal: 10,
        iva: 2.1,
        total: 12.1,
      });
      batch.update(project, { supplementsSubtotal: 10, supplementsIva: 2.1, updatedTotal: 133.1 });
      await batch.commit();
      const second = await call(
        record,
        { ...payload, confirmationToken: first.error.details.confirmationToken },
        idToken,
      );
      expect(second).toMatchObject({
        error: {
          details: {
            reason: 'excess_confirmation_required',
            excess: { baseCents: 9_000, vatCents: 0 },
          },
        },
      });
      expect(second.error.details.confirmationToken).not.toBe(
        first.error.details.confirmationToken,
      );
      expect(
        await call(
          record,
          { ...payload, confirmationToken: second.error.details.confirmationToken },
          idToken,
        ),
      ).toMatchObject({
        result: {
          summary: { project: { excess: { baseCents: 9_000 }, pending: { vatCents: 2_310 } } },
        },
      });
    });

    it('serializes competing receipts and requires excess confirmation for the second', async () => {
      const { projectId, idToken } = await fixture();
      const results = await Promise.all([
        call(record, receipt(projectId, 6_000), idToken),
        call(record, receipt(projectId, 6_000), idToken),
      ]);
      expect(results.filter((reply) => reply.result)).toHaveLength(1);
      expect(results.find((reply) => reply.error)).toMatchObject({
        error: {
          details: { reason: 'excess_confirmation_required', excess: { baseCents: 2_000 } },
        },
      });
    });

    it('reverses an annotation exactly once, with a typed reason and immutable original', async () => {
      const { projectId, idToken, project } = await fixture();
      const saved = (await call(record, receipt(projectId, 1_000, 210), idToken)).result.movement;
      const payload = {
        projectId,
        operationId: randomUUID(),
        paymentId: saved.id,
        reason: 'duplicate',
      };
      expect(await call(reverse, { ...payload, reason: 'texto libre' }, idToken)).toMatchObject({
        error: { status: 'INVALID_ARGUMENT' },
      });
      const competing = { ...payload, operationId: randomUUID() };
      const results = await Promise.all([
        call(reverse, payload, idToken),
        call(reverse, competing, idToken),
      ]);
      const result = results.find((reply) => reply.result)?.result;
      expect(result).toMatchObject({
        movement: {
          kind: 'void',
          paymentId: saved.id,
          reason: 'duplicate',
          baseCents: 1_000,
          vatCents: 210,
        },
        summary: { project: { netReceived: { totalCents: 0 } } },
      });
      expect(results.find((reply) => reply.error)).toMatchObject({
        error: { details: { reason: 'payment_already_voided' } },
      });
      expect(
        (await project.collection('paymentMovements').doc(saved.id).get()).data(),
      ).toMatchObject({ kind: 'receipt', baseCents: 1_000, vatCents: 210 });
      const winner = results[0].result ? payload : competing;
      expect(await call(reverse, winner, idToken)).toMatchObject({
        result: { movement: { id: result.movement.id } },
      });
    });

    it.each([
      { baseCents: -1 },
      { baseCents: 1.5 },
      { baseCents: Number.MAX_SAFE_INTEGER, vatCents: 1 },
      { baseCents: 0, vatCents: 0 },
      { effectiveDate: '9999-12-31' },
      { timeZone: 'Mars/Olympus' },
      { timeZone: '+04:00' },
    ])('rejects invalid date/zone or unsafe cents: %j', async (change) => {
      const { idToken, projectId } = await fixture();
      expect(await call(record, { ...receipt(projectId), ...change }, idToken)).toMatchObject({
        error: { status: 'INVALID_ARGUMENT' },
      });
    });

    it('blocks reads and writes for corrupt dates even when the operation index agrees', async () => {
      const { idToken, projectId, project } = await fixture();
      const original = receipt(projectId);
      const saved = (await call(record, original, idToken)).result.movement;
      const movement = project.collection('paymentMovements').doc(saved.id);
      const operation = project.collection('paymentOperations').doc(original.operationId);
      const corrupted = {
        kind: 'receipt' as const,
        baseCents: original.baseCents,
        vatCents: original.vatCents,
        method: 'bizum' as const,
        timeZone: original.timeZone,
        effectiveDate: '2026-03-02',
      };
      await movement.update({
        effectiveDate: corrupted.effectiveDate,
        recordedAt: '2026-03-01T10:00:00.000Z',
      });
      await operation.update({ fingerprint: paymentOperationFingerprint(corrupted) });
      for (const result of [
        await call(query, { projectId }, idToken),
        await call(record, receipt(projectId), idToken),
        await call(
          reverse,
          { projectId, paymentId: saved.id, operationId: randomUUID(), reason: 'duplicate' },
          idToken,
        ),
      ]) {
        expect(result).toMatchObject({ error: { details: { reason: 'invalid_payments_ledger' } } });
      }
      expect((await project.collection('paymentMovements').get()).size).toBe(1);
      expect((await project.collection('paymentOperations').get()).size).toBe(1);
    });

    it('stamps pages with the current ledger revision across insertion and reversal even when the net returns to its former value', async () => {
      const { idToken, projectId, project, budget } = await fixture();
      expect(await call(query, { projectId }, idToken)).toMatchObject({
        result: { ledgerRevision: 0, movements: [], nextCursor: null },
      });
      await seedMovementRange(project, 21);
      const first = (await call(query, { projectId }, idToken)).result;
      const inserted = (await call(record, receipt(projectId, 2, 1), idToken)).result.movement;
      const next = (await call(query, { projectId, cursor: first.nextCursor }, idToken)).result;
      expect(next).toMatchObject({ ledgerRevision: 22, movements: [{ revision: 1 }] });
      const voided = (
        await call(
          reverse,
          {
            projectId,
            operationId: randomUUID(),
            paymentId: inserted.id,
            reason: 'duplicate',
          },
          idToken,
        )
      ).result.movement;
      const final = (await call(query, { projectId, cursor: first.nextCursor }, idToken)).result;
      expect(final).toMatchObject({
        ledgerRevision: 23,
        summary: first.summary,
        movements: [{ revision: 1 }],
      });
      expect((await call(query, { projectId }, idToken)).result.movements[0].id).toBe(voided.id);
      await budget.update({ projectId: null });
      expect(await call(query, { projectId, cursor: first.nextCursor }, idToken)).toMatchObject({
        result: {
          ledgerRevision: 23,
          summary: { status: 'unavailable' },
          movements: [{ revision: 1 }],
        },
      });
    });

    it('keeps the previous page fields readable through the web SDK and shared adapter', async () => {
      const { uid, project, projectId } = await fixture();
      await seedMovementRange(project, 21);
      const app = initializeWebApp({ projectId: demo, apiKey: 'demo-key' }, randomUUID());
      try {
        const auth = getWebAuth(app);
        connectAuthEmulator(auth, 'http://127.0.0.1:58413', { disableWarnings: true });
        await signInWithEmailAndPassword(auth, `${uid}@example.test`, 'Synthetic-demo-password1');
        const functions = getFunctions(app, 'europe-southwest1');
        connectFunctionsEmulator(functions, '127.0.0.1', 58415);
        const repository = createProjectPaymentsRepository({
          functions: { httpsCallable: (name, options) => httpsCallable(functions, name, options) },
          isCurrent: () => auth.currentUser?.uid === uid,
          isOnline: () => true,
        });
        const { summary, movements, nextCursor, ledgerRevision } = await repository.get(projectId);
        expect(summary.status).toBe('verified');
        expect(movements).toHaveLength(20);
        expect(nextCursor).toBe(movements.at(-1)?.id);
        expect(ledgerRevision).toBe(21);
        expect(await repository.get(projectId, nextCursor!)).toMatchObject({
          ledgerRevision: 21,
          movements: [{ revision: 1 }],
          nextCursor: null,
        });
      } finally {
        await deleteWebApp(app);
      }
    });

    it('paginates 20 movements with an opaque project-scoped cursor and exports/deletes the private tree', async () => {
      const { idToken, projectId, project, uid } = await fixture();
      const other = await fixture();
      const foreign = (await call(record, receipt(other.projectId), other.idToken)).result.movement;
      for (let i = 0; i < 21; i++)
        expect((await call(record, receipt(projectId, 1), idToken)).result).toBeDefined();
      const first = (await call(query, { projectId }, idToken)).result;
      expect(first.movements).toHaveLength(20);
      expect(first).toMatchObject({
        nextCursor: expect.stringMatching(/^[A-Za-z0-9]{20}$/),
        summary: { project: { netReceived: { baseCents: 21 } } },
      });
      const second = (await call(query, { projectId, cursor: first.nextCursor }, idToken)).result;
      expect(second.movements).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
      expect(
        new Set([...first.movements, ...second.movements].map(({ id }: { id: string }) => id)).size,
      ).toBe(21);
      expect(await call(query, { projectId, cursor: foreign.id }, idToken)).toMatchObject({
        error: { status: 'INVALID_ARGUMENT' },
      });
      expect(
        await call(
          reverse,
          {
            projectId,
            operationId: randomUUID(),
            paymentId: first.movements[0].id,
            reason: 'duplicate',
          },
          idToken,
        ),
      ).toHaveProperty('result');
      const exported = (await call('exportAccount', {}, idToken)).result;
      expect(
        exported.documents.some(
          ({ path }: { path: string }) =>
            path === `${project.path}/paymentMovements/${first.movements[0].id}`,
        ),
      ).toBe(true);
      for (const name of ['paymentState', 'paymentOperations', 'paymentReversals']) {
        expect(
          exported.documents.some(({ path }: { path: string }) =>
            path.startsWith(`${project.path}/${name}/`),
          ),
        ).toBe(true);
      }
      expect(JSON.stringify(exported)).not.toContain(foreign.id);
      expect(await call('deleteAccount', { expectedUid: other.uid }, idToken)).toMatchObject({
        error: { status: 'PERMISSION_DENIED', details: { reason: 'account_uid_mismatch' } },
      });
      expect((await project.get()).exists).toBe(true);
      expect(await call('deleteAccount', { expectedUid: uid }, idToken)).toMatchObject({
        result: { deleted: true },
      });
      expect((await project.listCollections()).length).toBe(0);
      expect((await getFirestore().doc(`users/${uid}`).get()).exists).toBe(false);
      expect(
        (await other.project.collection('paymentMovements').doc(foreign.id).get()).exists,
      ).toBe(true);
    });
  },
);
