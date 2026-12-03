import { beforeEach, expect, it, vi } from 'vitest';
import {
  addChapter,
  addItem,
  ContentTooLargeError,
  createEmptyDocument,
  MAX_CONTENT_BYTES,
} from '@bg/domain/construction-document';
import { catalogView } from '@bg/domain/catalog/record';
import { createCatalogRepository } from '@bg/firebase-api/catalog';
import { RevisionConflictError } from '@bg/firebase-api/storedDocument';
import { sampleDocument } from '../../domain/tests/fixtures';
import { memoryFirestore } from '../../firebase-api/tests/memoryFirestore';
import { setSessionUid } from '../src/session';
import { createAuthStore } from '../src/stores/auth';
import { createCatalogStore } from '../src/stores/catalog';
import { flushWrites, hasPendingWrites } from '../src/sync';
import { dismissToast, toastStore } from '../src/toast';

const uid = 'bc3-catalog';

beforeEach(() => setSessionUid(uid));

async function setup() {
  const repository = createCatalogRepository(memoryFirestore());
  const actualSave = repository.saveCatalog;
  const saveCatalog = vi.spyOn(repository, 'saveCatalog');
  const catalog = createCatalogStore({ repository });
  await catalog.store.getState().loadCatalogs(uid, false, 'empty');
  return { ...catalog, repository, saveCatalog, actualSave, state: catalog.store.getState };
}

function authForSignOut() {
  const signOut = vi.fn(async () => {});
  const auth = createAuthStore({
    repository: {
      signInWithEmail: vi.fn(),
      signUpWithEmail: vi.fn(),
      signOut,
      onAuthChange: vi.fn(),
      readAdminClaim: vi.fn(),
      refreshEmailVerification: vi.fn(),
    },
  });
  return { signOut, authSignOut: auth.getState().signOut };
}

it('marks a confirmed write dirty and makes global flush and sign-out wait for the same attempt', async () => {
  const { state, saveCatalog, actualSave } = await setup();
  const { signOut, authSignOut } = authForSignOut();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  saveCatalog.mockImplementationOnce(async (...args) => {
    entered.resolve();
    await release.promise;
    return actualSave(...args);
  });

  const before = state().record;
  const importing = state().importDocument(sampleDocument('catalog'));
  const flushed = vi.fn();
  await entered.promise;
  const flushing = flushWrites().then(flushed);
  const signingOut = authSignOut();
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(hasPendingWrites()).toBe(true);
    expect(flushed).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(state().record).toBe(before);
    expect(saveCatalog).toHaveBeenCalledTimes(1);
  } finally {
    release.resolve();
    await Promise.all([importing, flushing, signingOut]);
  }
  expect(hasPendingWrites()).toBe(false);
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(saveCatalog).toHaveBeenCalledTimes(1);
  expect(state().record?.revision).toBe(2);
});

it('propagates failure to active flush and sign-out but never retains or retries the failed import', async () => {
  const { state, saveCatalog } = await setup();
  const { signOut, authSignOut } = authForSignOut();
  const entered = Promise.withResolvers<void>();
  const response = Promise.withResolvers<number>();
  const failure = new Error('No se pudo confirmar');
  saveCatalog.mockImplementationOnce(() => {
    entered.resolve();
    return response.promise;
  });

  const before = state().record;
  const importing = expect(state().importDocument(sampleDocument('catalog'))).rejects.toBe(failure);
  await entered.promise;
  const flushing = expect(flushWrites()).rejects.toBe(failure);
  const signingOut = expect(authSignOut()).rejects.toBe(failure);
  response.reject(failure);
  await Promise.all([importing, flushing, signingOut]);
  expect(state().record).toBe(before);
  expect(hasPendingWrites()).toBe(false);
  expect(signOut).not.toHaveBeenCalled();
  await state().reloadCatalog();
  await flushWrites();
  await authSignOut();
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(saveCatalog).toHaveBeenCalledTimes(1);
});

it('does not publish the BC3 before the save is confirmed or interleave edits', async () => {
  const { state, saveCatalog, actualSave } = await setup();
  const source = sampleDocument('catalog');
  const before = state().record;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  saveCatalog.mockImplementationOnce(async (...args) => {
    entered.resolve();
    await release.promise;
    return actualSave(...args);
  });

  const pending = state().importDocument(source);
  void pending.catch(() => {});
  try {
    await Promise.race([entered.promise, pending]);
    expect(state().record).toBe(before);
    await expect(state().importDocument(source, { expectedRevision: 1 })).rejects.toThrow();
    expect(() => state().addPart('Edición concurrente')).toThrow();
    await state().overwriteCatalog();
    expect(saveCatalog).toHaveBeenCalledTimes(1);
  } finally {
    release.resolve();
    await pending.catch(() => {});
  }
  await expect(pending).resolves.toEqual({ addedParts: 1, addedConcepts: 1 });
  expect(state().record?.revision).toBe(2);
});

it('rejects a stale preview revision even when it would be a no-op', async () => {
  const { state, saveCatalog } = await setup();
  const source = sampleDocument('catalog');
  await state().importDocument(source);
  const before = state().record;
  await expect(state().importDocument(source, { expectedRevision: 1 })).rejects.toBeInstanceOf(
    RevisionConflictError,
  );
  expect(state().record).toBe(before);
  expect(saveCatalog).toHaveBeenCalledTimes(1);
});

it('does not acknowledge a no-op if the server revision changed after preview', async () => {
  const { state, repository } = await setup();
  const source = sampleDocument('catalog');
  await state().importDocument(source);
  const before = state().record!;
  await repository.saveCatalog(uid, { ...before, document: { ...before.document, tree: [] } }, 2);
  await expect(state().importDocument(source)).rejects.toBeInstanceOf(RevisionConflictError);
  expect(state().record).toBe(before);
  expect(state().bc3ExportBlock).toMatchObject({ uid, catalogId: before.id, revision: 2 });
  expect(state().conflict).toBe(false);
  await state().reloadBc3Catalog(uid, () => {});
  expect(state().record?.revision).toBe(3);
  expect(state().record?.document.tree).toEqual([]);
  expect(state().bc3ExportBlock).toBeNull();
  expect(state().conflict).toBe(false);
});

it('does not flush, discard or overwrite an edit made during a BC3 server reload', async () => {
  const { state, repository, saveCatalog, flushWrites, reset } = await setup();
  const requested = Promise.withResolvers<void>();
  const response = Promise.withResolvers<NonNullable<ReturnType<typeof state>['record']>>();
  const fetch = vi.spyOn(repository, 'fetchCatalog').mockImplementationOnce(async () => {
    requested.resolve();
    return response.promise;
  });
  const before = state().record!;
  expect(state().reloadBc3Catalog).toBeTypeOf('function');
  const reloading = state().reloadBc3Catalog(uid, () => {});
  void reloading.catch(() => {});
  try {
    await requested.promise;
    state().addPart('Edición sin guardar');
    const edited = state().record;
    response.resolve({ ...before, revision: 5 });
    await expect(reloading).rejects.toThrow();
    expect(state().record).toBe(edited);
    expect(saveCatalog).not.toHaveBeenCalled();
    await expect(state().reloadBc3Catalog(uid, () => {})).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    await flushWrites();
    expect(saveCatalog).toHaveBeenCalledWith(uid, edited, before.revision);
  } finally {
    reset();
  }
});

it('rejects a chapter-only BC3 before any repository read or write', async () => {
  const { state, repository, saveCatalog } = await setup();
  const fetch = vi.spyOn(repository, 'fetchCatalog');
  const { document } = addChapter(createEmptyDocument('catalog'), 'Sin partidas');
  await expect(state().importDocument(document)).rejects.toThrow(/partida/);
  expect(fetch).not.toHaveBeenCalled();
  expect(saveCatalog).not.toHaveBeenCalled();
});

it('abandons the save if the session changed before the catalog transaction', async () => {
  const { state, reset, store, repository, saveCatalog, actualSave } = await setup();
  const source = sampleDocument('catalog');
  const before = state().record!;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  saveCatalog.mockImplementationOnce(async (...args) => {
    entered.resolve();
    await release.promise;
    return actualSave(...args);
  });

  const pending = state().importDocument(source);
  const rejected = expect(pending).rejects.toThrow(/sesión/i);
  await entered.promise;
  setSessionUid('other-session');
  reset();
  setSessionUid(uid);
  reset();
  store.setState({ record: before });
  try {
    expect(hasPendingWrites()).toBe(false);
    await flushWrites();
  } finally {
    release.resolve();
    await rejected;
  }
  expect(state().record).toBe(before);
  expect((await repository.fetchCatalog(uid))?.revision).toBe(1);
});

it('rejects pending edits rather than flushing or discarding them', async () => {
  const { state, saveCatalog, flushWrites, repository } = await setup();
  state().addPart('Edición pendiente');
  const before = state().record;
  await expect(state().importDocument(sampleDocument('catalog'))).rejects.toBeInstanceOf(
    RevisionConflictError,
  );
  expect(state().record).toBe(before);
  expect(saveCatalog).not.toHaveBeenCalled();
  await flushWrites();
  expect(catalogView((await repository.fetchCatalog(uid))!).parts.map((part) => part.name)).toEqual(
    ['Edición pendiente'],
  );
});

it('does not retry or overwrite a server conflict with the unconfirmed merge', async () => {
  const { state, repository, flushWrites, saveCatalog } = await setup();
  const before = state().record!;
  const remote = sampleDocument('catalog', { name: 'Catálogo remoto' });
  await repository.saveCatalog(uid, { ...before, document: remote }, before.revision);
  saveCatalog.mockClear();
  await expect(state().importDocument(sampleDocument('catalog'))).rejects.toBeInstanceOf(
    RevisionConflictError,
  );
  expect(state().record).toBe(before);
  expect(state().conflict).toBe(false);
  const block = state().bc3ExportBlock;
  expect(block).toMatchObject({ uid, catalogId: before.id, revision: before.revision });
  await flushWrites();
  await state().overwriteCatalog();
  expect(saveCatalog).toHaveBeenCalledTimes(1);
  expect((await repository.fetchCatalog(uid))?.document.business.name).toBe('Catálogo remoto');
  const fetchCatalog = vi.spyOn(repository, 'fetchCatalog');
  await state().reloadCatalog();
  expect(state().record?.revision).toBe(2);
  expect(state().bc3ExportBlock).toBe(block);
  fetchCatalog.mockRejectedValueOnce(new Error('Server unavailable'));
  await expect(state().reloadBc3Catalog(uid, () => {})).rejects.toThrow('Server unavailable');
  expect(fetchCatalog.mock.calls).toEqual([[uid], [uid, 'server', expect.any(Function)]]);
  expect(state().bc3ExportBlock).toBe(block);
  fetchCatalog.mockResolvedValueOnce(before);
  await expect(state().reloadBc3Catalog(uid, () => {})).rejects.toThrow(/revisión actual/);
  expect(state().bc3ExportBlock).toBe(block);
  await state().reloadBc3Catalog(uid, () => {});
  expect(fetchCatalog).toHaveBeenLastCalledWith(uid, 'server', expect.any(Function));
  expect(state().bc3ExportBlock).toBeNull();
});

it.each(['edit', 'A→B→A'])(
  'does not clear an export block when strict reload loses scope to %s',
  async (cause) => {
    const { state, repository, actualSave, reset, store } = await setup();
    const before = state().record!;
    await actualSave(uid, before, before.revision);
    await expect(state().importDocument(sampleDocument('catalog'))).rejects.toBeInstanceOf(
      RevisionConflictError,
    );
    const block = state().bc3ExportBlock;
    expect(block).toMatchObject({ uid, catalogId: before.id, revision: before.revision });
    const fresh = (await repository.fetchCatalog(uid))!;
    const response = Promise.withResolvers<typeof fresh>();
    vi.spyOn(repository, 'fetchCatalog').mockReturnValueOnce(response.promise);
    const reload = expect(state().reloadBc3Catalog(uid, () => {})).rejects.toThrow();
    try {
      if (cause === 'edit') state().addPart('Edición sin guardar');
      else {
        setSessionUid('other-session');
        setSessionUid(uid);
        // Simulate the same document id/revision in a new incarnation.
        store.setState({ record: { ...before } });
      }
      const current = state().record;
      response.resolve(fresh);
      await reload;
      expect(state().record).toBe(current);
      expect(state().bc3ExportBlock).toBe(block);
    } finally {
      reset();
    }
  },
);

it('requires a new overwrite confirmation if a newer edit arrives while reading the server', async () => {
  const catalog = await setup();
  const { state, repository, saveCatalog, actualSave } = catalog;
  const before = state().record!;
  const remote = sampleDocument('catalog', { name: 'Catálogo remoto' });
  await actualSave(uid, { ...before, document: remote }, before.revision);
  state().addPart('Primera edición');
  await expect(catalog.flushWrites()).rejects.toBeInstanceOf(RevisionConflictError);

  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const fetchCatalog = repository.fetchCatalog;
  vi.spyOn(repository, 'fetchCatalog').mockImplementationOnce(async (...args) => {
    const fresh = await fetchCatalog(...args);
    entered.resolve();
    await release.promise;
    return fresh;
  });
  const overwriting = state().overwriteCatalog();
  try {
    await entered.promise;
    state().addPart('Edición posterior');
    const latest = state().record;
    release.resolve();
    await overwriting;
    expect(state().record).toBe(latest);
    expect(state().conflict).toBe(true);
    expect(toastStore.getState().toast?.message).toMatch(/vuelve a confirmar/i);
    expect(saveCatalog).toHaveBeenCalledTimes(1);
    expect((await fetchCatalog(uid))?.revision).toBe(2);

    await state().overwriteCatalog();
    const confirmed = (await fetchCatalog(uid))!;
    expect(confirmed.revision).toBe(3);
    expect(catalogView(confirmed).parts.map(({ name }) => name)).toEqual([
      'Primera edición',
      'Edición posterior',
    ]);
  } finally {
    release.resolve();
    dismissToast();
    catalog.reset();
  }
});

it('keeps existing prices and does not write when all selected concepts already exist', async () => {
  const { state, saveCatalog, flushWrites } = await setup();
  const source = sampleDocument('catalog');
  await state().importDocument(source);
  const part = catalogView(state().record!).parts[0]!;
  state().updateConcept(part.id, part.concepts[0]!.id, { basePrice: 0, cost: 33 });
  await flushWrites();

  const extended = addItem(source, source.tree[0]!.id, {
    description: 'Partida nueva',
    unit: 'm2',
    quantity: 1,
    price: 18,
  }).document;
  await expect(state().importDocument(extended, { expectedRevision: 3 })).resolves.toEqual({
    addedParts: 0,
    addedConcepts: 1,
  });
  const beforeNoOp = state().record;
  saveCatalog.mockClear();
  await expect(state().importDocument(extended)).resolves.toEqual({
    addedParts: 0,
    addedConcepts: 0,
  });
  expect(state().record).toBe(beforeNoOp);
  expect(saveCatalog).not.toHaveBeenCalled();
  expect(catalogView(state().record!).tariffs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ description: 'Original', basePrice: 0, cost: 33 }),
      expect.objectContaining({ description: 'Partida nueva', basePrice: 18 }),
    ]),
  );
});

it('validates the combined size before calling the repository', async () => {
  const { state, saveCatalog, flushWrites } = await setup();
  const first = sampleDocument('catalog');
  const second = sampleDocument('catalog');
  const firstItem = first.concepts[first.tree[0]!.children[0]!.conceptId]!;
  const secondItem = second.concepts[second.tree[0]!.children[0]!.conceptId]!;
  firstItem.text = secondItem.text = 'a'.repeat(MAX_CONTENT_BYTES / 2);
  secondItem.summary = 'Partida diferente';
  await state().importDocument(first);
  const before = state().record;
  saveCatalog.mockClear();
  await expect(state().importDocument(second)).rejects.toBeInstanceOf(ContentTooLargeError);
  expect(state().record).toBe(before);
  await flushWrites();
  expect(saveCatalog).not.toHaveBeenCalled();
});
