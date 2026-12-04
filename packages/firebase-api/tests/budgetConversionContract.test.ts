import { describe, expect, it, vi } from 'vitest';
import { buildSharedBudget } from '@bg/domain/budget/publicBudget';
import { budgetView } from '@bg/domain/budget/record';
import { setIdGenerator } from '@bg/domain/lib/utils';
import { contentOf, encodeContent } from '@bg/domain/construction-document';
import { createBudgetAcceptanceRepository, createBudgetRepository } from '../src/budget';
import { fetchLegacyBudget } from '../src/legacyBudget';
import { budgetRecord, sampleDocument, storedRoot, user } from '../../domain/tests/fixtures';
import legacy from '../../domain/tests/fixtures/legacyBudget.json';
import { memoryFirestore } from './memoryFirestore';

const path = 'users/alice/budgets';
const absent = { version: 1, ivaOrigin: 'absent' };
const explicitZero = { version: 1, ivaOrigin: 'explicit', originalIvaRate: 0 };

function setup() {
  const store = memoryFirestore();
  const sdk = { ...store.sdk, getDoc: vi.fn(store.sdk.getDoc) };
  const budgets = createBudgetRepository({ ...store, sdk, currentUid: () => 'alice' });
  const document = sampleDocument('budget');
  function seed(id: string, extra: Record<string, unknown> = {}) {
    store.data.set(`${path}/${id}`, storedRoot(id, document, { number: 1, ...extra }));
    encodeContent(contentOf(document)).forEach((data, index) => {
      store.data.set(`${path}/${id}/content/${index}`, { index, revision: 1, data });
    });
  }
  return { ...store, sdk, budgets, seed };
}

describe('contrato de ordinal reservado BG-020', () => {
  it('lee dos ceros privados distintos y conserva textos e IVA sin filtrar la marca', async () => {
    const { budgets, seed, data } = setup();
    seed('ordinary');
    seed('old-a', { number: 0, legacyConversion: absent, budgetNumber: '', ivaRate: 0.1 });
    seed('old-b', { number: 0, legacyConversion: explicitZero, budgetNumber: '0007', ivaRate: 0 });
    seed('old-c', {
      number: 0,
      legacyConversion: { ...explicitZero, originalIvaRate: 0.1 },
      budgetNumber: '0',
    });
    seed('old-d', { number: 0, legacyConversion: absent, budgetNumber: 'P-0042' });
    const entries = await budgets.fetchBudgets('alice');
    expect(entries.map((r) => [r.id, r.number, budgetView(r).info.budgetNumber])).toEqual([
      ['old-a', 0, ''],
      ['old-b', 0, '0007'],
      ['old-c', 0, '0'],
      ['old-d', 0, 'P-0042'],
      ['ordinary', 1, sampleDocument().business.budgetNumber],
    ]);
    const record = (await budgets.fetchBudget('alice', 'old-b'))!;
    expect(record.legacyConversion).toEqual(explicitZero);
    expect(entries[0]?.legacyConversion).toEqual(absent);
    expect(record.document.business.ivaRate).toBe(0);
    expect(record.document).not.toHaveProperty('legacyConversion');
    expect(record.document.business).not.toHaveProperty('legacyConversion');
    expect(budgetView(record)).not.toHaveProperty('legacyConversion');
    const snapshot = buildSharedBudget(
      record,
      { name: '', cif: '', address: '', phone: '', email: '' },
      'alice',
      0,
    );
    expect(JSON.stringify(snapshot)).not.toContain('legacyConversion');
    expect(JSON.stringify(snapshot)).not.toContain('originalIvaRate');
    expect(data.get(`${path}/old-b/content/0`)?.data).not.toContain('legacyConversion');
    expect(snapshot.budget.budgetNumber).toBe('0007');
  });

  it.each([
    { number: 0 },
    { number: 0, legacyConversion: null },
    { legacyConversion: absent },
    { number: 0, legacyConversion: { ...absent, version: 2 } },
    { number: 0, legacyConversion: { ...absent, originalIvaRate: 0.1 } },
    { number: 0, legacyConversion: { version: 1, ivaOrigin: 'explicit' } },
    { number: 0, legacyConversion: { ...explicitZero, originalIvaRate: 1.01 } },
    { number: 0, legacyConversion: absent, acceptedAt: '2026-10-14' },
    { number: 0, legacyConversion: absent, projectId: 'private' },
    { number: 0, legacyConversion: absent, sourceLeadId: 'private' },
    { number: 0, legacyConversion: absent, ivaRate: '0' },
    { number: 0, legacyConversion: absent, budgetNumber: undefined },
    { number: 0, legacyConversion: absent, revision: 0 },
    { number: 0, legacyConversion: absent, revision: 2, contentRevision: 1 },
    { id: 'mismatched' },
    { ...legacy, id: 'broken' },
    { chunkCount: 9 },
  ])('rechaza una raíz incoherente antes de pedir fragmentos (%#)', async (patch) => {
    const { budgets, sdk, seed } = setup();
    seed('broken', patch);
    await expect(budgets.fetchBudget('alice', 'broken')).rejects.toMatchObject({
      name: 'BudgetReadError',
      stage: 'root.shape',
      code: 'invalid',
    });
    await expect(budgets.fetchBudgets('alice')).rejects.toMatchObject({
      name: 'BudgetReadError',
      stage: 'root.shape',
      code: 'invalid',
    });
    expect(sdk.getDoc.mock.calls.map(([ref]) => ref.path)).toEqual([`${path}/broken`]);
  });

  it('no envía al lector legado una raíz con marca aunque falten marcadores ordinarios', async () => {
    const store = memoryFirestore();
    store.data.set(`${path}/mixed`, { ...legacy, legacyConversion: absent });
    await expect(fetchLegacyBudget(store, 'alice', 'mixed')).resolves.toStrictEqual({
      status: 'canonical',
      id: 'mixed',
    });
  });

  it('guarda el IVA vigente sin tocar el original, la marca, el ordinal ni createdAt', async () => {
    const { budgets, seed, data } = setup();
    seed('old', { number: 0, legacyConversion: explicitZero, budgetNumber: '0007', ivaRate: 0 });
    const record = (await budgets.fetchBudget('alice', 'old'))!;
    expect(
      await budgets.saveBudget(
        'alice',
        {
          ...record,
          document: {
            ...record.document,
            business: { ...record.document.business, ivaRate: 0.21 },
          },
        },
        1,
      ),
    ).toBe(2);
    expect(data.get(`${path}/old`)).toMatchObject({
      number: 0,
      legacyConversion: explicitZero,
      budgetNumber: '0007',
      createdAt: record.createdAt,
      ivaRate: 0.21,
    });
    expect((await budgets.fetchBudget('alice', 'old'))?.legacyConversion).toEqual(explicitZero);
  });

  it('no usa el alta para reinterpretar un cero persistido ni bloquea el cero de borrador local', async () => {
    const { budgets, seed, data } = setup();
    data.set('users/alice', user('alice'));
    seed('old', { number: 0, legacyConversion: absent });
    const draft = budgetRecord('old', { revision: 0, number: 0 });
    await expect(budgets.createBudget('alice', draft)).rejects.toThrow();
    expect(data.get('users/alice')?.totalBudgetsCreated).toBe(0);
    const { record } = await budgets.createBudget('alice', { ...draft, id: 'new-draft' });
    expect(record).toMatchObject({ revision: 1, number: 1 });
    expect(record).not.toHaveProperty('legacyConversion');
  });

  it('la API existente no acepta ni retira la aceptación de una raíz acreditada', async () => {
    const { seed, sdk, database, data } = setup();
    seed('old', { number: 0, legacyConversion: absent });
    const acceptance = createBudgetAcceptanceRepository({ sdk, database });
    await expect(acceptance.acceptBudget('alice', 'old', '2026-11-07', 1)).rejects.toThrow();
    await expect(acceptance.withdrawBudgetAcceptance('alice', 'old')).rejects.toThrow();
    expect(data.get(`${path}/old`)?.revision).toBe(1);
  });

  it('no publica un cero acreditado ni genera token aun con un ámbito de sesión válido', async () => {
    const { budgets, seed, data } = setup();
    seed('old', { number: 0, legacyConversion: explicitZero });
    const record = (await budgets.fetchBudget('alice', 'old'))!;
    const scope = budgets.beginBudgetShare({
      uid: 'alice',
      sessionRevision: 0,
      documentId: record.id,
      documentRevision: record.revision,
    });
    const token = vi.fn(() => 'token-sintetico');
    setIdGenerator(token);
    try {
      await expect(
        budgets.shareBudget(
          { scope, document: record.document, currentRecord: () => record },
          { name: '', cif: '', address: '', phone: '', email: '' },
        ),
      ).rejects.toThrow(/BC3 ordinario/);
      expect(token).not.toHaveBeenCalled();
      expect([...data.keys()].some((key) => key.startsWith('sharedBudgets/'))).toBe(false);
    } finally {
      setIdGenerator(undefined);
    }
  });
});
