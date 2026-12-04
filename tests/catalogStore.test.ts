import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createCatalogRepository } from '@bg/firebase-api/catalog';
import { createCatalogStore } from '@bg/app-core/stores/catalog';
import type { FirestoreSdk, MutationGuard } from '@bg/firebase-api/firestorePort';
import { memoryFirestore } from '../packages/firebase-api/tests/memoryFirestore';
const api = vi.hoisted(() => ({
  ensureCatalog: vi.fn(),
  fetchCatalog: vi.fn(),
  saveCatalog: vi.fn(),
}));
vi.mock('../src/entities/catalog/api/firestore', () => api);
vi.mock('@/entities/profile', () => ({ applySetupProfile: vi.fn() }));
import {
  useCatalogStore as store,
  resetCatalogStore,
  flushCatalogWrites,
} from '../src/entities/catalog/model/store';
import { catalogView, type CatalogRecord } from '../src/entities/catalog/model/record';
import { parseBc3 } from '../src/entities/construction-document/bc3';
import { RevisionConflictError } from '../src/entities/construction-document/api/storage';
import { setSessionUid } from '../src/shared/model/session';
import { sampleDocument } from './fixtures';

const record = (document = sampleDocument('catalog'), revision = 1): CatalogRecord => ({
  id: 'main',
  revision,
  createdAt: '',
  updatedAt: '',
  document,
});
const view = () => catalogView(store.getState().record!);

beforeEach(() => {
  vi.clearAllMocks();
  setSessionUid('alice');
  resetCatalogStore();
  api.ensureCatalog.mockImplementation(async (_uid, seed) => record(seed));
  api.saveCatalog.mockImplementation(async (_uid, _record, expected: number) => expected + 1);
});
afterEach(resetCatalogStore);

it.each(['result', 'conflict'])('ignores a late setup %s after A→B→A', async (outcome) => {
  const memory = memoryFirestore();
  const repository = createCatalogRepository(memory);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const applySetupProfile = vi.fn();
  const catalog = createCatalogStore({
    repository: {
      ...repository,
      async commitSetupImport(...args) {
        const result = await repository.commitSetupImport(...args);
        await pending;
        if (outcome === 'conflict') throw new RevisionConflictError();
        return result;
      },
    },
    applySetupProfile,
  });
  await catalog.store.getState().loadCatalogs('alice', false, 'empty');
  const source = sampleDocument('catalog');
  const started = catalog.store.getState().importDocument(source, {
    mode: 'onboarding',
    expectedRevision: 1,
    tradeIds: ['pintura'],
    version: 1,
  });
  const finished = started.catch(() => undefined);
  await vi.waitFor(async () => expect((await repository.fetchCatalog('alice'))?.revision).toBe(2));
  setSessionUid('bob');
  catalog.reset();
  setSessionUid('alice');
  catalog.reset();
  const fresh = record(source, 7);
  catalog.store.setState({ record: fresh });
  release();
  await finished;
  expect(catalog.store.getState()).toMatchObject({ record: fresh, conflict: false });
  expect(applySetupProfile).not.toHaveBeenCalled();
});

it('does not drop a pending catalog edit to force a setup commit', async () => {
  const memory = memoryFirestore();
  const repository = createCatalogRepository(memory);
  const catalog = createCatalogStore({ repository });
  await catalog.store.getState().loadCatalogs('alice', false, 'empty');
  catalog.store.getState().addPart('Cambio local');
  await expect(
    catalog.store.getState().importDocument(sampleDocument('catalog'), {
      mode: 'manual',
      expectedRevision: 1,
      tradeIds: ['pintura'],
      version: 1,
    }),
  ).rejects.toBeInstanceOf(RevisionConflictError);
  await catalog.flushWrites();
  expect(
    catalogView((await repository.fetchCatalog('alice'))!).parts.map((part) => part.name),
  ).toEqual(['Cambio local']);
  expect(memory.data.has('users/alice/profile/data')).toBe(false);
});

it('does not publish a same-session revision 1 load after setup confirmed revision 2', async () => {
  const repository = createCatalogRepository(memoryFirestore());
  let release!: () => void;
  let captured!: (snapshot: CatalogRecord | null) => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reading = new Promise<CatalogRecord | null>((resolve) => {
    captured = resolve;
  });
  const catalog = createCatalogStore({
    repository: {
      ...repository,
      async ensureCatalog(uid, seed, isCurrent) {
        const current = await repository.ensureCatalog(uid, seed, isCurrent);
        if (delay) {
          captured(current);
          await waiting;
        }
        return current;
      },
    },
  });
  let delay = false;
  await catalog.store.getState().loadCatalogs('alice', false, 'empty');
  delay = true;
  const loading = catalog.store.getState().loadCatalogs('alice', true, 'empty');
  expect((await reading)?.revision).toBe(1);
  await catalog.store.getState().importDocument(sampleDocument('catalog'), {
    mode: 'onboarding',
    expectedRevision: 1,
    tradeIds: ['pintura'],
    version: 1,
  });
  release();
  await loading;
  expect(catalog.store.getState().record?.revision).toBe(2);
  catalog.store.getState().addPart('Posterior');
  await catalog.flushWrites();
  expect((await repository.fetchCatalog('alice'))?.revision).toBe(3);
});

it('keeps unsaved local edits when a legacy-mode refresh returns the same revision', async () => {
  await store.getState().loadCatalogs('alice');
  const snapshot = store.getState().record!;
  api.ensureCatalog.mockResolvedValueOnce(snapshot);
  const refreshing = store.getState().loadCatalogs('alice', true);
  store.getState().addPart('Pendiente');
  await refreshing;
  expect(view().parts.map(({ name }) => name)).toContain('Pendiente');
});

it('does not cancel the new session queue if a catalog reload was waiting for an old save', async () => {
  let release!: () => void;
  api.saveCatalog.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return 2;
  });
  await store.getState().loadCatalogs('alice', false, 'empty');
  store.getState().addPart('Antigua');
  const saving = flushCatalogWrites();
  const reloading = store.getState().reloadCatalog();
  setSessionUid('bob');
  resetCatalogStore();
  setSessionUid('alice');
  resetCatalogStore();
  await store.getState().loadCatalogs('alice', false, 'empty');
  store.getState().addPart('Nueva');
  release();
  await Promise.all([saving, reloading]);
  await flushCatalogWrites();
  expect(api.saveCatalog).toHaveBeenCalledTimes(2);
  const saved = api.saveCatalog.mock.calls.at(-1)?.[1];
  expect(catalogView(saved).parts.map((part) => part.name)).toEqual(['Nueva']);
});

it('seeds the canonical catalog with the complete renovation base', async () => {
  await store.getState().loadCatalogs('alice');
  expect(api.ensureCatalog).toHaveBeenCalledTimes(1);
  const seed = api.ensureCatalog.mock.calls[0]![1];
  expect(seed.kind).toBe('catalog');
  expect(view().parts.map((part) => part.name)).toEqual(
    expect.arrayContaining(['Accesibilidad', 'Electricidad', 'Pintura', 'Vidrio']),
  );
  expect(
    view().tariffs.every((tariff) => ['m2', 'm3', 'ml', 'ud', 'h'].includes(tariff.unit)),
  ).toBe(true);
  await store.getState().loadCatalogs('alice');
  expect(api.ensureCatalog).toHaveBeenCalledTimes(1);
});

it('opts in to an empty seed without discarding the catalog returned by ensure', async () => {
  await store.getState().loadCatalogs('alice', false, 'empty');
  expect(view().name).toBe('Mi catálogo');
  expect(view().parts).toEqual([]);
  expect(view().tariffs).toEqual([]);

  const existing = record(sampleDocument('catalog'), 3);
  api.ensureCatalog.mockResolvedValueOnce(existing);
  await store.getState().loadCatalogs('alice', true, 'empty');
  expect(store.getState().record).toEqual(existing);
  expect(api.saveCatalog).not.toHaveBeenCalled();
});

it('ignores stale sessions before populating state', async () => {
  let resolve!: (value: CatalogRecord) => void;
  api.ensureCatalog.mockImplementation(() => new Promise((r) => (resolve = r)));
  const loading = store.getState().loadCatalogs('alice');
  setSessionUid('bob');
  resetCatalogStore();
  resolve(record());
  await loading;
  expect(store.getState().record).toBeNull();
});

it('does not read or seed when the requested UID is not the active session', async () => {
  await expect(store.getState().loadCatalogs('bob', false, 'empty')).resolves.toBeUndefined();
  expect(api.ensureCatalog).not.toHaveBeenCalled();
  expect(store.getState().record).toBeNull();
});

it.each([
  'initial read',
  'network guard',
  'transaction entry',
  'transaction read',
  'transaction retry',
])('does not commit a stale seed on A→B→A during %s', async (stage) => {
  const memory = memoryFirestore();
  const rotateSession = () => {
    setSessionUid('bob');
    resetCatalogStore();
    setSessionUid('alice');
    resetCatalogStore();
  };
  const reads: string[] = [];
  let transactions = 0;
  const sdk: FirestoreSdk = {
    ...memory.sdk,
    async getDoc(ref) {
      reads.push(ref.path);
      const snapshot = await memory.sdk.getDoc(ref);
      if (stage === 'initial read') rotateSession();
      return snapshot;
    },
    async runTransaction(db, attempt) {
      transactions++;
      if (stage === 'transaction entry') rotateSession();
      if (stage === 'transaction retry') {
        const retry = new Error('conflicting transaction');
        await expect(
          memory.sdk.runTransaction(db, async (tx) => {
            await attempt(tx);
            throw retry; // The first attempt's queued writes never commit.
          }),
        ).rejects.toBe(retry);
        rotateSession();
      }
      return memory.sdk.runTransaction(db, (tx) =>
        attempt({
          ...tx,
          async get(ref) {
            reads.push(ref.path);
            const snapshot = await tx.get(ref);
            if (stage === 'transaction read') rotateSession();
            return snapshot;
          },
        }),
      );
    },
  };
  const guardMutation: MutationGuard =
    (operation) =>
    async (...args) => {
      if (stage === 'network guard') rotateSession();
      return operation(...args);
    };
  api.ensureCatalog.mockImplementation(
    createCatalogRepository({ ...memory, sdk, guardMutation }).ensureCatalog,
  );

  await expect(store.getState().loadCatalogs('alice', false, 'empty')).resolves.toBeUndefined();

  expect(memory.data.size).toBe(0); // Neither root nor chunks, for either UID.
  const root = 'users/alice/catalog/main';
  expect(reads).toEqual(stage === 'transaction read' ? [root, root] : [root]);
  if (stage === 'initial read' || stage === 'network guard') expect(transactions).toBe(0);
  expect(store.getState()).toMatchObject({ record: null, loaded: false, conflict: false });
});

it('still reports a catalog load failure in the active session', async () => {
  const failure = new Error('network failure');
  api.ensureCatalog.mockRejectedValueOnce(failure);
  await expect(store.getState().loadCatalogs('alice')).rejects.toBe(failure);
});

it.each(['result', 'error'])(
  'does not publish a late %s into a newer session of the same UID',
  async (outcome) => {
    let resolve!: (value: CatalogRecord) => void;
    let reject!: (reason: Error) => void;
    api.ensureCatalog.mockImplementationOnce(
      () =>
        new Promise<CatalogRecord>((done, fail) => {
          resolve = done;
          reject = fail;
        }),
    );
    const stale = store.getState().loadCatalogs('alice', false, 'empty');
    setSessionUid('bob');
    resetCatalogStore();
    setSessionUid('alice');
    resetCatalogStore();
    const fresh = record(sampleDocument('catalog'), 7);
    api.ensureCatalog.mockResolvedValueOnce(fresh);
    await store.getState().loadCatalogs('alice');

    if (outcome === 'result') resolve(record());
    else reject(new Error('late network failure'));
    await expect(stale).resolves.toBeUndefined();
    expect(store.getState().record).toEqual(fresh);

    store.getState().renamePart(view().parts[0]!.id, 'Solo la sesión vigente');
    await flushCatalogWrites();
    expect(api.saveCatalog.mock.calls[0]![2]).toBe(7);
  },
);

it('coalesces edits from the latest state and saves with the tracked revision', async () => {
  api.ensureCatalog.mockResolvedValue(record(sampleDocument('catalog'), 3));
  await store.getState().loadCatalogs('alice');
  const part = view().parts[0]!;
  const concept = part.concepts[0]!;
  store.getState().updateConcept(part.id, concept.id, { basePrice: 12 });
  store.getState().updateConcept(part.id, concept.id, { description: 'Pintura lisa' });
  await flushCatalogWrites();
  expect(api.saveCatalog).toHaveBeenCalledTimes(1);
  expect(api.saveCatalog.mock.calls[0]![2]).toBe(3);
  expect(catalogView(api.saveCatalog.mock.calls[0]![1]).parts[0]!.concepts[0]).toMatchObject({
    description: 'Pintura lisa',
    basePrice: 12,
    cost: 4.5,
  });
  expect(store.getState().record!.revision).toBe(4);
});

it('keeps partida membership when renaming a chapter and removes partidas only from it', async () => {
  await store.getState().loadCatalogs('alice');
  api.ensureCatalog.mockClear();
  store.setState({ record: record() });
  const part = view().parts[0]!;
  store.getState().renamePart(part.id, 'Acabados');
  expect(view().parts[0]).toMatchObject({
    id: part.id,
    name: 'Acabados',
    concepts: [{ description: 'Original' }],
  });
  const added = store.getState().addConcept(part.id, {
    description: 'Nueva pintura',
    unit: 'kg',
    basePrice: 18,
    cost: 8,
  });
  expect(view().parts[0]!.concepts[1]).toMatchObject({ description: 'Nueva pintura', unit: 'kg' });
  store.getState().removeConcept(part.id, added);
  expect(view().parts[0]!.concepts).toHaveLength(1);
  await flushCatalogWrites();
});

it('imports a trade once and keeps concepts already customized in the catalog', async () => {
  await store.getState().loadCatalogs('alice');
  store.setState({ record: record() });
  const firstImport = store.getState().importTrade('reforma_integral');
  const secondImport = store.getState().importTrade('reforma_integral');
  const paintPart = view().parts.find((part) => part.name === 'Pintura');
  expect(firstImport.addedConcepts).toBeGreaterThan(0);
  expect(secondImport).toMatchObject({ addedParts: 0, addedConcepts: 0 });
  expect(paintPart?.concepts).toContainEqual(
    expect.objectContaining({ description: 'Original', unit: 'm2', basePrice: 10.75, cost: 4.5 }),
  );
  await flushCatalogWrites();
  expect(api.saveCatalog).toHaveBeenCalledTimes(1);
});

it('merges a BC3 price base once, keeping codes and decompositions', async () => {
  await store.getState().loadCatalogs('alice');
  store.setState({ record: record() });
  const parsed = parseBc3(
    new Uint8Array(readFileSync('tests/fixtures/bc3/base-precios-ansi.bc3')),
    {
      target: 'catalog',
    },
  );
  const first = await store.getState().importDocument(parsed.document!);
  expect(first).toEqual({ addedParts: 3, addedConcepts: 5 });
  expect(api.saveCatalog).toHaveBeenCalledTimes(1);
  const wall = view().tariffs.find((tariff) => tariff.code === 'E02ALI');
  expect(wall).toMatchObject({
    basePrice: 39.07,
    composed: true,
    category: 'Revestimientos y acabados',
  });
  api.fetchCatalog.mockResolvedValueOnce(store.getState().record);
  const second = await store.getState().importDocument(parsed.document!);
  expect(second).toEqual({ addedParts: 0, addedConcepts: 0 });
  expect(api.saveCatalog).toHaveBeenCalledTimes(1);
});

it('rolls back a failed BC3 import and reports conflicts', async () => {
  await store.getState().loadCatalogs('alice');
  const before = record();
  store.setState({ record: before });
  api.saveCatalog.mockRejectedValueOnce(new Error('offline'));
  const parsed = parseBc3(
    new Uint8Array(readFileSync('tests/fixtures/bc3/base-precios-ansi.bc3')),
    {
      target: 'catalog',
    },
  );
  await expect(store.getState().importDocument(parsed.document!)).rejects.toThrow('offline');
  expect(store.getState().record).toBe(before);

  api.saveCatalog.mockRejectedValueOnce(new RevisionConflictError());
  store.getState().addPart('Nuevo');
  await expect(flushCatalogWrites()).rejects.toBeInstanceOf(RevisionConflictError);
  expect(store.getState().conflict).toBe(true);
  api.fetchCatalog.mockResolvedValue(record(sampleDocument('catalog'), 9));
  await store.getState().reloadCatalog();
  expect(store.getState().conflict).toBe(false);
  expect(store.getState().record!.revision).toBe(9);
});

it('no publica una lectura de revisión de setup tardía tras A→B→A', async () => {
  const memory = memoryFirestore();
  const repository = createCatalogRepository(memory);
  const response = Promise.withResolvers<CatalogRecord>();
  const fetchCatalog = vi.fn(() => response.promise);
  const catalog = createCatalogStore({ repository: { ...repository, fetchCatalog } });
  await catalog.store.getState().loadCatalogs('alice', false, 'empty');
  const revision = catalog.store.getState().readSetupCatalog('alice');
  const finished = expect(revision).rejects.toThrow(/sesión/i);
  expect(fetchCatalog).toHaveBeenCalledWith('alice', 'server', expect.any(Function));
  setSessionUid('bob');
  catalog.reset();
  setSessionUid('alice');
  catalog.reset();
  const fresh = record(sampleDocument('catalog'), 3);
  catalog.store.setState({ record: fresh });
  response.resolve(record(sampleDocument('catalog'), 10));
  await finished;
  expect(catalog.store.getState().record).toBe(fresh);
});

it('no descarta ediciones pendientes ni acepta snapshots anteriores al confirmado al revisar setup', async () => {
  const memory = memoryFirestore();
  const repository = createCatalogRepository(memory);
  const catalog = createCatalogStore({ repository });
  await catalog.store.getState().loadCatalogs('alice', false, 'empty');
  catalog.store.getState().addPart('Cambio local');
  await expect(catalog.store.getState().readSetupCatalog('alice')).rejects.toBeInstanceOf(
    RevisionConflictError,
  );
  await catalog.flushWrites();
  const saved = await catalog.store.getState().readSetupCatalog('alice');
  expect(saved?.revision).toBe(2);
  expect(catalogView(saved!).parts[0]?.name).toBe('Cambio local');
  catalog.store.setState({ record: { ...saved!, revision: 3 } });
  await expect(catalog.store.getState().readSetupCatalog('alice')).rejects.toBeInstanceOf(
    RevisionConflictError,
  );
  expect(catalog.store.getState().record?.revision).toBe(3);
});
