import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { Directory, Paths } from 'expo-file-system';
import {
  createMMKV,
  deleteMMKV,
  existsMMKV,
  removeMMKVAppStateListeners,
  type MMKV,
} from 'react-native-mmkv';

export type UserStorage = Pick<MMKV, 'getString' | 'getAllKeys' | 'set' | 'remove'>;

function openStorage(id: string) {
  const native = createMMKV({ id });
  let active: MMKV | null = native;
  const facade: UserStorage = {
    getString: (key) => active?.getString(key),
    getAllKeys: () => active?.getAllKeys() ?? [],
    set: (key, value) => active?.set(key, value),
    remove: (key) => active?.remove(key) ?? false,
  };
  return {
    native,
    facade,
    invalidate() {
      const wasOpen = active !== null;
      active = null;
      return wasOpen;
    },
  };
}

/**
 * Per-account MMKV storage (store snapshots, last tab…; BG-014 §3.7). One instance per UID so
 * that closing a session can drop everything that account left on the device (D3).
 */
const instances = new Map<string, ReturnType<typeof openStorage>>();
const pendingWipes = new Set<string>();

export function userStorageId(uid: string): string {
  if (!uid || uid.includes('/'))
    throw new Error('El usuario del almacenamiento local no es válido.');
  return `user.${uid}`;
}

export function userStorage(uid: string): UserStorage {
  const id = userStorageId(uid);
  if (pendingWipes.has(id))
    throw new Error('El almacenamiento de la cuenta está pendiente de borrar.');
  let storage = instances.get(id);
  if (!storage) {
    storage = openStorage(id);
    instances.set(id, storage);
  }
  return storage.facade;
}

/**
 * The UID's storage only if it is open or exists on disk. Reads and deletes use it so that a late
 * cleanup after `resetSession` does not create the files of an account that was just wiped (D3).
 * Critical journals can make a pending wipe distinguishable from an absent store.
 */
export function existingUserStorage(
  uid: string,
  options?: { rejectPendingWipe: boolean },
): UserStorage | null {
  const id = userStorageId(uid);
  if (pendingWipes.has(id)) {
    if (options?.rejectPendingWipe)
      throw new Error('El almacenamiento de la cuenta está pendiente de borrar.');
    return null;
  }
  return instances.get(id)?.facade ?? (existsMMKV(id) ? userStorage(uid) : null);
}

/**
 * Retires the current opening before native removal can free its MMKV pointer (D3).
 * A retry never opens a hybrid just to wipe files on disk.
 */
export async function deleteUserStorage(uid: string): Promise<boolean> {
  const id = userStorageId(uid);
  pendingWipes.add(id);
  const storage = instances.get(id);
  if (storage) {
    const wasOpen = storage.invalidate();
    removeMMKVAppStateListeners(storage.native);
    if (wasOpen) {
      try {
        storage.native.clearAll();
      } catch {
        // Clearing the open instance is best effort; physical deletion is still required.
      }
    }
    storage.native.dispose();
    instances.delete(id);
  }
  deleteMMKV(id);
  // removeStorage returns false for an absent store and may report true with one file left.
  const root = new Directory(Paths.document, 'mmkv');
  const entries = root.list();
  if (entries.some(({ name }) => name === id || name === `${id}.crc`)) return false;
  // Match MMKV Core's encodeFilePath for the default root; never change the original ID.
  if (/[\\:*?"<>|]/.test(id) && entries.some(({ name }) => name === 'specialCharacter')) {
    const encoded = await digestStringAsync(CryptoDigestAlgorithm.MD5, id);
    if (
      new Directory(root, 'specialCharacter')
        .list()
        .some(({ name }) => name === encoded || name === `${encoded}.crc`)
    )
      return false;
  }
  pendingWipes.delete(id);
  return true;
}
