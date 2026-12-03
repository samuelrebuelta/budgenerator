import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { createBudgetRepository } from '@bg/firebase-api/budget';
import { buildSharedBudget } from '@bg/domain/budget/publicBudget';
import { createBudgetAcceptanceApi } from '../src/entities/budget/api/acceptance';
import { createProjectFirestoreApi } from '../src/entities/project/api/firestore';
import { webFirestoreSdk } from '../src/shared/firebase/firestoreSdk';
import { contentOf, encodeContent } from '../src/entities/construction-document/model';
import legacy from '../packages/domain/tests/fixtures/legacyBudget.json';
import {
  budgetRecord,
  rulesFirestore,
  sampleDocument,
  seedBudget,
  storedRoot,
  user,
} from './fixtures';

let env: RulesTestEnvironment;
beforeAll(async () => {
  const emulator = new URL(`http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8280'}`);
  env = await initializeTestEnvironment({
    projectId: 'demo-bg020-gate2',
    firestore: {
      host: emulator.hostname,
      port: Number(emulator.port),
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});
afterAll(async () => env?.cleanup());

const alice = () => rulesFirestore(env.authenticatedContext('alice', { email_verified: true }));
const anon = () => rulesFirestore(env.unauthenticatedContext());
const account = (db: Firestore) => doc(db, 'users', 'alice');
const budget = (db: Firestore, id: string, uid = 'alice') => doc(db, 'users', uid, 'budgets', id);
const lead = (db: Firestore, id = 'lead-1') => doc(db, 'users', 'alice', 'leads', id);
const shared = (db: Firestore, token = 'token') => doc(db, 'sharedBudgets', token);
const now = '2026-11-07T10:00:00Z';
const company = { name: 'Demo', address: '', cif: '', phone: '', email: '' };
const snapshot = (id: string, uid = 'alice') => buildSharedBudget(budgetRecord(id), company, uid);

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = rulesFirestore(ctx);
    await setDoc(account(db), user('alice'));
    await setDoc(lead(db), {
      contact: { name: 'Sintético' },
      consentAt: now,
      requestHash: 'synthetic',
      createdAt: now,
    });
    await setDoc(lead(db, 'other-lead'), { contact: { name: 'Otra solicitud' } });
    await setDoc(budget(db, 'legacy'), { ...legacy, id: 'legacy', sourceLeadId: 'lead-1' });
    await seedBudget(db, 'alice', 'mixed', { workItems: legacy.workItems, sourceLeadId: 'lead-1' });
    await seedBudget(db, 'alice', 'converted', {
      number: 0,
      legacyConversion: { version: 1, ivaOrigin: 'absent' },
    });
    await seedBudget(db, 'alice', 'ordinary', { sourceLeadId: 'lead-1' });
    await seedBudget(db, 'alice', 'unrelated');
    await seedBudget(db, 'alice', 'wrong-lead', { sourceLeadId: 'other-lead' });
    await seedBudget(db, 'bob', 'foreign', { sourceLeadId: 'lead-1' });
    await setDoc(budget(db, 'marker'), {
      id: 'marker',
      number: 1,
      revision: 1,
      sourceLeadId: 'lead-1',
    });
  });
});

describe('BG-020 Gate 2: escritores ordinarios de vínculos', () => {
  it.each(['legacy', 'mixed', 'converted', 'marker', 'missing', 'foreign'])(
    'niega enlazar la solicitud a %s',
    async (id) => {
      const db = alice();
      await assertFails(updateDoc(lead(db), { budgetId: id }));
      expect((await getDoc(lead(db))).data()).not.toHaveProperty('budgetId');
    },
  );

  it.each(['legacy', 'mixed', 'converted', 'marker', 'missing', 'foreign'])(
    'niega el setDoc público de cliente antiguo con ID %s',
    async (id) => {
      await assertFails(setDoc(shared(alice()), snapshot(id)));
      await assertFails(getDoc(shared(anon())));
    },
  );

  it('solo permite registrar un vínculo recíproco y no expone la operación a otros usuarios', async () => {
    const db = alice();
    await assertFails(updateDoc(lead(db), { budgetId: 'unrelated' }));
    await assertFails(updateDoc(lead(db), { budgetId: 'wrong-lead' }));
    const bob = rulesFirestore(env.authenticatedContext('bob', { email_verified: true }));
    await assertFails(updateDoc(lead(bob), { budgetId: 'ordinary' }));
    await assertFails(updateDoc(lead(anon()), { budgetId: 'ordinary' }));
    await assertFails(setDoc(shared(bob), snapshot('ordinary', 'bob')));
    await assertFails(setDoc(shared(anon()), snapshot('ordinary')));
    await assertSucceeds(updateDoc(lead(db), { budgetId: 'ordinary' }));
    await assertFails(updateDoc(lead(db), { budgetId: 'unrelated' }));
    expect((await getDoc(lead(db))).data()?.budgetId).toBe('ordinary');
  });

  it('solo reasigna si el destino previo no existía antes del lote', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await seedBudget(rulesFirestore(ctx), 'alice', 'replacement', { sourceLeadId: 'lead-1' });
    });
    const db = alice();
    await assertSucceeds(updateDoc(lead(db), { budgetId: 'ordinary' }));
    await assertSucceeds(updateDoc(lead(db), { budgetId: 'ordinary' }));
    await assertFails(updateDoc(lead(db), { budgetId: 'replacement' }));
    const previous = budget(db, 'ordinary');
    const remove = () =>
      writeBatch(db)
        .delete(previous)
        .delete(doc(previous, 'content', '0'));
    await assertFails(remove().update(lead(db), { budgetId: 'replacement' }).commit());
    expect((await getDoc(previous)).exists()).toBe(true);
    expect((await getDoc(lead(db))).data()?.budgetId).toBe('ordinary');

    await assertSucceeds(remove().commit());
    await assertSucceeds(updateDoc(lead(db), { budgetId: 'replacement' }));
    expect((await getDoc(lead(db))).data()?.budgetId).toBe('replacement');
  });

  it('dos altas concurrentes de la misma solicitud solo crean una raíz y una plaza', async () => {
    const db = alice();
    const budgets = createBudgetRepository({
      database: db,
      sdk: webFirestoreSdk,
      currentUid: () => 'alice',
      isShareSessionCurrent: () => false,
      readAuthRevision: () => 0,
    });
    const ids = ['contender-a', 'contender-b'];
    const attempts = await Promise.allSettled(
      ids.map((id) =>
        budgets.createBudget(
          'alice',
          budgetRecord(id, { revision: 0, number: 0, sourceLeadId: 'lead-1' }),
        ),
      ),
    );
    expect(attempts.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    const winner = (await getDoc(lead(db))).data()?.budgetId;
    expect(ids).toContain(winner);
    expect((await getDoc(account(db))).data()).toMatchObject({
      totalBudgetsCreated: 1,
      lastCreatedBudgetId: winner,
    });
    const loser = ids.find((id) => id !== winner)!;
    expect((await getDoc(budget(db, loser))).exists()).toBe(false);
  });

  it('mantiene el alta real desde solicitud, el enlace público y el proyecto positivo', async () => {
    const db = alice();
    const budgets = createBudgetRepository({
      database: db,
      sdk: webFirestoreSdk,
      currentUid: () => 'alice',
      isShareSessionCurrent: () => false,
      readAuthRevision: () => 0,
    });
    const draft = budgetRecord('from-lead', { revision: 0, number: 0, sourceLeadId: 'lead-1' });
    const { record } = await assertSucceeds(budgets.createBudget('alice', draft));
    expect((await getDoc(lead(db))).data()?.budgetId).toBe(record.id);
    expect((await getDoc(budget(db, record.id))).data()).toMatchObject({
      number: 1,
      sourceLeadId: 'lead-1',
    });
    await assertSucceeds(setDoc(shared(db), snapshot(record.id)));
    await assertSucceeds(getDoc(shared(anon())));
    await assertSucceeds(createBudgetAcceptanceApi(db).acceptBudget('alice', record.id, now, 1));
    const { projectId } = await assertSucceeds(
      createProjectFirestoreApi(db).convertBudgetToProject('alice', record.id),
    );
    expect(
      (await getDoc(doc(db, 'users', 'alice', 'projects', projectId))).data()?.sourceBudgetId,
    ).toBe(record.id);
    // Sharing a persisted ordinary budget remains allowed after acceptance/project linkage.
    await assertSucceeds(setDoc(shared(db, 'after-project'), snapshot(record.id)));
    expect((await getDoc(account(db))).data()).toMatchObject({
      totalBudgetsCreated: 1,
      lastCreatedBudgetId: record.id,
    });
  });

  it('valida una raíz nueva, solicitud y snapshot en el estado posterior del mismo lote', async () => {
    const id = 'atomic';
    const db = alice();
    const document = sampleDocument('budget');
    const ref = budget(db, id);
    const batch = writeBatch(db).set(
      ref,
      storedRoot(id, document, { number: 1, sourceLeadId: 'lead-1' }),
    );
    encodeContent(contentOf(document)).forEach((data, index) =>
      batch.set(doc(ref, 'content', String(index)), { index, revision: 1, data }),
    );
    batch.update(account(db), { totalBudgetsCreated: 1, lastCreatedBudgetId: id });
    batch.update(lead(db), { budgetId: id });
    batch.set(shared(db), snapshot(id));
    await assertSucceeds(batch.commit());
    expect((await getDoc(lead(db))).data()?.budgetId).toBe(id);
    expect((await getDoc(shared(anon()))).data()?.budget.id).toBe(id);
    expect((await getDoc(account(db))).data()?.totalBudgetsCreated).toBe(1);
  });

  it.each(['missing', 'foreign', 'legacy', 'mixed', 'converted'])(
    'niega enlaces en lote si no queda una raíz ordinaria propia: %s',
    async (id) => {
      const db = alice();
      // Each batch contains an otherwise allowed write; test the two guards independently.
      await assertFails(
        writeBatch(db).update(lead(db), { budgetId: id }).delete(lead(db, 'other-lead')).commit(),
      );
      await assertFails(
        writeBatch(db).set(shared(db), snapshot(id)).delete(lead(db, 'other-lead')).commit(),
      );
      expect((await getDoc(lead(db, 'other-lead'))).exists()).toBe(true);
    },
  );

  it('bloquea en ambos sentidos el enlace creado en el mismo lote que borra la raíz', async () => {
    const db = alice();
    const ref = budget(db, 'ordinary');
    function remove() {
      return writeBatch(db)
        .delete(ref)
        .delete(doc(ref, 'content', '0'));
    }
    await assertFails(remove().update(lead(db), { budgetId: 'ordinary' }).commit());
    await assertFails(remove().set(shared(db), snapshot('ordinary')).commit());
    await assertSucceeds(remove().commit());
    expect((await getDoc(ref)).exists()).toBe(false);
    expect((await getDoc(lead(db))).data()).not.toHaveProperty('budgetId');
  });

  it('conserva lectura de enlaces emitidos, revocación y anonimización privilegiada con su vínculo previo', async () => {
    const owner = alice();
    const admin = rulesFirestore(env.authenticatedContext('ops', { admin: true }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = rulesFirestore(ctx);
      await updateDoc(lead(db), { budgetId: 'legacy' });
      await setDoc(shared(db, 'old'), snapshot('legacy'));
      await setDoc(shared(db, 'orphan'), snapshot('missing'));
      // The retention job uses Admin SDK and does not include budgetId in its patch.
      await updateDoc(lead(db), {
        contact: deleteField(),
        consentAt: deleteField(),
        requestHash: deleteField(),
        createdAt: deleteField(),
        receivedMonth: '2026-11',
        anonymizedAt: now,
      });
    });
    const leadAfter = (await assertSucceeds(getDoc(lead(owner)))).data();
    expect(leadAfter).toMatchObject({ budgetId: 'legacy', receivedMonth: '2026-11' });
    expect(leadAfter).not.toHaveProperty('contact');
    await assertFails(updateDoc(lead(owner), { contact: { name: 'No' } }));
    await assertSucceeds(getDoc(shared(anon(), 'old')));
    await assertSucceeds(getDoc(shared(anon(), 'orphan')));
    await assertFails(getDocs(collection(anon(), 'sharedBudgets')));
    await assertFails(setDoc(shared(owner, 'old'), snapshot('ordinary')));
    await assertFails(deleteDoc(shared(rulesFirestore(env.authenticatedContext('bob')), 'old')));
    await assertSucceeds(deleteDoc(shared(owner, 'old')));
    await assertSucceeds(deleteDoc(shared(admin, 'orphan')));
    await assertSucceeds(deleteDoc(lead(owner)));
  });

  it('mantiene privadas las cuatro colecciones de Pagos y su barrera tras integrar Gate 2', async () => {
    const projectPath = 'users/alice/projects/synthetic-payments';
    const paths = ['paymentMovements', 'paymentState', 'paymentOperations', 'paymentReversals']
      .map((name) => `${projectPath}/${name}/saved`)
      .concat('paymentAccountDeletionFences/synthetic');
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = rulesFirestore(ctx);
      await setDoc(doc(db, projectPath), { id: 'synthetic-payments' });
      await Promise.all(paths.map((path) => setDoc(doc(db, path), { synthetic: true })));
    });
    for (const db of [
      alice(),
      rulesFirestore(env.authenticatedContext('ops', { admin: true })),
      anon(),
    ]) {
      for (const path of paths) {
        const ref = doc(db, path);
        await assertFails(getDoc(ref));
        await assertFails(setDoc(ref, { synthetic: false }));
      }
    }
  });
});
