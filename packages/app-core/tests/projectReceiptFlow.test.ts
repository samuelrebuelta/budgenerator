import { expect, it, vi } from 'vitest';
import type { ProjectReceipts, ProjectReceiptSaveResult } from '@bg/firebase-api/projectReceipts';
import { createProjectReceiptFlow } from '../src/projectReceiptFlow';

const operationId = 'c0ffee00-0000-4000-8000-000000000001';
const attempt = { operationId, amountCents: 1050, receivedDay: 19782 };
const receipt = { ...attempt, createdAt: { seconds: 1, nanoseconds: 0 } };
const empty: ProjectReceipts = { receipts: [], pending: { status: 'unavailable' } };
const recorded: ProjectReceipts = { ...empty, receipts: [receipt] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function setup() {
  let available = true;
  let current = true;
  const get = vi.fn<() => Promise<ProjectReceipts>>().mockResolvedValue(empty);
  const record = vi.fn<(_: typeof attempt) => Promise<ProjectReceiptSaveResult>>();
  const createId = vi.fn(() => operationId);
  const flow = createProjectReceiptFlow({
    isCurrent: () => current,
    isAvailable: () => available,
    createId,
    open: () => ({ get, record }),
  });
  return {
    flow,
    get,
    record,
    createId,
    network(next: boolean) {
      available = next;
      flow.sync();
    },
    switchAccount() {
      current = false;
      flow.sync();
    },
  };
}

it('no registra hasta que termine una lectura de historial válida, incluso con saldo no verificable', async () => {
  const { flow, get, record } = setup();
  const history = deferred<ProjectReceipts>();
  get.mockReturnValueOnce(history.promise);
  flow.mount();
  await flow.submit('10,50', '2024-02-29', flow.getSnapshot().revision);
  expect(record).not.toHaveBeenCalled();
  history.resolve(empty);
  await history.promise;
  record.mockResolvedValueOnce({ status: 'uncertain', attempt });
  await flow.submit('10,50', '2024-02-29', flow.getSnapshot().revision);
  expect(record).toHaveBeenCalledExactlyOnceWith(attempt);
});

it('conserva ID y contenido si se pierde el ACK, sin convertir un refresco en éxito ni reenviar sin pulsar', async () => {
  const { flow, get, record, createId, network } = setup();
  flow.mount();
  await Promise.resolve();
  record.mockResolvedValueOnce({ status: 'uncertain', attempt });
  await flow.submit('10,50', '2024-02-29', flow.getSnapshot().revision);
  get.mockResolvedValue(recorded);
  network(false);
  network(true);
  await Promise.resolve();
  await flow.submit('999', '2024-12-01', flow.getSnapshot().revision);
  expect(flow.getSnapshot()).toMatchObject({ attempt, saved: false });
  expect(record).toHaveBeenCalledTimes(1);
  record.mockResolvedValueOnce({ status: 'saved', receipt });
  await flow.retry(flow.getSnapshot().revision);
  expect(record.mock.calls).toEqual([[attempt], [attempt]]);
  expect(createId).toHaveBeenCalledTimes(1);
  expect(flow.getSnapshot()).toMatchObject({ saved: true, history: recorded, attempt: null });
});

it('descarta el resultado de escritura si hubo un ciclo offline antes del ACK', async () => {
  const { flow, record, network } = setup();
  flow.mount();
  await Promise.resolve();
  const ack = deferred<ProjectReceiptSaveResult>();
  record.mockReturnValueOnce(ack.promise);
  const result = flow.submit('10,50', '2024-02-29', flow.getSnapshot().revision);
  network(false);
  network(true);
  ack.resolve({ status: 'saved', receipt });
  await result;
  expect(flow.getSnapshot()).toMatchObject({ attempt, saved: false });
});

it('no entrega datos ni permite reenvío tras cambiar de sesión durante una lectura', async () => {
  const { flow, get, record, switchAccount } = setup();
  const reading = deferred<ProjectReceipts>();
  get.mockReturnValueOnce(reading.promise);
  flow.mount();
  switchAccount();
  reading.resolve(recorded);
  await reading.promise;
  await flow.submit('10,50', '2024-02-29', flow.getSnapshot().revision);
  expect(flow.getSnapshot()).toMatchObject({ history: null, attempt: null });
  expect(record).not.toHaveBeenCalled();
});

it('un callback de formulario capturado antes de pausar no puede escribir después de volver', async () => {
  const { flow, record, network } = setup();
  flow.mount();
  await Promise.resolve();
  const { revision } = flow.getSnapshot();
  network(false);
  network(true);
  await Promise.resolve();
  await flow.submit('10,50', '2024-02-29', revision);
  expect(record).not.toHaveBeenCalled();
});
