import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BudgetRecord } from '@bg/domain/budget/record';
import { ContentTooLargeError, MAX_CONTENT_BYTES } from '@bg/domain/construction-document';
import { FREE_BUDGET_LIMIT } from '@bg/domain/lib/utils';
import type { UserData } from '@bg/domain/types';
import { createBudgetRepository } from '@bg/firebase-api/budget';
import type { FirestoreSdk } from '@bg/firebase-api/firestorePort';
import { budgetRecord, sampleDocument, user } from '../../domain/tests/fixtures';
import { memoryFirestore } from '../../firebase-api/tests/memoryFirestore';
import { OfflineMutationError } from '../src/networkMutation';
import { dismissToast, toastStore } from '../src/toast';
import { isSessionCurrent, sessionRevision, sessionUid, setSessionUid } from '../src/session';
import {
  createBudgetStore,
  type BudgetCreationConfirmation,
  type BudgetStoreOptions,
} from '../src/stores/budget';
import { createUserStore, type BudgetCreationReceipt, type UserState } from '../src/stores/user';
import {
  budgetCreationJournalKey,
  type BudgetCreationAttempt,
  type BudgetCreationJournalStorage,
} from '../src/stores/budgetCreationJournal';
import { memoryDraftStorage } from './memoryPorts';

const key = 'cimbra-draft:alice:budget';
const lead = `${key}:lead:l1`;

beforeEach(() => {
  dismissToast();
  setSessionUid('alice');
});

function setup() {
  const { drafts, items } = memoryDraftStorage();
  const canCreateBudget = vi.fn(() => true);
  const createBudget = vi.fn(async (_uid, record) => ({
    userData: user(),
    record: {
      ...record,
      revision: 1,
      number: 1,
      document: {
        ...record.document,
        business: { ...record.document.business, budgetNumber: '1' },
      },
    },
  }));
  const { store } = createBudgetStore({
    repository: {
      fetchBudgets: vi.fn(),
      fetchBudget: vi.fn(),
      saveBudget: vi.fn(),
      deleteBudgetDoc: vi.fn(),
      createBudget,
    },
    acceptance: { acceptBudget: vi.fn(), withdrawBudgetAcceptance: vi.fn() },
    user: { canCreateBudget, setUserData: vi.fn() },
    drafts,
  });
  return { state: store.getState, drafts, items, createBudget, canCreateBudget };
}

it('inspecciona la copia no hidratada sin escribir y solo la reemplaza con autorización vigente', () => {
  const { state, items, createBudget } = setup();
  const raw = JSON.stringify(budgetRecord());
  items.set(key, raw);
  items.set(lead, raw);
  const target = state().inspectBc3Draft();
  const document = sampleDocument('budget');
  expect(target.needsReplacement).toBe(true);
  expect(state().draft).toBeNull();
  expect(() => target.start(document, false)).toThrow(/borrador/);
  expect(items.get(key)).toBe(raw);
  items.set(key, `${raw} `);
  expect(target.isCurrent()).toBe(false);
  expect(() => target.start(document, true)).toThrow(/borrador/);
  expect(items.get(key)).toBe(`${raw} `);
  state().inspectBc3Draft().start(document, true);
  expect(state().draftDirty).toBe(true);
  expect(state().draft?.document).toEqual(document);
  expect(items.get(lead)).toBe(raw);
  expect(createBudget).not.toHaveBeenCalled();
});

it('preserva el borrador local si el contenido supera el límite canónico al guardar', async () => {
  const { state, items, createBudget } = setup();
  state().startDraft();
  const draft = state().draft!;
  draft.document.concepts[draft.document.rootConceptId]!.text = 'a'.repeat(MAX_CONTENT_BYTES);
  await expect(state().saveDraft()).rejects.toBeInstanceOf(ContentTooLargeError);
  expect(state().draft).toBe(draft);
  expect(items.has(key)).toBe(true);
  expect(createBudget).not.toHaveBeenCalled();
});

it('no sustituye un alta incierta y permite reconciliar el mismo ID aunque se agotara la cuota local', async () => {
  const { state, createBudget, canCreateBudget } = setup();
  state().startDraft();
  createBudget.mockRejectedValueOnce(new Error('Respuesta incierta'));
  await expect(state().saveDraft()).rejects.toThrow('Respuesta incierta');
  const id = createBudget.mock.calls[0]?.[1].id;
  expect(id).toBeTruthy();
  expect(() => state().inspectBc3Draft()).toThrow(/guardado/);
  canCreateBudget.mockReturnValue(false);
  await expect(state().saveDraft()).resolves.toBe(id);
  expect(createBudget.mock.calls[1]?.[1].id).toBe(id);
});

const uid = 'alice';
const userPath = `users/${uid}`;
const leadPath = `${userPath}/leads/l1`;
const leadSource = { id: 'l1', contact: { name: 'Cliente B' } };

function saveDraftFixture(
  wrapTransaction: (sdk: FirestoreSdk) => FirestoreSdk['runTransaction'],
  withJournal = false,
  localAccount?: BudgetStoreOptions['user'] &
    Pick<UserState, 'noteConfirmedBudgetCount' | 'acknowledgeBudgetCreation'>,
  ordinary = false,
) {
  const firestore = memoryFirestore();
  const { data, sdk } = firestore;
  data.set(userPath, user(uid));
  data.set(leadPath, { contact: leadSource.contact });
  const options = {
    ...firestore,
    sdk: {
      ...sdk,
      runTransaction: wrapTransaction(sdk),
      async getDocFromServer(ref: Parameters<FirestoreSdk['getDocFromServer']>[0]) {
        return {
          ...(await sdk.getDocFromServer(ref)),
          metadata: { fromCache: false, hasPendingWrites: false },
        };
      },
    },
    currentUid: sessionUid,
    readAuthRevision: sessionRevision,
    isShareSessionCurrent: isSessionCurrent,
  };
  const repository = createBudgetRepository(options);
  const { drafts, items } = memoryDraftStorage();
  const slots = new Map<string, string>();
  const journalStorage: BudgetCreationJournalStorage = {
    async read(scope) {
      return slots.get(budgetCreationJournalKey(scope)) ?? null;
    },
    async update(scope, change) {
      const slot = budgetCreationJournalKey(scope);
      const next = change(slots.get(slot) ?? null);
      if (next === null) slots.delete(slot);
      else if (next !== undefined) slots.set(slot, next);
    },
  };
  const confirm = vi.fn(
    async (
      attempt: BudgetCreationAttempt,
      record: BudgetRecord,
      assertCurrent: () => void,
    ): Promise<BudgetCreationConfirmation> =>
      repository.confirmBudgetCreation(attempt, record, assertCurrent),
  );
  const canCreateBudget = vi.fn(
    localAccount?.canCreateBudget ??
      (() => (data.get(`users/${sessionUid()}`)?.totalBudgetsCreated ?? 0) < FREE_BUDGET_LIMIT),
  );
  const setUserData = vi.fn(localAccount?.setUserData);
  const noteConfirmedBudgetCount = vi.fn(localAccount?.noteConfirmedBudgetCount);
  const acknowledgeBudgetCreation = vi.fn(localAccount?.acknowledgeBudgetCreation);
  const readServerCount = vi.fn(repository.readBudgetCreationServerCount);
  const buildStore = (instance = createBudgetRepository(options), enabled = true) =>
    createBudgetStore({
      repository: instance,
      acceptance: async () => ({ acceptBudget: vi.fn(), withdrawBudgetAcceptance: vi.fn() }),
      user: {
        canCreateBudget,
        setUserData,
      },
      drafts,
      ...(ordinary && {
        ordinaryCreation: {
          enabled,
          capture: () => capturedActor,
          acknowledgeBudgetCreation,
          inspect: instance.inspectOrdinaryBudgetCreation,
        },
      }),
      ...(withJournal && {
        creationJournal: {
          storage: journalStorage,
          readServerCount,
          confirm,
          noteConfirmedBudgetCount,
          acknowledgeBudgetCreation,
        },
      }),
    });
  let actor = true;
  const capturedActor = () => actor;
  const { store, reset } = buildStore(repository);
  const state = store.getState;
  const document = sampleDocument('budget', { clientName: 'Cliente A', budgetNumber: '' });
  if (withJournal)
    items.set(
      key,
      JSON.stringify({ id: '', revision: 0, number: 0, createdAt: '', updatedAt: '', document }),
    );
  else state().inspectBc3Draft().start(document, false);
  return {
    data,
    items,
    drafts,
    repository,
    state,
    reset,
    slots,
    journalStorage,
    confirm,
    canCreateBudget,
    setUserData,
    noteConfirmedBudgetCount,
    acknowledgeBudgetCreation,
    readServerCount,
    fenceActor: () => {
      actor = false;
    },
    openStore: (enabled = true) =>
      buildStore(createBudgetRepository(options), enabled).store.getState,
  };
}

function localBudgetAccount(initial: UserData | null) {
  const { store } = createUserStore({
    repository: {
      fetchUserData: vi.fn(),
      saveUserData: vi.fn(),
      fetchAllUsers: vi.fn(),
      adminUpdateUserPlan: vi.fn(),
      adminUpdatePremiumExpiry: vi.fn(),
    },
    takeLegalAcceptance: () => null,
  });
  store.setState({ userData: initial });
  return {
    get: () => store.getState().userData,
    canCreateBudget: () => store.getState().canCreateBudget(),
    setUserData: (userData: UserData | null) => store.setState({ userData }),
    noteConfirmedBudgetCount: (uid: string, minimum: number) =>
      store.getState().noteConfirmedBudgetCount(uid, minimum),
    acknowledgeBudgetCreation: (uid: string, revision: number, receipt: BudgetCreationReceipt) =>
      store.getState().acknowledgeBudgetCreation(uid, revision, receipt),
  };
}

const lostResponse = 'Respuesta perdida después del commit';

function loseFirstCommitResponse(sdk: FirestoreSdk): FirestoreSdk['runTransaction'] {
  let first = true;
  return async (db, write) => {
    const result = await sdk.runTransaction(db, write);
    if (first) {
      first = false;
      throw new Error(lostResponse);
    }
    return result;
  };
}

function expectOriginalBudget(record: BudgetRecord | undefined) {
  expect(record).toMatchObject({
    number: 1,
    document: { business: { clientName: 'Cliente A' } },
  });
}

function deferBudgetRead(accountPath = userPath) {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const wrapTransaction =
    (sdk: FirestoreSdk): FirestoreSdk['runTransaction'] =>
    (db, write) =>
      sdk.runTransaction(db, (tx) =>
        write({
          ...tx,
          get: async (ref) => {
            if (ref.path.startsWith(`${accountPath}/budgets/`)) {
              entered.resolve();
              await release.promise;
            }
            return tx.get(ref);
          },
        }),
      );
  return { entered: entered.promise, release: release.resolve, wrapTransaction };
}

describe('BG-018 saveDraft', () => {
  it('confirma A sin borrar el borrador B activo de una solicitud en la misma sesión', async () => {
    const read = deferBudgetRead();
    const { state, items, data, repository } = saveDraftFixture(read.wrapTransaction);

    const savingA = state().saveDraft();
    await read.entered;
    let beforeB: string | undefined;
    let idA: string;
    let savingB: Promise<unknown>;
    try {
      state().startDraftFromLead(leadSource);
      beforeB = items.get(lead);
      expect(beforeB).toBeDefined();
      expect(state().draft?.sourceLeadId).toBe('l1');
      expect(items.has(key)).toBe(true);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(0);
      savingB = state()
        .saveDraft()
        .catch((error: unknown) => error);
    } finally {
      read.release();
      idA = await savingA;
    }

    const records = await repository.fetchBudgets(uid);
    expect(records.map(({ id }) => id)).toEqual([idA]);
    expectOriginalBudget(records[0]);
    expect(state().records.map(({ id }) => id)).toEqual([idA]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
    expect(data.get(leadPath)).not.toHaveProperty('budgetId');
    expect.soft(items.get(lead), 'copia persistida de B').toBe(beforeB);
    expect.soft(state().draft?.sourceLeadId, 'borrador B activo').toBe('l1');
    expect.soft(items.has(key), 'copia de A ya confirmada').toBe(false);
    expect.soft(await savingB).toMatchObject({ message: expect.stringMatching(/guardando/i) });
    expect(state().activeBudgetId).toBeNull();
    expect(state().savingDraft).toBe(false);
  });

  it('no borra una copia posterior en la misma clave ni la da por guardada', async () => {
    const read = deferBudgetRead();
    const { state, items, repository } = saveDraftFixture(read.wrapTransaction);
    const savingA = state().saveDraft();
    await read.entered;
    let replacement: string | undefined;
    try {
      state().startDraftFromDocument(sampleDocument('budget', { clientName: 'Cliente C' }));
      replacement = items.get(key);
      expect(replacement).toContain('Cliente C');
    } finally {
      read.release();
      await savingA;
    }
    const [persisted] = await repository.fetchBudgets(uid);
    expectOriginalBudget(persisted);
    expect.soft(items.get(key)).toBe(replacement);
    expect.soft(state().draft?.document.business.clientName).toBe('Cliente C');
    expect.soft(state().draftDirty).toBe(true);
    expect(state().activeBudgetId).toBeNull();
  });

  it('reconoce el ACK de A cuando vuelve a hidratar el mismo borrador tras abrir B', async () => {
    const read = deferBudgetRead();
    const { state, items, data, repository } = saveDraftFixture(read.wrapTransaction);
    const original = state().draft;
    const savingA = state().saveDraft();
    await read.entered;
    try {
      state().startDraftFromLead(leadSource);
      state().startDraft();
      expect(state().draft).not.toBe(original);
      expect(state().draft).toEqual(original);
    } finally {
      read.release();
    }
    const id = await savingA;
    expect.soft(state().draft).toBeNull();
    expect.soft(items.has(key)).toBe(false);
    expect.soft(state().activeBudgetId).toBe(id);
    expect(items.get(lead)).toContain('Cliente B');
    // A segunda pulsación no cobra otra plaza ni crea otro registro.
    expect.soft(await state().saveDraft()).toBe('');
    expect.soft((await repository.fetchBudgets(uid)).map((record) => record.id)).toEqual([id]);
    expect.soft(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it.each([0, 2])(
    'conserva el ID confirmado frente a una edición posterior (%s plazas usadas)',
    async (used) => {
      const read = deferBudgetRead();
      const { state, items, data, repository } = saveDraftFixture(read.wrapTransaction);
      data.set(userPath, { ...user(), totalBudgetsCreated: used });
      const sent = items.get(key)!;
      const savingA = state().saveDraft();
      await read.entered;
      try {
        state().startDraftFromLead(leadSource);
        const later = JSON.parse(items.get(key)!) as BudgetRecord;
        later.document.business.clientName = 'Edición posterior de A';
        items.set(key, JSON.stringify(later));
        state().startDraft();
        expect(state().draft?.document.business.clientName).toBe('Edición posterior de A');
      } finally {
        read.release();
      }
      const id = await savingA;
      expect(items.get(key)).toContain('Edición posterior de A');
      expect(state().activeBudgetId).toBeNull();
      await expect.soft(state().saveDraft()).rejects.toThrow(/cambios del borrador/);
      expect.soft((await repository.fetchBudgets(uid)).map((record) => record.id)).toEqual([id]);
      expect.soft(data.get(userPath)?.totalBudgetsCreated).toBe(used + 1);
      expect.soft(items.get(key)).toContain('Edición posterior de A');
      state().startDraftFromLead(leadSource);
      items.set(key, sent);
      state().startDraft(true);
      await expect(state().saveDraft()).resolves.toBe(id);
      expect(items.has(key)).toBe(false);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(used + 1);
    },
  );

  it.each(['absent', 'indeterminate', 'contenido distinto'] as const)(
    'no reenvía ni consulta la cuota con una raíz %s',
    async (kind) => {
      const { state, openStore, items, data, repository, slots, confirm, canCreateBudget } =
        saveDraftFixture(loseFirstCommitResponse, true);
      await state().startDraft();
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      const [original] = await repository.fetchBudgets(uid);
      if (kind === 'contenido distinto') {
        confirm.mockResolvedValue({
          kind: 'confirmed',
          record: { ...original!, document: sampleDocument('budget', { clientName: 'Otro' }) },
        });
      }
      const raw = items.get(key);
      const slot = [...slots.values()][0];
      // Si recupera indebidamente por la ruta de alta, puede recrear una raíz borrada.
      const rootPath = `${userPath}/budgets/${original!.id}`;
      if (kind === 'absent') data.delete(rootPath);
      if (kind === 'indeterminate') data.set(rootPath, { invalidRoot: true });
      const reopened = openStore();
      await reopened().startDraft();
      canCreateBudget.mockClear();
      await expect(reopened().saveDraft()).rejects.toThrow(/confirmar/);
      expect(confirm).toHaveBeenCalledOnce();
      expect(canCreateBudget).not.toHaveBeenCalled();
      if (kind === 'absent') expect(data.has(rootPath)).toBe(false);
      if (kind === 'indeterminate') expect(data.get(rootPath)).toEqual({ invalidRoot: true });
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
      expect(items.get(key)).toBe(raw);
      expect([...slots.values()]).toEqual([slot]);
      expect(reopened().activeBudgetId).toBeNull();
    },
  );

  it('no limpia un reemplazo explícito aunque tenga exactamente el mismo contenido', async () => {
    const read = deferBudgetRead();
    const { state, items, data } = saveDraftFixture(read.wrapTransaction);
    const snapshot = items.get(key);
    const duplicate = state().draft!.document;
    const savingA = state().saveDraft();
    await read.entered;
    try {
      state().startDraftFromDocument(duplicate);
      expect(items.get(key)).toBe(snapshot);
    } finally {
      read.release();
    }
    const id = await savingA;
    expect(items.get(key)).toBe(snapshot);
    expect(state().activeBudgetId).toBeNull();
    expect(await state().saveDraft()).not.toBe(id);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(2);
  });

  it.each([
    ['getItem', 'cotejar'],
    ['removeItem', 'limpiar'],
  ] as const)(
    'avisa de un alta confirmada si falla %s y permite abrirla sin tocar el borrador local',
    async (operation, message) => {
      const read = deferBudgetRead();
      const { state, items, drafts, data, repository } = saveDraftFixture(read.wrapTransaction);
      const local = items.get(key);
      const saving = state()
        .saveDraft()
        .catch((error: unknown) => error);
      await read.entered;
      const remove = vi.spyOn(drafts, 'removeItem');
      const write = vi.spyOn(drafts, 'setItem');
      const failure = (
        operation === 'getItem' ? vi.spyOn(drafts, 'getItem') : remove
      ).mockImplementation(() => {
        throw new Error('disk error');
      });
      read.release();
      const issue = await saving;
      const [persisted] = await repository.fetchBudgets(uid);
      expectOriginalBudget(persisted);
      expect(items.get(key)).toBe(local);
      expect(state().draftDirty).toBe(true);
      expect(state().activeBudgetId).toBeNull();
      if (operation === 'getItem') expect(remove).not.toHaveBeenCalled();
      expect(issue).toMatchObject({
        message: `El presupuesto ya está guardado. No se pudo ${message} el borrador local.`,
        budgetId: persisted!.id,
        openBudget: expect.any(Function),
      });
      const { openBudget } = issue as { openBudget(): boolean };
      expect(openBudget()).toBe(true);
      expect(openBudget()).toBe(false);
      expect(state().activeBudgetId).toBe(persisted!.id);
      expect(state().draft).toBeNull();
      expect(items.get(key)).toBe(local);
      state().startDraft(true);
      expect(JSON.stringify(state().draft)).toBe(local);
      expect(write).not.toHaveBeenCalled();
      failure.mockRestore();
      await expect(state().saveDraft()).resolves.toBe(persisted!.id);
      expect(items.has(key)).toBe(false);
      expect(await repository.fetchBudgets(uid)).toEqual([persisted]);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
    },
  );

  it.each(['edición', 'revisión de sesión'] as const)(
    'no permite abrir el registro desde un aviso de otra %s',
    async (change) => {
      const read = deferBudgetRead();
      const { state, drafts } = saveDraftFixture(read.wrapTransaction);
      const saving = state()
        .saveDraft()
        .catch((error: unknown) => error);
      await read.entered;
      vi.spyOn(drafts, 'getItem').mockImplementationOnce(() => {
        throw new Error('disk error');
      });
      read.release();
      const issue = await saving;
      expect(issue).toMatchObject({ openBudget: expect.any(Function) });
      const { openBudget } = issue as { openBudget(): boolean };
      if (change === 'edición') state().updateInfo({ clientName: 'Edición nueva' });
      else setSessionUid(uid);
      expect(openBudget()).toBe(false);
      expect(state().activeBudgetId).toBeNull();
      expect(state().draft?.document.business.clientName).toBe(
        change === 'edición' ? 'Edición nueva' : 'Cliente A',
      );
    },
  );

  it('no confunde una copia local posterior que sí pudo cotejar con un fallo de E/S', async () => {
    const read = deferBudgetRead();
    const { state, items, drafts, repository } = saveDraftFixture(read.wrapTransaction);
    const saving = state().saveDraft();
    await read.entered;
    const later = JSON.parse(items.get(key)!) as BudgetRecord;
    later.document.business.clientName = 'Copia nueva';
    const raw = JSON.stringify(later);
    items.set(key, raw);
    const remove = vi.spyOn(drafts, 'removeItem');
    read.release();
    const id = await saving;
    expect(await repository.fetchBudget(uid, id)).toMatchObject({ number: 1 });
    expect(remove).not.toHaveBeenCalled();
    expect(items.get(key)).toBe(raw);
    expect(state().draftDirty).toBe(true);
    expect(state().activeBudgetId).toBeNull();
  });

  it('una respuesta de otro UID no publica ni libera un alta de la sesión nueva', async () => {
    const alice = deferBudgetRead();
    const bob = deferBudgetRead('users/bob');
    const { state, reset, items, data, repository } = saveDraftFixture((sdk) =>
      bob.wrapTransaction({ ...sdk, runTransaction: alice.wrapTransaction(sdk) }),
    );
    data.set('users/bob', user('bob'));
    const savingA = state().saveDraft();
    await alice.entered;
    const localA = items.get(key);
    setSessionUid('bob');
    reset();
    state().startDraft();
    state().updateInfo({ clientName: 'Cliente Bob' });
    const savingBob = state().saveDraft();
    await bob.entered;
    try {
      alice.release();
      expectOriginalBudget((await repository.fetchBudget(uid, await savingA)) ?? undefined);
      expect(items.get(key)).toBe(localA);
      expect(state().records).toEqual([]);
      expect(state().savingDraft).toBe(true);
      expect(state().saveDraft()).toBe(savingBob);
    } finally {
      bob.release();
      await savingBob;
    }
    expect(state().records.map((record) => record.id)).toEqual([await savingBob]);
    expect(state().savingDraft).toBe(false);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
    expect(data.get('users/bob')?.totalBudgetsCreated).toBe(1);
  });

  it('no publica ni descarta una edición que el reintento no haya guardado', async () => {
    const { state, items, data, repository } = saveDraftFixture(loseFirstCommitResponse);
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [original] = await repository.fetchBudgets(uid);
    expectOriginalBudget(original);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
    expect(items.has(key)).toBe(true);

    state().updateInfo({ clientName: 'Cliente A revisado' });
    expect(state().draft?.document.business.clientName).toBe('Cliente A revisado');
    expect(items.get(key) ?? '').toContain('Cliente A revisado');
    // Reconciliar el alta no es una operación de edición del registro ya existente.
    await expect(state().saveDraft()).rejects.toThrow(/cambios del borrador no se han guardado/);

    const records = await repository.fetchBudgets(uid);
    expect(records.map(({ id }) => id)).toEqual([original!.id]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
    const persisted = records[0]!;
    expectOriginalBudget(persisted);
    expect(state().records.find(({ id }) => id === persisted.id)).toEqual(persisted);
    expect(items.get(key)).toContain('Cliente A revisado');
    expect(state().draftDirty).toBe(true);
    expect(state().activeBudgetId).toBeNull();
  });

  it('no activa ni limpia un borrador si falta un fragmento del alta anterior', async () => {
    const { state, items, data, repository } = saveDraftFixture(loseFirstCommitResponse);
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [persisted] = await repository.fetchBudgets(uid);
    expectOriginalBudget(persisted);
    data.delete(`${userPath}/budgets/${persisted!.id}/content/0`);
    const before = items.get(key);
    await expect(state().saveDraft()).rejects.toThrow(/leer los presupuestos/);
    expect(items.get(key)).toBe(before);
    expect(state().draftDirty).toBe(true);
    expect(state().activeBudgetId).toBeNull();
    expect(state().records).toEqual([]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it.each(['persiste', 'falla la escritura'] as const)(
    'tras un rechazo ambiguo vuelve a enviar el snapshot de A, no las ediciones posteriores (%s)',
    async (write) => {
      const { state, items, drafts, data, repository } = saveDraftFixture(
        (sdk) => sdk.runTransaction,
      );
      const submit = vi
        .spyOn(repository, 'createBudget')
        .mockRejectedValueOnce(new Error(lostResponse));
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      const [, sent] = submit.mock.calls[0]!;
      expect(await repository.fetchBudgets(uid)).toEqual([]);

      if (write === 'falla la escritura')
        vi.spyOn(drafts, 'setItem').mockImplementationOnce(() => {
          throw new Error('disk error');
        });
      state().updateInfo({ clientName: 'Edición posterior de A' });
      state().startDraftFromLead(leadSource);
      const beforeB = items.get(lead);
      state().startDraft();
      expect(state().draft?.document.business.clientName).toBe('Edición posterior de A');
      expect(submit).toHaveBeenCalledTimes(1);
      const edited = items.get(key);
      await expect(state().saveDraft()).rejects.toThrow(/cambios del borrador/);
      expect(submit.mock.calls[1]).toEqual([uid, sent]);
      expectOriginalBudget((await repository.fetchBudget(uid, sent.id)) ?? undefined);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
      expect(items.get(lead)).toBe(beforeB);
      expect(items.get(key)).toBe(edited);
      expect(state().draft?.document.business.clientName).toBe('Edición posterior de A');
      expect(state().draftDirty).toBe(true);
      expect(state().activeBudgetId).toBeNull();
    },
  );

  it('aparta el borrador incierto al descartar sin permitir sustituirlo ni cobrar otra plaza', async () => {
    const { state, items, data, repository } = saveDraftFixture(loseFirstCommitResponse);
    const submit = vi.spyOn(repository, 'createBudget');
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [persisted] = await repository.fetchBudgets(uid);
    const before = items.get(key);
    state().discardDraft();
    expect(state().draft).toBeNull();
    expect(items.get(key)).toBe(before);
    expect(() => state().startDraftFromDocument(sampleDocument('budget'))).toThrow(/guardado/);

    state().startDraftFromLead(leadSource);
    state().discardDraft();
    expect(items.has(lead)).toBe(false);
    state().startDraft(true);
    expect(items.get(key)).toBe(before);
    expect(submit).toHaveBeenCalledTimes(1);
    await expect(state().saveDraft()).resolves.toBe(persisted!.id);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it.each(['exacto', 'cambió', 'lectura insegura'] as const)(
    'mantiene A2 si A1 fue la última persistencia conocida y el disco %s',
    async (storage) => {
      const { state, items, drafts, repository } = saveDraftFixture(loseFirstCommitResponse);
      const submit = vi.spyOn(repository, 'createBudget');
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      state().updateInfo({ clientName: 'Cliente A1' });
      const a1 = items.get(key)!;
      const write = vi.spyOn(drafts, 'setItem').mockImplementationOnce(() => {
        throw new Error('disk error');
      });
      state().updateInfo({ clientName: 'Cliente A2' });
      state().startDraftFromLead(leadSource);
      const b = items.get(lead);
      const raw = storage === 'cambió' ? a1.replace('Cliente A1', 'Cambio ajeno') : a1;
      items.set(key, raw);
      if (storage === 'lectura insegura')
        vi.spyOn(drafts, 'getItem').mockImplementationOnce(() => {
          throw new Error('disk error');
        });
      write.mockClear();
      state().startDraft();
      expect.soft(state().draft?.document.business.clientName).toBe('Cliente A2');
      expect(items.get(key)).toBe(raw);
      expect(items.get(lead)).toBe(b);
      expect(write).not.toHaveBeenCalled();
      if (storage === 'exacto') {
        expect(toastStore.getState().toast).toBeNull();
      } else {
        expect.soft(toastStore.getState().toast?.message).toMatch(/copia local/);
        state().updateInfo({ address: 'Otra edición retenida' });
        expect(items.get(key)).toBe(raw);
        await expect.soft(state().saveDraft()).rejects.toThrow(/copia local/);
      }
      expect(submit).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['quota', 'lead'] as const)(
    'libera solo el primer intento ante un rechazo inequívoco de %s',
    async (reason) => {
      const { state, items, data, repository } = saveDraftFixture((sdk) => sdk.runTransaction);
      const create = repository.createBudget;
      if (reason === 'lead') state().startDraftFromLead(leadSource);
      const submit = vi
        .spyOn(repository, 'createBudget')
        .mockImplementationOnce(async (...args) => {
          if (reason === 'quota') data.set(userPath, { ...user(), totalBudgetsCreated: 3 });
          else {
            data.get(leadPath)!.budgetId = 'ganador';
            data.set(`${userPath}/budgets/ganador`, { id: 'ganador' });
          }
          return create(...args);
        });
      await expect.soft(state().saveDraft()).rejects.toMatchObject({ outcome: 'NO_WRITE', reason });
      const sentId = submit.mock.calls[0]![1].id;
      state().discardDraft();
      expect(items.has(reason === 'lead' ? lead : key)).toBe(false);
      expect(data.has(`${userPath}/budgets/${sentId}`)).toBe(false);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(reason === 'quota' ? 3 : 0);
    },
  );

  it('un NO_WRITE tardío no libera el intento que ya tuvo una respuesta incierta', async () => {
    const { state, data, repository } = saveDraftFixture((sdk) => sdk.runTransaction);
    const submit = vi
      .spyOn(repository, 'createBudget')
      .mockRejectedValueOnce(new Error(lostResponse));
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [, sent] = submit.mock.calls[0]!;
    data.set(userPath, { ...user(), totalBudgetsCreated: 3 });
    await expect
      .soft(state().saveDraft())
      .rejects.toMatchObject({ outcome: 'NO_WRITE', reason: 'quota' });
    expect(() => state().inspectBc3Draft()).toThrow(/guardado/);
    state().startDraftFromLead(leadSource);
    state().startDraft();
    data.set(userPath, { ...user(), totalBudgetsCreated: 2 });
    await expect(state().saveDraft()).resolves.toBe(sent.id);
    expect(submit.mock.calls.map(([, record]) => record.id)).toEqual([sent.id, sent.id, sent.id]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(3);
  });

  async function reconcileWithUnpersistedEdit() {
    const fixture = saveDraftFixture(loseFirstCommitResponse);
    const { state, items, drafts, repository } = fixture;
    const submit = vi.spyOn(repository, 'createBudget');
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    state().updateInfo({ clientName: 'Cliente A1' });
    const a1 = items.get(key)!;
    vi.spyOn(drafts, 'setItem').mockImplementationOnce(() => {
      throw new Error('disk error');
    });
    state().updateInfo({ clientName: 'Cliente A2' });
    state().startDraftFromLead(leadSource);
    const b = items.get(lead);
    state().startDraft();
    expect(state().draft?.document.business.clientName).toBe('Cliente A2');
    await expect(state().saveDraft()).rejects.toThrow(/cambios del borrador/);
    expect(submit.mock.calls[0]![1].id).toBe(submit.mock.calls[1]![1].id);
    return { ...fixture, a1, b, submit, id: submit.mock.calls[0]![1].id };
  }

  it.each(['exacto', 'cambió', 'lectura insegura'] as const)(
    'mantiene A2 en el segundo A→B→A después del ACK si el disco %s',
    async (storage) => {
      const { state, items, drafts, data, repository, a1, b, submit, id } =
        await reconcileWithUnpersistedEdit();
      state().startDraftFromLead(leadSource);
      const disk = storage === 'cambió' ? a1.replace('Cliente A1', 'Cambio ajeno') : a1;
      items.set(key, disk);
      if (storage === 'lectura insegura')
        vi.spyOn(drafts, 'getItem').mockImplementationOnce(() => {
          throw new Error('disk error');
        });
      const setItem = vi.spyOn(drafts, 'setItem').mockClear();
      const removeItem = vi.spyOn(drafts, 'removeItem');
      state().startDraft(true);
      expect.soft(state().draft?.document.business.clientName).toBe('Cliente A2');
      expect.soft(state().draftDirty).toBe(true);
      expect.soft(state().activeBudgetId).toBeNull();
      if (storage !== 'exacto') {
        expect.soft(toastStore.getState().toast?.message).toMatch(/copia local/);
        await expect.soft(state().saveDraft()).rejects.toThrow(/copia local/);
      }
      expect.soft(setItem).not.toHaveBeenCalled();
      expect.soft(removeItem).not.toHaveBeenCalled();
      expect(items.get(key)).toBe(disk);
      expect(items.get(lead)).toBe(b);
      expect.soft(submit).toHaveBeenCalledTimes(2);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
      expectOriginalBudget((await repository.fetchBudget(uid, id)) ?? undefined);
    },
  );

  it('solo da por resuelta la protección local tras escribir la edición posterior', async () => {
    const { state, items, a1, data, id, submit } = await reconcileWithUnpersistedEdit();
    state().updateInfo({ address: 'Dirección corregida' });
    const saved = items.get(key);
    expect(saved).toContain('Cliente A2');
    expect(saved).toContain('Dirección corregida');
    expect(saved).not.toBe(a1);
    state().startDraftFromLead(leadSource);
    state().startDraft();
    expect(state().draft?.document.business.clientName).toBe('Cliente A2');
    await expect(state().saveDraft()).rejects.toThrow(/cambios del borrador/);
    expect(submit.mock.calls.map(([, record]) => record.id)).toEqual([id, id, id]);
    expect(items.get(key)).toBe(saved);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it('no libera la copia protegida si la escritura local no cambia el disco', async () => {
    const { state, items, drafts, a1 } = await reconcileWithUnpersistedEdit();
    vi.spyOn(drafts, 'setItem').mockImplementationOnce(() => {});
    state().updateInfo({ address: 'Dirección pendiente' });
    expect(items.get(key)).toBe(a1);
    state().startDraftFromLead(leadSource);
    state().startDraft();
    expect(state().draft?.document.business).toMatchObject({
      clientName: 'Cliente A2',
      address: 'Dirección pendiente',
    });
    expect(items.get(key)).toBe(a1);
  });

  it.each(['exacto', 'cambió', 'falló el borrado'] as const)(
    'el descarte deliberado no expulsa la edición si el disco %s',
    async (storage) => {
      const { state, items, drafts, a1, data } = await reconcileWithUnpersistedEdit();
      const raw = storage === 'cambió' ? a1.replace('Cliente A1', 'Cambio ajeno') : a1;
      items.set(key, raw);
      if (storage === 'falló el borrado')
        vi.spyOn(drafts, 'removeItem').mockImplementationOnce(() => {
          throw new Error('disk error');
        });
      state().discardDraft();
      expect(state().draft).toBeNull();
      if (storage === 'exacto') {
        expect(items.has(key)).toBe(false);
        state().startDraft(true);
        expect(state().draft).toBeNull();
      } else {
        expect.soft(items.get(key)).toBe(raw);
        expect.soft(toastStore.getState().toast?.message).toMatch(/copia local/);
        state().startDraft(true);
        expect.soft(state().draft?.document.business.clientName).toBe('Cliente A2');
      }
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
    },
  );

  it('no recupera A2 en otra cuenta ni tras reset de la misma cuenta', async () => {
    const { state, reset, drafts, items, a1, submit } = await reconcileWithUnpersistedEdit();
    state().startDraftFromLead(leadSource);
    const getItem = vi.spyOn(drafts, 'getItem');
    setSessionUid('bob');
    reset();
    state().startDraft(true);
    expect(state().draft).toBeNull();
    expect(getItem).toHaveBeenLastCalledWith('cimbra-draft:bob:budget', 'bob');
    setSessionUid(uid);
    reset();
    state().startDraft(true);
    expect(state().draft?.document.business.clientName).toBe('Cliente A1');
    expect(items.get(key)).toBe(a1);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('el límite cuenta la copia local protegida tras el ACK sin desalojar A2', async () => {
    const { state, repository, submit, id, items, data } = await reconcileWithUnpersistedEdit();
    submit.mockRejectedValue(new Error(lostResponse));
    for (const id of ['l1', 'l2']) {
      state().startDraftFromLead({ ...leadSource, id });
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    }
    state().startDraftFromLead({ ...leadSource, id: 'l3' });
    await expect.soft(state().saveDraft()).rejects.toThrow(/altas pendientes/);
    expect.soft(submit).toHaveBeenCalledTimes(4);
    expect(items.has(`${key}:lead:l3`)).toBe(true);
    state().startDraft();
    submit.mockRestore();
    const replay = vi.spyOn(repository, 'createBudget');
    expect.soft(state().draft?.document.business.clientName).toBe('Cliente A2');
    await expect(state().saveDraft()).rejects.toThrow(/cambios del borrador/);
    expect(replay.mock.lastCall?.[1].id).toBe(id);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it('no inicia otra edición protegida al alcanzar el tope de memoria', async () => {
    const { state, submit, items } = await reconcileWithUnpersistedEdit();
    state().updateInfo({ address: 'Dirección persistida' });
    const raw = items.get(key);
    submit.mockRejectedValue(new Error(lostResponse));
    for (const id of ['l1', 'l2', 'l3']) {
      state().startDraftFromLead({ ...leadSource, id });
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    }
    state().startDraft();
    state().updateInfo({ address: 'No cabe otro intento' });
    expect(toastStore.getState().toast?.message).toMatch(/altas pendientes/);
    expect(state().draft?.document.business.address).toBe('Dirección persistida');
    expect(items.get(key)).toBe(raw);
    expect(submit).toHaveBeenCalledTimes(5);
  });

  it('el tope de intentos en memoria no despacha ni desaloja otro intento incierto', async () => {
    const { state, items, repository } = saveDraftFixture((sdk) => sdk.runTransaction);
    const submit = vi.spyOn(repository, 'createBudget').mockRejectedValue(new Error(lostResponse));
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [, sent] = submit.mock.calls[0]!;
    for (const id of ['l1', 'l2']) {
      state().startDraftFromLead({ ...leadSource, id });
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    }
    state().startDraftFromLead({ ...leadSource, id: 'l3' });
    await expect.soft(state().saveDraft()).rejects.toThrow(/altas pendientes/);
    expect.soft(submit).toHaveBeenCalledTimes(3);
    expect(items.has(`${key}:lead:l3`)).toBe(true);
    submit.mockRestore();
    state().startDraft();
    await expect(state().saveDraft()).resolves.toBe(sent.id);
  });

  it('limita el total UTF-8 de snapshots aun sin alcanzar el número máximo de intentos', async () => {
    const { state, items, repository } = saveDraftFixture((sdk) => sdk.runTransaction);
    const submit = vi.spyOn(repository, 'createBudget').mockRejectedValue(new Error(lostResponse));
    const document = sampleDocument('budget');
    document.concepts[document.rootConceptId]!.text = '€'.repeat(2_000_000);
    for (const id of ['l1', 'l2', 'l3']) {
      items.set(
        `${key}:lead:${id}`,
        JSON.stringify(budgetRecord('', { document, sourceLeadId: id })),
      );
      state().startDraftFromLead({ ...leadSource, id });
      await expect(state().saveDraft()).rejects.toThrow(
        id === 'l3' ? /altas pendientes/ : lostResponse,
      );
    }
    expect(submit).toHaveBeenCalledTimes(2);
    expect(items.has(`${key}:lead:l3`)).toBe(true);
  });

  it('solo libera el intento offline si no había otra respuesta incierta anterior', async () => {
    const { state, items, repository, data } = saveDraftFixture(loseFirstCommitResponse);
    const submit = vi
      .spyOn(repository, 'createBudget')
      .mockRejectedValueOnce(new OfflineMutationError());
    await expect(state().saveDraft()).rejects.toBeInstanceOf(OfflineMutationError);
    state().discardDraft();
    expect(items.has(key)).toBe(false);

    state().startDraftFromDocument(
      sampleDocument('budget', { clientName: 'Cliente A', budgetNumber: '' }),
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [persisted] = await repository.fetchBudgets(uid);
    state().startDraftFromLead(leadSource);
    state().startDraft();
    submit.mockRejectedValueOnce(new OfflineMutationError());
    await expect(state().saveDraft()).rejects.toBeInstanceOf(OfflineMutationError);
    expect(() => state().inspectBc3Draft()).toThrow(/guardado/);
    await expect(state().saveDraft()).resolves.toBe(persisted!.id);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it('resuelve A sin acreditar un reemplazo explícito que se abrió antes de perder el ACK', async () => {
    const read = deferBudgetRead();
    const { state, items, data, repository } = saveDraftFixture((sdk) =>
      read.wrapTransaction({ ...sdk, runTransaction: loseFirstCommitResponse(sdk) }),
    );
    const saving = expect(state().saveDraft()).rejects.toThrow(lostResponse);
    await read.entered;
    state().startDraftFromDocument(state().draft!.document);
    const replacement = items.get(key);
    read.release();
    await saving;
    const [original] = await repository.fetchBudgets(uid);

    await expect(state().saveDraft()).rejects.toThrow(/borrador no se ha guardado/);
    expect(items.get(key)).toBe(replacement);
    expect(state().draftDirty).toBe(true);
    expect(state().activeBudgetId).toBeNull();
    expect(await repository.fetchBudgets(uid)).toEqual([original]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it('no restaura el intento ni su snapshot en otra revisión o desde un reset D3', async () => {
    const { state, reset, drafts, items, data, repository } =
      saveDraftFixture(loseFirstCommitResponse);
    const submit = vi.spyOn(repository, 'createBudget');
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const read = vi.spyOn(drafts, 'getItem');
    setSessionUid('bob');
    reset();
    state().startDraft(true);
    expect(state().draft).toBeNull();
    expect(read).toHaveBeenLastCalledWith('cimbra-draft:bob:budget', 'bob');
    expect(() => state().inspectBc3Draft()).not.toThrow();

    setSessionUid(uid);
    reset();
    items.delete(key); // D3 elimina físicamente los borradores del UID saliente.
    state().startDraft(true);
    expect(state().draft).toBeNull();
    expect(() => state().inspectBc3Draft()).not.toThrow();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it.each(['volver desde otra solicitud', 'reiniciar el store'] as const)(
    'reconcilia un alta confirmada sin doble cuota al %s',
    async (scenario) => {
      const { state, openStore, items, data, repository } = saveDraftFixture(
        loseFirstCommitResponse,
        true,
      );
      const submit = vi.spyOn(repository, 'createBudget');
      await state().startDraft();
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      const [original] = await repository.fetchBudgets(uid);
      expectOriginalBudget(original);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
      expect(items.has(key)).toBe(true);

      const reopened = scenario === 'reiniciar el store' ? openStore() : state;
      if (reopened === state) await state().startDraftFromLead(leadSource);
      const beforeLead = items.get(lead);
      await reopened().startDraft();
      expect(reopened().draft?.document.business.clientName).toBe('Cliente A');
      expect(submit).toHaveBeenCalledTimes(1);
      expect
        .soft(() => reopened().inspectBc3Draft(), 'alta incierta protegida')
        .toThrow(/guardado/);
      const recoveredId = await reopened().saveDraft();

      expect.soft(recoveredId, 'ID recuperado').toBe(original!.id);
      expect.soft(data.get(userPath)?.totalBudgetsCreated, 'contador servidor').toBe(1);
      const records = await repository.fetchBudgets(uid);
      expect
        .soft(
          records.map(({ id, number }) => ({ id, number })),
          'raíces servidor',
        )
        .toEqual([{ id: original!.id, number: 1 }]);
      expect(records.find(({ id }) => id === original!.id)).toEqual(original);
      expect(items.has(key)).toBe(false);
      expect(items.get(lead)).toBe(beforeLead);
    },
  );

  // RED de integración: ni web ni móvil inyectan un journal duradero en este corte.
  it('reconcilia sin doble cuota tras reiniciar sin binding de journal', async () => {
    const { state, openStore, items, data, repository } = saveDraftFixture(
      loseFirstCommitResponse,
      false,
      undefined,
      true,
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [original] = await repository.fetchBudgets(uid);
    expectOriginalBudget(original);
    expect(items.has(key)).toBe(true);

    const reopened = openStore();
    reopened().startDraft();
    const recoveredId = await reopened().saveDraft();
    expect.soft(recoveredId, 'ID recuperado').toBe(original!.id);
    expect.soft(data.get(userPath)?.totalBudgetsCreated, 'contador servidor').toBe(1);
    expect(await repository.fetchBudgets(uid), 'raíces servidor').toEqual([original]);
  });

  it('reintenta el mismo intento ordinario si se perdió el ACK antes del commit', async () => {
    let first = true;
    let transactions = 0;
    const { state, openStore, data, items, repository } = saveDraftFixture(
      (sdk) => async (db, write) => {
        transactions++;
        if (first) {
          first = false;
          throw new Error(lostResponse);
        }
        return sdk.runTransaction(db, write);
      },
      false,
      undefined,
      true,
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const id = JSON.parse(items.get(key)!).attempt.id;
    expect(await repository.fetchBudgets(uid)).toEqual([]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(0);
    const restored = openStore();
    restored().startDraft();
    await expect(restored().saveDraft()).resolves.toBe(id);
    expect(transactions).toBe(2);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
    expect(items.has(key)).toBe(false);
  });

  it('recupera la última plaza ordinaria y nunca recrea la raíz eliminada', async () => {
    const { state, openStore, data, items, repository } = saveDraftFixture(
      loseFirstCommitResponse,
      false,
      undefined,
      true,
    );
    data.get(userPath)!.totalBudgetsCreated = FREE_BUDGET_LIMIT - 1;
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [root] = await repository.fetchBudgets(uid);
    const raw = items.get(key)!;
    const restored = openStore();
    restored().startDraft(true);
    await expect(restored().saveDraft()).resolves.toBe(root!.id);
    await repository.deleteBudgetDoc(uid, root!.id);
    const receipt = data.get(`${userPath}/ordinaryBudgetReceipts/${root!.id}`);
    expect(receipt).toMatchObject({ id: root!.id, number: FREE_BUDGET_LIMIT });
    items.set(key, raw);
    data.get(userPath)!.accountData.plan = 'premium';
    const afterDelete = openStore();
    afterDelete().startDraft();
    await expect(afterDelete().saveDraft()).rejects.toThrow(/confirmar/);
    expect(afterDelete().draft).not.toBeNull();
    expect(await repository.fetchBudgets(uid)).toEqual([]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(FREE_BUDGET_LIMIT);
  });

  it('conserva el A2 editable y los bytes del intento ordinario A1', async () => {
    const { state, openStore, items, repository } = saveDraftFixture(
      loseFirstCommitResponse,
      false,
      undefined,
      true,
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [original] = await repository.fetchBudgets(uid);
    const attempt = JSON.parse(items.get(key)!).attempt;
    state().updateInfo({ clientName: 'Cliente A2' });
    const raw = items.get(key)!;
    const reopened = openStore();
    reopened().startDraft();
    await expect(reopened().saveDraft()).rejects.toThrow(/cambios/);
    expect(reopened().draft?.document.business.clientName).toBe('Cliente A2');
    expect(JSON.parse(raw).attempt).toEqual(attempt);
    expect(items.get(key)).toBe(raw);
    expect(reopened().records).toEqual([]);
    expect(await repository.fetchBudgets(uid)).toEqual([original]);
  });

  it('no envía A1 cuando el editor ordinario muestra A2 y aún no existe el alta', async () => {
    let first = true;
    const { state, data, repository } = saveDraftFixture(
      (sdk) => async (db, write) => {
        if (first) {
          first = false;
          throw new Error(lostResponse);
        }
        return sdk.runTransaction(db, write);
      },
      false,
      undefined,
      true,
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    state().updateInfo({ clientName: 'Cliente A2' });
    await expect(state().saveDraft()).rejects.toThrow(/cambios/);
    expect(await repository.fetchBudgets(uid)).toEqual([]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(0);
    expect(state().draft?.document.business.clientName).toBe('Cliente A2');
  });

  it('corrige un campo inválido desde los bytes durables sin sobrescribir el intento A1', async () => {
    const { state, items, openStore } = saveDraftFixture(
      loseFirstCommitResponse,
      false,
      undefined,
      true,
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const raw = items.get(key)!;
    const invalid = 'x'.repeat(201);
    state().updateInfo({ clientName: invalid });
    expect(state().draft?.document.business.clientName).toBe(invalid);
    expect(items.get(key)).toBe(raw);
    await expect(state().saveDraft()).rejects.toThrow(/campos/);
    state().updateInfo({ clientName: 'Cliente A2 corregido' });
    const reopened = openStore();
    reopened().startDraft();
    expect(reopened().draft?.document.business.clientName).toBe('Cliente A2 corregido');
    expect(JSON.parse(items.get(key)!).attempt).toEqual(JSON.parse(raw).attempt);
  });

  it.each(['write', 'readback'])(
    'reconoce su propia escritura ordinaria tras I/O ambiguo: %s',
    async (failure) => {
      const { state, drafts, items, openStore } = saveDraftFixture(
        loseFirstCommitResponse,
        false,
        undefined,
        true,
      );
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      const raw = items.get(key)!;
      const set = drafts.setItem;
      vi.spyOn(drafts, 'setItem').mockImplementationOnce((...args) => {
        if (failure === 'readback') {
          set(...args);
          vi.spyOn(drafts, 'getItem').mockImplementationOnce(() => {
            throw new Error('I/O');
          });
        } else throw new Error('I/O');
      });
      state().updateInfo({ clientName: 'A2' });
      state().updateInfo({ clientName: 'A2 corregido' });
      const reopened = openStore();
      reopened().startDraft();
      expect(reopened().draft?.document.business.clientName).toBe('A2 corregido');
      expect(JSON.parse(items.get(key)!).attempt).toEqual(JSON.parse(raw).attempt);
    },
  );

  it('no sobreescribe bytes de otro editor aunque el editable sea idéntico', async () => {
    const { state, items, repository } = saveDraftFixture(
      (sdk) => sdk.runTransaction,
      false,
      undefined,
      true,
    );
    const foreign = `${items.get(key)!} `;
    items.set(key, foreign);
    state().updateInfo({ clientName: 'No sobreescribir' });
    expect(items.get(key)).toBe(foreign);
    await expect(state().saveDraft()).rejects.toThrow(/cotejar/);
    expect(await repository.fetchBudgets(uid)).toEqual([]);
  });

  it.each(['exact', 'deleted', 'changed'] as const)(
    'cierra explícitamente A1 (%s) sin perder ni enviar A2',
    async (outcome) => {
      const { state, items, openStore, repository, data } = saveDraftFixture(
        loseFirstCommitResponse,
        false,
        undefined,
        true,
      );
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      const [a1] = await repository.fetchBudgets(uid);
      if (outcome === 'deleted') await repository.deleteBudgetDoc(uid, a1!.id);
      if (outcome === 'changed')
        await repository.saveBudget(
          uid,
          { ...a1!, document: sampleDocument('budget', { clientName: 'Servidor' }) },
          1,
        );
      state().updateInfo({ clientName: 'Cliente A2' });
      const reopened = openStore();
      reopened().startDraft();
      await expect(reopened().resolveOrdinaryAttempt()).resolves.toBe(outcome);
      expect(reopened().draft?.document.business.clientName).toBe('Cliente A2');
      expect(JSON.parse(items.get(key)!).attempt).toBeNull();
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
      const explicit = await reopened().saveDraft();
      expect(explicit).not.toBe(a1!.id);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(2);
    },
  );

  it('no toma dos ausencias como prueba de que una RPC ordinaria no hará commit', async () => {
    const account = localBudgetAccount({ ...user(uid), totalBudgetsCreated: 2 });
    let first = true;
    const { state, items, repository, openStore } = saveDraftFixture(
      (sdk) => async (db, write) => {
        if (first) {
          first = false;
          throw new Error(lostResponse);
        }
        return sdk.runTransaction(db, write);
      },
      false,
      account,
      true,
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    state().updateInfo({ clientName: 'A2' });
    const raw = items.get(key);
    const reopened = openStore();
    reopened().startDraft();
    await expect(reopened().resolveOrdinaryAttempt()).resolves.toBe('unknown');
    expect(items.get(key)).toBe(raw);
    expect(account.get()?.totalBudgetsCreated).toBe(2);
    expect(await repository.fetchBudgets(uid)).toEqual([]);
  });

  it('cierra tras reiniciar solo una negativa sin escritura probada en el primer envío', async () => {
    const account = localBudgetAccount({ ...user(uid), totalBudgetsCreated: 2 });
    const { state, data, canCreateBudget, openStore, items } = saveDraftFixture(
      (sdk) => sdk.runTransaction,
      false,
      account,
      true,
    );
    canCreateBudget.mockReturnValue(true);
    data.get(userPath)!.totalBudgetsCreated = FREE_BUDGET_LIMIT;
    await expect(state().saveDraft()).rejects.toThrow(/límite/);
    const reopened = openStore();
    reopened().startDraft();
    reopened().updateInfo({ clientName: 'A2' });
    await expect(reopened().resolveOrdinaryAttempt()).resolves.toBe('no-write');
    expect(reopened().draft?.document.business.clientName).toBe('A2');
    expect(JSON.parse(items.get(key)!).attempt).toBeNull();
    expect(account.get()?.totalBudgetsCreated).toBe(2);
  });

  it.each([
    ['deleted', false],
    ['changed', false],
    ['deleted', true],
  ] as const)(
    'el recibo de la última plaza perdida (%s, ACK local perdido=%s) conserva A2 y bloquea otra alta',
    async (outcome, loseReadback) => {
      const initial = {
        ...user(uid),
        totalBudgetsCreated: FREE_BUDGET_LIMIT - 1,
        lastCreatedBudgetId: 'anterior',
      };
      const account = localBudgetAccount(initial);
      let transactions = 0;
      const { state, data, items, drafts, openStore, repository } = saveDraftFixture(
        (sdk) => {
          const run = loseFirstCommitResponse(sdk);
          return (db, write) => {
            transactions++;
            return run(db, write);
          };
        },
        false,
        account,
        true,
      );
      data.set(userPath, { ...initial });
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      const [a1] = await repository.fetchBudgets(uid);
      expect(a1?.number).toBe(FREE_BUDGET_LIMIT);
      if (outcome === 'deleted') await repository.deleteBudgetDoc(uid, a1!.id);
      else
        await repository.saveBudget(
          uid,
          {
            ...a1!,
            document: sampleDocument('budget', { clientName: 'Servidor' }),
          },
          1,
        );
      state().updateInfo({ clientName: 'A2' });
      const reopened = openStore();
      reopened().startDraft();
      if (loseReadback) {
        const set = drafts.setItem;
        vi.spyOn(drafts, 'setItem').mockImplementationOnce((...args) => {
          set(...args);
          vi.spyOn(drafts, 'getItem').mockImplementationOnce(() => {
            throw new Error('ACK local perdido');
          });
        });
        await expect(reopened().resolveOrdinaryAttempt()).rejects.toThrow(/cotejar/);
      } else {
        await expect(reopened().resolveOrdinaryAttempt()).resolves.toBe(outcome);
      }
      const raw = items.get(key);
      expect(JSON.parse(raw!).attempt).toBeNull();
      expect(await repository.fetchBudgets(uid)).toHaveLength(outcome === 'deleted' ? 0 : 1);
      expect(account.get()).toEqual({ ...initial, totalBudgetsCreated: FREE_BUDGET_LIMIT });
      const preparation = vi.spyOn(drafts, 'setItem');
      preparation.mockClear();
      const beforeSave = transactions;
      await expect(reopened().saveDraft()).rejects.toThrow(/límite/);
      expect(preparation).not.toHaveBeenCalled();
      expect(transactions).toBe(beforeSave);
      expect(items.get(key)).toBe(raw);
      expect(reopened().draft?.document.business.clientName).toBe('A2');
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(FREE_BUDGET_LIMIT);
    },
  );

  it('un recibo sin ordinal admitido no actualiza la cuota ni cierra el intento', async () => {
    const account = localBudgetAccount({ ...user(uid), totalBudgetsCreated: 2 });
    const { state, repository, data, items } = saveDraftFixture(
      loseFirstCommitResponse,
      false,
      account,
      true,
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [a1] = await repository.fetchBudgets(uid);
    await repository.deleteBudgetDoc(uid, a1!.id);
    data.get(`${userPath}/ordinaryBudgetReceipts/${a1!.id}`)!.number = 3.5;
    const raw = items.get(key);
    await expect(state().resolveOrdinaryAttempt()).resolves.toBe('unknown');
    expect(items.get(key)).toBe(raw);
    expect(account.get()?.totalBudgetsCreated).toBe(2);
  });

  it.each(['sesión', 'editor', 'bytes externos', 'contador más reciente'] as const)(
    'el ordinal del recibo no pisa %s durante la reconciliación',
    async (scenario) => {
      const initial = { ...user(uid), totalBudgetsCreated: 2, lastCreatedBudgetId: 'anterior' };
      const account = localBudgetAccount(initial);
      const found = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let pause = false;
      const { state, data, items, repository } = saveDraftFixture(
        (sdk) => {
          const run = loseFirstCommitResponse(sdk);
          return async (db, write) => {
            const result = await run(db, write);
            if (pause) {
              found.resolve();
              await release.promise;
            }
            return result;
          };
        },
        false,
        account,
        true,
      );
      data.set(userPath, { ...initial });
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      const [a1] = await repository.fetchBudgets(uid);
      await repository.deleteBudgetDoc(uid, a1!.id);
      state().updateInfo({ clientName: 'A2' });
      const raw = items.get(key);
      pause = true;
      const outcome = state()
        .resolveOrdinaryAttempt()
        .catch((error: unknown) => error);
      await found.promise;
      if (scenario === 'sesión') {
        setSessionUid('bob');
        setSessionUid(uid);
      }
      if (scenario === 'editor') await state().startDraftFromLead(leadSource);
      const expectedRaw = scenario === 'bytes externos' ? `${raw} ` : raw;
      if (scenario === 'bytes externos') items.set(key, expectedRaw!);
      const latest =
        scenario === 'contador más reciente'
          ? { ...initial, totalBudgetsCreated: 4, lastCreatedBudgetId: 'nuevo' }
          : initial;
      account.setUserData(latest);
      release.resolve();
      if (scenario === 'contador más reciente') {
        expect(await outcome).toBe('deleted');
        expect(state().draft?.document.business.clientName).toBe('A2');
      } else {
        expect(await outcome).toBeInstanceOf(Error);
        expect(items.get(key)).toBe(expectedRaw);
      }
      expect(account.get()).toEqual(latest);
    },
  );

  it('OFF no sobrescribe el sobre ordinario ni lo abre por la vía antigua', async () => {
    const { state, items, openStore } = saveDraftFixture(
      loseFirstCommitResponse,
      false,
      undefined,
      true,
    );
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const durable = items.get(key);
    const suspended = openStore(false);
    expect(() => suspended().startDraft()).toThrow(/desactivada/);
    expect(() => suspended().startDraftFromDocument(sampleDocument('budget'))).toThrow(
      /desactivada/,
    );
    expect(items.get(key)).toBe(durable);
    expect(suspended().draft).toBeNull();
  });

  it.each(['plantilla', 'duplicado'] as const)(
    'pide autorización exacta sobre el borrador no hidratado para %s',
    async (source) => {
      const { state, items, openStore, repository } = saveDraftFixture(
        (sdk) => sdk.runTransaction,
        false,
        undefined,
        true,
      );
      const old = JSON.stringify(state().draft);
      items.set(key, old);
      const storedBudget = await repository.createBudget(uid, budgetRecord('source'));
      const target = openStore();
      await target().loadBudgets(uid);
      const replace = (
        proof?: NonNullable<ReturnType<ReturnType<typeof target>['inspectOrdinaryReplacement']>>,
      ) => {
        if (source === 'plantilla')
          target().startDraftFromTemplate(
            { id: 'template', createdAt: '', document: sampleDocument('template') },
            proof,
          );
        else target().startDraftFromBudget(storedBudget.record.id, proof);
      };
      expect(() => replace()).toThrow(/confirma/i);
      const first = target().inspectOrdinaryReplacement()!;
      expect(first.needsReplacement).toBe(true);
      items.set(key, `${old} `);
      expect(first.isCurrent()).toBe(false);
      expect(() => replace(first)).toThrow(/cambiado/i);
      expect(items.get(key)).toBe(`${old} `);
      replace(target().inspectOrdinaryReplacement()!);
      expect(target().draft?.document.kind).toBe('budget');
      expect(JSON.parse(items.get(key)!).attempt).toBeNull();
    },
  );

  it('no envía un borrador ordinario antiguo sin prueba de identidad', async () => {
    const { state, openStore, items, repository } = saveDraftFixture(
      (sdk) => sdk.runTransaction,
      false,
      undefined,
      true,
    );
    items.set(key, JSON.stringify(state().draft));
    const reopened = openStore();
    reopened().startDraft();
    expect(reopened().draft?.document.business.clientName).toBe('Cliente A');
    await expect(reopened().saveDraft()).rejects.toThrow(/borrador anterior/);
    expect(await repository.fetchBudgets(uid)).toEqual([]);
  });

  it('un borrador antiguo con campos demasiado largos se puede leer y corregir sin convertirlo en un alta nueva', async () => {
    const { state, items, openStore, repository } = saveDraftFixture(
      (sdk) => sdk.runTransaction,
      false,
      undefined,
      true,
    );
    const legacy = structuredClone(state().draft!);
    legacy.document.business.clientName = 's'.repeat(201);
    items.set(key, JSON.stringify(legacy));
    const reopened = openStore();
    reopened().startDraft();
    expect(reopened().draft?.document.business.clientName).toBe(
      legacy.document.business.clientName,
    );
    reopened().updateInfo({ clientName: 'Corregido' });
    expect(JSON.parse(items.get(key)!).document.business.clientName).toBe('Corregido');
    await expect(reopened().saveDraft()).rejects.toThrow(/borrador anterior/);
    expect(await repository.fetchBudgets(uid)).toEqual([]);
  });

  it('no despacha sin relectura durable exacta del intento ordinario', async () => {
    const { state, drafts, repository } = saveDraftFixture(
      (sdk) => sdk.runTransaction,
      false,
      undefined,
      true,
    );
    vi.spyOn(drafts, 'setItem').mockImplementation(() => {});
    await expect(state().saveDraft()).rejects.toThrow(/cotejar/);
    expect(state().draft).not.toBeNull();
    expect(await repository.fetchBudgets(uid)).toEqual([]);
  });

  it('no guarda la versión ordinaria anterior si falla la escritura de un cambio del editor', async () => {
    const { state, drafts, repository } = saveDraftFixture(
      (sdk) => sdk.runTransaction,
      false,
      undefined,
      true,
    );
    const writes = vi.spyOn(drafts, 'setItem').mockImplementation(() => {
      throw new Error('disco');
    });
    state().updateInfo({ clientName: 'Cliente A2' });
    expect(state().draft?.document.business.clientName).toBe('Cliente A2');
    await expect(state().saveDraft()).rejects.toThrow(/cotejar/);
    expect(await repository.fetchBudgets(uid)).toEqual([]);
    writes.mockRestore();
    await expect(state().saveDraft()).resolves.toMatch(/^ord1_/);
    expect(await repository.fetchBudgets(uid)).toMatchObject([
      { document: { business: { clientName: 'Cliente A2' } } },
    ]);
  });

  it('cerca el despacho ordinario después de esperar al SDK aunque el UID siga igual', async () => {
    const read = deferBudgetRead();
    const { state, data, fenceActor, repository } = saveDraftFixture(
      read.wrapTransaction,
      false,
      undefined,
      true,
    );
    const saving = expect(state().saveDraft()).rejects.toThrow();
    await Promise.race([read.entered, saving]);
    fenceActor();
    read.release();
    await saving;
    expect(state().draft).not.toBeNull();
    expect(await repository.fetchBudgets(uid)).toEqual([]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(0);
  });

  it('recupera antes de la cuota local cuando se perdió el ACK de la última plaza', async () => {
    const { state, openStore, data, repository, slots, confirm } = saveDraftFixture(
      loseFirstCommitResponse,
      true,
    );
    data.get(userPath)!.totalBudgetsCreated = FREE_BUDGET_LIMIT - 1;
    await state().startDraft();
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [original] = await repository.fetchBudgets(uid);
    expect(original?.number).toBe(FREE_BUDGET_LIMIT);
    expect(slots.size).toBe(1);
    expect(JSON.parse([...slots.values()][0]!)).toMatchObject({
      attemptId: original!.id,
      totalBudgetsCreatedBefore: FREE_BUDGET_LIMIT - 1,
    });

    const reopened = openStore();
    await reopened().startDraft();
    await expect(reopened().saveDraft()).resolves.toBe(original!.id);
    expect(confirm).toHaveBeenCalledOnce();
    expect(await repository.fetchBudgets(uid)).toEqual([original]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(FREE_BUDGET_LIMIT);
    expect(slots.size).toBe(0);
  });

  it('no despacha hasta que se confirma el CAS y deja en contraste un commit local ambiguo', async () => {
    const { state, openStore, repository, journalStorage, slots, confirm, canCreateBudget } =
      saveDraftFixture((sdk) => sdk.runTransaction, true);
    const submitted = vi.spyOn(repository, 'createBudget');
    const update = journalStorage.update;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    vi.spyOn(journalStorage, 'update').mockImplementationOnce(async (scope, change) => {
      await update(scope, change);
      entered.resolve();
      await release.promise;
      throw new Error('ACK local perdido');
    });
    await state().startDraft();
    const saving = expect(state().saveDraft()).rejects.toThrow(/comprobar o guardar el intento/);
    await Promise.race([entered.promise, saving]);
    expect(slots.size).toBe(1);
    expect(submitted).not.toHaveBeenCalled();
    expect(() => state().startDraftFromDocument(sampleDocument('budget'))).toThrow(/guardado/);
    release.resolve();
    await saving;
    const reopened = openStore();
    await reopened().startDraft();
    canCreateBudget.mockClear();
    await expect(reopened().saveDraft()).rejects.toThrow(/confirmar/);
    expect(confirm).toHaveBeenCalledOnce();
    expect(canCreateBudget).not.toHaveBeenCalled();
    expect(await repository.fetchBudgets(uid)).toEqual([]);
    expect(slots.size).toBe(1);
  });

  it.each(['reapertura idempotente', 'cambio A→B→A', 'cierre de sesión'] as const)(
    'respeta la vigencia del guardado durante el CAS ante %s',
    async (scenario) => {
      const { state, repository, journalStorage, slots, data } = saveDraftFixture(
        (sdk) => sdk.runTransaction,
        true,
      );
      const update = journalStorage.update;
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      vi.spyOn(journalStorage, 'update').mockImplementationOnce(async (scope, change) => {
        await update(scope, change);
        entered.resolve();
        await release.promise;
      });
      await state().startDraft();
      const draft = state().draft;
      const saving = state()
        .saveDraft()
        .catch((error: unknown) => error);
      await Promise.race([entered.promise, saving]);
      expect(slots.size).toBe(1);
      expect(await repository.fetchBudgets(uid)).toEqual([]);
      if (scenario === 'cierre de sesión') setSessionUid(null);
      else {
        if (scenario === 'cambio A→B→A') await state().startDraftFromLead(leadSource);
        await state().startDraft();
      }
      if (scenario === 'reapertura idempotente') expect(state().draft).toBe(draft);
      release.resolve();

      const result = await saving;
      const records = await repository.fetchBudgets(uid);
      if (scenario === 'reapertura idempotente') {
        expect.soft(records).toHaveLength(1);
        expect.soft(slots.size).toBe(0);
        expect.soft(data.get(userPath)?.totalBudgetsCreated).toBe(1);
        expect(result).toBe(records[0]?.id);
      } else {
        expect(result).toMatchObject({ reason: 'stale' });
        expect(records).toEqual([]);
        expect(data.get(userPath)?.totalBudgetsCreated).toBe(0);
        expect(slots.size).toBe(1);
      }
    },
  );

  it('acota el contraste de solo lectura y descarta su ACK tardío durante otro guardado', async () => {
    const { state, openStore, items, slots, confirm, canCreateBudget, repository, data } =
      saveDraftFixture(loseFirstCommitResponse, true);
    await state().startDraft();
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [original] = await repository.fetchBudgets(uid);
    const raw = items.get(key);
    const entries = [...slots.entries()];
    const first = Promise.withResolvers<BudgetCreationConfirmation>();
    const second = Promise.withResolvers<BudgetCreationConfirmation>();
    confirm.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const reopened = openStore();
    await reopened().startDraft();
    canCreateBudget.mockClear();

    vi.useFakeTimers();
    try {
      const saving = reopened()
        .saveDraft()
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(14_999);
      expect(confirm).toHaveBeenCalledOnce();
      expect(reopened().savingDraft).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(reopened().savingDraft).toBe(false);
      expect(await saving).toMatchObject({ message: expect.stringMatching(/confirmar/) });
      expect(items.get(key)).toBe(raw);
      expect([...slots.entries()]).toEqual(entries);

      const next = reopened()
        .saveDraft()
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(0);
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(confirm.mock.calls[1]?.[0]).toEqual(confirm.mock.calls[0]?.[0]);
      expect(() => confirm.mock.calls[0]![2]()).toThrow(/sesión o el borrador/);
      first.resolve({ kind: 'confirmed', record: original! });
      await vi.advanceTimersByTimeAsync(0);
      expect(reopened().savingDraft).toBe(true);
      expect(reopened().records).toEqual([]);
      expect(reopened().activeBudgetId).toBeNull();
      expect(items.get(key)).toBe(raw);
      expect([...slots.entries()]).toEqual(entries);

      second.resolve({ kind: 'indeterminate' });
      expect(await next).toMatchObject({ message: expect.stringMatching(/confirmar/) });
      expect(reopened().savingDraft).toBe(false);
      expect(canCreateBudget).not.toHaveBeenCalled();
      expect(await repository.fetchBudgets(uid)).toEqual([original]);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('acota la lectura del testigo y no prepara con una respuesta tardía', async () => {
    const { state, items, slots, repository, readServerCount } = saveDraftFixture(
      (sdk) => sdk.runTransaction,
      true,
    );
    await state().startDraft();
    const raw = items.get(key);
    const first = Promise.withResolvers<number>();
    const second = Promise.withResolvers<number>();
    readServerCount.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const submit = vi.spyOn(repository, 'createBudget');

    vi.useFakeTimers();
    try {
      const saving = state()
        .saveDraft()
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(14_999);
      expect(readServerCount).toHaveBeenCalledOnce();
      expect(state().savingDraft).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(state().savingDraft).toBe(false);
      expect(await saving).toBeInstanceOf(Error);
      expect(items.get(key)).toBe(raw);
      expect(slots.size).toBe(0);
      expect(submit).not.toHaveBeenCalled();

      const next = state().saveDraft();
      await vi.advanceTimersByTimeAsync(0);
      expect(readServerCount).toHaveBeenCalledTimes(2);
      first.resolve(99);
      await vi.advanceTimersByTimeAsync(0);
      expect(state().savingDraft).toBe(true);
      expect(() => readServerCount.mock.calls[0]![1]()).toThrow(/sesión o el borrador/);
      expect(slots.size).toBe(0);
      expect(submit).not.toHaveBeenCalled();

      second.resolve(0);
      expect(await next).toBe((await repository.fetchBudgets(uid))[0]?.id);
      expect(submit).toHaveBeenCalledOnce();
      expect(state().savingDraft).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['antes', 'después'] as const)(
    'no publica el snapshot obsoleto del contraste si otra alta se confirma %s',
    async (order) => {
      const initial = { ...user(uid), totalBudgetsCreated: FREE_BUDGET_LIMIT - 1 };
      const account = localBudgetAccount(initial);
      const ordinaryCommitted = Promise.withResolvers<void>();
      const publishOrdinary = Promise.withResolvers<void>();
      const {
        state,
        openStore,
        confirm,
        data,
        repository,
        setUserData,
        canCreateBudget,
        acknowledgeBudgetCreation,
      } = saveDraftFixture(
        (sdk) => {
          const transact = loseFirstCommitResponse(sdk);
          return async (db, write) => {
            const result = await transact(db, write);
            ordinaryCommitted.resolve();
            await publishOrdinary.promise;
            return result;
          };
        },
        true,
        account,
      );
      data.get(userPath)!.totalBudgetsCreated = FREE_BUDGET_LIMIT - 2;
      await state().startDraft();
      await expect(state().saveDraft()).rejects.toThrow(lostResponse);
      const [original] = await repository.fetchBudgets(uid);
      const stale = {
        kind: 'confirmed' as const,
        record: original!,
        userData: {
          ...initial,
          email: 'antiguo@example.test',
          accountData: { isAdmin: false, plan: 'premium' as const },
        },
      };
      const released = Promise.withResolvers<BudgetCreationConfirmation>();
      const entered = Promise.withResolvers<void>();
      confirm.mockImplementationOnce(() => {
        entered.resolve();
        return released.promise;
      });
      const reopened = openStore();
      await reopened().startDraft();
      canCreateBudget.mockClear();
      const recovering = reopened().saveDraft();
      await Promise.race([entered.promise, recovering]);
      expect(canCreateBudget).not.toHaveBeenCalled();

      const ordinary = openStore();
      await ordinary().startDraftFromLead(leadSource);
      const ordinarySaving = ordinary().saveDraft();
      await Promise.race([ordinaryCommitted.promise, ordinarySaving]);
      expect(data.get(userPath)?.totalBudgetsCreated).toBe(FREE_BUDGET_LIMIT);
      const finishOrdinary = () => {
        publishOrdinary.resolve();
        return ordinarySaving;
      };
      if (order === 'antes') await finishOrdinary();
      const latest = account.get();
      released.resolve(stale);
      await expect(recovering).resolves.toBe(original!.id);
      expect.soft(account.get()).toEqual(latest);
      expect.soft(acknowledgeBudgetCreation).toHaveBeenCalledTimes(order === 'antes' ? 1 : 0);
      if (order === 'después') await finishOrdinary();
      expect(acknowledgeBudgetCreation).toHaveBeenCalledOnce();
      expect(setUserData).not.toHaveBeenCalled();
      expect(account.get()).toMatchObject({
        totalBudgetsCreated: FREE_BUDGET_LIMIT,
        email: initial.email,
        accountData: initial.accountData,
      });
      expect(account.canCreateBudget()).toBe(false);
      expect(await repository.fetchBudgets(uid)).toHaveLength(2);
    },
  );

  it('el contraste de la última plaza eleva solo el mínimo del contador local', async () => {
    const initial = { ...user(uid), totalBudgetsCreated: FREE_BUDGET_LIMIT - 1 };
    const account = localBudgetAccount(initial);
    const { state, openStore, data, repository, setUserData, canCreateBudget } = saveDraftFixture(
      loseFirstCommitResponse,
      true,
      account,
    );
    data.set(userPath, {
      ...initial,
      email: 'solo-servidor@example.test',
      accountData: { isAdmin: true, plan: 'free' },
    });
    await state().startDraft();
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const [original] = await repository.fetchBudgets(uid);
    expect(account.canCreateBudget()).toBe(true);
    const reopened = openStore();
    await reopened().startDraft();
    canCreateBudget.mockClear();
    await expect(reopened().saveDraft()).resolves.toBe(original!.id);
    expect.soft(setUserData).not.toHaveBeenCalled();
    expect.soft(account.get()).toEqual({ ...initial, totalBudgetsCreated: FREE_BUDGET_LIMIT });
    expect(account.canCreateBudget()).toBe(false);
    expect(canCreateBudget).not.toHaveBeenCalled();
    expect(await repository.fetchBudgets(uid)).toEqual([original]);
  });

  it.each(['contraste #3 primero', 'ACK #2 primero'] as const)(
    'mantiene el mayor ordinal y el perfil vigente al recibir %s',
    async (order) => {
      const initial = { ...user(uid), totalBudgetsCreated: 1 };
      const account = localBudgetAccount(initial);
      const committed = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const { state, openStore, data, repository, setUserData } = saveDraftFixture(
        (sdk) => {
          let sequence = 0;
          return async (db, write) => {
            const result = await sdk.runTransaction(db, write);
            if (++sequence === 1) {
              committed.resolve();
              await release.promise;
              return result;
            }
            throw new Error(lostResponse);
          };
        },
        true,
        account,
      );
      data.set(userPath, {
        ...initial,
        email: 'antiguo@example.test',
        accountData: { plan: 'premium', isAdmin: false },
      });
      await state().startDraft();
      const savingSecond = state().saveDraft();
      await Promise.race([committed.promise, savingSecond]);

      const third = openStore();
      await third().startDraftFromLead(leadSource);
      await expect(third().saveDraft()).rejects.toThrow(lostResponse);
      const records = await repository.fetchBudgets(uid);
      const second = records.find(({ number }) => number === 2)!;
      const last = records.find(({ number }) => number === 3)!;
      const latest: UserData = {
        ...initial,
        email: 'vigente@example.test',
        accountData: { isAdmin: true, plan: 'free', premiumExpiresAt: null },
      };
      account.setUserData(latest);
      const reopened = openStore();
      await reopened().startDraftFromLead(leadSource);
      if (order === 'ACK #2 primero') {
        release.resolve();
        await expect(savingSecond).resolves.toBe(second.id);
        expect.soft(account.get()).toEqual({
          ...latest,
          totalBudgetsCreated: 2,
          lastCreatedBudgetId: second.id,
        });
      }
      await expect(reopened().saveDraft()).resolves.toBe(last.id);
      const afterContrast = account.get();
      expect(afterContrast?.totalBudgetsCreated).toBe(3);
      if (order === 'contraste #3 primero') {
        release.resolve();
        await expect(savingSecond).resolves.toBe(second.id);
        expect.soft(account.get()).toEqual(afterContrast);
      }
      expect.soft(account.get()).toMatchObject({
        totalBudgetsCreated: 3,
        email: latest.email,
        accountData: latest.accountData,
      });
      expect.soft(account.canCreateBudget()).toBe(false);
      expect(setUserData).not.toHaveBeenCalled();
      expect(await repository.fetchBudgets(uid)).toEqual(records);
    },
  );

  it.each(['vigente', 'A→B→A', 'sin hidratar'] as const)(
    'aplica el ACK ordinario solo a una cuenta %s, sin imponer un mínimo a un reset',
    async (scenario) => {
      const initial = { ...user(uid), totalBudgetsCreated: 1 };
      const account = localBudgetAccount(initial);
      const committed = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const { state, data, repository, setUserData } = saveDraftFixture(
        (sdk) => async (db, write) => {
          const result = await sdk.runTransaction(db, write);
          committed.resolve();
          await release.promise;
          return result;
        },
        true,
        account,
      );
      data.set(userPath, { ...initial, email: 'antiguo@example.test' });
      if (scenario === 'sin hidratar') {
        account.setUserData(null);
        await state().startDraft();
        await expect(state().saveDraft()).rejects.toThrow(/límite/);
        expect(await repository.fetchBudgets(uid)).toEqual([]);
        account.setUserData(initial);
      }
      await state().startDraft();
      const saving = state().saveDraft();
      await Promise.race([committed.promise, saving]);
      const [record] = await repository.fetchBudgets(uid);
      if (scenario === 'A→B→A') {
        setSessionUid('bob');
        setSessionUid(uid);
      }
      if (scenario === 'sin hidratar') account.setUserData(null);
      release.resolve();
      await expect(saving).resolves.toBe(scenario === 'A→B→A' ? '' : record!.id);
      const expected =
        scenario === 'vigente'
          ? { ...initial, totalBudgetsCreated: 2, lastCreatedBudgetId: record!.id }
          : scenario === 'A→B→A'
            ? initial
            : null;
      expect.soft(account.get()).toEqual(expected);
      expect(setUserData).not.toHaveBeenCalled();
      // The explicit account path can still publish a lower count and different profile fields.
      const reset = { ...user(uid), email: 'reset@example.test' };
      account.setUserData(reset);
      expect(account.get()).toEqual(reset);
      expect(account.canCreateBudget()).toBe(true);
    },
  );

  it('no usa un editor de A para preparar un alta en otra revisión del mismo UID', async () => {
    const { state, repository, slots, items } = saveDraftFixture((sdk) => sdk.runTransaction, true);
    await state().startDraft();
    const before = items.get(key);
    setSessionUid('bob');
    setSessionUid(uid);
    state().updateInfo({ clientName: 'Edición obsoleta' });
    await expect(state().saveDraft()).rejects.toThrow(/sesión/);
    state().discardDraft();
    expect(items.get(key)).toBe(before);
    expect(await repository.fetchBudgets(uid)).toEqual([]);
    expect(slots.size).toBe(0);
  });

  it('un ACK tardío de A no activa A ni cambia el estado limpio de la solicitud B', async () => {
    const { state, items, journalStorage, slots } = saveDraftFixture(loseFirstCommitResponse, true);
    await state().startDraft();
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    const update = journalStorage.update;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    vi.spyOn(journalStorage, 'update').mockImplementationOnce(async (scope, change) => {
      entered.resolve();
      await release.promise;
      return update(scope, change);
    });
    const confirming = expect(state().saveDraft()).rejects.toThrow(/cotejar/);
    await Promise.race([entered.promise, confirming]);
    await state().startDraftFromLead(leadSource);
    const copyB = items.get(lead);
    expect(state().draftDirty).toBe(false);
    const copyA = JSON.parse(items.get(key)!) as BudgetRecord;
    copyA.document.business.clientName = 'Edición posterior de A';
    items.set(key, JSON.stringify(copyA));
    release.resolve();
    await confirming;
    expect(state().draftKey).toBe('budget:lead:l1');
    expect(state().draftDirty).toBe(false);
    expect(state().activeBudgetId).toBeNull();
    expect(items.get(lead)).toBe(copyB);
    expect(items.get(key)).toBe(JSON.stringify(copyA));
    expect(slots.size).toBe(1);
  });

  it('reconcilia solo el snapshot enviado y conserva la edición posterior al volver al UID', async () => {
    const { state, openStore, items, data, repository, slots, confirm } = saveDraftFixture(
      loseFirstCommitResponse,
      true,
    );
    await state().startDraft();
    await expect(state().saveDraft()).rejects.toThrow(lostResponse);
    state().updateInfo({ clientName: 'Cliente A2' });
    const edit = items.get(key);
    const slot = [...slots.values()][0];
    const [original] = await repository.fetchBudgets(uid);

    setSessionUid('bob');
    const reopened = openStore();
    await reopened().startDraft(true);
    expect(reopened().draft).toBeNull();
    setSessionUid(uid);
    await reopened().startDraft();
    await expect(reopened().saveDraft()).rejects.toThrow(/cambios del borrador/);
    expect(confirm.mock.calls[0]?.[1]).toMatchObject({
      id: original!.id,
      document: { business: { clientName: 'Cliente A' } },
    });
    expect(reopened().draft?.document.business.clientName).toBe('Cliente A2');
    expect(reopened().draftDirty).toBe(true);
    expect(reopened().activeBudgetId).toBeNull();
    expect(items.get(key)).toBe(edit);
    expect([...slots.values()]).toEqual([slot]);
    expect(await repository.fetchBudgets(uid)).toEqual([original]);
    expect(data.get(userPath)?.totalBudgetsCreated).toBe(1);
  });

  it.each(['corrupta', 'ambigua', 'de otra revisión'] as const)(
    'no abre ni despacha con una lectura del journal %s',
    async (kind) => {
      const { state, journalStorage, slots, repository, items } = saveDraftFixture(
        (sdk) => sdk.runTransaction,
        true,
      );
      const before = items.get(key);
      const slot = budgetCreationJournalKey({ uid, draftKey: 'budget' });
      if (kind === 'corrupta') slots.set(slot, '{}');
      if (kind === 'ambigua') vi.spyOn(journalStorage, 'read').mockRejectedValue(new Error('I/O'));
      const wait = Promise.withResolvers<null>();
      if (kind === 'de otra revisión')
        vi.spyOn(journalStorage, 'read').mockReturnValue(wait.promise);
      const submit = vi.spyOn(repository, 'createBudget');
      const opening = Promise.resolve(state().startDraft());
      if (kind === 'de otra revisión') {
        setSessionUid('bob');
        setSessionUid(uid);
        wait.resolve(null);
        await opening;
      } else {
        await expect(opening).rejects.toThrow(/intento/);
      }
      expect(state().draft).toBeNull();
      expect(items.get(key)).toBe(before);
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it('no abre ni sustituye una copia editable que no corresponde al slot del journal', async () => {
    const { state, items, repository, slots } = saveDraftFixture((sdk) => sdk.runTransaction, true);
    const raw = JSON.stringify({ ...JSON.parse(items.get(key)!), sourceLeadId: 'l1' });
    items.set(key, raw);

    await expect(state().startDraft()).rejects.toMatchObject({ reason: 'corrupt' });
    expect(state().draft).toBeNull();
    expect(items.get(key)).toBe(raw);
    expect(slots.size).toBe(0);
    expect(await repository.fetchBudgets(uid)).toEqual([]);
  });
});
