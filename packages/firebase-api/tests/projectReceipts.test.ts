import { expect, it, vi } from 'vitest';
import { budgetRecord, user } from '../../domain/tests/fixtures';
import { createBudgetRepository } from '../src/budget';
import type { DocumentSnapshotLike, FirestoreSdk } from '../src/firestorePort';
import { createProjectRepository } from '../src/project';
import { createProjectReceiptsRepository } from '../src/projectReceipts';
import { memoryFirestore } from './memoryFirestore';

const projectPath = 'users/ana/projects/obra';
const operationId = 'c0ffee00-0000-4000-8000-000000000001';
const receiptPath = `${projectPath}/receipts/${operationId}`;
const createdAt = { seconds: 1_798_000_000, nanoseconds: 123_000_000 };
const payload = { amountCents: 1050, receivedDay: 20788 };
const attempt = { operationId, ...payload };
const lostAck = Object.assign(new Error('ACK perdido'), { code: 'unavailable' });
const verifiedMetadata = { fromCache: false, hasPendingWrites: false };
const confirmedSnapshot = <T extends DocumentSnapshotLike>(snapshot: T): T => ({
  ...snapshot,
  metadata: verifiedMetadata,
});

function setup() {
  const memory = memoryFirestore({ serverTime: createdAt, verifyTransactionReads: true });
  memory.data.set(projectPath, { id: 'obra' });
  memory.data.set('users/ana', { budgetCount: 7 });
  memory.data.set('users/otra/projects/obra', { id: 'obra' });
  memory.data.set(`users/otra/projects/obra/receipts/${operationId}`, { ...payload, createdAt });
  const baseline = structuredClone(memory.data);
  const session = { uid: 'ana', revision: 1, online: true };
  let writes = 0;
  const runTransaction: FirestoreSdk['runTransaction'] = (db, callback, options) => {
    expect(options).toEqual({ maxAttempts: 1 });
    return memory.sdk.runTransaction(db, (tx) =>
      callback({
        ...tx,
        get: async (ref) => confirmedSnapshot(await tx.get(ref)),
        set(ref, data) {
          writes++;
          return tx.set(ref, data);
        },
      }),
    );
  };
  const sdk = {
    ...memory.sdk,
    runTransaction: vi.fn(runTransaction),
    doc: vi.fn(memory.sdk.doc),
    getDocFromServer: vi.fn(async (ref) =>
      confirmedSnapshot(await memory.sdk.getDocFromServer(ref)),
    ),
    getDocsFromServer: vi.fn(async (query) => ({
      docs: (await memory.sdk.getDocsFromServer(query)).docs.map(confirmedSnapshot),
      metadata: verifiedMetadata,
    })),
    getDocs: vi.fn(memory.sdk.getDocs),
    getDoc: vi.fn(memory.sdk.getDoc),
  };
  const api = createProjectReceiptsRepository({
    sdk,
    database: memory.database,
    uid: 'ana',
    isSessionCurrent: (uid) => uid === session.uid && session.revision === 1,
    isOnline: () => session.online,
  });
  return {
    ...memory,
    baseSdk: memory.sdk,
    sdk,
    api,
    session,
    baseline,
    runTransaction,
    writes: () => writes,
  };
}

it('crea exactamente un documento privado y el mismo ID e importe/fecha devuelve el original sin escribir', async () => {
  const { api, data, baseline, writes } = setup();
  const input = { ...attempt, ignored: 'no persistir' };
  const expected = { status: 'saved', receipt: { ...attempt, createdAt } };
  await expect(api.record('obra', input)).resolves.toEqual(expected);
  await expect(api.record('obra', attempt)).resolves.toEqual(expected);
  expect(writes()).toBe(1);
  expect(data).toEqual(baseline.set(receiptPath, { ...payload, createdAt }));
});

it.each([{ amountCents: 999 }, { receivedDay: 20789 }])(
  'rechaza reutilizar un ID con otro payload %o',
  async (change) => {
    const { api, data, baseline, writes } = setup();
    await api.record('obra', attempt);
    await expect(api.record('obra', { ...attempt, ...change })).rejects.toMatchObject({
      code: 'receipts/operation-conflict',
    });
    expect(writes()).toBe(1);
    expect(data).toEqual(baseline.set(receiptPath, { ...payload, createdAt }));
  },
);

it('recupera un commit real con ACK perdido solo mediante relectura exacta', async () => {
  const { api, data, baseline, sdk, runTransaction, writes } = setup();
  sdk.runTransaction.mockImplementationOnce(async (db, callback, options) => {
    await runTransaction(db, callback, options);
    throw lostAck;
  });
  await expect(api.record('obra', attempt)).resolves.toEqual({
    status: 'saved',
    receipt: { ...attempt, createdAt },
  });
  expect(writes()).toBe(1);
  expect(sdk.runTransaction).toHaveBeenCalledTimes(1);
  expect(data).toEqual(baseline.set(receiptPath, { ...payload, createdAt }));
});

it.each([1050, 1051])(
  'dos clientes concurrentes con el mismo ID escriben un solo documento (%s)',
  async (amountCents) => {
    const { api, data, baseline, sdk, writes } = setup();
    const settled = await Promise.allSettled([
      api.record('obra', attempt),
      api.record('obra', { ...attempt, amountCents }),
    ]);
    expect(writes()).toBe(2); // Both prepared a create before commit; only one committed.
    expect(sdk.runTransaction).toHaveBeenCalledTimes(2);
    expect(data).toEqual(baseline.set(receiptPath, { ...payload, createdAt }));
    expect(settled[0]).toMatchObject({ status: 'fulfilled', value: { status: 'saved' } });
    expect(settled[1]).toMatchObject(
      amountCents === 1050
        ? { status: 'fulfilled', value: { status: 'saved' } }
        : { status: 'rejected', reason: { code: 'receipts/operation-conflict' } },
    );
  },
);

it('conserva el mismo intento si se pierden el ACK y la relectura; el reenvío explícito no duplica', async () => {
  const { api, sdk, runTransaction, writes } = setup();
  sdk.runTransaction.mockImplementationOnce(async (db, callback, options) => {
    await runTransaction(db, callback, options);
    throw lostAck;
  });
  sdk.getDocFromServer.mockRejectedValueOnce(lostAck);
  await expect(api.record('obra', attempt)).resolves.toEqual({ status: 'uncertain', attempt });
  expect(sdk.runTransaction).toHaveBeenCalledTimes(1);
  await expect(api.record('obra', attempt)).resolves.toMatchObject({ status: 'saved' });
  expect(writes()).toBe(1);
});

it.each(['permission-denied', 'firestore/permission-denied'])(
  'conserva el intento y distingue la pérdida de acceso en la relectura (%s)',
  async (code) => {
    const { api, sdk, data, writes } = setup();
    sdk.getDocFromServer.mockRejectedValueOnce({ code, message: 'raw SDK details' });
    await expect(api.record('obra', attempt)).resolves.toEqual({
      status: 'uncertain',
      attempt,
      access: 'denied',
    });
    expect(writes()).toBe(1);
    expect(data.get(receiptPath)).toEqual({ ...payload, createdAt });
  },
);

it('una relectura ausente no demuestra que un intento ambiguo no se guardó', async () => {
  const { api, sdk, data, baseline } = setup();
  sdk.runTransaction.mockImplementationOnce(async (_db, callback) => {
    await callback({
      get: (ref) => sdk.getDocFromServer(ref),
      set() {},
      update() {},
      delete() {},
    });
    throw lostAck;
  });
  await expect(api.record('obra', attempt)).resolves.toEqual({ status: 'uncertain', attempt });
  expect(sdk.runTransaction).toHaveBeenCalledTimes(1);
  expect(data).toEqual(baseline);
});

const unverifiedMetadata = [
  undefined,
  {},
  { fromCache: false },
  { hasPendingWrites: false },
  { fromCache: 0, hasPendingWrites: false },
  { fromCache: false, hasPendingWrites: null },
  { fromCache: true, hasPendingWrites: false },
  { fromCache: false, hasPendingWrites: true },
];

it.each(unverifiedMetadata)(
  'no confirma un ACK perdido con metadatos de relectura %o',
  async (metadata) => {
    const { api, sdk, baseSdk, reference, runTransaction, data, writes } = setup();
    sdk.runTransaction.mockImplementationOnce(async (db, callback, options) => {
      await runTransaction(db, callback, options);
      throw lostAck;
    });
    sdk.getDocFromServer.mockImplementationOnce(async () => ({
      ...(await baseSdk.getDocFromServer(reference(receiptPath))),
      metadata: metadata as DocumentSnapshotLike['metadata'],
    }));
    await expect(api.record('obra', attempt)).resolves.toEqual({ status: 'uncertain', attempt });
    expect(data.get(receiptPath)).toEqual({ ...payload, createdAt });
    expect(sdk.runTransaction).toHaveBeenCalledTimes(1);
    expect(sdk.getDocFromServer).toHaveBeenCalledTimes(1);
    expect(writes()).toBe(1);
  },
);

it.each(unverifiedMetadata)(
  'no presenta un historial vacío con metadatos de consulta %o',
  async (metadata) => {
    const { api, sdk } = setup();
    sdk.getDocsFromServer.mockResolvedValueOnce({
      docs: [],
      metadata: metadata as typeof verifiedMetadata,
    });
    await expect(api.get('obra')).rejects.toMatchObject({ code: 'receipts/unverified-read' });
    expect(sdk.getDocs).not.toHaveBeenCalled();
  },
);

it('no presenta una fila sin evidencia de servidor aunque la consulta traiga metadatos válidos', async () => {
  const { api, sdk, baseSdk, reference, data } = setup();
  data.set(receiptPath, { ...payload, createdAt });
  const raw = await baseSdk.getDocsFromServer(reference(`${projectPath}/receipts`));
  sdk.getDocsFromServer.mockResolvedValueOnce({ ...raw, metadata: verifiedMetadata });
  await expect(api.get('obra')).rejects.toMatchObject({ code: 'receipts/unverified-read' });
});

it.each([
  '../otro',
  operationId.toUpperCase(),
  'c0ffee00-0000-7000-8000-000000000001',
  'c0ffee00-0000-4000-c000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  `${operationId} `,
])('rechaza el ID no UUID v4 canónico %s antes de usar el SDK', async (id) => {
  const { api, sdk, data, baseline } = setup();
  await expect(api.record('obra', { ...attempt, operationId: id })).rejects.toMatchObject({
    code: 'receipts/invalid-input',
  });
  expect(sdk.doc).not.toHaveBeenCalled();
  expect(sdk.runTransaction).not.toHaveBeenCalled();
  expect(data).toEqual(baseline);
});

it.each(['uid', 'revision'] as const)(
  'no escribe si cambia %s durante la lectura de la transacción',
  async (key) => {
    const { api, sdk, session, data, baseline, runTransaction, writes } = setup();
    sdk.runTransaction.mockImplementationOnce((db, callback, options) =>
      runTransaction(
        db,
        (tx) =>
          callback({
            ...tx,
            async get(ref) {
              const snapshot = await tx.get(ref);
              if (ref.path === receiptPath)
                Object.assign(session, key === 'uid' ? { uid: 'otra' } : { revision: 2 });
              return snapshot;
            },
          }),
        options,
      ),
    );
    await expect(api.record('obra', attempt)).rejects.toMatchObject({
      code: 'receipts/session-changed',
    });
    expect(writes()).toBe(0);
    expect(data).toEqual(baseline);
  },
);

it('descarta el éxito y no relee para otra sesión si el ACK llega tras cambiar de cuenta', async () => {
  const { api, sdk, session, runTransaction } = setup();
  sdk.runTransaction.mockImplementationOnce(async (db, callback, options) => {
    const saved = await runTransaction(db, callback, options);
    session.uid = 'otra';
    return saved;
  });
  await expect(api.record('obra', attempt)).rejects.toMatchObject({
    code: 'receipts/session-changed',
  });
  expect(sdk.getDocFromServer).not.toHaveBeenCalled();
});

it('no inicia transacciones offline ni para ámbitos y payloads inválidos', async () => {
  const { api, session, sdk, data, baseline } = setup();
  await expect(api.record('../otra', attempt)).rejects.toMatchObject({
    code: 'receipts/invalid-input',
  });
  await expect(api.record('obra', { ...attempt, operationId: '../otro' })).rejects.toMatchObject({
    code: 'receipts/invalid-input',
  });
  await expect(api.record('obra', { ...attempt, amountCents: 0 })).rejects.toMatchObject({
    code: 'receipts/invalid-input',
  });
  session.online = false;
  await expect(api.record('obra', attempt)).rejects.toMatchObject({ code: 'receipts/offline' });
  expect(sdk.runTransaction).not.toHaveBeenCalled();
  expect(data).toEqual(baseline);
});

it('no crea un cobro para una obra ausente', async () => {
  const { api, data, baseline, writes } = setup();
  await expect(api.record('ausente', attempt)).rejects.toMatchObject({
    code: 'receipts/project-not-found',
  });
  expect(writes()).toBe(0);
  expect(data).toEqual(baseline);
});

it('devuelve solo historial de servidor del titular y no usa un total de raíz sin origen verificable', async () => {
  const { api, sdk, data } = setup();
  data.set(projectPath, { id: 'obra', updatedTotal: 50 });
  data.set(receiptPath, { ...payload, createdAt });
  await expect(api.get('obra')).resolves.toEqual({
    receipts: [{ ...attempt, createdAt }],
    pending: { status: 'unavailable' },
  });
  expect(sdk.getDocs).not.toHaveBeenCalled();
  expect(sdk.getDoc).not.toHaveBeenCalled();
  sdk.getDocsFromServer.mockRejectedValueOnce(lostAck);
  await expect(api.get('obra')).rejects.toMatchObject({ code: 'unavailable' });
});

it('no trata el historial de caché, local pendiente o malformado como vacío', async () => {
  const { api, sdk, data } = setup();
  for (const metadata of [
    { fromCache: true, hasPendingWrites: false },
    { fromCache: false, hasPendingWrites: true },
  ]) {
    sdk.getDocsFromServer.mockResolvedValueOnce({ docs: [], metadata });
    await expect(api.get('obra')).rejects.toMatchObject({ code: 'receipts/unverified-read' });
  }
  data.set(receiptPath, { ...payload, createdAt: null });
  await expect(api.get('obra')).rejects.toMatchObject({ code: 'receipts/invalid-receipt' });
});

it('descarta el historial si el UID cambia durante la lectura', async () => {
  const { api, sdk, session } = setup();
  sdk.getDocsFromServer.mockImplementationOnce(async () => {
    session.uid = 'otra';
    return { docs: [] };
  });
  await expect(api.get('obra')).rejects.toMatchObject({ code: 'receipts/session-changed' });
});

async function setupCanonical() {
  const store = setup();
  const { data } = store;
  data.delete(projectPath);
  data.set('users/ana', user('ana'));
  await createBudgetRepository({
    ...store,
    sdk: store.baseSdk,
    currentUid: () => 'ana',
  }).createBudget('ana', budgetRecord('obra'));
  const budgetPath = 'users/ana/budgets/obra';
  data.get(budgetPath)!.acceptedAt = '2026-10-17T00:00:00.000Z';
  const project = createProjectRepository({ ...store, sdk: store.baseSdk });
  await project.convertBudgetToProject('ana', 'obra');
  return { ...store, project, budgetPath };
}

it('calcula el pendiente canónico y aísla los fallos del origen del historial', async () => {
  const { api, data, budgetPath } = await setupCanonical();
  data.set(receiptPath, { ...payload, createdAt });
  // Fixture: 2.5 × 10.75 = 26.88 after rounding, plus 2.69 IVA.
  await expect(api.get('obra')).resolves.toMatchObject({
    pending: { status: 'verified', pendingCents: 1907 },
  });
  for (const [path, patch] of [
    [projectPath, { total: 29.58 }],
    [projectPath, { updatedTotal: 29.58 }],
    [budgetPath, { projectId: 'otra' }],
    [budgetPath, { acceptedAt: undefined }],
    [`${budgetPath}/content/0`, { revision: 999 }],
  ] as const) {
    const original = data.get(path)!;
    data.set(path, { ...original, ...patch });
    await expect(api.get('obra')).resolves.toEqual({
      receipts: [{ ...attempt, createdAt }],
      pending: { status: 'unavailable' },
    });
    data.set(path, original);
  }
});

it('suma solo las ampliaciones activas comprobables, sin imputarles los cobros', async () => {
  const { api, data } = await setupCanonical();
  data.set(receiptPath, { ...payload, createdAt });
  const supplement = {
    id: 'ampliacion',
    quantity: 1,
    unitPrice: 10,
    vatRate: 0.1,
    subtotal: 10,
    iva: 1,
    total: 11,
  };
  data.set(`${projectPath}/supplements/ampliacion`, supplement);
  const root = data.get(projectPath)!;
  data.set(projectPath, {
    ...root,
    supplementsSubtotal: 10,
    supplementsIva: 1,
    updatedTotal: 40.57,
    lastSupplementAction: 'added',
    lastSupplementId: 'ampliacion',
  });
  await expect(api.get('obra')).resolves.toMatchObject({
    pending: { status: 'verified', pendingCents: 3007 },
  });
  data.set(`${projectPath}/supplements/ampliacion`, { ...supplement, quantity: 2 });
  await expect(api.get('obra')).resolves.toMatchObject({ pending: { status: 'unavailable' } });
  data.set(`${projectPath}/supplements/ampliacion`, supplement);
  data.set(`${projectPath}/supplementVoids/ampliacion`, { supplementId: 'ampliacion' });
  data.set(projectPath, {
    ...root,
    lastSupplementAction: 'voided',
    lastSupplementId: 'ampliacion',
  });
  await expect(api.get('obra')).resolves.toMatchObject({
    pending: { status: 'verified', pendingCents: 1907 },
  });
});

it('una ampliación sin su marca canónica no habilita el pendiente', async () => {
  const { api, data } = await setupCanonical();
  data.set(`${projectPath}/supplements/ampliacion`, {
    id: 'ampliacion',
    quantity: 1,
    unitPrice: 0.001,
    vatRate: 0.1,
    subtotal: 0,
    iva: 0,
    total: 0,
  });
  await expect(api.get('obra')).resolves.toMatchObject({ pending: { status: 'unavailable' } });
});

it('no muestra un pendiente con un cambio de revisión del origen durante las lecturas', async () => {
  const { api, sdk, data, budgetPath } = await setupCanonical();
  const memoryQuery = sdk.getDocsFromServer.getMockImplementation()!;
  sdk.getDocsFromServer.mockImplementationOnce(async (query) => {
    data.get(budgetPath)!.revision++;
    return memoryQuery(query);
  });
  await expect(api.get('obra')).resolves.toMatchObject({ pending: { status: 'unavailable' } });
});

it('no muestra un pendiente si las ampliaciones cambian entre el historial y la segunda lectura del proyecto', async () => {
  const { api, sdk, data } = await setupCanonical();
  data.set(receiptPath, { ...payload, createdAt });
  const read = sdk.getDocFromServer.getMockImplementation()!;
  let projectReads = 0;
  sdk.getDocFromServer.mockImplementation(async (ref) => {
    if (ref.path === projectPath && ++projectReads === 2) {
      data.set(projectPath, {
        ...data.get(projectPath),
        lastSupplementId: 'nueva',
        lastSupplementAction: 'added',
      });
    }
    return read(ref);
  });
  await expect(api.get('obra')).resolves.toEqual({
    receipts: [{ ...attempt, createdAt }],
    pending: { status: 'unavailable' },
  });
});

it('no convierte un fallo del documento canónico en fallo del historial ni en pendiente cero', async () => {
  const { api, sdk, data, budgetPath } = await setupCanonical();
  data.set(receiptPath, { ...payload, createdAt });
  const read = sdk.getDocFromServer.getMockImplementation()!;
  sdk.getDocFromServer.mockImplementation(async (ref) => {
    if (ref.path === `${budgetPath}/content/0`) throw lostAck;
    return read(ref);
  });
  await expect(api.get('obra')).resolves.toEqual({
    receipts: [{ ...attempt, createdAt }],
    pending: { status: 'unavailable' },
  });
});
