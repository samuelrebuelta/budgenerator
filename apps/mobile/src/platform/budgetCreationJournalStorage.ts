import {
  budgetCreationDraftKey,
  budgetCreationJournalKey,
  BudgetCreationJournalError,
  type BudgetCreationDraftStorage,
  type BudgetCreationJournalStorage,
} from '@bg/app-core/stores/budgetCreationJournal';
import { existingUserStorage, userStorage, type UserStorage } from './userStorage';

const updating = new Set<string>();

/** A present key that MMKV could not read as text must not be interpreted as absent. */
function readSlot(storage: UserStorage | null, key: string): string | null | undefined {
  const raw = storage?.getString(key);
  return raw !== undefined || storage?.getAllKeys().includes(key) ? raw : null;
}

/** The same per-UID MMKV opening as editable drafts: D3 wipes both, without a global copy. */
export const mmkvBudgetCreationJournalStorage: BudgetCreationJournalStorage = {
  async read(scope) {
    const key = budgetCreationJournalKey(scope);
    return readSlot(existingUserStorage(scope.uid, { rejectPendingWipe: true }), key);
  },
  async update(scope, change) {
    const { uid, draftKey } = scope;
    const key = budgetCreationJournalKey({ uid, draftKey });
    if (updating.has(key)) throw new BudgetCreationJournalError('occupied');
    updating.add(key);
    try {
      const existing = existingUserStorage(uid, { rejectPendingWipe: true });
      // The callback can synchronously re-enter through an editor guard or draft cleanup.
      const next = change(readSlot(existing, key));
      if (next === undefined) return;
      if (next === null) {
        if (!existing?.remove(key)) throw new Error('No se pudo retirar el intento de guardado.');
        return;
      }
      const storage = existing ?? userStorage(uid);
      storage.set(key, next);
      if (storage.getString(key) !== next) throw new Error('No se pudo guardar el intento.');
    } finally {
      updating.delete(key);
    }
  },
};

export const mmkvBudgetCreationDraftStorage: BudgetCreationDraftStorage = {
  getItem(scope) {
    const key = budgetCreationDraftKey(scope);
    const raw = readSlot(existingUserStorage(scope.uid, { rejectPendingWipe: true }), key);
    if (raw === undefined) throw new Error('No se pudo leer el borrador local.');
    return raw;
  },
  removeItem(scope) {
    const key = budgetCreationDraftKey(scope);
    if (!existingUserStorage(scope.uid, { rejectPendingWipe: true })?.remove(key))
      throw new Error('No se pudo retirar el borrador local.');
  },
};
