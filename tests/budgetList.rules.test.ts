import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDocFromServer, setDoc } from 'firebase/firestore';
import { createBudgetRepository } from '@bg/firebase-api/budget';
import { webFirestoreSdk } from '../src/shared/firebase/firestoreSdk';
import { legacyBudget } from '../packages/firebase-api/tests/legacyBudgetFixture';
import { budgetRecord, user } from './fixtures';

let env: RulesTestEnvironment;
const emulator = new URL(`http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8280'}`);
const legacyPath = 'users/alice/budgets/old';
const legacy = legacyBudget('old', 'sections');

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-cimbra-budget-list',
    firestore: {
      host: emulator.hostname,
      port: Number(emulator.port || 8280),
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});
afterAll(async () => env?.cleanup());

function client(uid: string) {
  const database = env.authenticatedContext(uid).firestore();
  const sdk = {
    ...webFirestoreSdk,
    getDoc: vi.fn(webFirestoreSdk.getDocFromServer),
    getDocs: webFirestoreSdk.getDocsFromServer,
    runTransaction: vi.fn(webFirestoreSdk.runTransaction),
    writeBatch: vi.fn(webFirestoreSdk.writeBatch),
    setDoc: vi.fn(webFirestoreSdk.setDoc),
    updateDoc: vi.fn(webFirestoreSdk.updateDoc),
    deleteDoc: vi.fn(webFirestoreSdk.deleteDoc),
  };
  return {
    database,
    sdk,
    currentUid: () => uid,
    isShareSessionCurrent: (owner: string, revision: number) => owner === uid && revision === 0,
    readAuthRevision: () => 0,
  };
}

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const database = ctx.firestore();
    await setDoc(doc(database, 'users/alice'), user('alice'));
    await setDoc(doc(database, legacyPath), legacy);
  });
  await createBudgetRepository(client('alice')).createBudget('alice', budgetRecord('current'));
});

describe('presupuestos pre-BC3 con las reglas vigentes', () => {
  it('el propietario carga los canónicos sin leer fragmentos del legado ni cambiar los datos', async () => {
    const owner = client('alice');
    await expect(createBudgetRepository(owner).fetchBudgetList('alice')).resolves.toMatchObject({
      records: [{ id: 'current' }],
      legacyCount: 1,
    });
    expect(owner.sdk.getDoc.mock.calls.map(([ref]) => ref.path)).toEqual([
      'users/alice/budgets/current/content/0',
    ]);
    for (const write of [
      'runTransaction',
      'writeBatch',
      'setDoc',
      'updateDoc',
      'deleteDoc',
    ] as const)
      expect(owner.sdk[write]).not.toHaveBeenCalled();
    expect((await getDocFromServer(doc(owner.database, legacyPath))).data()).toEqual(legacy);
  });

  it('no oculta una denegación real al consultar la lista', async () => {
    await expect(
      createBudgetRepository(client('bob')).fetchBudgetList('alice'),
    ).rejects.toMatchObject({
      stage: 'list',
      code: 'permission-denied',
    });
  });

  it('no confunde una denegación real de fragmentos con inconsistencia de revisión', async () => {
    const owner = client('alice');
    const other = client('bob');
    // Let the owner list the roots, then read the chunk with the other account's credentials.
    const getDoc = vi.fn((reference: Parameters<typeof owner.sdk.getDoc>[0]) =>
      getDocFromServer(doc(other.database, reference.path)),
    );
    const budgets = createBudgetRepository({ ...owner, sdk: { ...owner.sdk, getDoc } });
    await expect(budgets.fetchBudgetList('alice')).rejects.toMatchObject({
      stage: 'chunk',
      code: 'permission-denied',
    });
    expect(getDoc).toHaveBeenCalledTimes(1);
  });
});
