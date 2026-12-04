import { networkStore, reportNetworkUnavailable } from '@bg/app-core/network';
import { guardNetworkMutation } from '@bg/app-core/networkMutation';
import { toastStore } from '@bg/app-core/toast';
import type { FirestoreSdk } from '@bg/firebase-api/firestorePort';
import { createProjectRepository } from '@bg/firebase-api/project';
import {
  createOfflineTaskController,
  OFFLINE_TASK_OPS_KEY,
  projectWithPendingTasks,
  type OfflineTaskOp,
} from '../src/features/projects/offlineTasks';
import { deleteUserStorage, userStorage } from '../src/platform/userStorage';
import { calculateProjectProgress } from '@bg/domain/project/progress';
import type { ProjectDetail, ProjectTask } from '@bg/domain/project/types';
import type { TaskCompletionReceipt } from '@bg/firebase-api/project';

const mutation = {} as TaskCompletionReceipt;
const target = { projectId: 'p', workItemId: 'w', taskId: 't' };
const key = 'p::w::t';
const mark = { completed: true, completionDate: '2026-11-14T09:00:00.000Z' };
const unmark = { completed: false, completionDate: null };
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function setup() {
  let online = false;
  let uid: string | null = 'alice';
  const send = jest.fn(async (): Promise<TaskCompletionReceipt> => mutation);
  const confirm = jest.fn<
    void | Promise<void>,
    Parameters<Parameters<typeof createOfflineTaskController>[0]['confirm']>
  >();
  const onRecovery = jest.fn();
  const invalidate = jest.fn();
  const create = () =>
    createOfflineTaskController({
      isDisconnected: () => !online,
      isOffline: () => !online,
      currentUid: () => uid,
      send,
      captureConfirmation: () => ({ uid, revision: 0, publication: 0 }),
      confirm,
      onRecovery,
      invalidate,
    });
  return {
    create,
    send,
    confirm,
    onRecovery,
    invalidate,
    online: () => {
      online = true;
    },
    disconnect: () => {
      online = false;
    },
    uid: (value: string) => {
      uid = value;
    },
  };
}

beforeEach(async () => {
  await deleteUserStorage('alice');
  await deleteUserStorage('bob');
});

it('el setter D4 llega a una transacción con servicio observado caído y la guarda BG-012 sigue inyectada', async () => {
  const unavailable = { code: 'firestore/unavailable' };
  const runTransaction = jest.fn().mockRejectedValue(unavailable);
  const projects = createProjectRepository({
    database: {},
    sdk: {
      collection: jest.fn(),
      doc: jest.fn(),
      getDocFromServer: jest.fn().mockResolvedValue({
        exists: () => true,
        data: () => ({ sourceBudgetId: 'b' }),
      }),
      getDocsFromServer: jest.fn().mockResolvedValue({ docs: [] }),
      runTransaction,
    } as unknown as FirestoreSdk,
    guardMutation: guardNetworkMutation,
  });
  const previous = networkStore.getState();
  const previousToast = toastStore.getState();
  jest.useFakeTimers();
  try {
    reportNetworkUnavailable({ code: 'unavailable' });
    expect(networkStore.getState()).toMatchObject({ online: false, browserOnline: true });
    await expect(projects.setTaskCompletion('ana', 'p', 'w', 't', mark)).rejects.toBe(unavailable);
    expect(runTransaction).toHaveBeenCalledTimes(1);

    networkStore.setState({ browserOnline: false });
    await expect(projects.completeWorkItem('ana', 'p', 'w')).rejects.toMatchObject({
      code: 'offline/no-connection',
    });
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
    networkStore.setState(previous);
    toastStore.setState(previousToast);
  }
});

it('compacta por partida, persiste en MMKV y envía en el orden de la última intención', async () => {
  const { create, send, online } = setup();
  const first = create();
  first.hydrate('alice');
  first.enqueue(target, mark);
  first.enqueue({ ...target, taskId: 't2' }, mark);
  first.enqueue(target, unmark);
  expect(first.store.getState().ops[key]).toMatchObject({ seq: 3, completed: false });
  expect(send).not.toHaveBeenCalled();
  first.stop();

  const second = create();
  second.hydrate('alice');
  expect(second.store.getState().ops[key]).toMatchObject({ seq: 3, completed: false });
  online();
  await second.kick();
  expect(send.mock.calls).toEqual([
    ['alice', 'p', 'w', 't2', mark],
    ['alice', 'p', 'w', 't', unmark],
  ]);
  expect(second.store.getState().ops).toEqual({});
  expect(JSON.parse(userStorage('alice').getString(OFFLINE_TASK_OPS_KEY)!)).toMatchObject({
    nextSeq: 4,
    ops: {},
  });
});

it('conserva un toque posterior a un envío en vuelo y lo envía a continuación', async () => {
  const { create, send, confirm, online } = setup();
  let resolve!: (result: TaskCompletionReceipt) => void;
  send.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const controller = create();
  controller.hydrate('alice');
  online();
  controller.enqueue(target, mark);
  await settle();
  controller.enqueue(target, unmark);
  expect(send).toHaveBeenCalledTimes(1);
  confirm.mockImplementationOnce(() => expect(controller.store.getState().ops[key]?.seq).toBe(2));
  resolve(mutation);
  await controller.kick();
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith('alice', 'p', 'w', 't', unmark);
});

it('mantiene los transitorios, retira solo los definitivos y conserva el aviso en disco', async () => {
  const { create, send, invalidate, online } = setup();
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  send.mockRejectedValueOnce({ code: 'firestore/unavailable' });
  online();
  await controller.kick();
  expect(controller.store.getState().ops[key]).toBeDefined();
  expect(controller.store.getState().notices).toEqual({});
  send.mockRejectedValueOnce({ code: 'not-found' });
  await controller.kick();
  expect(invalidate).toHaveBeenCalledWith('alice', 'p');
  expect(controller.store.getState().ops).toEqual({});
  controller.stop();
  controller.hydrate('alice');
  expect(controller.store.getState().notices.p).toMatch(/no se encuentra/i);
});

it('descarta el aviso de un proyecto y conserva el descarte al hidratar', async () => {
  const { create, send, online } = setup();
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  controller.enqueue({ ...target, projectId: 'other' }, mark);
  send
    .mockRejectedValueOnce({ code: 'voided' })
    .mockRejectedValueOnce({ code: 'permission-denied' });
  online();
  await controller.kick();
  expect(controller.store.getState().notices.p).toMatch(/anulada/i);

  controller.dismissNotice('p');

  expect(controller.store.getState().notices.p).toBeUndefined();
  controller.hydrate('alice');
  expect(controller.store.getState().notices).toEqual({ other: expect.stringMatching(/permiso/i) });
});

it('limpia solo el aviso del proyecto con una confirmación posterior y persiste el cambio', async () => {
  const { create, send, online } = setup();
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  controller.enqueue({ ...target, projectId: 'other' }, mark);
  send
    .mockRejectedValueOnce({ code: 'voided' })
    .mockRejectedValueOnce({ code: 'permission-denied' });
  online();
  await controller.kick();
  expect(controller.store.getState().notices.p).toMatch(/anulada/i);

  controller.enqueue({ ...target, taskId: 't2' }, mark);
  await controller.kick();

  expect(controller.store.getState().notices.p).toBeUndefined();
  controller.hydrate('alice');
  expect(controller.store.getState().notices).toEqual({ other: expect.stringMatching(/permiso/i) });
});

it('agota los 1200 ms con un envío lento y mantiene la cola pausada hasta reanudarla', async () => {
  jest.useFakeTimers();
  const { create, send, online } = setup();
  const controller = create();
  try {
    controller.hydrate('alice');
    controller.enqueue(target, mark);
    controller.enqueue({ ...target, taskId: 't2' }, mark);
    send.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(() => resolve(mutation), 1500)),
    );
    online();
    const paused = jest.fn();
    const result = controller.pauseForSignOut('alice').then(paused);

    await jest.advanceTimersByTimeAsync(1199);
    expect(paused).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(paused).toHaveBeenCalledWith(true);
    await result;
    expect(Object.keys(controller.store.getState().ops)).toEqual([key, 'p::w::t2']);

    await jest.advanceTimersByTimeAsync(300);
    await controller.kick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(Object.keys(controller.store.getState().ops)).toEqual(['p::w::t2']);

    controller.resume('alice');
    await controller.kick();
    expect(controller.store.getState().ops).toEqual({});
  } finally {
    controller.stop();
    jest.useRealTimers();
  }
});

it('el resultado tardío de A no confirma ni vuelve a escribir sus datos tras abrir B', async () => {
  const { create, send, confirm, onRecovery, online, uid } = setup();
  let resolve!: (result: TaskCompletionReceipt) => void;
  send.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  online();
  void controller.kick();
  await settle();
  controller.stop();
  await deleteUserStorage('alice');
  uid('bob');
  controller.hydrate('bob');
  resolve(mutation);
  await settle();
  expect(confirm).not.toHaveBeenCalled();
  expect(onRecovery).not.toHaveBeenCalled();
  expect(controller.store.getState().ops).toEqual({});
  expect(userStorage('alice').getString(OFFLINE_TASK_OPS_KEY)).toBeUndefined();
  expect(userStorage('bob').getString(OFFLINE_TASK_OPS_KEY)).toBeUndefined();
});

it('no modifica datos ni publica una intención si el almacenamiento falla o está corrupto', () => {
  const { create } = setup();
  const controller = create();
  controller.hydrate('alice');
  const storage = userStorage('alice');
  const set = jest.spyOn(storage, 'set').mockImplementationOnce(() => {
    throw new Error('disk');
  });
  expect(() => controller.enqueue(target, mark)).toThrow();
  expect(controller.store.getState().ops).toEqual({});
  set.mockRestore();
  controller.stop();
  storage.set(OFFLINE_TASK_OPS_KEY, '{ corrupto');
  controller.hydrate('alice');
  expect(controller.store.getState().error).toMatch(/cambios guardados/i);
  expect(() => controller.enqueue(target, mark)).toThrow();
  expect(storage.getString(OFFLINE_TASK_OPS_KEY)).toBe('{ corrupto');
});

it('no retira la intención si no se ha podido guardar la base confirmada', async () => {
  const { create, send, confirm, online } = setup();
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  confirm.mockImplementationOnce(() => {
    throw new Error('disk');
  });
  online();
  await controller.kick();
  expect(controller.store.getState().error).toMatch(/No se han podido guardar/);
  expect(controller.store.getState().ops[key]).toBeDefined();
  expect(JSON.parse(userStorage('alice').getString(OFFLINE_TASK_OPS_KEY)!).ops[key]).toBeDefined();
  await controller.kick();
  expect(send).toHaveBeenCalledTimes(2);
  expect(controller.store.getState().ops).toEqual({});
});

it('conserva la intención y muestra un error recuperable si la relectura no verifica la estructura', async () => {
  const { create, confirm, online } = setup();
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  confirm.mockRejectedValueOnce({ code: 'structure-unverified' });
  online();
  await controller.kick();
  expect(controller.store.getState().error).toMatch(/verificar.*siguen pendientes/i);
  expect(JSON.parse(userStorage('alice').getString(OFFLINE_TASK_OPS_KEY)!).ops[key]).toBeDefined();
  await controller.kick();
  expect(controller.store.getState().error).toBeNull();
  expect(controller.store.getState().ops).toEqual({});
});

it('reintenta los errores de red con espera creciente y se detiene tras tres reintentos', async () => {
  jest.useFakeTimers();
  const { create, send, online } = setup();
  const controller = create();
  try {
    controller.hydrate('alice');
    controller.enqueue(target, mark);
    send.mockRejectedValue({ code: 'firestore/deadline-exceeded' });
    online();
    await controller.kick();
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(499);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1499);
    expect(send).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(4000);
    expect(send).toHaveBeenCalledTimes(4);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledTimes(4);
    expect(controller.store.getState().ops[key]).toBeDefined();
    expect(controller.store.getState().syncFailed).toBe(true);
  } finally {
    controller.stop();
    jest.useRealTimers();
  }
});

it('conserva un solo despertar explícito aunque falle el último envío en vuelo', async () => {
  jest.useFakeTimers();
  const { create, send, online } = setup();
  const controller = create();
  try {
    const error = { code: 'unavailable' };
    let fail!: (cause: unknown) => void;
    send.mockRejectedValueOnce(error).mockRejectedValueOnce(error).mockRejectedValueOnce(error);
    send.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    controller.hydrate('alice');
    controller.enqueue(target, mark);
    online();
    await controller.kick();
    await jest.advanceTimersByTimeAsync(6000);
    expect(send).toHaveBeenCalledTimes(4);
    const wake = controller.kick();
    expect(controller.kick()).toBe(wake);
    expect(send).toHaveBeenCalledTimes(4);
    fail(error);
    await wake;
    await settle();
    expect(send).toHaveBeenCalledTimes(5);
    expect(controller.store.getState().ops).toEqual({});
  } finally {
    controller.stop();
    jest.useRealTimers();
  }
});

it('publica una sola revalidación al volver el enlace tras el acuse, con la cola ya vacía', async () => {
  const { create, send, confirm, onRecovery, online, disconnect } = setup();
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  online();
  confirm.mockImplementationOnce(disconnect);
  await controller.kick();
  expect(controller.store.getState().ops).toEqual({});
  expect(onRecovery).not.toHaveBeenCalled();
  online();
  await controller.kick();
  await controller.kick();
  expect(onRecovery).toHaveBeenCalledTimes(1);
  expect(onRecovery).toHaveBeenCalledWith('alice', true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(controller.store.getState().refreshVersion).toBe(1);
});

it.each(['cancelar', 'salir'])(
  'no publica el refresco pendiente mientras D3 está pausado: %s',
  async (action) => {
    const { create, confirm, onRecovery, online, disconnect, uid } = setup();
    const controller = create();
    controller.hydrate('alice');
    controller.enqueue(target, mark);
    online();
    confirm.mockImplementationOnce(disconnect);
    await controller.kick();
    expect(await controller.pauseForSignOut('alice')).toBe(false);
    online();
    await controller.kick();
    expect(onRecovery).not.toHaveBeenCalled();
    if (action === 'salir') {
      controller.stop('alice');
      uid('bob');
      controller.hydrate('bob');
    } else controller.resume('alice');
    await controller.kick();
    expect(onRecovery).toHaveBeenCalledTimes(action === 'cancelar' ? 1 : 0);
  },
);

it('no reanuda con credenciales inválidas ni consume la intención como un conflicto', async () => {
  const { create, send, online } = setup();
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  send.mockRejectedValueOnce({ code: 'firestore/unauthenticated' });
  online();
  await controller.kick();
  await controller.kick();
  expect(send).toHaveBeenCalledTimes(1);
  expect(controller.store.getState().ops[key]).toBeDefined();
  expect(controller.store.getState().notices).toEqual({});
  expect(await controller.pauseForSignOut('alice')).toBe(true);
});

it('no pierde el disparo si se encola justo después de hidratar una cola vacía con red', async () => {
  const { create, send, online } = setup();
  online();
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  await settle();
  expect(send).toHaveBeenCalledTimes(1);
  expect(controller.store.getState().ops).toEqual({});
});

it('proyecta solo partidas activas existentes del proyecto sin mutar su base', () => {
  const task = { id: 't', quantity: 2, price: 10 } as ProjectTask;
  const workItems = [
    { id: 'w', name: 'Activo', tasks: [task, { ...task, id: 't2' }] },
    {
      id: 'voided',
      name: 'Anulado',
      tasks: [{ ...task, id: 'void-task' }],
      voidedAt: '2026-11-13',
    },
  ];
  const base = { id: 'p', workItems, ...calculateProjectProgress(workItems) } as ProjectDetail;
  const op = (seq: number, patch: Partial<OfflineTaskOp> = {}): OfflineTaskOp => ({
    ...target,
    ...mark,
    queuedAt: mark.completionDate,
    seq,
    ...patch,
  });
  const { project, pendingTaskKeys } = projectWithPendingTasks(base, [
    op(3, { workItemId: 'voided', taskId: 'void-task' }),
    op(4, { taskId: 'missing' }),
    op(2),
    op(5, { projectId: 'other' }),
    op(1, unmark),
  ]);
  expect([...pendingTaskKeys]).toEqual([key]);
  expect(project).toMatchObject({ completedConcepts: 1, completedAmount: 20, percent: 50 });
  expect(project.workItems[0]?.tasks[0]?.completedAt).toBe(mark.completionDate);
  expect(project.workItems[1]).toBe(base.workItems[1]);
  expect(base.completedConcepts).toBe(0);
  expect(task.completedAt).toBeUndefined();
});

it('no aplica la confirmación si se cambia de cuenta mientras se recupera una copia invalidada', async () => {
  const { create, confirm, online, uid } = setup();
  let finish!: () => void;
  const publish = jest.fn();
  confirm.mockImplementationOnce(async (_uid, _id, _receipt, _op, _started, canConfirm) => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    if (canConfirm()) publish();
  });
  const controller = create();
  controller.hydrate('alice');
  controller.enqueue(target, mark);
  online();
  const inFlight = controller.kick();
  await settle();
  expect(confirm).toHaveBeenCalledTimes(1);
  uid('bob');
  controller.hydrate('bob');
  finish();
  await inFlight;
  expect(publish).not.toHaveBeenCalled();
  expect(controller.store.getState().ops).toEqual({});
});

it('proyecta el fin con la última partida activa, no la fecha de la intención ni la del histórico anulado', () => {
  const task = { id: 't', quantity: 1, price: 20 } as ProjectTask;
  const workItems = [
    { id: 'w', name: 'A', tasks: [task] },
    { id: 'remote', name: 'B', tasks: [{ ...task, id: 'b', completedAt: '2026-11-16' }] },
    {
      id: 'voided',
      name: 'Anulada',
      voidedAt: '2026-11-19',
      tasks: [{ ...task, id: 'v', completedAt: '2026-11-18' }],
    },
  ];
  const base = { id: 'p', workItems, ...calculateProjectProgress(workItems) } as ProjectDetail;
  const intent = { ...target, ...mark, queuedAt: mark.completionDate, seq: 1 };
  const { project } = projectWithPendingTasks(base, [intent]);
  expect(project).toMatchObject({ status: 'completed', completedAt: '2026-11-16' });
  expect(
    projectWithPendingTasks(project, [{ ...intent, completionDate: '2026-11-20' }]).project,
  ).toBe(project);
});
