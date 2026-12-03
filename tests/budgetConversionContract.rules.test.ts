import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  deleteStoredDocument,
  saveStoredDocument,
} from '../src/entities/construction-document/api/storage';
import { contentOf, encodeContent } from '../src/entities/construction-document/model';
import { createBudgetAcceptanceApi } from '../src/entities/budget/api/acceptance';
import legacy from '../packages/domain/tests/fixtures/legacyBudget.json';
import { rulesFirestore, sampleDocument, seedBudget, storedRoot, user } from './fixtures';

let env: RulesTestEnvironment;
beforeAll(async () => {
  const emulator = new URL(`http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8280'}`);
  env = await initializeTestEnvironment({
    projectId: 'demo-bg020-gate1',
    firestore: {
      host: emulator.hostname,
      port: Number(emulator.port),
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => env.clearFirestore());

const alice = () => rulesFirestore(env.authenticatedContext('alice'));
const budget = (db: Firestore, id: string) => doc(db, 'users', 'alice', 'budgets', id);
const chunk = (db: Firestore, id: string, index = 0) =>
  doc(budget(db, id), 'content', String(index));
const mark = { version: 1, ivaOrigin: 'explicit', originalIvaRate: 0 };
const absent = { version: 1, ivaOrigin: 'absent' };
const model = sampleDocument('budget');
const content = encodeContent(contentOf(model)).join('');

function fragment(index: number, count: number, revision: number) {
  return {
    index,
    revision,
    data: content.slice(
      Math.floor((content.length * index) / count),
      Math.floor((content.length * (index + 1)) / count),
    ),
  };
}

// Only privileged fixtures may introduce the new shape. No runtime conversion writer is used.
async function seed(id: string, count = 1, fields: Record<string, unknown> = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = rulesFirestore(ctx);
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', 'alice'), {
      ...user('alice'),
      totalBudgetsCreated: 3,
      lastCreatedBudgetId: 'ordinary',
    });
    batch.set(
      budget(db, id),
      storedRoot(id, model, {
        number: 0,
        legacyConversion: mark,
        chunkCount: count,
        ivaRate: 0,
        budgetNumber: '0007',
        ...fields,
      }),
    );
    for (let index = 0; index < count; index++)
      batch.set(chunk(db, id, index), fragment(index, count, 1));
    await batch.commit();
  });
}

function rewrite(
  db: Firestore,
  id: string,
  count: number,
  options: {
    fields?: Record<string, unknown>;
    written?: number;
    wrongRevisionAt?: number;
    removeThrough?: number;
  } = {},
) {
  const batch = writeBatch(db).update(budget(db, id), {
    revision: 2,
    contentRevision: 2,
    chunkCount: count,
    updatedAt: '2026-11-07T10:00:00Z',
    ivaRate: 0.21,
    ...options.fields,
  });
  for (let index = 0; index < (options.written ?? count); index++)
    batch.set(
      chunk(db, id, index),
      fragment(index, count, index === options.wrongRevisionAt ? 1 : 2),
    );
  for (let index = count; index < (options.removeThrough ?? count); index++)
    batch.delete(chunk(db, id, index));
  return batch.commit();
}

describe('Gate 1 BG-020 en Firestore', () => {
  it('admite parche canónico 8→8 y guardado antiguo 8→1 sin tocar procedencia, identidad o cuota', async () => {
    await seed('old', 8);
    const db = alice();
    const ref = budget(db, 'old');
    const before = (await getDoc(ref)).data()!;
    await assertSucceeds(rewrite(db, 'old', 8));
    expect((await getDoc(chunk(db, 'old', 7))).data()?.revision).toBe(2);
    await assertSucceeds(
      saveStoredDocument(
        db,
        ref,
        { ...model, business: { ...model.business, budgetNumber: '0007', ivaRate: 0.21 } },
        2,
      ),
    );
    expect((await getDoc(ref)).data()).toMatchObject({
      number: 0,
      legacyConversion: mark,
      createdAt: before.createdAt,
      budgetNumber: '0007',
      ivaRate: 0.21,
      revision: 3,
      contentRevision: 3,
      chunkCount: 1,
    });
    for (let index = 1; index < 8; index++)
      expect((await getDoc(chunk(db, 'old', index))).exists()).toBe(false);
    expect((await getDoc(doc(db, 'users', 'alice'))).data()).toMatchObject({
      totalBudgetsCreated: 3,
      lastCreatedBudgetId: 'ordinary',
    });
  });

  it('deniega lote parcial, revisión incoherente, sobrantes al encoger y cambios de fragmentos solos', async () => {
    await seed('old', 8);
    const db = alice();
    await assertFails(rewrite(db, 'old', 8, { written: 7 }));
    await assertFails(rewrite(db, 'old', 8, { wrongRevisionAt: 6 }));
    await assertFails(rewrite(db, 'old', 1, { removeThrough: 7 }));
    await assertFails(updateDoc(budget(db, 'old'), { revision: 2, ivaRate: 0.21 }));
    await assertFails(deleteDoc(chunk(db, 'old', 7)));
    await assertFails(setDoc(chunk(db, 'old'), fragment(0, 8, 1)));
    expect((await getDoc(budget(db, 'old'))).data()).toMatchObject({
      revision: 1,
      chunkCount: 8,
      ivaRate: 0,
    });
    // Control: the same shape/actor succeeds when all eight slots are consistent.
    await assertSucceeds(rewrite(db, 'old', 8));
  });

  it('un fragmento 0 adelantado no puede sustituir su escritura ni el control de los otros slots', async () => {
    await seed('old', 8);
    await env.withSecurityRulesDisabled(async (ctx) =>
      setDoc(chunk(rulesFirestore(ctx), 'old'), fragment(0, 8, 2)),
    );
    const db = alice();
    await assertFails(
      updateDoc(budget(db, 'old'), { revision: 2, contentRevision: 2, updatedAt: 'updated' }),
    );
    expect((await getDoc(budget(db, 'old'))).data()?.revision).toBe(1);
  });

  it('borra los ocho fragmentos atómicamente pero no admite un lote parcial ni devuelve cuota', async () => {
    await seed('old', 8, { legacyConversion: absent, ivaRate: 0.1 });
    const db = alice();
    const ref = budget(db, 'old');
    const partial = writeBatch(db).delete(ref);
    for (let i = 0; i < 7; i++) partial.delete(chunk(db, 'old', i));
    await assertFails(partial.commit());
    await assertSucceeds(deleteStoredDocument(db, ref));
    expect((await getDoc(ref)).exists()).toBe(false);
    for (let i = 0; i < 8; i++) expect((await getDoc(chunk(db, 'old', i))).exists()).toBe(false);
    expect((await getDoc(doc(db, 'users', 'alice'))).data()).toMatchObject({
      totalBudgetsCreated: 3,
      lastCreatedBudgetId: 'ordinary',
    });
  });

  it.each([
    { legacyConversion: absent },
    { legacyConversion: deleteField() },
    { legacyConversion: { ...mark, originalIvaRate: 0.21 } },
    { number: 1, legacyConversion: deleteField() },
    { createdAt: 'changed' },
    { acceptedAt: 'now' },
    { projectId: 'linked' },
    { sourceLeadId: 'lead' },
  ])(
    'mantiene inmutables acreditación y raíz y no activa estados de flujo (%#)',
    async (fields) => {
      await seed('old');
      const db = alice();
      await assertFails(rewrite(db, 'old', 1, { fields }));
      await assertSucceeds(rewrite(db, 'old', 1));
      expect((await getDoc(budget(db, 'old'))).data()).toMatchObject({
        number: 0,
        legacyConversion: mark,
        ivaRate: 0.21,
      });
    },
  );

  it.each([
    { legacyConversion: null },
    { legacyConversion: undefined },
    { legacyConversion: { ...mark, version: 2 } },
    { legacyConversion: { ...absent, originalIvaRate: 0 } },
    { legacyConversion: { ...mark, originalIvaRate: -1 } },
    { number: 1, legacyConversion: mark },
  ])(
    'rechaza update y delete de acreditaciones incoherentes (%#)',
    async ({ legacyConversion, ...rest }) => {
      // A missing property is seeded by a privileged delete, not an undefined Firestore value.
      await seed('bad', 1, { ...rest, legacyConversion: legacyConversion ?? null });
      if (legacyConversion === undefined && !('number' in rest))
        await env.withSecurityRulesDisabled(async (ctx) =>
          updateDoc(budget(rulesFirestore(ctx), 'bad'), { legacyConversion: deleteField() }),
        );
      const db = alice();
      await assertFails(rewrite(db, 'bad', 1));
      await assertFails(deleteStoredDocument(db, budget(db, 'bad')));
    },
  );

  it('reserva el alta al ordinal positivo sin marca y no permite promover un legado ni uno mixto', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = rulesFirestore(ctx);
      await setDoc(doc(db, 'users', 'alice'), user('alice'));
      await setDoc(budget(db, 'legacy'), { ...legacy, id: 'legacy' });
      await seedBudget(db, 'alice', 'mixed', { workItems: legacy.workItems });
    });
    const db = alice();
    function create(id: string, number: number, fields = {}) {
      return writeBatch(db)
        .set(budget(db, id), storedRoot(id, model, { number, ...fields }))
        .set(chunk(db, id), fragment(0, 1, 1))
        .update(doc(db, 'users', 'alice'), { totalBudgetsCreated: 1, lastCreatedBudgetId: id })
        .commit();
    }
    await assertFails(create('zero', 0));
    await assertFails(create('marked-zero', 0, { legacyConversion: mark }));
    await assertFails(create('marked-one', 1, { legacyConversion: mark }));
    await assertFails(rewrite(db, 'legacy', 1, { fields: { legacyConversion: mark, number: 0 } }));
    await assertFails(
      writeBatch(db)
        .set(
          budget(db, 'mixed'),
          storedRoot('mixed', model, {
            number: 0,
            revision: 2,
            contentRevision: 2,
            legacyConversion: mark,
          }),
        )
        .set(chunk(db, 'mixed'), fragment(0, 1, 2))
        .commit(),
    );
    await assertSucceeds(create('ordinary', 1));
    await assertFails(rewrite(db, 'ordinary', 1, { fields: { legacyConversion: mark } }));
    await assertFails(
      rewrite(db, 'ordinary', 1, { fields: { legacyConversion: mark, number: 0 } }),
    );
    await assertSucceeds(
      createBudgetAcceptanceApi(db).acceptBudget('alice', 'ordinary', '2026-11-07', 1),
    );
    await assertSucceeds(
      createBudgetAcceptanceApi(db).withdrawBudgetAcceptance('alice', 'ordinary'),
    );
    expect((await getDoc(doc(db, 'users', 'alice'))).data()).toMatchObject({
      totalBudgetsCreated: 1,
      lastCreatedBudgetId: 'ordinary',
    });
  });

  it('deniega aceptación, retirada y vínculo de proyecto y mantiene aislamiento por UID', async () => {
    await seed('old');
    await seed('corrupt', 1, { acceptedAt: '2026-11-07' });
    const db = alice();
    await assertFails(
      updateDoc(budget(db, 'old'), { acceptedAt: 'now', revision: 2, updatedAt: 'now' }),
    );
    await assertFails(
      updateDoc(budget(db, 'corrupt'), {
        acceptedAt: deleteField(),
        revision: 2,
        updatedAt: 'now',
      }),
    );
    await assertFails(
      writeBatch(db)
        .update(budget(db, 'corrupt'), { projectId: 'linked', revision: 2, updatedAt: 'now' })
        .set(doc(db, 'users', 'alice', 'projects', 'linked'), {
          id: 'linked',
          sourceBudgetId: 'corrupt',
        })
        .commit(),
    );
    for (const context of [
      env.authenticatedContext('bob'),
      env.authenticatedContext('ops', { admin: true }),
      env.unauthenticatedContext(),
    ]) {
      const foreign = rulesFirestore(context);
      await assertFails(getDoc(budget(foreign, 'old')));
      await assertFails(rewrite(foreign, 'old', 1));
      await assertFails(
        writeBatch(foreign).delete(budget(foreign, 'old')).delete(chunk(foreign, 'old')).commit(),
      );
    }
  });
});
