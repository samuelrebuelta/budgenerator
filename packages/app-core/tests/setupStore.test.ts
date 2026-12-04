import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildStarterCatalog } from '@bg/domain/catalog/starter/buildStarterCatalog';
import { DEMO_STARTER_DATASET } from '@bg/domain/catalog/starter/demoCatalog';
import { DEMO_STARTER_DATASET_V2 } from '@bg/domain/catalog/starter/demoCatalogV2';
import {
  addCatalogConcept,
  addChapter,
  chapterSlots,
  projectCatalogParts,
  updateCatalogConcept,
} from '@bg/domain/construction-document';
import { createCatalogRepository, type CatalogRepository } from '@bg/firebase-api/catalog';
import { createProfileRepository, type ProfileRepository } from '@bg/firebase-api/profile';
import { memoryFirestore } from '../../firebase-api/tests/memoryFirestore';
import { setSessionUid } from '../src/session';
import { createCatalogStore } from '../src/stores/catalog';
import { createProfileStore } from '../src/stores/profile';
import { createSetupStore } from '../src/stores/setup';
import { RevisionConflictError } from '@bg/firebase-api/storedDocument';
import { memoryDraftStorage } from './memoryPorts';

const aliceKey = 'bg-setup-draft:alice';
const bobKey = 'bg-setup-draft:bob';
const budgetKey = 'cimbra-draft:alice:budget';
const lostAck = Object.assign(new Error('ACK perdido'), { code: 'unavailable' });

async function context({
  commit,
  skip,
  fetchProfile,
}: {
  commit?: (run: CatalogRepository['commitSetupImport']) => CatalogRepository['commitSetupImport'];
  skip?: (run: ProfileRepository['skipSetup']) => ProfileRepository['skipSetup'];
  fetchProfile?: (run: ProfileRepository['fetchProfile']) => ProfileRepository['fetchProfile'];
} = {}) {
  const memory = memoryFirestore();
  const repository = createCatalogRepository(memory);
  const profile = createProfileRepository(memory);
  const profileStore = createProfileStore({ repository: profile, normalizeLogo: async () => '' });
  const commitSetupImport = vi.fn(
    commit?.(repository.commitSetupImport) ?? repository.commitSetupImport,
  );
  const skipSetup = vi.fn(skip?.(profile.skipSetup) ?? profile.skipSetup);
  const catalog = createCatalogStore({
    repository: { ...repository, commitSetupImport },
    applySetupProfile: profileStore.applySetupProfile,
  });
  const storage = memoryDraftStorage(new Map([[budgetKey, 'presupuesto']]));
  let online = true;
  const makeSetup = (dataset = DEMO_STARTER_DATASET) =>
    createSetupStore({
      dataset,
      drafts: storage.drafts,
      catalog: catalog.store.getState(),
      profile: {
        fetchProfile: fetchProfile?.(profile.fetchProfile) ?? profile.fetchProfile,
        skipSetup,
      },
      applySetupProfile: profileStore.applySetupProfile,
      online: () => online,
    });
  await catalog.store.getState().loadCatalogs('alice', false, 'empty');
  const setup = makeSetup();
  setup.restoreDraft('alice');
  const state = setup.store.getState;
  async function review(mode: 'onboarding' | 'manual' = 'onboarding') {
    state().start(mode);
    state().setTradeIds(['electricidad']);
    state().setStep('review');
    await state().refreshPreview();
  }
  return {
    ...setup,
    state,
    review,
    makeSetup,
    catalog,
    repository,
    profile,
    profileStore,
    storage,
    commitSetupImport,
    skipSetup,
    setOnline: (value: boolean) => {
      online = value;
    },
  };
}

async function saveRemoteEdit(repository: CatalogRepository) {
  const current = (await repository.fetchCatalog('alice'))!;
  const chapter = addChapter(current.document, 'Electricidad');
  const { document } = addCatalogConcept(chapter.document, chapter.chapterId, {
    description: 'Punto de luz sencillo con interruptor',
    unit: 'ud',
    price: 0,
    cost: 0,
  });
  await repository.saveCatalog('alice', { ...current, document }, current.revision);
}

describe('configuración compartida por oficio', () => {
  beforeEach(() => setSessionUid('alice'));

  it('restores_step_selection_exclusions_level_and_name', async () => {
    const { state, makeSetup, storage } = await context();
    state().start('onboarding');
    state().setCompanyName('Obras Norte');
    state().setTradeIds(['electricidad', 'carpinteria-madera', 'electricidad', 'no-existe']);
    state().setChapterExcluded('carpinteria-madera', true);
    state().setItemExcluded('ELE010', true);
    state().setPriceAdjustment(15);
    state().setStep('trades');
    state().setStep('review');
    await state().refreshPreview();
    const restarted = makeSetup();
    restarted.restoreDraft('bob');
    expect(restarted.store.getState().draft).toBeNull();
    restarted.restoreDraft('alice');
    expect(restarted.store.getState()).toMatchObject({
      draft: {
        datasetKind: 'demo',
        version: 1,
        step: 'review',
        mode: 'onboarding',
        companyName: 'Obras Norte',
        selection: {
          tradeIds: ['electricidad', 'carpinteria-madera'],
          excludedChapterIds: ['carpinteria-madera'],
          excludedItemCodes: ['ELE010'],
          priceAdjustment: 15,
        },
      },
      previewRevision: null,
      preview: null,
      phase: 'editing',
      error: null,
    });
    expect(JSON.parse(storage.items.get(aliceKey)!)).toEqual(restarted.store.getState().draft);
  });

  it('retains_only_exclusions_still_applicable_after_trade_change', async () => {
    const { state } = await context();
    state().start('manual');
    state().setTradeIds(['reformas-integrales']);
    state().setChapterExcluded('demoliciones', true);
    state().setChapterExcluded('electricidad', true);
    state().setItemExcluded('DEM010', true);
    state().setItemExcluded('ELE010', true);
    state().setTradeIds(['electricidad']);
    expect(state().draft?.selection).toMatchObject({
      excludedChapterIds: ['electricidad'],
      excludedItemCodes: ['ELE010'],
    });
  });

  it('uses the same partial chapter membership for drafts, review and reactivation', async () => {
    const { makeSetup } = await context();
    const setup = makeSetup({
      ...DEMO_STARTER_DATASET,
      trades: DEMO_STARTER_DATASET.trades.map((trade) =>
        trade.id === 'electricidad'
          ? { ...trade, itemCodesByChapter: { electricidad: ['ELE020', 'ELE010'] } }
          : trade,
      ),
    });
    setup.restoreDraft('alice');
    const state = setup.store.getState;
    state().start('manual');
    state().setTradeIds(['reformas-integrales']);
    state().setItemExcluded('ELE010', true);
    state().setItemExcluded('ELE030', true);
    state().setTradeIds(['electricidad']);
    expect(state().draft?.selection.excludedItemCodes).toEqual(['ELE010']);
    await state().refreshPreview();
    expect(state().preview?.chapters[0]?.items.map(({ code }) => code)).toEqual([
      'ELE010',
      'ELE020',
    ]);
    expect(state().preview?.itemCount).toBe(1);
    state().setItemExcluded('ELE010', false);
    state().setItemExcluded('ELE030', false);
    expect(state().preview?.itemCount).toBe(2);
  });

  it('reviews the candidate against the current revision without replacing zero or custom prices', async () => {
    const { makeSetup, repository, commitSetupImport } = await context();
    const current = (await repository.fetchCatalog('alice', 'server'))!;
    const { document } = buildStarterCatalog(
      {
        tradeIds: ['electricidad'],
        excludedChapterIds: [],
        excludedItemCodes: [],
        priceAdjustment: 0,
      },
      DEMO_STARTER_DATASET,
    );
    const [first, second] = projectCatalogParts(document)[0]!.concepts;
    const zero = updateCatalogConcept(document, first!.id, { price: 0, cost: 0 });
    const edited = updateCatalogConcept(zero, second!.id, { price: 123.45, cost: 45.67 });
    await repository.saveCatalog('alice', { ...current, document: edited }, current.revision);
    const before = (await repository.fetchCatalog('alice', 'server'))!;

    const setup = makeSetup(DEMO_STARTER_DATASET_V2);
    setup.restoreDraft('alice');
    const state = setup.store.getState;
    state().start('manual');
    state().setTradeIds(['electricidad']);
    state().setStep('review');
    await state().refreshPreview();
    expect(state().previewRevision).toBe(before.revision);
    expect(state().preview).toMatchObject({
      itemCount: 34,
      addedConcepts: 29,
      overlappingItems: 5,
    });
    expect(state().preview?.existingPrices.get('ELE010')).toBe(0);
    expect(state().preview?.existingPrices.get('ELE020')).toBe(123.45);
    expect(commitSetupImport).not.toHaveBeenCalled();
    expect(await repository.fetchCatalog('alice', 'server')).toEqual(before);
  });

  it('revisa una edición nueva con IDs válidos, sin reutilizar exclusiones ni revisión obsoletas', async () => {
    const { state, makeSetup } = await context();
    state().start('manual');
    state().setTradeIds(['reformas-integrales', 'electricidad']);
    state().setChapterExcluded('demoliciones', true);
    state().setItemExcluded('DEM010', true);
    state().setItemExcluded('ELE010', true);
    state().setPriceAdjustment(-20);
    state().setPriceAdjustment(17);
    state().setStep('review');
    const updated = makeSetup({
      ...DEMO_STARTER_DATASET,
      version: 2,
      trades: DEMO_STARTER_DATASET.trades.filter(({ id }) => id === 'electricidad'),
    });
    updated.restoreDraft('alice');
    expect(updated.store.getState()).toMatchObject({
      draft: {
        version: 2,
        selection: {
          tradeIds: ['electricidad'],
          excludedChapterIds: [],
          excludedItemCodes: ['ELE010'],
          priceAdjustment: -20,
        },
      },
      notice: expect.stringMatching(/actualizado/),
      previewRevision: null,
    });
    await expect(updated.store.getState().completeSetup()).rejects.toThrow(/revis/i);
  });

  it.each([
    '{',
    '{"datasetKind":"official","version":1}',
    '{"datasetKind":"demo","version":1,"mode":"onboarding","step":"review","companyName":"X","selection":[]}',
  ])('ignora un borrador inválido o ajeno a la edición: %s', async (value) => {
    const { makeSetup, storage } = await context();
    storage.items.set(aliceKey, value);
    const restarted = makeSetup();
    expect(() => restarted.restoreDraft('alice')).not.toThrow();
    expect(restarted.store.getState().draft).toBeNull();
  });

  it('offline_and_failed_commit_do_not_clear_draft', async () => {
    const { state, review, storage, profile, commitSetupImport, skipSetup, setOnline } =
      await context({
        commit: () => async () => {
          throw Object.assign(new Error('permisos'), { code: 'permission-denied' });
        },
      });
    await review();
    const saved = storage.items.get(aliceKey);
    setOnline(false);
    await expect(state().completeSetup()).rejects.toThrow(/sin conexión/i);
    await expect(state().skipSetup()).rejects.toThrow(/sin conexión/i);
    expect(commitSetupImport).not.toHaveBeenCalled();
    expect(skipSetup).not.toHaveBeenCalled();
    expect(state().error).toMatch(/sin conexión/i);
    setOnline(true);
    await expect(state().completeSetup()).rejects.toThrow('permisos');
    expect(state()).toMatchObject({
      phase: 'error',
      previewRevision: 1,
      error: expect.stringMatching(/permiso/i),
    });
    expect(storage.items.get(aliceKey)).toBe(saved);
    expect(await profile.fetchProfile('alice', 'server')).toBeNull();
  });

  it('double_tap_and_skip_while_submitting_share_one_attempt', async () => {
    const { state, review, profile, commitSetupImport, skipSetup, storage } = await context();
    await review();
    state().setCompanyName('  Obras Norte  ');
    const first = state().completeSetup();
    expect(state().completeSetup()).toBe(first);
    await expect(state().skipSetup()).rejects.toThrow(/en curso/i);
    await expect(first).resolves.toEqual({ kind: 'imported', addedParts: 1, addedConcepts: 5 });
    expect(commitSetupImport).toHaveBeenCalledTimes(1);
    expect(skipSetup).not.toHaveBeenCalled();
    expect(await profile.fetchProfile('alice', 'server')).toMatchObject({
      name: 'Obras Norte',
      trades: ['electricidad'],
      setup: { status: 'completed', version: 1 },
    });
    expect(storage.items.has(aliceKey)).toBe(false);
    expect(storage.items.get(budgetKey)).toBe('presupuesto');
  });

  it('no envía operaciones sin sesión ni permite omitir un flujo manual', async () => {
    const { state, review, commitSetupImport, skipSetup } = await context();
    await review('manual');
    await expect(state().skipSetup()).rejects.toThrow();
    setSessionUid(null);
    await expect(state().completeSetup()).rejects.toThrow(/sesión/i);
    expect(commitSetupImport).not.toHaveBeenCalled();
    expect(skipSetup).not.toHaveBeenCalled();
  });

  it('permite omitir una sola vez en el alta y no pierde un borrador más reciente de otra pestaña', async () => {
    const { state, storage, profile, profileStore, skipSetup } = await context();
    await profileStore.store.getState().loadProfile('alice');
    profileStore.store.getState().updateProfile({ name: 'Edición local' });
    state().start('onboarding');
    const pending = state().skipSetup();
    expect(state().skipSetup()).toBe(pending);
    const newer = JSON.stringify({ ...state().draft, companyName: 'Otra pestaña' });
    storage.items.set(aliceKey, newer);
    storage.items.set(bobKey, 'otra cuenta');
    await expect(pending).resolves.toBe('skipped');
    expect(await profile.fetchProfile('alice', 'server')).toEqual({ setup: { status: 'skipped' } });
    expect(profileStore.store.getState()).toMatchObject({
      profile: { setup: { status: 'skipped' }, name: 'Edición local' },
      dirty: true,
    });
    expect(skipSetup).toHaveBeenCalledTimes(1);
    expect(storage.items.get(aliceKey)).toBe(newer);
    expect(storage.items.get(bobKey)).toBe('otra cuenta');
  });

  it.each([
    ['onboarding', 'completeSetup'],
    ['manual', 'completeSetup'],
    ['onboarding', 'refreshPreview'],
  ] as const)('lost_response_reconciles_before_retry (%s, %s)', async (mode, recover) => {
    let failReads = false;
    const {
      state,
      review,
      profile,
      profileStore,
      repository,
      catalog,
      storage,
      commitSetupImport,
    } = await context({
      commit:
        (run) =>
        async (...args) => {
          await run(...args);
          failReads = true;
          throw lostAck;
        },
      fetchProfile:
        (run) =>
        async (...args) => {
          if (failReads) throw lostAck;
          return run(...args);
        },
    });
    await profile.saveProfile('alice', { phone: 'Teléfono remoto' });
    await profileStore.store.getState().loadProfile('alice');
    profileStore.store.getState().updateProfile({ phone: 'Teléfono sin guardar' });
    await review(mode);
    if (mode === 'onboarding') state().setCompanyName('Obras Norte');
    const saveProfile = vi.spyOn(profile, 'saveProfile');
    await expect(state().completeSetup()).rejects.toBe(lostAck);
    expect(storage.items.has(aliceKey)).toBe(true);
    expect(state()).toMatchObject({ phase: 'error', previewRevision: 1 });
    expect(profileStore.store.getState().profile.setup).toBeUndefined();
    const saved = await profile.fetchProfile('alice', 'server');
    failReads = false;
    await expect(state()[recover]()).resolves.toEqual(
      recover === 'refreshPreview'
        ? undefined
        : mode === 'onboarding'
          ? { kind: 'already-settled' }
          : { kind: 'imported', addedParts: 0, addedConcepts: 0 },
    );
    expect(commitSetupImport).toHaveBeenCalledTimes(1);
    expect(saveProfile).not.toHaveBeenCalled();
    const confirmed = await profile.fetchProfile('alice', 'server');
    expect(confirmed).toEqual(saved);
    expect(confirmed).toMatchObject({
      setup: { status: 'completed' },
      trades: ['electricidad'],
      phone: 'Teléfono remoto',
    });
    expect(profileStore.store.getState()).toMatchObject({
      profile: {
        setup: confirmed?.setup,
        trades: ['electricidad'],
        phone: 'Teléfono sin guardar',
      },
      dirty: true,
      draftPatch: { phone: 'Teléfono sin guardar' },
    });
    if (mode === 'onboarding') {
      expect(confirmed?.name).toBe('Obras Norte');
      expect(profileStore.store.getState().profile.name).toBe('Obras Norte');
    }
    expect((await repository.fetchCatalog('alice'))?.revision).toBe(2);
    expect(catalog.store.getState().record?.revision).toBe(2);
    expect(storage.items.has(aliceKey)).toBe(false);
    expect(state().notice).toMatch(mode === 'onboarding' ? /Ya se configuró/ : /ya están/);
  });

  it.each(['bob', 'alice'])(
    'no publica el perfil ni cierra el borrador si la recuperación termina en otra sesión (%s)',
    async (nextUid) => {
      const readStarted = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let readMode: 'normal' | 'fail' | 'wait' = 'normal';
      const {
        state,
        review,
        profile,
        profileStore,
        repository,
        reset,
        storage,
        commitSetupImport,
      } = await context({
        commit:
          (run) =>
          async (...args) => {
            await run(...args);
            readMode = 'fail';
            throw lostAck;
          },
        fetchProfile:
          (run) =>
          async (...args) => {
            expect(args[1]).toBe('server');
            if (readMode === 'fail') throw lostAck;
            const saved = await run(...args);
            if (readMode === 'wait') {
              readStarted.resolve();
              await release.promise;
            }
            return saved;
          },
      });
      await review();
      state().setCompanyName('Primera A');
      await expect(state().completeSetup()).rejects.toBe(lostAck);
      readMode = 'wait';
      const pending = expect(state().refreshPreview()).rejects.toThrow(/sesión/i);
      await readStarted.promise;
      setSessionUid('bob');
      if (nextUid !== 'bob') setSessionUid(nextUid);
      reset();
      profileStore.reset();
      profileStore.store.getState().updateProfile({ name: 'Nombre local de la nueva sesión' });
      state().start('onboarding');
      state().setCompanyName('Borrador de la nueva sesión');
      const draftKey = `bg-setup-draft:${nextUid}`;
      const draft = storage.items.get(draftKey);
      release.resolve();
      await pending;

      expect(commitSetupImport).toHaveBeenCalledTimes(1);
      expect(await profile.fetchProfile('alice', 'server')).toMatchObject({
        name: 'Primera A',
        setup: { status: 'completed' },
      });
      expect((await repository.fetchCatalog('alice', 'server'))?.revision).toBe(2);
      expect(profileStore.store.getState()).toMatchObject({
        dirty: true,
        draftPatch: { name: 'Nombre local de la nueva sesión' },
      });
      expect(profileStore.store.getState().profile.setup).toBeUndefined();
      expect(state().phase).toBe('editing');
      expect(storage.items.get(draftKey)).toBe(draft);
    },
  );

  it('reconcilia al recuperar un ACK perdido al omitir sin reescribir', async () => {
    const { state, skipSetup, storage } = await context({
      skip:
        (run) =>
        async (...args) => {
          await run(...args);
          throw lostAck;
        },
    });
    state().start('onboarding');
    await expect(state().skipSetup()).resolves.toBe('already-settled');
    expect(skipSetup).toHaveBeenCalledTimes(1);
    expect(state().phase).toBe('done');
    expect(storage.items.has(aliceKey)).toBe(false);
  });

  it('conserva un resultado terminal si falla la lectura posterior del perfil', async () => {
    const { state, profile } = await context({
      fetchProfile: () => async () => {
        throw lostAck;
      },
    });
    await profile.skipSetup('alice');
    state().start('onboarding');
    await expect(state().skipSetup()).resolves.toBe('already-settled');
    expect(state().phase).toBe('done');
  });

  it.each([false, true])(
    'omitir no escribe ni borra el borrador si otra pestaña añade una partida (conflicto visible: %s)',
    async (alreadyConflicted) => {
      const { state, review, repository, profile, storage } = await context();
      await review();
      state().setItemExcluded('ELE020', true);
      const draft = state().draft;
      const saved = storage.items.get(aliceKey);
      await saveRemoteEdit(repository);
      if (alreadyConflicted)
        await expect(state().completeSetup()).rejects.toBeInstanceOf(RevisionConflictError);

      await expect(state().skipSetup()).rejects.toBeInstanceOf(RevisionConflictError);
      expect(await profile.fetchProfile('alice', 'server')).toBeNull();
      expect((await repository.fetchCatalog('alice', 'server'))?.revision).toBe(2);
      expect(state()).toMatchObject({ phase: 'conflict', previewRevision: 1, draft });
      expect(storage.items.get(aliceKey)).toBe(saved);
    },
  );

  it('omitir no reinicia ni reemplaza el aviso de un conflicto ya visible', async () => {
    const { state, review, repository, skipSetup, store } = await context();
    await review();
    await saveRemoteEdit(repository);
    await expect(state().refreshPreview()).rejects.toThrow(/manual/i);
    const previous = state();
    const publish = vi.fn();
    const unsubscribe = store.subscribe(publish);

    try {
      await expect(state().skipSetup()).rejects.toBeInstanceOf(RevisionConflictError);
      expect(state()).toBe(previous);
      expect(publish).not.toHaveBeenCalled();
      expect(skipSetup).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('conflict_refetches_without_overwrite_and_requires_second_confirmation', async () => {
    const { state, review, repository, commitSetupImport, storage } = await context();
    await review('manual');
    state().setItemExcluded('ELE020', true);
    state().setPriceAdjustment(15);
    expect(state().preview).toMatchObject({ addedConcepts: 4, overlappingItems: 0 });
    await saveRemoteEdit(repository);
    await expect(state().completeSetup()).rejects.toThrow();
    expect(state()).toMatchObject({ phase: 'conflict', previewRevision: 1 });
    expect(storage.items.has(aliceKey)).toBe(true);
    await expect(state().completeSetup()).rejects.toThrow(/revis/i);
    expect(commitSetupImport).toHaveBeenCalledTimes(1);
    await state().refreshPreview();
    expect(state()).toMatchObject({
      phase: 'editing',
      previewRevision: 2,
      preview: { addedConcepts: 3, overlappingItems: 1 },
    });
    expect(commitSetupImport).toHaveBeenCalledTimes(1);
    await expect(state().completeSetup()).resolves.toEqual({
      kind: 'imported',
      addedParts: 0,
      addedConcepts: 3,
    });
    const saved = (await repository.fetchCatalog('alice'))!.document;
    expect(
      chapterSlots(saved)[0]!.items.map(({ conceptId }) => saved.concepts[conceptId]!.prices[0]),
    ).toEqual(['0', '503.7', '10.24', '35.65']);
  });

  it('no confirma una revisión manual que solo incluye la partida protegida', async () => {
    const { state, review, repository, profile, commitSetupImport } = await context();
    await saveRemoteEdit(repository);
    await review('manual');
    for (const code of ['ELE020', 'ELE030', 'ELE040', 'ELE050'])
      state().setItemExcluded(code, true);
    expect(state().preview).toMatchObject({ itemCount: 1, addedConcepts: 0 });
    await expect(state().completeSetup()).rejects.toThrow(
      'Estas partidas ya están en tu catálogo.',
    );
    expect(commitSetupImport).not.toHaveBeenCalled();
    expect(await profile.fetchProfile('alice', 'server')).toBeNull();
    expect((await repository.fetchCatalog('alice', 'server'))?.revision).toBe(2);
    state().setItemExcluded('ELE020', false);
    await expect(state().completeSetup()).resolves.toMatchObject({ addedConcepts: 1 });
  });

  it('un catálogo sembrado tras abrir el alta exige elegir revisión manual de forma explícita', async () => {
    const { state, review, repository, commitSetupImport, profile } = await context();
    await review();
    await saveRemoteEdit(repository);
    await expect(state().completeSetup()).rejects.toThrow();
    await expect(state().refreshPreview()).rejects.toThrow(/manual/i);
    expect(state().phase).toBe('conflict');
    expect(await profile.fetchProfile('alice', 'server')).toBeNull();
    state().start('manual');
    expect(state().draft?.selection.tradeIds).toEqual(['electricidad']);
    await state().refreshPreview();
    expect(commitSetupImport).toHaveBeenCalledTimes(1);
    await expect(state().completeSetup()).resolves.toMatchObject({ addedConcepts: 4 });
  });

  it('bloquea el alta si la primera revisión estricta ya encuentra partidas', async () => {
    const { state, review, repository, commitSetupImport } = await context();
    await saveRemoteEdit(repository);
    await expect(review()).rejects.toThrow(/manual/i);
    expect(state()).toMatchObject({ phase: 'conflict', previewRevision: null });
    await expect(state().completeSetup()).rejects.toThrow(/revis/i);
    expect(commitSetupImport).not.toHaveBeenCalled();
  });

  it('un terminal remoto gana al alta sin reimportar la selección perdedora', async () => {
    const { state, review, repository, profile, storage } = await context();
    await review();
    await profile.skipSetup('alice');
    await expect(state().completeSetup()).resolves.toEqual({ kind: 'already-settled' });
    expect(state()).toMatchObject({
      phase: 'done',
      notice: expect.stringMatching(/Ya se configuró/),
    });
    expect(storage.items.has(aliceKey)).toBe(false);
    expect((await repository.fetchCatalog('alice'))?.revision).toBe(1);
  });

  it('al detectar que otro dispositivo completó el alta, actualiza el catálogo sin reimportar', async () => {
    const { state, review, repository, profile, catalog, commitSetupImport, storage } =
      await context();
    await review();
    const otherCatalog = createCatalogStore({ repository });
    const otherProfile = createProfileStore({ repository: profile, normalizeLogo: async () => '' });
    const other = createSetupStore({
      dataset: DEMO_STARTER_DATASET,
      drafts: memoryDraftStorage().drafts,
      catalog: otherCatalog.store.getState(),
      profile,
      applySetupProfile: otherProfile.applySetupProfile,
      online: () => true,
    });
    other.store.getState().start('onboarding');
    other.store.getState().setTradeIds(['carpinteria-madera']);
    other.store.getState().setStep('review');
    await other.store.getState().refreshPreview();
    await other.store.getState().completeSetup();
    const committedRevision = (await repository.fetchCatalog('alice'))!.revision;
    await state().refreshPreview();
    expect(state()).toMatchObject({
      phase: 'done',
      notice: expect.stringMatching(/Ya se configuró/),
    });
    expect(catalog.store.getState().record?.revision).toBe(committedRevision);
    expect(commitSetupImport).not.toHaveBeenCalled();
    expect(storage.items.has(aliceKey)).toBe(false);
  });

  it('una lectura tardía del perfil de A no inicia una lectura de catálogo en B', async () => {
    const profileRead = Promise.withResolvers<void>();
    const { state, reset, restoreDraft, storage, catalog } = await context({
      fetchProfile:
        (run) =>
        async (...args) => {
          await profileRead.promise;
          return run(...args);
        },
    });
    const readCatalog = vi.spyOn(catalog.store.getState(), 'readSetupCatalog');
    state().start('onboarding');
    const pending = state().refreshPreview();
    const finished = expect(pending).rejects.toThrow(/sesión/i);
    await Promise.resolve();
    setSessionUid('bob');
    reset();
    restoreDraft('bob');
    state().start('manual');
    const bobDraft = storage.items.get(bobKey);
    profileRead.resolve();
    await finished;
    expect(readCatalog).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ phase: 'editing', error: null, draft: { mode: 'manual' } });
    expect(storage.items.get(bobKey)).toBe(bobDraft);
  });

  it('una segunda importación manual sin añadidos informa del solape y no cambia la revisión', async () => {
    const { state, review, repository } = await context();
    await review('manual');
    await state().completeSetup();
    await review('manual');
    await expect(state().completeSetup()).rejects.toThrow(/ya están/);
    expect(state().error).toMatch(/ya están/);
    expect((await repository.fetchCatalog('alice'))?.revision).toBe(2);
  });

  it.each(['result', 'failure'] as const)(
    'late_a_result_never_mutates_b_or_new_a_session (%s)',
    async (outcome) => {
      const old = Promise.withResolvers<void>();
      const current = Promise.withResolvers<void>();
      let sent = 0;
      const { state, review, reset, restoreDraft, storage, catalog } = await context({
        commit:
          (run) =>
          async (...args) => {
            if (++sent === 1) {
              await old.promise;
              if (outcome === 'failure') throw lostAck;
              return {
                result: { kind: 'imported', addedParts: 1, addedConcepts: 5 },
                catalog: null,
                profile: null,
              };
            }
            await current.promise;
            return run(...args);
          },
      });
      await review();
      const first = state()
        .completeSetup()
        .catch((error: unknown) => error);
      await vi.waitFor(() => expect(sent).toBe(1));
      setSessionUid('bob');
      reset();
      catalog.reset();
      restoreDraft('bob');
      state().start('manual');
      state().setCompanyName('B');
      const bob = storage.items.get(bobKey);
      setSessionUid('alice');
      reset();
      catalog.reset();
      await catalog.store.getState().loadCatalogs('alice', false, 'empty');
      restoreDraft('alice');
      await review();
      state().setCompanyName('Nueva A');
      const newAlice = storage.items.get(aliceKey);
      const second = state().completeSetup();
      await vi.waitFor(() => expect(sent).toBe(2));
      old.resolve();
      await first;
      expect(state().phase).toBe('submitting');
      expect(state().completeSetup()).toBe(second);
      expect(storage.items.get(aliceKey)).toBe(newAlice);
      expect(storage.items.get(bobKey)).toBe(bob);
      current.resolve();
      await expect(second).resolves.toMatchObject({ kind: 'imported' });
    },
  );
});
