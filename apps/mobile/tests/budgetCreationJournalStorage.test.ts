import { createEmptyDocument } from '@bg/domain/construction-document';
import {
  budgetCreationJournalKey,
  createBudgetCreationJournal,
} from '@bg/app-core/stores/budgetCreationJournal';
import {
  mmkvBudgetCreationDraftStorage,
  mmkvBudgetCreationJournalStorage,
} from '../src/platform/budgetCreationJournalStorage';
import { deleteUserStorage, existingUserStorage, userStorage } from '../src/platform/userStorage';

const mockFiles: { name: string }[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { document: '/test' },
  Directory: class {
    list() {
      return mockFiles;
    }
  },
}));

const a = { uid: 'budget-journal-a', draftKey: 'budget' };
const b = { uid: 'budget-journal-b', draftKey: 'budget' };
const input = {
  attemptId: 'original',
  totalBudgetsCreatedBefore: 3,
  snapshot: JSON.stringify({
    id: '',
    revision: 0,
    number: 0,
    createdAt: '',
    updatedAt: '',
    document: createEmptyDocument('budget'),
  }),
};
const journal = () => createBudgetCreationJournal(mmkvBudgetCreationJournalStorage);

afterEach(async () => {
  mockFiles.length = 0;
  await deleteUserStorage(a.uid);
  await deleteUserStorage(b.uid);
  jest.restoreAllMocks();
});

it('reabre el journal en el MMKV de su UID y D3 elimina solo el del UID saliente', async () => {
  expect(existingUserStorage(a.uid)).toBeNull();
  await expect(journal().read(a)).resolves.toBeNull();
  expect(existingUserStorage(a.uid)).toBeNull();
  await journal().prepareAndDispatch(
    a,
    input,
    () => true,
    async () => undefined,
  );
  await journal().prepareAndDispatch(
    b,
    { ...input, attemptId: 'presupuesto-b' },
    () => true,
    async () => undefined,
  );
  expect(userStorage(a.uid).getAllKeys()).toEqual([budgetCreationJournalKey(a)]);
  expect(userStorage(b.uid).getAllKeys()).toEqual([budgetCreationJournalKey(b)]);
  expect((await journal().read(a))?.snapshot).toBe(input.snapshot);
  expect(await deleteUserStorage(a.uid)).toBe(true);
  expect(await journal().read(a)).toBeNull();
  expect(existingUserStorage(a.uid)).toBeNull();
  expect((await journal().read(b))?.attemptId).toBe('presupuesto-b');
});

it('no trata como vacío un slot con un valor de otro tipo en MMKV', async () => {
  userStorage(a.uid).set(budgetCreationJournalKey(a), false);
  await expect(journal().read(a)).rejects.toMatchObject({ reason: 'corrupt' });
});

it('bloquea lectura y despacho cuando el borrado D3 del UID está pendiente', async () => {
  mockFiles.push({ name: `user.${a.uid}.crc` });
  expect(await deleteUserStorage(a.uid)).toBe(false);
  const dispatch = jest.fn();
  await expect(journal().read(a)).rejects.toMatchObject({ reason: 'storage' });
  await expect(journal().prepareAndDispatch(a, input, () => true, dispatch)).rejects.toMatchObject({
    reason: 'storage',
  });
  expect(dispatch).not.toHaveBeenCalled();
  expect(await journal().read(b)).toBeNull();
});

it('no despacha si MMKV no confirma que se escribió el valor exacto', async () => {
  jest.spyOn(userStorage(a.uid), 'set').mockImplementation(() => undefined);
  const dispatch = jest.fn();
  await expect(journal().prepareAndDispatch(a, input, () => true, dispatch)).rejects.toMatchObject({
    reason: 'storage',
  });
  expect(dispatch).not.toHaveBeenCalled();
});

it('rechaza una preparación reentrante del mismo slot antes de que pueda despachar', async () => {
  const dispatch = jest.fn(async () => undefined);
  let checks = 0;
  let nested: Promise<void> | undefined;
  const outer = journal().prepareAndDispatch(
    a,
    input,
    () => {
      if (++checks === 2)
        nested = journal().prepareAndDispatch(
          a,
          { ...input, attemptId: 'nested' },
          () => true,
          dispatch,
        );
      return true;
    },
    dispatch,
  );

  expect(nested).toBeDefined();
  await expect(nested).rejects.toMatchObject({ reason: 'occupied' });
  await outer;
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect((await journal().read(a))?.attemptId).toBe('original');
});

it('no permite reemplazar el slot desde el callback de cleanup', async () => {
  const attempt = await journal().prepareAndDispatch(
    a,
    input,
    () => true,
    async (saved) => saved,
  );
  let nested: Promise<void> | undefined;
  const cleared = journal().clearConfirmed(attempt, () => true, {
    getItem() {
      nested = mmkvBudgetCreationJournalStorage.update(a, () =>
        JSON.stringify({ ...attempt, attemptId: 'nested' }),
      );
      return null;
    },
    removeItem: jest.fn(),
  });

  expect(nested).toBeDefined();
  await expect(nested).rejects.toMatchObject({ reason: 'occupied' });
  await expect(cleared).resolves.toBe(true);
  expect(await journal().read(a)).toBeNull();
});

it('una actualización reentrante de otro UID u otro borrador conserva ambos slots', async () => {
  const lead = { ...a, draftKey: 'budget:lead:L' };
  const nested: Promise<void>[] = [];
  await mmkvBudgetCreationJournalStorage.update(a, () => {
    nested.push(mmkvBudgetCreationJournalStorage.update(b, () => 'otro UID'));
    nested.push(mmkvBudgetCreationJournalStorage.update(lead, () => 'otra solicitud'));
    return 'normal';
  });
  await Promise.all(nested);
  await expect(mmkvBudgetCreationJournalStorage.read(a)).resolves.toBe('normal');
  await expect(mmkvBudgetCreationJournalStorage.read(b)).resolves.toBe('otro UID');
  await expect(mmkvBudgetCreationJournalStorage.read(lead)).resolves.toBe('otra solicitud');
});

it('no cambia el UID capturado al abrir el MMKV tras ejecutar el callback', async () => {
  const mutableScope = { ...a };
  await mmkvBudgetCreationJournalStorage.update(mutableScope, () => {
    mutableScope.uid = b.uid;
    return 'solo A';
  });
  await expect(mmkvBudgetCreationJournalStorage.read(a)).resolves.toBe('solo A');
  expect(existingUserStorage(b.uid)).toBeNull();
});

it('retira solo la copia exacta del MMKV propietario, no la misma clave en otro UID', async () => {
  const normalKey = `cimbra-draft:${a.uid}:budget`;
  const leadKey = `cimbra-draft:${a.uid}:budget:lead:L`;
  userStorage(a.uid).set(normalKey, input.snapshot);
  userStorage(a.uid).set(leadKey, 'Borrador de solicitud en A');
  userStorage(b.uid).set(normalKey, 'Otra cuenta');
  const attempt = await journal().prepareAndDispatch(
    a,
    input,
    () => true,
    async (saved) => saved,
  );
  await expect(
    journal().clearConfirmed(attempt, () => true, mmkvBudgetCreationDraftStorage),
  ).resolves.toBe(true);
  expect(userStorage(a.uid).getString(normalKey)).toBeUndefined();
  expect(userStorage(a.uid).getString(leadKey)).toBe('Borrador de solicitud en A');
  expect(userStorage(b.uid).getString(normalKey)).toBe('Otra cuenta');
});

it('no permite que el adaptador de cleanup acceda a otro tipo de borrador', () => {
  const key = `cimbra-draft:${a.uid}:template`;
  userStorage(a.uid).set(key, 'Plantilla');
  expect(() => mmkvBudgetCreationDraftStorage.removeItem({ ...a, draftKey: 'template' })).toThrow();
  expect(userStorage(a.uid).getString(key)).toBe('Plantilla');
});

it('conserva un snapshot BC3 multibyte de más de 7 MB sin usar otro almacenamiento', async () => {
  const record = JSON.parse(input.snapshot);
  record.document.extensions.push({ type: 'X', raw: 'á'.repeat(3_550_000) });
  const snapshot = JSON.stringify(record);
  await journal().prepareAndDispatch(
    a,
    { ...input, snapshot },
    () => true,
    async (_saved, pending) => {
      expect(pending.document.extensions[0]?.raw.length).toBe(3_550_000);
    },
  );
  expect((await journal().read(a))?.snapshot).toBe(snapshot);
});
