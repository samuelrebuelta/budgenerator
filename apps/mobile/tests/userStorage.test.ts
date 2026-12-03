import { AppState, type AppStateStatus } from 'react-native';
import { NitroModules } from 'react-native-nitro-modules';
import * as MMKV from 'react-native-mmkv';
import { mmkvDraftStorage } from '../src/platform/draftStorage';
import { deleteUserStorage, existingUserStorage, userStorage } from '../src/platform/userStorage';

// Run the dependency's real JS, not its Jest-only in-memory implementation.
jest.mock('react-native-mmkv/src/isTest', () => ({ isTest: () => false }));
jest.mock('react-native-mmkv/lib/isTest', () => ({ isTest: () => false }));
jest.mock('expo-file-system', () => ({
  Paths: { document: '/test' },
  Directory: class {
    readonly name: string;

    constructor(_base: unknown, name: string) {
      this.name = name;
    }

    list() {
      const entries = [...mockDisk].flatMap(([name, file]) =>
        file.complete ? [name, `${name}.crc`] : [file.dataOnly ? name : `${name}.crc`],
      );
      const names =
        this.name === 'specialCharacter'
          ? entries
              .filter((name) => name.startsWith('specialCharacter/'))
              .map((name) => name.slice('specialCharacter/'.length))
          : entries.map((name) => name.split('/')[0]);
      return [...new Set(names)].map((name) => ({ name }));
    }
  },
}));

type Callback = (state: AppStateStatus) => void;
const listeners = new Map<string, Set<Callback>>();
const mockDisk = new Map<
  string,
  { values: Map<string, string>; complete: boolean; dataOnly?: boolean }
>();
const calls: string[] = [];

function nativeStorage(id: string) {
  const file = mockDisk.get(id) ?? { values: new Map<string, string>(), complete: true };
  mockDisk.set(id, file);
  let disposed = false;
  function access(operation: string) {
    if (disposed || mockDisk.get(id) !== file)
      throw new Error(`Uso nativo inválido: ${id}/${operation}`);
    calls.push(`${id}:${operation}`);
    return file.values;
  }
  return {
    getString: (key: string) => access('get').get(key),
    getAllKeys: () => [...access('keys').keys()],
    remove: (key: string) => access('remove').delete(key),
    set: (key: string, value: string) => access('set').set(key, value),
    clearAll: () => access('clear').clear(),
    checkContentChanged: () => void access('check'),
    trim: () => void access('trim'),
    dispose() {
      access('dispose');
      disposed = true;
    },
  };
}

const create = jest.fn(nativeStorage);
const removeFromDisk = jest.fn((id: string) => {
  calls.push(`${id}:delete`);
  mockDisk.delete(id);
  return true;
});

beforeEach(() => {
  mockDisk.clear();
  listeners.clear();
  calls.length = 0;
  create.mockClear();
  removeFromDisk.mockClear();
  jest.mocked(NitroModules.createHybridObject).mockImplementation((name) => {
    const hybrid = { name, equals: () => false, dispose: () => undefined };
    return name === 'MMKVPlatformContext'
      ? { ...hybrid, getBaseDirectory: () => '/test/mmkv', getAppGroupDirectory: () => undefined }
      : {
          ...hybrid,
          initializeMMKV: () => undefined,
          createMMKV: ({ id }: { id: string }) => create(id),
          existsMMKV: (id: string) => mockDisk.get(id)?.complete ?? false,
          deleteMMKV: removeFromDisk,
        };
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, callback) => {
    const callbacks = listeners.get(event) ?? new Set<Callback>();
    listeners.set(event, callbacks);
    callbacks.add(callback);
    return {
      remove() {
        calls.push(`unsubscribe:${event}`);
        callbacks.delete(callback);
        // A callback already captured by the emitter can still be dispatched.
        callback('active');
      },
    };
  });
});

afterEach(() => jest.restoreAllMocks());

function capturedCallbacks() {
  return [...listeners.values()].flatMap((set) => [...set]);
}

it.each(['débil', 'fuerte'])(
  'retira ambos callbacks por instancia, incluso si ya estaban capturados (%s)',
  async (mode) => {
    const weakRef = global.WeakRef;
    const finalization = global.FinalizationRegistry;
    if (mode === 'fuerte') {
      Object.assign(global, { WeakRef: undefined, FinalizationRegistry: undefined });
    }
    const id = `lifecycle-${mode}`;
    try {
      const storage = userStorage(id);
      storage.set('sealed', 'a');
      const captured = capturedCallbacks();
      expect(captured).toHaveLength(2);
      for (const callback of captured) callback('active');
      expect(calls).toEqual([`user.${id}:set`, `user.${id}:trim`, `user.${id}:check`]);
      calls.length = 0;

      expect(await deleteUserStorage(id)).toBe(true);
      expect(() => captured.forEach((callback) => callback('active'))).not.toThrow();
      expect(capturedCallbacks()).toEqual([]);
      expect(calls).toEqual([
        'unsubscribe:memoryWarning',
        'unsubscribe:change',
        `user.${id}:clear`,
        `user.${id}:dispose`,
        `user.${id}:delete`,
      ]);
      expect(mockDisk.has(`user.${id}`)).toBe(false);
    } finally {
      Object.assign(global, { WeakRef: weakRef, FinalizationRegistry: finalization });
    }
  },
);

it('permite cancelar dos veces la misma instancia sin tocar sus datos ni los callbacks de otra', () => {
  const storage = MMKV.createMMKV({ id: 'release' });
  storage.set('key', 'value');
  const captured = capturedCallbacks();
  MMKV.createMMKV({ id: 'not-released' });
  calls.length = 0;

  MMKV.removeMMKVAppStateListeners(storage);
  MMKV.removeMMKVAppStateListeners(storage);
  captured.forEach((callback) => callback('active'));
  capturedCallbacks().forEach((callback) => callback('active'));

  expect(calls).toEqual([
    'unsubscribe:memoryWarning',
    'unsubscribe:change',
    'not-released:trim',
    'not-released:check',
  ]);
  expect(storage.getString('key')).toBe('value');
});

it('invalida la fachada anterior en A → B, incluso al volver a abrir A', async () => {
  const a = userStorage('a');
  const savedSet = a.set;
  a.set('key', 'secret');
  const callbacksA = capturedCallbacks();
  expect(await deleteUserStorage('a')).toBe(true);

  const b = userStorage('b');
  b.set('key', 'b');
  expect(existingUserStorage('a')).toBeNull();
  const nextA = userStorage('a');
  nextA.set('key', 'new');
  expect(nextA).not.toBe(a);
  expect(a.getString('key')).toBeUndefined();
  expect(a.getAllKeys()).toEqual([]);
  expect(a.remove('key')).toBe(false);
  savedSet('key', 'late');
  callbacksA.forEach((callback) => callback('active'));
  expect(nextA.getString('key')).toBe('new');
  expect(b.getString('key')).toBe('b');
});

it('intenta borrar residuos en disco sin abrir otro hybrid y permite reintentar un fallo', async () => {
  mockDisk.set('user.residue', { values: new Map([['key', 'secret']]), complete: false });
  removeFromDisk.mockReturnValueOnce(false);
  expect(await deleteUserStorage('residue')).toBe(false);
  expect(mockDisk.has('user.residue')).toBe(true);
  expect(await deleteUserStorage('residue')).toBe(true);
  expect(mockDisk.has('user.residue')).toBe(false);
  expect(removeFromDisk).toHaveBeenCalledTimes(2);
  expect(create).not.toHaveBeenCalled();
});

it('no da por completado un borrado si queda el CRC, y acepta un borrado de disco ya completado', async () => {
  mockDisk.set('user.partial', { values: new Map(), complete: false });
  // removeStorage can report true after attempting to unlink, even if a file remains.
  removeFromDisk.mockReturnValueOnce(true);
  expect(await deleteUserStorage('partial')).toBe(false);
  expect(await deleteUserStorage('partial')).toBe(true);
  // removeStorage reports false when both files are already gone.
  removeFromDisk.mockReturnValueOnce(false);
  expect(await deleteUserStorage('partial')).toBe(true);
  expect(create).not.toHaveBeenCalled();
});

it('impide reabrir el UID durante un borrado fallido y reintenta solo en disco', async () => {
  const storage = userStorage('retry');
  storage.set('key', 'secret');
  removeFromDisk.mockReturnValueOnce(false);
  expect(await deleteUserStorage('retry')).toBe(false);
  expect(storage.getString('key')).toBeUndefined();
  expect(existingUserStorage('retry')).toBeNull();
  expect(() => userStorage('retry')).toThrow();
  expect(await deleteUserStorage('retry')).toBe(true);
  expect(create).toHaveBeenCalledTimes(1);
});

it.each(['datos', 'CRC'])(
  'comprueba residuos MMKV codificados con el ID original (solo %s)',
  async (residue) => {
    const file = 'specialCharacter/594410916b7a7c155e4e2d17a68e6cf5'; // MD5 of user.a?b.
    mockDisk.set(file, { values: new Map(), complete: false, dataOnly: residue === 'datos' });
    removeFromDisk.mockReturnValueOnce(true);
    expect(await deleteUserStorage('a?b')).toBe(false);
    expect(existingUserStorage('a?b')).toBeNull();
    removeFromDisk.mockImplementationOnce(() => mockDisk.delete(file));
    expect(await deleteUserStorage('a?b')).toBe(true);
    expect(removeFromDisk.mock.calls).toEqual([['user.a?b'], ['user.a?b']]);
    expect(create).not.toHaveBeenCalled();
  },
);

it('no vuelve a abrir el almacén al leer o descartar tarde un borrador de una cuenta borrada', async () => {
  const uid = 'drafts';
  const key = 'cimbra-draft:drafts:budget';
  mmkvDraftStorage.setItem(key, 'my draft', uid);
  expect(mmkvDraftStorage.getItem(key, uid)).toBe('my draft');
  expect(await deleteUserStorage(uid)).toBe(true);
  create.mockClear();

  expect(mmkvDraftStorage.getItem(key, uid)).toBeNull();
  expect(mmkvDraftStorage.keys('cimbra-draft:drafts:', uid)).toEqual([]);
  mmkvDraftStorage.removeItem(key, uid);
  expect(create).not.toHaveBeenCalled();
  expect(mockDisk.has('user.drafts')).toBe(false);
});

it('abre el MMKV del UID explícito con dos puntos sin tocar el del usuario prefijo', async () => {
  const uid = 'owner:a';
  const key = 'cimbra-draft:owner:a:budget:lead:L';
  userStorage('owner').set(key, 'copia histórica sin migrar');
  mmkvDraftStorage.setItem(key, 'borrador del usuario', uid);
  expect(userStorage(uid).getString(key)).toBe('borrador del usuario');
  expect(userStorage('owner').getString(key)).toBe('copia histórica sin migrar');
  expect(() => mmkvDraftStorage.getItem(key, 'owner')).toThrow(/cuenta/);
  expect(await deleteUserStorage(uid)).toBe(true);
  expect(mmkvDraftStorage.getItem(key, uid)).toBeNull();
  expect(userStorage('owner').getString(key)).toBe('copia histórica sin migrar');
});
