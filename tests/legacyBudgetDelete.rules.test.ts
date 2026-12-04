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
import { deleteStoredDocument } from '../src/entities/construction-document/api/storage';
import { contentOf, encodeContent } from '../src/entities/construction-document/model';
import legacy from '../packages/domain/tests/fixtures/legacyBudget.json';
import { rulesFirestore, sampleDocument, seedBudget, storedRoot, user } from './fixtures';

let env: RulesTestEnvironment;
beforeAll(async () => {
  const emulator = new URL(`http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8280'}`);
  env = await initializeTestEnvironment({
    projectId: 'demo-bg020-rules',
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

describe('raíz previa en actualizaciones privadas BG-020', () => {
  it('impide retirar los campos legados con un update aislado y borrar después', async () => {
    await env.withSecurityRulesDisabled(async (ctx) =>
      seedBudget(rulesFirestore(ctx), 'alice', 'mixed', { workItems: legacy.workItems }),
    );
    const db = alice();
    const ref = budget(db, 'mixed');
    await assertFails(
      updateDoc(ref, { workItems: deleteField(), revision: 2, updatedAt: 'updated' }),
    );
    await assertFails(deleteStoredDocument(db, ref));
    expect((await getDoc(ref)).data()).toMatchObject({ workItems: legacy.workItems, revision: 1 });
    expect((await getDoc(chunk(db, 'mixed'))).data()?.revision).toBe(1);
  });

  it('impide sustituir la raíz mixta junto con una nueva revisión de contenido', async () => {
    const id = 'mixed-batch';
    const model = sampleDocument();
    await env.withSecurityRulesDisabled(async (ctx) =>
      seedBudget(rulesFirestore(ctx), 'alice', id, { sections: legacy.workItems }, model),
    );
    const db = alice();
    const ref = budget(db, id);
    const data = encodeContent(contentOf(model))[0]!;
    const after = storedRoot(id, model, { number: 1, revision: 2, contentRevision: 2 });
    await assertFails(
      writeBatch(db).set(ref, after).set(chunk(db, id), { index: 0, revision: 2, data }).commit(),
    );
    await assertFails(deleteStoredDocument(db, ref));
    expect((await getDoc(ref)).data()).toMatchObject({ sections: legacy.workItems, revision: 1 });
    expect((await getDoc(chunk(db, id))).data()?.revision).toBe(1);
  });

  it.each([{ number: 0 }, { sourceLeadId: 7 }])(
    'no admite cambios ordinarios desde una raíz con metadatos de presupuesto inválidos (%#)',
    async (fields) => {
      await env.withSecurityRulesDisabled(async (ctx) =>
        seedBudget(rulesFirestore(ctx), 'alice', 'invalid', fields),
      );
      const ref = budget(alice(), 'invalid');
      await assertFails(updateDoc(ref, { revision: 2, updatedAt: 'updated' }));
      expect((await getDoc(ref)).data()?.revision).toBe(1);
    },
  );

  it('no permite retirar una aceptación inválida y borrar la raíz resultante', async () => {
    await env.withSecurityRulesDisabled(async (ctx) =>
      seedBudget(rulesFirestore(ctx), 'alice', 'invalid-acceptance', { acceptedAt: 7 }),
    );
    const db = alice();
    const ref = budget(db, 'invalid-acceptance');
    await assertFails(
      updateDoc(ref, { acceptedAt: deleteField(), revision: 2, updatedAt: 'updated' }),
    );
    await assertFails(deleteStoredDocument(db, ref));
    expect((await getDoc(ref)).data()).toMatchObject({ acceptedAt: 7, revision: 1 });
  });
});

describe('borrado de presupuestos privados BG-020', () => {
  it('mantiene la lectura del titular pero protege una raíz legada con metadatos nulos', async () => {
    await env.withSecurityRulesDisabled(async (ctx) =>
      setDoc(budget(rulesFirestore(ctx), 'old'), {
        ...legacy,
        id: 'old',
        acceptedAt: null,
        projectId: null,
      }),
    );
    const ref = budget(alice(), 'old');
    await assertSucceeds(getDoc(ref));
    await assertFails(updateDoc(ref, { projectId: 'linked' }));
    await assertFails(deleteDoc(ref));
    expect((await getDoc(ref)).exists()).toBe(true);
  });

  it.each([
    ['mixta', { workItems: legacy.workItems }],
    ['versión desconocida', { schemaVersion: 999 }],
    ['número cero', { number: 0 }],
    ['cero fragmentos', { chunkCount: 0 }],
    ['ID discordante', { id: 'incorrecto' }],
    ['solicitud incompatible', { sourceLeadId: 7 }],
  ])(
    'deniega la raíz %s aunque se borre su fragmento 0 en el mismo lote',
    async (_label, fields) => {
      await env.withSecurityRulesDisabled(async (ctx) =>
        seedBudget(rulesFirestore(ctx), 'alice', 'invalid', fields),
      );
      const db = alice();
      await assertFails(
        writeBatch(db).delete(chunk(db, 'invalid')).delete(budget(db, 'invalid')).commit(),
      );
      expect((await getDoc(chunk(db, 'invalid'))).exists()).toBe(true);
    },
  );

  it('deniega una raíz con marcadores parciales y el borrado de una raíz inexistente', async () => {
    await env.withSecurityRulesDisabled(async (ctx) =>
      setDoc(budget(rulesFirestore(ctx), 'marker'), {
        id: 'marker',
        kind: 'budget',
        schemaVersion: 1,
        revision: 1,
      }),
    );
    const db = alice();
    await assertFails(deleteDoc(budget(db, 'marker')));
    await assertFails(deleteDoc(budget(db, 'missing')));
  });

  it('deniega raíces sin el fragmento 0 de su revisión', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = rulesFirestore(ctx);
      await setDoc(
        budget(db, 'no-chunks'),
        storedRoot('no-chunks', sampleDocument(), { number: 1 }),
      );
      await seedBudget(db, 'alice', 'stale');
      await setDoc(chunk(db, 'stale'), { index: 0, revision: 2, data: '{}' });
    });
    const db = alice();
    await assertFails(deleteStoredDocument(db, budget(db, 'no-chunks')));
    await assertFails(deleteStoredDocument(db, budget(db, 'stale')));
  });

  it('permite guardar y luego borrar raíz y ocho fragmentos en los lotes normales sin devolver cuota', async () => {
    const id = 'canonical';
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = rulesFirestore(ctx);
      const model = sampleDocument();
      const content = encodeContent(contentOf(model)).join('');
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', 'alice'), { ...user('alice'), totalBudgetsCreated: 3 });
      batch.set(budget(db, id), storedRoot(id, model, { number: 3, chunkCount: 8 }));
      for (let index = 0; index < 8; index++) {
        const data = content.slice(
          Math.floor((content.length * index) / 8),
          Math.floor((content.length * (index + 1)) / 8),
        );
        batch.set(chunk(db, id, index), { index, revision: 1, data });
      }
      await batch.commit();
    });
    const db = alice();
    const save = writeBatch(db).update(budget(db, id), {
      revision: 2,
      contentRevision: 2,
      updatedAt: 'updated',
    });
    for (let index = 0; index < 8; index++) save.update(chunk(db, id, index), { revision: 2 });
    await assertSucceeds(save.commit());
    await assertFails(deleteDoc(budget(db, id)));
    await assertFails(writeBatch(db).delete(chunk(db, id)).delete(budget(db, id)).commit());
    await assertSucceeds(deleteStoredDocument(db, budget(db, id)));
    expect((await getDoc(budget(db, id))).exists()).toBe(false);
    for (let index = 0; index < 8; index++)
      expect((await getDoc(chunk(db, id, index))).exists()).toBe(false);
    expect((await getDoc(doc(db, 'users', 'alice'))).data()?.totalBudgetsCreated).toBe(3);
  });

  it.each([{ acceptedAt: '2026-11-29T10:00:00Z' }, { projectId: 'linked' }])(
    'mantiene el bloqueo por aceptación o proyecto (%#)',
    async (fields) => {
      await env.withSecurityRulesDisabled(async (ctx) =>
        seedBudget(rulesFirestore(ctx), 'alice', 'locked', fields),
      );
      const db = alice();
      await assertFails(deleteStoredDocument(db, budget(db, 'locked')));
      expect((await getDoc(chunk(db, 'locked'))).exists()).toBe(true);
    },
  );

  it('no abre lectura ni borrado a otro titular, al admin ajeno ni a anónimos', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = rulesFirestore(ctx);
      await setDoc(budget(db, 'old'), { ...legacy, id: 'old' });
      await seedBudget(db, 'alice', 'canonical');
    });
    for (const context of [
      env.authenticatedContext('bob'),
      env.authenticatedContext('admin', { admin: true }),
      env.unauthenticatedContext(),
    ]) {
      const db = rulesFirestore(context);
      await assertFails(getDoc(budget(db, 'old')));
      await assertFails(deleteDoc(budget(db, 'old')));
      await assertFails(
        writeBatch(db).delete(chunk(db, 'canonical')).delete(budget(db, 'canonical')).commit(),
      );
    }
  });
});
