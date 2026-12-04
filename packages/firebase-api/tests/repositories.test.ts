import { describe, expect, it, vi } from 'vitest';
import {
  addChapter,
  confirmPriceReview,
  createEmptyDocument,
  documentTotals,
  inspectPriceReview,
  updateCatalogConcept,
} from '@bg/domain/construction-document';
import { catalogView } from '@bg/domain/catalog/record';
import { setIdGenerator } from '@bg/domain/lib/utils';
import { publicBudgetReviewContext, sharedBudgetView } from '@bg/domain/budget/publicBudget';
import type { BudgetRecord } from '@bg/domain/budget/record';
import type { AuthUserLike } from '../src/authPort';
import { createAuthRepository } from '../src/auth';
import {
  createBudgetAcceptanceRepository,
  createBudgetRepository,
  trackAuthRevision,
  type BudgetShareTarget,
} from '../src/budget';
import { createCatalogRepository } from '../src/catalog';
import type { DocumentReferenceLike, FirestoreSdk, MutationGuard } from '../src/firestorePort';
import type { FunctionsPort } from '../src/functionsPort';
import { createNotificationsRepository } from '../src/notifications';
import { createProfileRepository } from '../src/profile';
import { createTemplateRepository } from '../src/template';
import { createUserRepository } from '../src/user';
import { RevisionConflictError } from '../src/storedDocument';
import { budgetRecord, sampleDocument, user } from '../../domain/tests/fixtures';
import { memoryFirestore } from './memoryFirestore';

/** Guard that records what it wrapped, like the web's `guardNetworkMutation`. */
function recordingGuard() {
  const calls: string[] = [];
  const guard: MutationGuard =
    (operation) =>
    async (...args) => {
      calls.push('guarded');
      return operation(...args);
    };
  return { guard, calls };
}

function observeBudgetCreation() {
  const firestore = memoryFirestore();
  const writes: string[] = [];
  const { sdk, data } = firestore;
  data.set('users/alice', { ...user(), totalBudgetsCreated: 2, lastCreatedBudgetId: 'anterior' });
  data.set('users/alice/leads/source', { contact: { name: 'Ficticio' }, budgetId: 'borrado' });
  const observe: FirestoreSdk['runTransaction'] = (db, run) =>
    sdk.runTransaction(db, (tx) =>
      run({
        ...tx,
        set(ref, value) {
          writes.push(ref.path);
          return tx.set(ref, value);
        },
        update(ref, value) {
          writes.push(ref.path);
          return tx.update(ref, value);
        },
      }),
    );
  const runTransaction = vi.fn(observe);
  const getDoc = vi.fn(sdk.getDoc);
  const getDocFromServer = vi.fn(sdk.getDocFromServer);
  const budgets = createBudgetRepository({
    ...firestore,
    sdk: { ...sdk, runTransaction, getDoc, getDocFromServer },
    currentUid: () => 'alice',
  });
  return { budgets, data, writes, runTransaction, getDoc, getDocFromServer };
}

function budgetWithUnitCost(cost: string) {
  const document = sampleDocument('budget', { budgetNumber: '   ', name: 'a'.repeat(210) });
  const item = document.tree[0]!.children[0]!;
  item.quantity = '100';
  document.concepts[item.conceptId]!.cost = cost;
  return document;
}

const company = { name: '', cif: '', address: '', phone: '', email: '' };

function expectedShare(record: BudgetRecord, sessionRevision = 0): BudgetShareTarget {
  return {
    scope: {
      uid: 'alice',
      sessionRevision,
      authRevision: 0,
      documentId: record.id,
      documentRevision: record.revision,
    },
    document: record.document,
    currentRecord: () => record,
  };
}

describe('repositorios con el SDK inyectado', () => {
  it('omitir distingue un catálogo no vacío de una decisión ya confirmada', async () => {
    const memory = memoryFirestore();
    const catalog = createCatalogRepository(memory);
    const profile = createProfileRepository(memory);
    await catalog.ensureCatalog('alice', sampleDocument('catalog'));
    await expect(profile.skipSetup('alice')).rejects.toBeInstanceOf(RevisionConflictError);
    expect(await profile.fetchProfile('alice', 'server')).toBeNull();

    const source = sampleDocument('catalog');
    const newSource = updateCatalogConcept(source, source.tree[0]!.children[0]!.conceptId, {
      description: 'Partida que aún no está en el catálogo',
    });
    await catalog.commitSetupImport('alice', newSource, {
      expectedRevision: 1,
      mode: 'manual',
      tradeIds: ['pintura'],
      version: 1,
    });
    await expect(profile.skipSetup('alice')).resolves.toBe('already-settled');
    expect(await profile.fetchProfile('alice', 'server')).toMatchObject({
      setup: { status: 'completed' },
    });
  });

  it('omitir exige la revisión presentada incluso si la edición remota no añadió partidas', async () => {
    const memory = memoryFirestore();
    const catalog = createCatalogRepository(memory);
    const profile = createProfileRepository(memory);
    const current = await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    const { document } = addChapter(current.document, 'Capítulo todavía vacío');
    await catalog.saveCatalog('alice', { ...current, document }, current.revision);
    await expect(profile.skipSetup('alice', () => true, current.revision)).rejects.toBeInstanceOf(
      RevisionConflictError,
    );
    expect(await profile.fetchProfile('alice', 'server')).toBeNull();
    await expect(profile.skipSetup('alice', () => true, 2)).resolves.toBe('skipped');
  });

  it('omitir comprueba que la sesión sigue vigente después de leer un chunk en la transacción', async () => {
    const memory = memoryFirestore();
    const catalog = createCatalogRepository(memory);
    await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    let active = true;
    const profile = createProfileRepository({
      ...memory,
      sdk: {
        ...memory.sdk,
        runTransaction: (db, run) =>
          memory.sdk.runTransaction(db, (transaction) =>
            run({
              ...transaction,
              async get(ref) {
                const snap = await transaction.get(ref);
                if (ref.path === 'users/alice/catalog/main/content/0') active = false;
                return snap;
              },
            }),
          ),
      },
    });
    await expect(profile.skipSetup('alice', () => active)).rejects.toThrow(/sesión/i);
    expect(await profile.fetchProfile('alice', 'server')).toBeNull();
  });

  it('reconcilia un rechazo de la escritura obsoleta si otra alta ya ganó, sin reenviar la transacción', async () => {
    const memory = memoryFirestore();
    const winner = createCatalogRepository(memory);
    await winner.ensureCatalog('alice', createEmptyDocument('catalog'));
    const source = sampleDocument('catalog');
    const request = {
      mode: 'onboarding' as const,
      expectedRevision: 1,
      version: 1,
      tradeIds: ['pintura'],
    };
    const runTransaction = vi.fn(async () => {
      await winner.commitSetupImport('alice', source, request);
      throw Object.assign(new Error('Escritura obsoleta rechazada'), { code: 'permission-denied' });
    });
    const loser = createCatalogRepository({ ...memory, sdk: { ...memory.sdk, runTransaction } });

    await expect(
      loser.commitSetupImport('alice', source, { ...request, tradeIds: ['fontaneria'] }),
    ).resolves.toMatchObject({
      result: { kind: 'already-settled' },
      catalog: { revision: 2 },
      profile: { trades: ['pintura'], setup: { status: 'completed' } },
    });
    expect(runTransaction).toHaveBeenCalledTimes(1);
  });

  it('crea, guarda con revisión optimista y borra un presupuesto con sus fragmentos', async () => {
    const store = memoryFirestore();
    store.data.set('users/alice', user('alice'));
    const { guard, calls } = recordingGuard();
    const budgets = createBudgetRepository({
      ...store,
      guardMutation: guard,
      currentUid: () => 'alice',
    });

    const created = await budgets.createBudget('alice', budgetRecord('b1', { projectId: 'stale' }));
    expect(created.record).toMatchObject({ id: 'b1', revision: 1, number: 1 });
    expect(created.userData.totalBudgetsCreated).toBe(1);
    expect(store.data.get('users/alice/budgets/b1')).toMatchObject({ revision: 1, number: 1 });

    const [loaded] = await budgets.fetchBudgets('alice');
    expect(created.record).toEqual(loaded);

    await expect(budgets.saveBudget('alice', created.record, 1)).resolves.toBe(2);
    await expect(budgets.saveBudget('alice', created.record, 1)).rejects.toBeInstanceOf(
      RevisionConflictError,
    );

    await budgets.deleteBudgetDoc('alice', 'b1');
    expect([...store.data.keys()].filter((key) => key.includes('budgets/b1'))).toEqual([]);
    expect(calls).toEqual(['guarded', 'guarded', 'guarded', 'guarded']);
  });

  it('BG-018: al reintentar un alta con el mismo ID devuelve solo lo persistido', async () => {
    const firestore = memoryFirestore();
    firestore.data.set('users/alice', { ...user('alice'), totalBudgetsCreated: 2 });
    const budgets = createBudgetRepository({ ...firestore, currentUid: () => 'alice' });
    const first = budgetRecord('b1', {
      document: sampleDocument('budget', { clientName: 'Cliente original' }),
    });
    await budgets.createBudget('alice', first);

    const revised = addChapter(first.document, 'Capítulo sin guardar').document;
    const retry = await budgets.createBudget('alice', {
      ...first,
      document: { ...revised, business: { ...revised.business, clientName: 'Cliente revisado' } },
    });

    const [persisted] = await budgets.fetchBudgets('alice');
    expect(persisted).toMatchObject({
      id: 'b1',
      number: 3,
      document: { business: { clientName: 'Cliente original' }, tree: first.document.tree },
    });
    expect(firestore.data.get('users/alice')?.totalBudgetsCreated).toBe(3);
    expect(retry.record).toEqual(persisted);
  });

  it.each([undefined, 'source'] as const)(
    'BG-018: rechaza el coste derivado infinito del alta sin programar escrituras (solicitud %s)',
    async (sourceLeadId) => {
      const { budgets, data, writes } = observeBudgetCreation();
      const before = structuredClone(data);
      const document = budgetWithUnitCost('1e308');
      expect(documentTotals(document)).toMatchObject({ valid: true, cost: Infinity });

      const result = await budgets
        .createBudget('alice', budgetRecord('b1', { document, sourceLeadId }))
        .catch((error: unknown) => error);

      expect
        .soft(result)
        .toMatchObject({ name: 'BudgetReadError', stage: 'content', code: 'invalid' });
      expect.soft(writes, 'ningún set/update, ni dentro de una transacción abortada').toEqual([]);
      expect.soft(data, 'raíz, chunks, cuota, última alta y solicitud intactos').toEqual(before);
    },
  );

  it('BG-018: rechaza una fecha no canónica de la raíz antes de programar escrituras', async () => {
    const { budgets, data, writes } = observeBudgetCreation();
    const before = structuredClone(data);
    const document = sampleDocument('budget', { date: '2026-02-31' });
    const result = await budgets
      .createBudget('alice', budgetRecord('b1', { document, sourceLeadId: 'source' }))
      .catch((error: unknown) => error);

    expect
      .soft(result)
      .toMatchObject({ name: 'BudgetReadError', stage: 'root.shape', code: 'invalid' });
    expect.soft(writes).toEqual([]);
    expect.soft(data).toEqual(before);
  });

  it('BG-018: confirma ocho chunks válidos, normaliza el alta y enlaza sin duplicar la última plaza', async () => {
    const { budgets, data, writes, runTransaction, getDoc, getDocFromServer } =
      observeBudgetCreation();
    const document = budgetWithUnitCost('4.5');
    document.concepts[document.rootConceptId]!.text = '€'.repeat(2_370_000);
    expect(documentTotals(document)).toMatchObject({ valid: true, cost: 450 });
    const draft = budgetRecord('b1', { document, sourceLeadId: 'source', projectId: 'stale' });
    const { record } = await budgets.createBudget('alice', draft);
    const root = 'users/alice/budgets/b1';
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(getDoc).not.toHaveBeenCalled();
    expect(getDocFromServer).not.toHaveBeenCalled();
    expect(data.get(root)).toMatchObject({ chunkCount: 8, number: 3, sourceLeadId: 'source' });
    expect(writes).toEqual([
      ...Array.from({ length: 8 }, (_, index) => `${root}/content/${index}`),
      root,
      'users/alice',
      'users/alice/leads/source',
    ]);
    expect(record.document.business).toMatchObject({ budgetNumber: '3', name: 'a'.repeat(200) });
    expect(record).not.toHaveProperty('projectId');
    expect(data.get('users/alice')).toMatchObject({
      totalBudgetsCreated: 3,
      lastCreatedBudgetId: 'b1',
    });
    expect(data.get('users/alice/leads/source')?.budgetId).toBe('b1');
    const persisted = await budgets.fetchBudget('alice', 'b1');
    expect(record).toEqual(persisted);

    const writeCount = writes.length;
    await expect(
      budgets.createBudget('alice', { ...draft, document: budgetWithUnitCost('1e308') }),
    ).resolves.toMatchObject({ record });
    await expect(budgets.createBudget('alice', budgetRecord('b2'))).rejects.toThrow(/límite/);
    expect(writes).toHaveLength(writeCount);
  });

  it('solo tipa NO_WRITE con el ID ausente, sin escrituras preparadas y con rechazo definitivo', async () => {
    const { budgets, data, writes } = observeBudgetCreation();
    data.get('users/alice')!.totalBudgetsCreated = 3;
    const before = structuredClone(data);
    await expect(budgets.createBudget('alice', budgetRecord('b1'))).rejects.toMatchObject({
      outcome: 'NO_WRITE',
      reason: 'quota',
    });
    expect(writes).toEqual([]);
    expect(data).toEqual(before);

    // An existing but inconsistent root is not proof that this ID never wrote.
    data.set('users/alice/budgets/b1', { id: 'b1' });
    const error = await budgets
      .createBudget('alice', budgetRecord('b1'))
      .catch((fault: unknown) => fault);
    expect(error).toMatchObject({ name: 'BudgetReadError' });
    expect(error).not.toHaveProperty('outcome');
  });

  it('no tipa NO_WRITE si una ejecución anterior del callback del SDK ya preparó escrituras', async () => {
    const firestore = memoryFirestore();
    const { sdk, data } = firestore;
    data.set('users/alice', user());
    let staged = 0;
    const abandoned = new Error('SDK retry');
    const runTransaction: FirestoreSdk['runTransaction'] = async (db, run) => {
      await sdk
        .runTransaction(db, async (tx) => {
          await run({
            ...tx,
            set: (ref, value) => {
              staged++;
              return tx.set(ref, value);
            },
          });
          throw abandoned;
        })
        .catch((error: unknown) => {
          if (error !== abandoned) throw error;
        });
      data.get('users/alice')!.totalBudgetsCreated = 3;
      return sdk.runTransaction(db, run);
    };
    const budgets = createBudgetRepository({
      ...firestore,
      sdk: { ...sdk, runTransaction },
      currentUid: () => 'alice',
    });
    const error = await budgets
      .createBudget('alice', budgetRecord('b1'))
      .catch((fault: unknown) => fault);
    expect(error).toMatchObject({ message: 'Has alcanzado el límite de tu plan.' });
    expect(error).not.toHaveProperty('outcome');
    expect(staged).toBeGreaterThan(0);
    expect(data.has('users/alice/budgets/b1')).toBe(false);
  });

  it.each(['missing', 'revision', 'index', 'sourceLeadId'] as const)(
    'BG-018: rechaza el replay de un alta incoherente (%s) sin consumir cuota',
    async (issue) => {
      const firestore = memoryFirestore();
      firestore.data.set('users/alice', user('alice'));
      const budgets = createBudgetRepository({ ...firestore, currentUid: () => 'alice' });
      const first = budgetRecord('b1');
      await budgets.createBudget('alice', first);
      const rootPath = 'users/alice/budgets/b1';
      const chunkPath = `${rootPath}/content/0`;
      switch (issue) {
        case 'missing':
          firestore.data.delete(chunkPath);
          break;
        case 'revision':
          firestore.data.get(chunkPath)!.revision = 2;
          break;
        case 'index':
          firestore.data.get(chunkPath)!.index = 1;
          break;
        case 'sourceLeadId':
          firestore.data.get(rootPath)!.sourceLeadId = 'otra-solicitud';
          break;
      }
      const before = structuredClone(firestore.data);
      await expect(budgets.createBudget('alice', first)).rejects.toThrow();
      expect(firestore.data).toEqual(before);
    },
  );

  it('valida el presupuesto antes de pasar por la guarda de red', async () => {
    const store = memoryFirestore();
    const { guard, calls } = recordingGuard();
    const budgets = createBudgetRepository({
      ...store,
      guardMutation: guard,
      currentUid: () => null,
    });
    const invalid = budgetRecord('b1');
    // A tree that references no concept cannot be priced.
    invalid.document = { ...invalid.document, concepts: {} };

    await expect(budgets.createBudget('alice', invalid)).rejects.toThrow();
    await expect(budgets.shareBudget(expectedShare(budgetRecord('b1')), company)).rejects.toThrow(
      /sesión/i,
    );
    expect(calls).toEqual([]);
  });

  it('bloquea un PVP legado no revisado antes de generar token o tocar Firestore', async () => {
    const store = memoryFirestore();
    const { guard, calls } = recordingGuard();
    const sdk = { ...store.sdk, setDoc: vi.fn(store.sdk.setDoc) };
    const token = vi.fn(() => 'token-sintetico');
    const budgets = createBudgetRepository({
      ...store,
      sdk,
      guardMutation: guard,
      currentUid: () => 'alice',
    });
    const record = budgetRecord('b1');
    const concept = record.document.concepts[record.document.tree[0]!.children[0]!.conceptId]!;
    delete concept.priceLabels;
    delete concept.priceEvidence;
    delete concept.cost;
    concept.prices = ['987654.32'];
    setIdGenerator(token);
    try {
      await expect(budgets.shareBudget(expectedShare(record), company)).rejects.toThrow(
        /^(?!.*987654).*revisa el precio/i,
      );
      expect(token).not.toHaveBeenCalled();
      expect(sdk.setDoc).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    } finally {
      setIdGenerator(undefined);
    }
  });

  it('no publica un presupuesto de A sin recibo si Firebase Auth ya está en B', async () => {
    const memory = memoryFirestore();
    const setDoc = vi.fn(memory.sdk.setDoc);
    const token = vi.fn(() => 'token-sintetico');
    const repo = createBudgetRepository({
      ...memory,
      sdk: { ...memory.sdk, setDoc },
      currentUid: () => 'bob',
      isShareSessionCurrent: (uid, revision) => uid === 'alice' && revision === 1,
    });
    const record = budgetRecord('b1');
    setIdGenerator(token);
    try {
      const target = expectedShare(record, 1);
      expect(() => repo.beginBudgetShare(target.scope)).toThrow(/sesión/i);
      await expect(repo.shareBudget(target, company)).rejects.toThrow(/sesión/i);
      expect(token).not.toHaveBeenCalled();
      expect(setDoc).not.toHaveBeenCalled();
    } finally {
      setIdGenerator(undefined);
    }
  });

  it('publica con una revisión exacta y nunca escribe el estado privado de la revisión', async () => {
    const store = memoryFirestore();
    const budgets = createBudgetRepository({
      ...store,
      currentUid: () => 'alice',
    });
    const record = budgetRecord('reviewed');
    const concept = record.document.concepts[record.document.tree[0]!.children[0]!.conceptId]!;
    delete concept.priceLabels;
    delete concept.priceEvidence;
    delete concept.cost;
    const plan = inspectPriceReview(record.document, publicBudgetReviewContext(record, 'alice'));
    const review = confirmPriceReview(plan, plan.required);
    const token = await budgets.shareBudget(expectedShare(record), company, review);
    const shared = (await budgets.fetchSharedBudget(token))!;
    expect(sharedBudgetView(shared).workItems[0]!.tasks[0]!.price).toBe(10.75);
    expect(shared.content).not.toMatch(/required|receipt|review|scope|cost/i);
    expect(concept.priceLabels).toBeUndefined();
  });

  it('invalida la revisión tras A→B→A antes del token y vuelve a comprobar dentro de la guarda', async () => {
    const store = memoryFirestore();
    const setDoc = vi.fn(store.sdk.setDoc);
    let uid = 'alice';
    let revision = 1;
    const guard = recordingGuard();
    const budgets = createBudgetRepository({
      ...store,
      sdk: { ...store.sdk, setDoc },
      currentUid: () => uid,
      isShareSessionCurrent: (expectedUid, expectedRev) =>
        expectedUid === uid && expectedRev === revision,
      guardMutation: guard.guard,
    });
    const record = budgetRecord('reviewed');
    const item = record.document.concepts[record.document.tree[0]!.children[0]!.conceptId]!;
    delete item.priceLabels;
    delete item.priceEvidence;
    delete item.cost;
    const plan = inspectPriceReview(
      record.document,
      publicBudgetReviewContext(record, 'alice', revision),
    );
    const review = confirmPriceReview(plan, plan.required);
    uid = 'bob';
    revision++;
    uid = 'alice';
    revision++;
    const token = vi.fn(() => 'token-sintetico');
    setIdGenerator(token);
    try {
      await expect(budgets.shareBudget(expectedShare(record, 1), company, review)).rejects.toThrow(
        /sesión/i,
      );
      expect(token).not.toHaveBeenCalled();
      expect(guard.calls).toEqual([]);
      const currentPlan = inspectPriceReview(
        record.document,
        publicBudgetReviewContext(record, 'alice', revision),
      );
      const currentReview = confirmPriceReview(currentPlan, currentPlan.required);
      const delayed = createBudgetRepository({
        ...store,
        sdk: { ...store.sdk, setDoc },
        currentUid: () => uid,
        isShareSessionCurrent: (expectedUid, expectedRev) =>
          expectedUid === uid && expectedRev === revision,
        guardMutation:
          (operation) =>
          async (...args) => {
            revision += 2;
            return operation(...args);
          },
      });
      await expect(
        delayed.shareBudget(expectedShare(record, revision), company, currentReview),
      ).rejects.toThrow(/sesi[oó]n/i);
      expect(setDoc).not.toHaveBeenCalled();
      expect(token).not.toHaveBeenCalled();
    } finally {
      setIdGenerator(undefined);
    }
  });

  it.each(['auth-bounce', 'session-bounce', 'document'])(
    'no crea token ni escribe si el ámbito sin recibo cambia dentro de la guarda: %s',
    async (change) => {
      const memory = memoryFirestore();
      const setDoc = vi.fn(memory.sdk.setDoc);
      const token = vi.fn(() => 'token-sintetico');
      const record = budgetRecord('b1');
      let active = record;
      let revision = 1;
      let authChanged!: (uid: string | null | undefined) => void;
      const repo = createBudgetRepository({
        ...memory,
        sdk: { ...memory.sdk, setDoc },
        currentUid: () => 'alice',
        isShareSessionCurrent: (uid, expectedRev) => uid === 'alice' && expectedRev === revision,
        readAuthRevision: trackAuthRevision('alice', (observe) => (authChanged = observe)),
        guardMutation:
          (operation) =>
          async (...args) => {
            if (change === 'auth-bounce') {
              authChanged('bob');
              authChanged('alice');
            } else if (change === 'session-bounce') revision += 2;
            else active = { ...record, revision: record.revision + 1 };
            return operation(...args);
          },
      });
      const target = expectedShare(record, 1);
      const scope = repo.beginBudgetShare(target.scope);
      setIdGenerator(token);
      try {
        await expect(
          repo.shareBudget({ ...target, scope, currentRecord: () => active }, company),
        ).rejects.toThrow(/ha cambiado/);
        expect(token).not.toHaveBeenCalled();
        expect(setDoc).not.toHaveBeenCalled();
      } finally {
        setIdGenerator(undefined);
      }
    },
  );

  it('acepta y retira la aceptación subiendo la revisión', async () => {
    const store = memoryFirestore();
    store.data.set('users/alice', user('alice'));
    const budgets = createBudgetRepository({ ...store, currentUid: () => 'alice' });
    await budgets.createBudget('alice', budgetRecord('b1'));
    const acceptance = createBudgetAcceptanceRepository(store);

    await expect(acceptance.acceptBudget('alice', 'b1', '2026-11-14', 0)).rejects.toBeInstanceOf(
      RevisionConflictError,
    );
    await expect(acceptance.acceptBudget('alice', 'b1', '2026-11-14', 1)).resolves.toBe(2);
    await expect(acceptance.withdrawBudgetAcceptance('alice', 'b1')).resolves.toBe(3);
    expect(store.data.get('users/alice/budgets/b1')).not.toHaveProperty('acceptedAt');
  });

  it('crea el catálogo una sola vez y las plantillas son idempotentes por ID', async () => {
    const store = memoryFirestore();
    const catalog = createCatalogRepository(store);
    const seed = sampleDocument('catalog');
    const first = await catalog.ensureCatalog('alice', seed);
    const second = await catalog.ensureCatalog('alice', sampleDocument('catalog'));
    expect(first.revision).toBe(1);
    expect(second.createdAt).toBe(first.createdAt);

    const templates = createTemplateRepository(store);
    const template = sampleDocument('template');
    await templates.createTemplate('alice', 't1', template);
    await templates.createTemplate('alice', 't1', template);
    await expect(templates.fetchTemplates('alice')).resolves.toHaveLength(1);
    await expect(templates.createTemplate('alice', 't2', seed)).rejects.toThrow('plantilla');
  });

  it('reconcilia un ID de plantilla ya guardado con sus datos reales sin escribir otra alta', async () => {
    const repository = createTemplateRepository(memoryFirestore());
    const original = createEmptyDocument('template', { name: 'Original' });
    const edited = createEmptyDocument('template', { name: 'Edición guardada' });
    const first = await repository.createTemplate('alice', 'bc3-id', original);
    await repository.saveTemplate('alice', { ...first, document: edited }, first.revision);
    const retry = await repository.createTemplate('alice', 'bc3-id', original, () => {});
    expect(retry).toMatchObject({ id: 'bc3-id', revision: 2, document: edited });
    expect(await repository.fetchTemplates('alice')).toEqual([retry]);
  });

  it('no crea plantilla si la guarda caduca después de leer la raíz', async () => {
    const repository = createTemplateRepository(memoryFirestore());
    let checks = 0;
    const checked = () => {
      if (++checks > 2) throw new Error('Destino obsoleto');
    };
    await expect(
      repository.createTemplate('alice', 'stale', createEmptyDocument('template'), checked),
    ).rejects.toThrow('Destino obsoleto');
    expect(await repository.fetchTemplates('alice')).toEqual([]);
  });

  it.each(['empty', 'zero', 'custom'])(
    'ensure no sustituye un catálogo existente: %s',
    async (kind) => {
      const store = memoryFirestore();
      const catalog = createCatalogRepository(store);
      const empty = createEmptyDocument('catalog', { name: 'Mi catálogo' });
      const priced = sampleDocument('catalog');
      const part = priced.tree[0]!;
      const zero = updateCatalogConcept(priced, part.children[0]!.conceptId, { price: 0, cost: 0 });
      const original = kind === 'empty' ? empty : kind === 'zero' ? zero : priced;
      const first = await catalog.ensureCatalog('alice', original);
      const replacement = kind === 'empty' ? priced : empty;
      const before = structuredClone(store.data);

      const ensured = await catalog.ensureCatalog('alice', replacement);

      expect(ensured).toEqual(first);
      expect(catalogView(ensured).tariffs.map(({ basePrice, cost }) => [basePrice, cost])).toEqual(
        kind === 'empty' ? [] : kind === 'zero' ? [[0, 0]] : [[10.75, 4.5]],
      );
      expect(store.data).toEqual(before);
    },
  );

  it('conserva una siembra antigua a 0 entre la lectura inicial y el ensure vacío', async () => {
    const store = memoryFirestore();
    const priced = sampleDocument('catalog');
    const seed = updateCatalogConcept(priced, priced.tree[0]!.children[0]!.conceptId, {
      price: 0,
      cost: 0,
    });
    const oldClient = createCatalogRepository(store);
    const sdk: FirestoreSdk = {
      ...store.sdk,
      async runTransaction(db, operation) {
        await oldClient.ensureCatalog('alice', seed);
        return store.sdk.runTransaction(db, operation);
      },
    };
    const catalog = createCatalogRepository({ ...store, sdk });

    const ensured = await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));

    expect(catalogView(ensured).tariffs).toMatchObject([{ basePrice: 0, cost: 0 }]);
    expect(ensured.revision).toBe(1);
  });

  it('no lee la raíz ni sus fragmentos después de invalidar la llamada a ensure', async () => {
    const store = memoryFirestore();
    await createCatalogRepository(store).ensureCatalog('alice', sampleDocument('catalog'));
    let active = false;
    const getDoc = vi.fn(async (ref: DocumentReferenceLike) => {
      const snap = await store.sdk.getDoc(ref);
      active = false;
      return snap;
    });
    const catalog = createCatalogRepository({ ...store, sdk: { ...store.sdk, getDoc } });
    const seed = createEmptyDocument('catalog');

    await expect(catalog.ensureCatalog('alice', seed, () => active)).resolves.toBeNull();
    expect(getDoc).not.toHaveBeenCalled();
    active = true;
    await expect(catalog.ensureCatalog('alice', seed, () => active)).resolves.toBeNull();
    expect(getDoc.mock.calls.map(([ref]) => ref.path)).toEqual(['users/alice/catalog/main']);
  });

  it.each(['root', 'chunk'])(
    'la lectura estricta no recurre a caché si falla %s',
    async (failure) => {
      const store = memoryFirestore();
      const { document } = await createCatalogRepository(store).ensureCatalog(
        'alice',
        sampleDocument('catalog'),
      );
      const root = 'users/alice/catalog/main';
      const chunk = `${root}/content/0`;
      const failingPath = failure === 'root' ? root : chunk;
      const offline = new Error('servidor no disponible');
      const getDoc = vi.fn(store.sdk.getDoc);
      const getDocFromServer = vi.fn(async (ref: DocumentReferenceLike) => {
        if (ref.path === failingPath) throw offline;
        return store.sdk.getDocFromServer(ref);
      });
      const catalog = createCatalogRepository({
        ...store,
        sdk: { ...store.sdk, getDoc, getDocFromServer },
      });

      await expect(catalog.fetchCatalog('alice', 'server')).rejects.toBe(offline);
      expect(getDoc).not.toHaveBeenCalled();
      expect(getDocFromServer.mock.calls.map(([ref]) => ref.path)).toEqual(
        failure === 'root' ? [root] : [root, chunk],
      );
      await expect(catalog.fetchCatalog('alice')).resolves.toMatchObject({ document });
    },
  );

  it('la lectura estricta no usa una escritura local pendiente ni un snapshot de caché como evidencia', async () => {
    const store = memoryFirestore();
    await createCatalogRepository(store).ensureCatalog('alice', sampleDocument('catalog'));
    for (const [part, metadata] of [
      ['main', { fromCache: true, hasPendingWrites: false }],
      ['0', { fromCache: false, hasPendingWrites: true }],
    ] as const) {
      const sdk = {
        ...store.sdk,
        async getDocFromServer(ref: DocumentReferenceLike) {
          const snap = await store.sdk.getDocFromServer(ref);
          return ref.id === part ? { ...snap, metadata } : snap;
        },
      };
      const catalog = createCatalogRepository({ ...store, sdk });
      await expect(catalog.fetchCatalog('alice', 'server')).rejects.toThrow();
    }
  });

  it('reintenta una lectura estricta incoherente sin mezclar revisiones ni consultar caché', async () => {
    const store = memoryFirestore();
    const repository = createCatalogRepository(store);
    const first = await repository.ensureCatalog('alice', sampleDocument('catalog'));
    const updated = {
      ...first,
      document: createEmptyDocument('catalog', { name: 'Nueva versión' }),
    };
    const root = 'users/alice/catalog/main';
    const chunk = `${root}/content/0`;
    const getDoc = vi.fn(store.sdk.getDoc);
    let updatedBetweenReads = false;
    const getDocFromServer = vi.fn(async (ref: DocumentReferenceLike) => {
      if (ref.path === chunk && !updatedBetweenReads) {
        updatedBetweenReads = true;
        await repository.saveCatalog('alice', updated, first.revision);
      }
      return store.sdk.getDocFromServer(ref);
    });
    const catalog = createCatalogRepository({
      ...store,
      sdk: { ...store.sdk, getDoc, getDocFromServer },
    });

    await expect(catalog.fetchCatalog('alice', 'server')).resolves.toMatchObject({
      revision: 2,
      document: updated.document,
    });
    expect(getDoc).not.toHaveBeenCalled();
    expect(getDocFromServer.mock.calls.map(([ref]) => ref.path)).toEqual([
      root,
      chunk,
      root,
      chunk,
    ]);
    await expect(catalog.fetchCatalog('bob', 'server')).resolves.toBeNull();
  });

  it('copia el perfil antiguo al canónico sin borrar el legado', async () => {
    const store = memoryFirestore();
    const legacy = { name: 'Antigua', cif: '', address: '', phone: '', email: '' };
    store.data.set('users/alice/settings/profile', legacy);
    const deleteDoc = vi.spyOn(store.sdk, 'deleteDoc');
    const profiles = createProfileRepository(store);
    await expect(profiles.fetchProfile('alice')).resolves.toEqual(legacy);
    expect(store.data.get('users/alice/settings/profile')).toEqual(legacy);
    expect(store.data.get('users/alice/profile/data')).toEqual(legacy);
    expect(deleteDoc).not.toHaveBeenCalled();
  });

  it('da prioridad al perfil canónico sin volver a leer el legado', async () => {
    const store = memoryFirestore();
    const canonical = { name: 'Actual', cif: '', address: '', phone: '', email: '' };
    store.data.set('users/alice/profile/data', canonical);
    store.data.set('users/alice/settings/profile', { ...canonical, name: 'Antigua' });
    const getDoc = vi.spyOn(store.sdk, 'getDoc');
    const profiles = createProfileRepository(store);
    await expect(profiles.fetchProfile('alice')).resolves.toEqual(canonical);
    expect(getDoc).toHaveBeenCalledExactlyOnceWith(
      store.sdk.doc(store.database, 'users/alice/profile/data'),
    );
  });

  it('guarda la aceptación legal con la hora del servidor', async () => {
    const store = memoryFirestore();
    const users = createUserRepository(store);
    await users.saveUserData('alice', user('alice'), 'v1');
    expect(store.data.get('users/alice')).toMatchObject({
      legalAcceptance: { version: 'v1', acceptedAt: '2026-11-14T00:00:00.000Z' },
    });
  });
});

describe('persistencia conjunta del alta por oficio', () => {
  const request = {
    mode: 'onboarding' as const,
    tradeIds: ['pintura'],
    version: 1,
    expectedRevision: 1,
  };
  const root = 'users/alice/catalog/main';
  const profile = 'users/alice/profile/data';
  const legacy = 'users/alice/settings/profile';

  it('el sondeo estricto conserva el perfil legacy y el alta lo copia sin pisar sus campos', async () => {
    const memory = memoryFirestore();
    const previous = {
      name: 'Mi empresa',
      cif: '123',
      phone: '555',
      email: 'legacy@example.test',
      address: 'Calle 1',
      logo: 'data:image/png;base64,abc',
      privacyPolicyUrl: 'https://example.test',
    };
    memory.data.set(legacy, previous);
    const profiles = createProfileRepository(memory);
    expect(await profiles.fetchProfile('alice', 'server')).toEqual(previous);
    expect(memory.data.has(profile)).toBe(false);
    const catalog = createCatalogRepository(memory);
    await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    const result = await catalog.commitSetupImport('alice', sampleDocument('catalog'), {
      ...request,
      companyName: 'No sustituir',
    });
    expect(result).toMatchObject({
      result: { kind: 'imported', addedParts: 1, addedConcepts: 1 },
      catalog: { revision: 2 },
      profile: { ...previous, trades: ['pintura'], setup: { status: 'completed', version: 1 } },
    });
    expect(memory.data.get(profile)).toMatchObject(previous);
  });

  it('rechaza una revisión antigua y un catálogo con partidas sin inferir un alta previa', async () => {
    const memory = memoryFirestore();
    const catalog = createCatalogRepository(memory);
    const seeded = await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    await catalog.saveCatalog('alice', { ...seeded, document: sampleDocument('catalog') }, 1);
    const before = structuredClone(memory.data);
    await expect(
      catalog.commitSetupImport('alice', sampleDocument('catalog'), request),
    ).rejects.toBeInstanceOf(RevisionConflictError);
    await expect(
      catalog.commitSetupImport('alice', sampleDocument('catalog'), {
        ...request,
        expectedRevision: 2,
      }),
    ).rejects.toBeInstanceOf(RevisionConflictError);
    expect(memory.data).toEqual(before);
    expect(memory.data.get(root)?.revision).toBe(2);
    expect(memory.data.has(profile)).toBe(false);
  });

  it('no escribe catálogo ni perfil si la importación manual solo tiene coincidencias', async () => {
    const memory = memoryFirestore();
    const catalog = createCatalogRepository(memory);
    const source = sampleDocument('catalog');
    const id = source.tree[0]!.children[0]!.conceptId;
    for (const [uid, price] of [
      ['zero', 0],
      ['custom', 97],
    ] as const) {
      await catalog.ensureCatalog(uid, updateCatalogConcept(source, id, { price, cost: 0 }));
      const manual = { ...request, mode: 'manual' as const };
      if (uid === 'custom')
        memory.data.set('users/custom/profile/data', {
          setup: { status: 'skipped' },
          trades: ['carpinteria-madera'],
        });
      const before = structuredClone(memory.data);
      const initial = await catalog.commitSetupImport(uid, source, manual);
      expect(initial.result).toEqual({ kind: 'imported', addedParts: 0, addedConcepts: 0 });
      expect(catalogView(initial.catalog!).tariffs).toMatchObject([{ basePrice: price, cost: 0 }]);
      expect(memory.data).toEqual(before);
    }
  });

  it('bloquea la unión superior a 20 sin truncar los oficios futuros', async () => {
    const memory = memoryFirestore();
    const catalog = createCatalogRepository(memory);
    await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    const trades = Array.from({ length: 19 }, (_, i) => `futuro-${i}`);
    memory.data.set(profile, { trades });
    const manual = { ...request, mode: 'manual' as const };
    const source = sampleDocument('catalog');
    await catalog.commitSetupImport('alice', source, manual);
    expect(memory.data.get(profile)?.trades).toEqual([...trades, 'pintura']);
    const before = structuredClone(memory.data);
    const newSource = updateCatalogConcept(source, source.tree[0]!.children[0]!.conceptId, {
      description: 'Partida que aún no está en el catálogo',
    });
    await expect(
      catalog.commitSetupImport('alice', newSource, {
        ...manual,
        expectedRevision: 2,
        tradeIds: ['fontaneria'],
      }),
    ).rejects.toThrow();
    expect(memory.data).toEqual(before);
  });

  it('un guardado de perfil conserva marcadores y cambios remotos fuera del parche', async () => {
    const memory = memoryFirestore();
    const profiles = createProfileRepository(memory);
    const current = {
      name: 'Antigua',
      phone: 'Actualizado',
      trades: ['pintura'],
      setup: { status: 'skipped' },
    };
    memory.data.set(profile, current);
    await profiles.saveProfile('alice', {
      name: 'Nueva',
      trades: [],
      setup: { status: 'skipped' },
    });
    expect(memory.data.get(profile)).toEqual({ ...current, name: 'Nueva' });
  });
});

describe('callables y auth con puertos', () => {
  function functionsPort() {
    const calls: { name: string; data: unknown; timeout?: number }[] = [];
    const port: FunctionsPort = {
      httpsCallable: (name, options) => async (data) => {
        calls.push({ name, data, timeout: options?.timeout });
        return { data: { name } as never };
      },
    };
    return { port, calls };
  }

  it('llama a las callables de avisos por su nombre y guarda las mutaciones', async () => {
    const { port, calls } = functionsPort();
    const { guard, calls: guarded } = recordingGuard();
    const notifications = createNotificationsRepository({ functions: port, guardMutation: guard });
    await notifications.registerPushDevice({
      installationId: 'i',
      registrationToken: 't',
      platform: 'ios',
    });
    await notifications.revokePushDevice('i');
    expect(calls.map(({ name }) => name)).toEqual(['registerPushDevice', 'revokePushDevice']);
    expect(guarded).toEqual(['guarded']);
  });

  it.each([
    'web',
    'móvil',
    'móvil sin alcance',
    'móvil nueva encarnación',
    'cambia UID',
    'token de B',
    'guard offline',
    'credencial inválida',
  ])('respeta la frontera de despacho RGPD: %s', async (scenario) => {
    const steps: string[] = [];
    let isCurrent = true;
    const currentUser = {
      uid: 'alice',
      email: 'alice@example.test',
      emailVerified: true,
      reload: async () => void steps.push('reload'),
      getIdToken: async (force?: boolean) => (steps.push(`token:${force}`), 't'),
      getIdTokenResult: async () => ({ claims: { admin: true } }),
    };
    const auth = { currentUser };
    const { port, calls } = functionsPort();
    const callable = port.httpsCallable;
    port.httpsCallable = (name, options) => {
      const call = callable(name, options);
      return async (data) => {
        steps.push('despacho');
        const result = await call(data);
        if (scenario === 'token de B') {
          // Model a native transport selecting the token after JS dispatch.
          auth.currentUser = { ...currentUser, uid: 'bob' };
          const expected = (data as { expectedUid?: string } | undefined)?.expectedUid;
          if (expected !== undefined && expected !== auth.currentUser.uid)
            throw {
              code: 'functions/permission-denied',
              details: { reason: 'account_uid_mismatch' },
            };
        }
        if (scenario === 'cambia UID') auth.currentUser = { ...currentUser, uid: 'bob' };
        return result;
      };
    };
    const repository = createAuthRepository<AuthUserLike>({
      auth,
      functions: port,
      signOutAfterDeletion: !scenario.startsWith('móvil'),
      guardMutation:
        (operation) =>
        async (...args) => {
          if (scenario === 'guard offline') throw new Error('offline');
          return operation(...args);
        },
      sdk: {
        signInWithEmailAndPassword: vi.fn(),
        createUserWithEmailAndPassword: vi.fn(),
        signOut: async () => void steps.push('signOut'),
        onAuthStateChanged: vi.fn(),
        sendPasswordResetEmail: vi.fn(),
        sendEmailVerification: vi.fn(),
        reauthenticateWithCredential: async (_user, credential) => {
          steps.push(`reauth:${JSON.stringify(credential)}`);
          if (scenario === 'credencial inválida') throw new Error('wrong-password');
          if (scenario === 'móvil nueva encarnación') isCurrent = false;
        },
        updatePassword: vi.fn(),
        emailCredential: (email, password) => ({ email, password }),
      },
    });

    const beforeDispatch = (uid: string) => void steps.push(`journal:${uid}`);
    const deleting =
      scenario === 'web'
        ? repository.deleteAccount('secret')
        : repository.deleteAccount(
            'secret',
            beforeDispatch,
            scenario === 'móvil' || scenario === 'móvil nueva encarnación'
              ? { uid: 'alice', isCurrent: () => isCurrent }
              : undefined,
          );
    if (scenario === 'móvil sin alcance' || scenario === 'móvil nueva encarnación') {
      await expect(deleting).rejects.toThrow('ha cambiado');
      expect(steps).toEqual(
        scenario === 'móvil sin alcance'
          ? []
          : ['reauth:{"email":"alice@example.test","password":"secret"}'],
      );
      expect(calls).toEqual([]);
      return;
    }
    if (scenario === 'credencial inválida') {
      await expect(deleting).rejects.toThrow('wrong-password');
      expect(steps).toEqual(['reauth:{"email":"alice@example.test","password":"secret"}']);
      expect(calls).toEqual([]);
      return;
    }
    if (scenario === 'guard offline') {
      await expect(deleting).rejects.toThrow('offline');
      expect(steps).toEqual([
        'reauth:{"email":"alice@example.test","password":"secret"}',
        'token:true',
      ]);
      expect(calls).toEqual([]);
      return;
    }
    if (scenario === 'token de B') {
      await expect(deleting).rejects.toMatchObject({
        code: 'functions/permission-denied',
        details: { reason: 'account_uid_mismatch' },
      });
    } else {
      await deleting;
    }
    expect(steps).toEqual([
      'reauth:{"email":"alice@example.test","password":"secret"}',
      'token:true',
      ...(scenario === 'web' ? [] : ['journal:alice']),
      'despacho',
      ...(scenario === 'web' ? ['signOut'] : []),
    ]);
    expect(calls).toEqual([
      { name: 'deleteAccount', data: { expectedUid: 'alice' }, timeout: 300_000 },
    ]);
    await expect(repository.readAdminClaim(currentUser)).resolves.toBe(true);
  });

  it('lee la verificación del usuario recargado aunque el SDK lo sustituya (RNFB)', async () => {
    const steps: string[] = [];
    const user = (emailVerified: boolean): AuthUserLike => ({
      uid: 'alice',
      email: 'alice@example.test',
      emailVerified,
      reload: async () => {
        // Like React Native Firebase: the stale snapshot keeps its value.
        auth.currentUser = user(true);
      },
      getIdToken: async (force?: boolean) => (steps.push(`token:${force}`), 't'),
      getIdTokenResult: async () => ({ claims: {} }),
    });
    const auth: { currentUser: AuthUserLike | null } = { currentUser: user(false) };
    const repository = createAuthRepository<AuthUserLike>({
      auth,
      functions: functionsPort().port,
      sdk: {} as never,
    });

    await expect(repository.refreshEmailVerification()).resolves.toBe(true);
    expect(steps).toEqual(['token:true']);
  });
});
