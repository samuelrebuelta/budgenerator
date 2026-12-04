import { expect, it, vi } from 'vitest';
import { budgetRecord, user } from '../../domain/tests/fixtures';
import { createBudgetRepository } from '../src/budget';
import { createProjectRepository } from '../src/project';
import type { FirestoreSdk } from '../src/firestorePort';
import { memoryFirestore } from './memoryFirestore';

const date = '2026-11-14T09:00:00.000Z';
const manualDate = '2026-11-13';

async function setup() {
  const memory = memoryFirestore();
  memory.data.set('users/ana', user('ana'));
  const get = vi.fn<(path: string) => void>();
  const write = vi.fn<(path: string) => void>();
  const beforeTransaction = vi.fn<() => void | Promise<void>>();
  const getDocsFromServer = vi.fn(memory.sdk.getDocsFromServer);
  const runTransaction: FirestoreSdk['runTransaction'] = async (db, update) => {
    await beforeTransaction();
    return memory.sdk.runTransaction(db, (tx) =>
      update({
        ...tx,
        get: (ref) => {
          get(ref.path);
          return tx.get(ref);
        },
        set: (ref, value) => {
          write(ref.path);
          return tx.set(ref, value);
        },
        update: (ref, value) => {
          write(ref.path);
          return tx.update(ref, value);
        },
      }),
    );
  };
  const api = createProjectRepository({
    ...memory,
    sdk: { ...memory.sdk, runTransaction, getDocsFromServer },
  });
  const budget = createBudgetRepository({ ...memory, currentUid: () => 'ana' });
  const record = budgetRecord('b1');
  await budget.createBudget('ana', record);
  memory.data.get('users/ana/budgets/b1')!.acceptedAt = date;
  await api.convertBudgetToProject('ana', 'b1');
  const base = (await api.fetchProject('ana', 'b1'))!;
  get.mockClear();
  write.mockClear();
  return { api, base, get, write, beforeTransaction, getDocsFromServer };
}

it('fija el estado una sola vez, conserva una fecha remota y no cambia otras partidas', async () => {
  const { api, base, write } = await setup();
  const item = base.workItems[0]!;
  const task = item.tasks[0]!;
  const supplement = await api.addSupplement('ana', 'b1', 's1', {
    description: 'Trabajo extra',
    quantity: 1,
    unit: 'm2',
    unitPrice: 40,
  });
  await api.setTaskCompletion('ana', 'b1', supplement.workItem.id, 'concept_s1', {
    completed: true,
    completionDate: date,
  });
  const set = (completed: boolean) =>
    api.setTaskCompletion('ana', 'b1', item.id, task.id, {
      completed,
      completionDate: completed ? date : null,
    });
  const marked = await set(true);
  expect(marked.project.completedConcepts).toBe(2);
  expect(marked.workItem.tasks[0]?.completedAt).toBe(date);
  expect(marked.completed).toEqual({ [task.id]: date, concept_s1: date });
  await api.setTaskCompletionDate('ana', 'b1', item.id, task.id, manualDate);
  write.mockClear();
  const noOp = await set(true);
  expect(noOp.workItem.tasks[0]?.completedAt).toBe(manualDate);
  expect(noOp.completed).toEqual({ [task.id]: manualDate, concept_s1: date });
  expect(write).not.toHaveBeenCalled();
  expect((await set(false)).project).toMatchObject({
    completedConcepts: 1,
    completedAmount: 40,
    status: 'in_progress',
  });
  write.mockClear();
  expect((await set(false)).workItem.tasks[0]?.completedAt).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
  expect((await api.fetchProject('ana', 'b1'))?.workItems.at(-1)?.tasks[0]?.completedAt).toBe(date);
});

it('verifica el 100 % por completitud aunque el importe de la ampliación se redondee a cero por partida', async () => {
  const { api, base, write } = await setup();
  const extra = await api.addSupplement('ana', 'b1', 'round', {
    description: 'Trabajo extra',
    quantity: 1000,
    unit: 'ud',
    unitPrice: 0.004,
  });
  const item = base.workItems[0]!;
  const desired = { completed: true, completionDate: date };
  await api.setTaskCompletion('ana', 'b1', item.id, item.tasks[0]!.id, desired);
  const complete = await api.setTaskCompletion(
    'ana',
    'b1',
    extra.workItem.id,
    'concept_round',
    desired,
  );
  const expected = {
    status: 'completed',
    percent: 100,
    totalAmount: 30.88,
    completedAmount: 26.88,
  };
  expect(complete.project).toMatchObject(expected);
  write.mockClear();
  expect(await api.fetchProjectForTaskConfirmation('ana', 'b1')).toMatchObject(expected);
  expect(
    (await api.setTaskCompletion('ana', 'b1', item.id, item.tasks[0]!.id, desired)).project,
  ).toMatchObject(expected);
  expect(write).not.toHaveBeenCalled();
  await api.addSupplement('ana', 'b1', 'pending', {
    description: 'Anular al terminar',
    quantity: 1,
    unit: 'ud',
    unitPrice: 10,
  });
  expect((await api.voidSupplement('ana', 'b1', 'pending', 'No procede')).project).toMatchObject(
    expected,
  );
});

it('al completar A usa la fecha de B y excluye una ampliación anulada más reciente', async () => {
  const { api, base, write } = await setup();
  const add = (id: string) =>
    api.addSupplement('ana', 'b1', id, {
      description: id,
      quantity: 1,
      unit: 'ud',
      unitPrice: 40,
    });
  const b = await add('chapter-b');
  const voided = await add('voided');
  const mark = (item: typeof b.workItem, completionDate: string) =>
    api.setTaskCompletion('ana', 'b1', item.id, item.tasks[0]!.id, {
      completed: true,
      completionDate,
    });
  await mark(b.workItem, '2026-11-16');
  await mark(voided.workItem, '2026-11-18');
  await api.voidSupplement('ana', 'b1', 'voided', 'No procede');

  expect((await mark(base.workItems[0]!, date)).project.completedAt).toBe('2026-11-16');
  expect((await api.fetchProjectForTaskConfirmation('ana', 'b1')).completedAt).toBe('2026-11-16');
  write.mockClear();
  expect((await mark(base.workItems[0]!, '2026-11-19')).project.completedAt).toBe('2026-11-16');
  expect(write).not.toHaveBeenCalled();
});

it('verifica la anulación en servidor y rechaza sin escribir', async () => {
  const { api, get, write, getDocsFromServer } = await setup();
  await api.addSupplement('ana', 'b1', 's1', {
    description: 'Trabajo extra',
    quantity: 1,
    unit: 'm2',
    unitPrice: 40,
  });
  await api.voidSupplement('ana', 'b1', 's1', 'No procede');
  get.mockClear();
  write.mockClear();
  await expect(
    api.setTaskCompletion('ana', 'b1', 'supplement_s1', 'concept_s1', {
      completed: true,
      completionDate: date,
    }),
  ).rejects.toMatchObject({ code: 'voided' });
  expect(getDocsFromServer).toHaveBeenCalledWith(
    expect.objectContaining({ path: 'users/ana/projects/b1/supplementVoids' }),
  );
  expect(get).toHaveBeenCalledWith('users/ana/projects/b1');
  expect(write).not.toHaveBeenCalled();
});

it('no mezcla la relectura si hubo un alta y una anulación con los mismos contadores', async () => {
  const { api, base, beforeTransaction } = await setup();
  const extra = { description: 'Trabajo extra', quantity: 1, unit: 'm2', unitPrice: 40 };
  await api.addSupplement('ana', 'b1', 'old', extra);
  beforeTransaction.mockImplementationOnce(async () => {
    await api.addSupplement('ana', 'b1', 'new', extra);
    await api.voidSupplement('ana', 'b1', 'old', 'Sustituida');
  });
  await expect(api.fetchProjectForTaskConfirmation('ana', 'b1')).rejects.toMatchObject({
    code: 'structure-unverified',
  });
  const fresh = await api.fetchProjectForTaskConfirmation('ana', 'b1');
  expect(fresh).toMatchObject({
    totalConcepts: base.totalConcepts + 1,
    workItemCount: base.workItemCount + 1,
    lastSupplementId: 'old',
    lastSupplementAction: 'voided',
  });
  expect(fresh.workItems.find((item) => item.id === 'supplement_old')?.voidedAt).toBeDefined();
  expect(fresh.workItems.find((item) => item.id === 'supplement_new')?.voidedAt).toBeUndefined();
});

it('rechaza proyecto, capítulo o partida inexistente con código de dominio', async () => {
  const { api, base, write } = await setup();
  for (const [projectId, itemId] of [
    ['missing', base.workItems[0]!.id],
    ['b1', 'missing'],
    ['b1', base.workItems[0]!.id],
  ] as const) {
    await expect(
      api.setTaskCompletion('ana', projectId, itemId, 'missing', {
        completed: false,
        completionDate: null,
      }),
    ).rejects.toMatchObject({ code: 'not-found' });
  }
  expect(write).not.toHaveBeenCalled();
});
