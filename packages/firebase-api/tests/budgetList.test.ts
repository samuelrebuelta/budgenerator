import { describe, expect, it, vi } from 'vitest';
import { documentTotals } from '@bg/domain/construction-document';
import { createBudgetRepository } from '../src/budget';
import { fetchLegacyBudget } from '../src/legacyBudget';
import { budgetRecord, user } from '../../domain/tests/fixtures';
import { legacyBudget } from './legacyBudgetFixture';
import { memoryFirestore } from './memoryFirestore';

const root = 'users/alice/budgets/current';
const chunk = `${root}/content/0`;
const readOnlyShareSession = {
  currentUid: () => 'alice',
  isShareSessionCurrent: () => false,
  readAuthRevision: () => 0,
};

async function setup() {
  const store = memoryFirestore();
  store.data.set('users/alice', user('alice'));
  const budgets = createBudgetRepository({ ...store, currentUid: () => 'alice' });
  await budgets.createBudget('alice', budgetRecord('current'));
  return { ...store, budgets };
}

describe('lista de presupuestos canónicos', () => {
  it('no bloquea a los consumidores de la API anterior por documentos pre-BC3', async () => {
    const { budgets, data } = await setup();
    data.set('users/alice/budgets/old', legacyBudget('old'));
    await expect(budgets.fetchBudgets('alice')).resolves.toMatchObject([{ id: 'current' }]);
  });

  it('cuenta los anteriores sin reconsultarlos, leer fragmentos ni escribir', async () => {
    const { budgets, data, sdk } = await setup();
    data.set('users/alice/budgets/old', legacyBudget('old'));
    data.set('users/alice/budgets/older', legacyBudget('older', 'sections'));
    const before = structuredClone(data);
    const getDoc = vi.spyOn(sdk, 'getDoc');
    // Install spies before constructing the repository (it captures some SDK operations).
    const writes = (
      ['setDoc', 'updateDoc', 'deleteDoc', 'runTransaction', 'writeBatch'] as const
    ).map((operation) => vi.spyOn(sdk, operation));
    const repo = createBudgetRepository({ sdk, database: {}, ...readOnlyShareSession });
    expect(await repo.fetchBudgetList('alice')).toMatchObject({
      records: [{ id: 'current' }],
      legacyCount: 2,
    });
    expect(getDoc.mock.calls.map(([ref]) => ref.path)).toEqual([chunk]);
    expect(data).toEqual(before);
    for (const write of writes) expect(write).not.toHaveBeenCalled();

    await expect(budgets.fetchBudget('alice', 'old')).resolves.toBeNull();
  });

  it.each(['document', 'updatedAt', 'number', 'root', 'content', 'settings'])(
    'el marcador %s nulo prevalece en el repo y lector histórico antes de pedir fragmentos',
    async (key) => {
      const store = memoryFirestore();
      store.data.set('users/alice/budgets/mixed', { ...legacyBudget('mixed'), [key]: null });
      const getDoc = vi.fn(store.sdk.getDoc);
      const budgets = createBudgetRepository({
        ...store,
        sdk: { ...store.sdk, getDoc },
        ...readOnlyShareSession,
      });

      await expect(fetchLegacyBudget(store, 'alice', 'mixed')).resolves.toEqual({
        id: 'mixed',
        status: 'canonical',
      });
      await expect(budgets.fetchBudgetList('alice')).rejects.toMatchObject({
        stage: 'root.shape',
        code: 'invalid',
      });
      expect(getDoc).not.toHaveBeenCalled();
      await expect(budgets.fetchBudget('alice', 'mixed')).rejects.toMatchObject({
        stage: 'root.shape',
        code: 'invalid',
      });
      expect(getDoc.mock.calls.map(([ref]) => ref.path)).toEqual(['users/alice/budgets/mixed']);
    },
  );

  it.each([
    ['list', 'permission-denied'],
    ['list', 'unavailable'],
    ['chunk', 'permission-denied'],
    ['chunk', 'unavailable'],
    ['chunk', 'unauthenticated'],
    ['list', 'unknown'],
    ['chunk', undefined],
  ] as const)('no oculta fallos de lectura de %s (%s)', async (stage, code) => {
    const { data, sdk, database } = await setup();
    data.set('users/alice/budgets/old', legacyBudget('old'));
    const error = code
      ? { code: `firestore/${code}`, message: 'datos privados' }
      : new Error('datos privados');
    if (stage === 'list') vi.spyOn(sdk, 'getDocs').mockRejectedValueOnce(error);
    else vi.spyOn(sdk, 'getDoc').mockRejectedValueOnce(error);
    const budgets = createBudgetRepository({ sdk, database, ...readOnlyShareSession });
    await expect(budgets.fetchBudgets('alice')).rejects.toMatchObject({
      stage,
      code: code === 'unknown' ? 'sdk-unknown' : (code ?? 'no-code'),
    });
  });

  it.each([
    ['root.shape', root, { chunkCount: 0 }],
    ['root.shape', root, { chunkCount: 9 }],
    ['root.shape', root, { chunkCount: undefined, ...legacyBudget('current') }],
    ['root.shape', root, { date: '2026-02-30' }],
    ['root.shape', root, { updatedAt: 'no-fecha' }],
    // Gate 1 first rejects a wrong type or a value outside the root's storage bounds.
    ['root.shape', root, { createdAt: 123 }],
    ['root.shape', root, { createdAt: '2026-11-07T10:00:00.000Z'.padEnd(41, ' ') }],
    // This is a bounded string on a canonical root, but cannot be used for sorting.
    ['sort', root, { createdAt: '2026-02-30T00:00:00Z' }],
    ['chunk', chunk, { data: 123 }],
    ['chunk', chunk, { index: 1 }],
    ['content', chunk, { data: '{' }],
    ['content', chunk, { data: '{"schemaVersion":1,"kind":"budget"}' }],
    ['content', chunk, { data: '{"schemaVersion":1,"kind":"budget","concepts":{},"tree":[]}' }],
  ] as const)('rechaza un canónico malformado con diagnóstico %s', async (stage, path, patch) => {
    const { budgets, data } = await setup();
    data.set(
      path,
      Object.fromEntries(
        Object.entries({ ...data.get(path), ...patch }).filter(([, value]) => value !== undefined),
      ),
    );
    await expect(budgets.fetchBudgets('alice')).rejects.toMatchObject({ stage, code: 'invalid' });
  });

  it('no devuelve una lista parcial cuando uno de los canónicos está dañado', async () => {
    const { budgets, data } = await setup();
    await budgets.createBudget('alice', budgetRecord('second'));
    data.set('users/alice/budgets/old', legacyBudget('old'));
    data.set(chunk, { ...data.get(chunk), data: '{' });

    await expect(budgets.fetchBudgetList('alice')).rejects.toMatchObject({
      stage: 'content',
      code: 'invalid',
    });
  });

  it.each([
    { lines: [{ type: '', comment: '', units: 'no numérico' }] },
    { lines: 'corruptas' },
    { total: '2.5', lines: [{ type: '', comment: '', units: 'no numérico' }] },
  ])('rechaza una medición canónica que no puede dar un total (%j)', async (measurement) => {
    const { budgets, data } = await setup();
    const content = JSON.parse(data.get(chunk)!.data);
    content.tree[0].children[0].measurement = measurement;
    data.set(chunk, { ...data.get(chunk), data: JSON.stringify(content) });
    await expect(budgets.fetchBudgetList('alice')).rejects.toMatchObject({
      stage: 'content',
      code: 'invalid',
    });
  });

  it('conserva el total declarado BC3 aunque una línea de expresión no sea evaluable', async () => {
    const { budgets, data } = await setup();
    const content = JSON.parse(data.get(chunk)!.data);
    const item = content.tree[0].children[0];
    item.measurement = { total: '2.5', lines: [{ type: '3', comment: 'expresión no soportada' }] };
    data.set(chunk, { ...data.get(chunk), data: JSON.stringify(content) });
    const current = await budgets.fetchBudget('alice', 'current');
    expect(current).not.toBeNull();
    expect(documentTotals(current!.document)).toMatchObject({ valid: true, total: 29.57 });
  });

  it('vuelve a leer la raíz y los fragmentos cuando una escritura gana la carrera', async () => {
    const { data, sdk, database } = await setup();
    const getDoc = sdk.getDoc;
    const get = vi.spyOn(sdk, 'getDoc').mockImplementationOnce(async (ref) => {
      data.set(root, { ...data.get(root), revision: 2, contentRevision: 2 });
      data.set(chunk, { ...data.get(chunk), revision: 2 });
      return getDoc(ref);
    });
    const budgets = createBudgetRepository({ sdk, database, ...readOnlyShareSession });
    await expect(budgets.fetchBudgets('alice')).resolves.toMatchObject([{ revision: 2 }]);
    expect(get.mock.calls.map(([ref]) => ref.path)).toEqual([chunk, root, chunk]);
  });
});
