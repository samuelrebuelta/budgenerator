import { expect, it, vi } from 'vitest';
import { budgetRecord, user } from '../../domain/tests/fixtures';
import { createBudgetRepository } from '../src/budget';
import type { FirestoreSdk } from '../src/firestorePort';
import { memoryFirestore } from './memoryFirestore';

const uid = 'alice';
const leadPath = `users/${uid}/leads/source`;
const userPath = `users/${uid}`;
const budgetPath = (id: string) => `users/${uid}/budgets/${id}`;
const draft = (id: string) => budgetRecord(id, { revision: 0, number: 0, sourceLeadId: 'source' });

function fixture() {
  const store = memoryFirestore();
  store.data.set(userPath, user(uid));
  store.data.set(leadPath, { contact: { name: 'Ficticio' } });
  const budgets = createBudgetRepository({ ...store, currentUid: () => uid });
  return { ...store, budgets };
}

it('aborta antes de consumir cuota si la solicitud ya apunta a otra raíz existente', async () => {
  const { budgets, data } = fixture();
  await budgets.createBudget(uid, draft('first'));
  const before = structuredClone(data);
  await expect(budgets.createBudget(uid, draft('second'))).rejects.toThrow(/ya está vinculada/);
  expect(data).toEqual(before);
});

it('permite reintentar el mismo ID y solo vuelve a enlazar si la raíz previa ya no existe', async () => {
  const { budgets, data } = fixture();
  await budgets.createBudget(uid, draft('first'));
  const beforeRetry = structuredClone(data);
  await expect(budgets.createBudget(uid, draft('first'))).resolves.toMatchObject({
    record: { id: 'first', number: 1 },
  });
  expect(data).toEqual(beforeRetry);

  await budgets.deleteBudgetDoc(uid, 'first');
  await expect(budgets.createBudget(uid, draft('second'))).resolves.toMatchObject({
    record: { id: 'second', number: 2 },
  });
  expect(data.get(leadPath)).toMatchObject({ budgetId: 'second' });
  expect(data.get(userPath)).toMatchObject({
    totalBudgetsCreated: 2,
    lastCreatedBudgetId: 'second',
  });
});

it.each([{}, '', 'a/b', '..'])(
  'no da por ausente un destino anterior no verificable: %j',
  async (budgetId) => {
    const { budgets, data } = fixture();
    data.set(leadPath, { budgetId });
    await expect(budgets.createBudget(uid, draft('second'))).rejects.toThrow(/ya está vinculada/);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(0);
    expect(data.has(budgetPath('second'))).toBe(false);
  },
);

it('al reintentar una transacción concurrente no sustituye al ganador ni consume otra plaza', async () => {
  const { budgets, data, sdk, database } = fixture();
  const runTransaction: FirestoreSdk['runTransaction'] = async (db, write) => {
    // Model the SDK discarding one optimistic attempt when its lead read conflicts.
    await write({ get: (ref) => sdk.getDoc(ref), set: vi.fn(), update: vi.fn(), delete: vi.fn() });
    await budgets.createBudget(uid, draft('winner'));
    return sdk.runTransaction(db, write);
  };
  const contender = createBudgetRepository({
    sdk: { ...sdk, runTransaction },
    database,
    currentUid: () => uid,
    isShareSessionCurrent: () => false,
    readAuthRevision: () => 0,
  });
  await expect(contender.createBudget(uid, draft('contender'))).rejects.toThrow(
    /ya está vinculada/,
  );
  expect(data.get(leadPath)).toMatchObject({ budgetId: 'winner' });
  expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  expect([...data.keys()].filter((path) => path.startsWith(budgetPath('contender')))).toEqual([]);
});
