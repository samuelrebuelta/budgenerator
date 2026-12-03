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
  doc,
  getDoc,
  getDocs,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  createInTransaction,
  deleteStoredDocument,
  newRootFields,
  readStoredDocument,
  saveStoredDocument,
} from '../src/entities/construction-document/api/storage';
import {
  addChapter,
  addItem,
  updateBusiness,
  type ConstructionDocument,
} from '../src/entities/construction-document/model';
import { sampleDocument, seedBudget, seedStoredDocument, user } from './fixtures';

let env: RulesTestEnvironment;
const firestoreEmulator = new URL(
  `http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8280'}`,
);
beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-cimbra-canonical',
    firestore: {
      host: firestoreEmulator.hostname,
      port: Number(firestoreEmulator.port || 8280),
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});
afterAll(async () => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', 'alice'), user('alice'));
    await setDoc(doc(ctx.firestore(), 'users', 'bob'), user('bob'));
  });
});
const alice = () =>
  env
    .authenticatedContext('alice', { email: 'alice@example.test', email_verified: true })
    .firestore();
const bob = () => env.authenticatedContext('bob', { email: 'bob@example.test' }).firestore();

describe('ordinary budget creation receipt', () => {
  const id = 'ord1_00000000-0000-4000-8000-000000000001';
  const rootPath = `users/alice/budgets/${id}`;
  const receiptsPath = 'users/alice/ordinaryBudgetReceipts';
  const receiptPath = `${receiptsPath}/${id}`;
  const createdAt = '2026-11-12T10:00:00Z';
  const receipt = { id, number: 1, createdAt, chunkCount: 8 };

  function write({
    budgetId = id,
    root = true,
    proof = true,
    quota = true,
    chunks = 8,
    indexOffset = 0,
    number = 1,
    receiptPatch = {},
  } = {}) {
    const db = alice();
    const batch = writeBatch(db);
    const ref = doc(db, 'users/alice/budgets', budgetId);
    if (root)
      batch.set(ref, {
        ...newRootFields(budgetId, sampleDocument(), createdAt),
        number,
        contentRevision: 1,
        chunkCount: 8,
      });
    if (proof)
      batch.set(doc(db, receiptsPath, budgetId), { ...receipt, id: budgetId, ...receiptPatch });
    if (quota)
      batch.update(doc(db, 'users/alice'), {
        totalBudgetsCreated: number,
        lastCreatedBudgetId: budgetId,
      });
    for (let index = indexOffset; index < chunks + indexOffset; index++) {
      batch.set(doc(ref, 'content', String(index)), { index, revision: 1, data: 'part' });
    }
    return batch.commit();
  }

  it('creates an exact receipt with eight chunks and permits only the owner to get it by ID', async () => {
    await assertSucceeds(write());
    const db = alice();
    const ref = doc(db, receiptPath);
    expect((await assertSucceeds(getDoc(ref))).data()).toEqual(receipt);
    expect((await getDocs(collection(db, rootPath, 'content'))).size).toBe(8);
    await assertFails(getDocs(collection(db, receiptsPath)));
    await assertFails(getDoc(doc(bob(), receiptPath)));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), receiptPath)));
    await assertFails(updateDoc(ref, { number: 2 }));
    await assertFails(deleteDoc(ref));
  });

  it.each([
    { proof: false },
    { root: false },
    { quota: false },
    { chunks: 7 },
    { chunks: 9 },
    { chunks: 7, indexOffset: 1 },
    { receiptPatch: { number: 2 } },
    { receiptPatch: { id: 'other' } },
    { receiptPatch: { createdAt: '2026-11-13T10:00:00Z' } },
    { receiptPatch: { chunkCount: 7 } },
    { receiptPatch: { extra: true } },
    { budgetId: 'ord1_invalid' },
    { budgetId: 'ord1_invalid\nsuffix', proof: false },
  ])('rejects all writes in an incomplete or inconsistent creation: %j', async (omission) => {
    await assertFails(write(omission));
    await env.withSecurityRulesDisabled(async (admin) => {
      const db = admin.firestore();
      const budgetId = omission.budgetId ?? id;
      const ref = doc(db, 'users/alice/budgets', budgetId);
      expect((await getDoc(ref)).exists()).toBe(false);
      expect((await getDoc(doc(db, receiptsPath, budgetId))).exists()).toBe(false);
      expect((await getDocs(collection(ref, 'content'))).empty).toBe(true);
      const account = (await getDoc(doc(db, 'users/alice'))).data();
      expect(account?.totalBudgetsCreated).toBe(0);
      expect(account?.lastCreatedBudgetId).toBeUndefined();
    });
  });

  it('keeps the receipt after deletion and forbids recreating its root with quota available', async () => {
    await assertSucceeds(write());
    const db = alice();
    await assertSucceeds(deleteStoredDocument(db, doc(db, rootPath)));
    expect((await getDoc(doc(db, receiptPath))).data()).toEqual(receipt);
    await assertFails(write({ proof: false, number: 2 }));
    await assertFails(write({ number: 2, receiptPatch: { number: 2 } }));
    expect((await getDoc(doc(db, rootPath))).exists()).toBe(false);
    expect((await getDoc(doc(db, 'users/alice'))).data()?.totalBudgetsCreated).toBe(1);
  });

  it('consumes the last Free slot once and cannot create another root and receipt', async () => {
    await env.withSecurityRulesDisabled(async (admin) =>
      updateDoc(doc(admin.firestore(), 'users/alice'), { totalBudgetsCreated: 2 }),
    );
    await assertSucceeds(write({ number: 3, receiptPatch: { number: 3 } }));
    const budgetId = 'ord1_00000000-0000-4000-8000-000000000002';
    await assertFails(write({ budgetId, number: 4, receiptPatch: { number: 4 } }));
    const db = alice();
    expect((await getDoc(doc(db, 'users/alice'))).data()).toMatchObject({
      totalBudgetsCreated: 3,
      lastCreatedBudgetId: id,
    });
    expect((await getDoc(doc(db, receiptsPath, budgetId))).exists()).toBe(false);
  });
});

/** A document large enough to need several 900 KB chunks. */
function bigDocument(kind: ConstructionDocument['kind'], items: number) {
  let document = sampleDocument(kind);
  const chapter = addChapter(document, 'Grande');
  document = chapter.document;
  const text = 'Descripción extensa de la partida. '.repeat(1000);
  for (let index = 0; index < items; index++)
    document = addItem(document, chapter.chapterId, { description: `${index} ${text}` }).document;
  return document;
}

describe('budget creation with the account counter', () => {
  it('creates root and chunks with the next number in one transaction', async () => {
    const db = alice();
    const ref = doc(db, 'users', 'alice', 'budgets', 'b1');
    await assertSucceeds(
      runTransaction(db, async (transaction) => {
        const userSnap = await transaction.get(doc(db, 'users', 'alice'));
        const number = (userSnap.data()!.totalBudgetsCreated as number) + 1;
        createInTransaction(transaction, ref, sampleDocument(), {
          ...newRootFields('b1', sampleDocument(), '2026-11-12T10:00:00Z'),
          number,
        });
        transaction.update(doc(db, 'users', 'alice'), {
          totalBudgetsCreated: number,
          lastCreatedBudgetId: 'b1',
        });
      }),
    );
    const stored = await readStoredDocument(ref);
    expect(stored?.root).toMatchObject({ number: 1, revision: 1, contentRevision: 1 });
    expect(stored?.document.business.clientName).toBe('Estudio de prueba');
  });

  it('rejects a forged number, a budget without counter increment and a revision other than 1', async () => {
    const db = alice();
    const attempt = (number: number, revision = 1, increment = true) =>
      runTransaction(db, async (transaction) => {
        const ref = doc(db, 'users', 'alice', 'budgets', `b-${number}-${revision}`);
        createInTransaction(transaction, ref, sampleDocument(), {
          ...newRootFields(ref.id, sampleDocument(), '2026-11-12T10:00:00Z'),
          number,
        });
        if (revision !== 1) transaction.update(ref, { revision });
        if (increment)
          transaction.update(doc(db, 'users', 'alice'), {
            totalBudgetsCreated: 1,
            lastCreatedBudgetId: ref.id,
          });
      });
    await assertFails(attempt(7));
    await assertFails(attempt(1, 1, false));
    await assertFails(attempt(1, 2));
  });
});

describe('optimistic revisions and chunk invariants', () => {
  beforeEach(async () =>
    env.withSecurityRulesDisabled(async (ctx) => seedBudget(ctx.firestore(), 'alice', 'b1')),
  );

  it('saves a new revision and rejects a stale one', async () => {
    const db = alice();
    const ref = doc(db, 'users', 'alice', 'budgets', 'b1');
    const edited = updateBusiness(sampleDocument(), { clientName: 'Nuevo' });
    expect(await saveStoredDocument(db, ref, edited, 1)).toBe(2);
    await expect(saveStoredDocument(db, ref, edited, 1)).rejects.toThrow(/otro dispositivo/);
  });

  it('rejects root bumps without content and chunks that skip the revision', async () => {
    const db = alice();
    await assertFails(
      updateDoc(doc(db, 'users', 'alice', 'budgets', 'b1'), {
        revision: 2,
        contentRevision: 2,
        updatedAt: 'x',
      }),
    );
    await assertFails(
      setDoc(doc(db, 'users', 'alice', 'budgets', 'b1', 'content', '0'), {
        index: 0,
        revision: 1,
        data: '{}',
      }),
    );
    await assertFails(
      updateDoc(doc(db, 'users', 'alice', 'budgets', 'b1'), { revision: 5, updatedAt: 'x' }),
    );
    await assertFails(
      updateDoc(doc(db, 'users', 'alice', 'budgets', 'b1'), {
        revision: 2,
        ivaRate: 3,
        updatedAt: 'x',
      }),
    );
  });

  it('spreads large documents over several chunks and shrinks them atomically', async () => {
    const db = alice();
    const ref = doc(db, 'users', 'alice', 'budgets', 'b1');
    const big = bigDocument('budget', 60);
    await assertSucceeds(saveStoredDocument(db, ref, big, 1));
    const stored = await readStoredDocument(ref);
    expect(stored!.root.chunkCount).toBeGreaterThan(1);
    expect(stored!.document.tree).toEqual(big.tree);
    await assertSucceeds(saveStoredDocument(db, ref, sampleDocument(), 2));
    expect((await getDoc(ref)).data()?.chunkCount).toBe(1);
    expect(
      (await getDoc(doc(db, 'users', 'alice', 'budgets', 'b1', 'content', '1'))).exists(),
    ).toBe(false);
  });

  it('isolates documents per account and deletes root and chunks together', async () => {
    await assertFails(getDoc(doc(bob(), 'users', 'alice', 'budgets', 'b1')));
    await assertFails(getDoc(doc(bob(), 'users', 'alice', 'budgets', 'b1', 'content', '0')));
    const intruder = bob();
    await assertFails(
      saveStoredDocument(
        intruder,
        doc(intruder, 'users', 'alice', 'budgets', 'b1'),
        sampleDocument(),
        1,
      ),
    );
    await assertFails(deleteDoc(doc(alice(), 'users', 'alice', 'budgets', 'b1', 'content', '0')));
    const db = alice();
    await assertSucceeds(deleteStoredDocument(db, doc(db, 'users', 'alice', 'budgets', 'b1')));
    expect(
      (await getDoc(doc(db, 'users', 'alice', 'budgets', 'b1', 'content', '0'))).exists(),
    ).toBe(false);
  });
});

describe('templates and the single catalog', () => {
  it('creates, edits and deletes templates without quota', async () => {
    const db = alice();
    const ref = doc(db, 'users', 'alice', 'templates', 't1');
    const template = sampleDocument('template');
    await assertSucceeds(
      runTransaction(db, async (transaction) =>
        createInTransaction(transaction, ref, template, newRootFields('t1', template, 'now')),
      ),
    );
    await assertSucceeds(
      saveStoredDocument(db, ref, updateBusiness(template, { name: 'Baño' }), 1),
    );
    await assertFails(updateDoc(ref, { number: 3, revision: 3, updatedAt: 'x' }));
    await assertSucceeds(deleteStoredDocument(db, ref));
    expect((await getDoc(doc(alice(), 'users', 'alice'))).data()?.totalBudgetsCreated).toBe(0);
  });

  it('allows only catalog/main with kind catalog and never deletes it', async () => {
    const db = alice();
    const catalog = sampleDocument('catalog');
    const create = (id: string, document: ConstructionDocument) =>
      runTransaction(db, async (transaction) => {
        const ref = doc(db, 'users', 'alice', 'catalog', id);
        createInTransaction(transaction, ref, document, newRootFields(id, document, 'now'));
      });
    await assertFails(create('other', catalog));
    await assertFails(create('main', sampleDocument('budget')));
    await assertSucceeds(create('main', catalog));
    const ref = doc(db, 'users', 'alice', 'catalog', 'main');
    await assertSucceeds(saveStoredDocument(db, ref, bigDocument('catalog', 40), 1));
    await assertFails(deleteDoc(ref));
    await assertFails(getDoc(doc(bob(), 'users', 'alice', 'catalog', 'main')));
  });

  it('keeps legacy flat collections closed', async () => {
    const db = alice();
    await assertFails(
      setDoc(doc(db, 'users', 'alice', 'tariffCatalogs', 'main-v1'), { parts: [] }),
    );
    await assertFails(setDoc(doc(db, 'users', 'alice', 'tariffs', 'x'), { description: 'x' }));
    await env.withSecurityRulesDisabled(async (ctx) =>
      seedStoredDocument(
        ctx.firestore(),
        ['users', 'alice', 'templates', 't'],
        sampleDocument('template'),
      ),
    );
    await assertSucceeds(getDoc(doc(db, 'users', 'alice', 'templates', 't', 'content', '0')));
  });
});
