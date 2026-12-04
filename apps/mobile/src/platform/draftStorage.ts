import { DRAFT_KEY_PREFIX } from '@bg/app-core/stores/budget';
import type { DraftStorage } from '@bg/app-core/ports';
import { sessionUid } from '@bg/app-core/session';
import { existingUserStorage, userStorage } from './userStorage';

/** Use the caller's account, never infer it by splitting a legacy key. */
function belongsToDraftAccount(key: string, uid: string): boolean {
  const prefix = `${DRAFT_KEY_PREFIX}:${uid}:`;
  const draftKey = key.slice(prefix.length);
  return (
    key.startsWith(prefix) &&
    (draftKey === '' ||
      draftKey === 'budget' ||
      draftKey.startsWith('budget:lead:') ||
      draftKey.startsWith('template:'))
  );
}

function scopedUid(key: string, uid = sessionUid()): string {
  if (!uid || uid === 'null' || !belongsToDraftAccount(key, uid))
    throw new Error('El borrador no pertenece a esta cuenta.');
  return uid;
}

/**
 * Unsaved budget drafts in MMKV (the web uses `sessionStorage`). They survive an app restart,
 * unlike a browser tab, and `resetSession` deletes them with the rest of the account.
 */
export const mmkvDraftStorage: DraftStorage = {
  getItem: (key, uid) => existingUserStorage(scopedUid(key, uid))?.getString(key) ?? null,
  setItem: (key, value, uid) => userStorage(scopedUid(key, uid)).set(key, value),
  removeItem: (key, uid) => {
    existingUserStorage(scopedUid(key, uid))?.remove(key);
  },
  keys: (prefix, uid) => {
    const owner = scopedUid(prefix, uid);
    return (
      existingUserStorage(owner)
        ?.getAllKeys()
        .filter((key) => key.startsWith(prefix) && belongsToDraftAccount(key, owner)) ?? []
    );
  },
};

const SETUP_PREFIX = 'bg-setup-draft:';

function setupUid(key: string) {
  const uid = key.startsWith(SETUP_PREFIX) ? key.slice(SETUP_PREFIX.length) : '';
  if (!uid) throw new Error('El borrador de oficios no pertenece a ninguna cuenta.');
  return uid;
}

export const setupDraftStorage: DraftStorage = {
  getItem: (key) => existingUserStorage(setupUid(key))?.getString(key) ?? null,
  setItem: (key, value) => userStorage(setupUid(key)).set(key, value),
  removeItem: (key) => {
    existingUserStorage(setupUid(key))?.remove(key);
  },
  keys: (key) => (existingUserStorage(setupUid(key))?.getString(key) === undefined ? [] : [key]),
};

export function clearSetupDraft(uid: string) {
  setupDraftStorage.removeItem(`${SETUP_PREFIX}${uid}`);
}
