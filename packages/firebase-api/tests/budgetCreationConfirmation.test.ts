import { describe, expect, it, vi } from 'vitest';
import { CONTENT_CHUNK_BYTES } from '@bg/domain/construction-document';
import { createBudgetRepository, trackAuthRevision } from '../src/budget';
import { budgetRecord, sampleDocument, user } from '../../domain/tests/fixtures';
import { memoryFirestore } from './memoryFirestore';
import { legacyBudget } from './legacyBudgetFixture';

const uid = 'alice';
const account = `users/${uid}`;
const root = `${account}/budgets/attempt`;
const chunk = `${root}/content/0`;
const lead = `${account}/leads/l1`;
const current = () => {};

async function setup({ budgetNumber = '', linked = false, before = 1, multi = false } = {}) {
  const store = memoryFirestore();
  const { sdk, data } = store;
  let actor = uid;
  let observe: (next: string) => void = () => {};
  const readAuthRevision = trackAuthRevision(actor, (listener) => (observe = listener));
  const setActor = (next: string) => {
    actor = next;
    observe(next);
  };
  data.set(account, { ...user(uid), totalBudgetsCreated: before });
  data.set(lead, {});
  const attempt = {
    uid,
    draftKey: linked ? 'budget:lead:l1' : 'budget',
    attemptId: 'attempt',
    totalBudgetsCreatedBefore: before,
    ...(linked ? { sourceLeadId: 'l1' } : {}),
  };
  const sent = budgetRecord(attempt.attemptId, {
    revision: 0,
    number: 0,
    createdAt: '',
    updatedAt: '',
    ...(linked ? { sourceLeadId: 'l1' } : {}),
    document: sampleDocument('budget', { budgetNumber, name: 'N'.repeat(220) }),
  });
  if (multi)
    sent.document.concepts[sent.document.rootConceptId]!.text = 'x'.repeat(CONTENT_CHUNK_BYTES);
  const server = sdk.getDocFromServer;
  const read = vi.fn(async (ref: Parameters<typeof server>[0]) => ({
    ...(await server(ref)),
    metadata: { fromCache: false, hasPendingWrites: false },
  }));
  const writes = (
    ['setDoc', 'updateDoc', 'deleteDoc', 'runTransaction', 'writeBatch'] as const
  ).map((key) => vi.spyOn(sdk, key));
  const local = vi.spyOn(sdk, 'getDoc');
  const repo = createBudgetRepository({
    ...store,
    sdk: { ...sdk, getDocFromServer: read },
    currentUid: () => actor,
    readAuthRevision,
    isShareSessionCurrent: () => false,
  });
  const committed = await repo.createBudget(uid, sent);
  writes.forEach((spy) => spy.mockClear());
  const expectReadOnly = () => {
    expect(local).not.toHaveBeenCalled();
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  };
  return { repo, read, data, sent, attempt, committed, setActor, expectReadOnly };
}

describe('confirmación de alta BC3 contra servidor', () => {
  it.each(['', '  OF-2  '])(
    'confirma solo el alta exacta con número original %j',
    async (budgetNumber) => {
      const { repo, read, data, sent, attempt, committed, expectReadOnly } = await setup({
        budgetNumber,
        linked: true,
      });
      const before = structuredClone(data);
      const result = await repo.confirmBudgetCreation(attempt, sent, current);
      expect(result).toEqual({ kind: 'confirmed', record: committed.record });
      expect(committed.record.document.business.budgetNumber).toBe(budgetNumber.trim() || '2');
      expect(committed.record.document.business.name).toHaveLength(200);
      expect(read.mock.calls.map(([ref]) => ref.path)).toEqual([root, chunk, account, root]);
      expect(data).toEqual(before);
      expectReadOnly();
    },
  );

  it('solo devuelve ausente para una raíz realmente ausente en servidor', async () => {
    const { repo, data, read, sent, attempt, expectReadOnly } = await setup();
    data.delete(root);
    await expect(repo.confirmBudgetCreation(attempt, sent, current)).resolves.toEqual({
      kind: 'absent',
    });
    expect(read.mock.calls.map(([ref]) => ref.path)).toEqual([root]);
    expectReadOnly();
  });

  it('no acredita una revisión con el segundo fragmento ausente', async () => {
    const { repo, read, data, sent, attempt, expectReadOnly } = await setup({ multi: true });
    const second = `${root}/content/1`;
    expect(data.delete(second)).toBe(true);
    await expect(repo.confirmBudgetCreation(attempt, sent, current)).resolves.toEqual({
      kind: 'indeterminate',
      issue: { stage: 'chunk', code: 'inconsistent' },
    });
    expect(read.mock.calls.map(([ref]) => ref.path)).toEqual([root, chunk, second]);
    expectReadOnly();
  });

  it.each(['permission-denied', 'unavailable', 'not-found', 'código privado'])(
    'no confunde %s con ausencia ni filtra el error',
    async (code) => {
      const { repo, read, sent, attempt, expectReadOnly } = await setup();
      read.mockRejectedValueOnce({ code: `firestore/${code}`, message: 'datos privados' });
      await expect(repo.confirmBudgetCreation(attempt, sent, current)).resolves.toEqual({
        kind: 'indeterminate',
        issue: { stage: 'root', code: code === 'código privado' ? 'sdk-unknown' : code },
      });
      expectReadOnly();
    },
  );

  it.each([
    'root',
    'legacy',
    'revision',
    'chunk',
    'private',
    'number',
    'lead',
    'account',
    'metadata',
    'changed',
  ] as const)('no acredita un alta si no puede verificar %s', async (fault) => {
    const { repo, data, read, sent, attempt, expectReadOnly } = await setup({ linked: true });
    if (fault === 'root') data.get(root)!.clientName = null;
    if (fault === 'legacy') data.set(root, legacyBudget(attempt.attemptId));
    if (fault === 'revision') data.get(root)!.revision = 2;
    if (fault === 'chunk') data.get(chunk)!.revision = 2;
    if (fault === 'number') data.get(root)!.budgetNumber = '333';
    if (fault === 'lead') data.get(root)!.sourceLeadId = 'l2';
    if (fault === 'account') data.get(account)!.uid = 'bob';
    if (fault === 'private') {
      const content = JSON.parse(data.get(chunk)!.data);
      const item = Object.values(sent.document.concepts).find((concept) => concept.cost)!;
      content.concepts[item.id].cost = '9.99';
      data.get(chunk)!.data = JSON.stringify(content);
    }
    const fetch = read.getMockImplementation()!;
    if (fault === 'metadata') {
      read.mockImplementationOnce(async (ref) => ({
        ...(await fetch(ref)),
        metadata: { fromCache: false, hasPendingWrites: true },
      }));
    }
    if (fault === 'changed') {
      read.mockImplementation(async (ref) => {
        const snap = await fetch(ref);
        if (ref.path === account) data.delete(root);
        return snap;
      });
    }
    await expect(repo.confirmBudgetCreation(attempt, sent, current)).resolves.toMatchObject({
      kind: 'indeterminate',
    });
    expectReadOnly();
  });

  it.each(['auth A→B→A', 'guarda del consumidor'] as const)(
    'descarta el resultado tardío tras cambiar %s',
    async (scope) => {
      const { repo, read, sent, attempt, setActor, expectReadOnly } = await setup();
      const fetch = read.getMockImplementation()!;
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let active = true;
      read.mockImplementation(async (ref) => {
        const snap = await fetch(ref);
        if (ref.path === chunk) {
          entered.resolve();
          await release.promise;
        }
        return snap;
      });
      const result = repo.confirmBudgetCreation(attempt, sent, () => {
        if (!active) throw new Error('datos privados');
      });
      await Promise.race([entered.promise, result]);
      if (scope === 'auth A→B→A') {
        setActor('bob');
        setActor(uid);
      } else active = false;
      release.resolve();
      await expect(result).resolves.toEqual({
        kind: 'indeterminate',
        issue: { stage: 'scope', code: 'stale' },
      });
      expect(read.mock.calls.map(([ref]) => ref.path)).toEqual([root, chunk]);
      expectReadOnly();
    },
  );

  it('lee el contador del servidor para preparar y rechaza el testigo inválido', async () => {
    const { repo, read, data, expectReadOnly } = await setup();
    data.get(account)!.totalBudgetsCreated = 9;
    await expect(repo.readBudgetCreationServerCount(uid, current)).resolves.toBe(9);
    data.get(account)!.totalBudgetsCreated = '9';
    await expect(repo.readBudgetCreationServerCount(uid, current)).rejects.toMatchObject({
      stage: 'account',
      code: 'invalid',
    });
    expect(read.mock.calls.map(([ref]) => ref.path)).toEqual([account, account]);
    expectReadOnly();
  });

  it('rechaza el contador cacheado y la respuesta tardía tras A→B→A', async () => {
    const { repo, read, setActor, expectReadOnly } = await setup();
    const fetch = read.getMockImplementation()!;
    read.mockImplementationOnce(async (ref) => ({
      ...(await fetch(ref)),
      metadata: { fromCache: true, hasPendingWrites: false },
    }));
    await expect(repo.readBudgetCreationServerCount(uid, current)).rejects.toMatchObject({
      stage: 'account',
      code: 'unavailable',
    });
    read.mockImplementationOnce(async (ref) => {
      const snap = await fetch(ref);
      setActor('bob');
      setActor(uid);
      return snap;
    });
    await expect(repo.readBudgetCreationServerCount(uid, current)).rejects.toMatchObject({
      stage: 'scope',
      code: 'stale',
    });
    expectReadOnly();
  });
});
