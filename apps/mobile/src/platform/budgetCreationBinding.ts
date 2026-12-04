import type { DraftStorage } from '@bg/app-core/ports';
import { DRAFT_KEY_PREFIX } from '@bg/app-core/stores/budget';
import {
  BudgetCreationJournalError,
  budgetCreationRecord,
  type BudgetCreationJournal,
  type BudgetCreationScope,
} from '@bg/app-core/stores/budgetCreationJournal';
import type {
  createSQLiteBudgetCreationJournal,
  SQLiteBudgetCreationScope,
} from './sqliteBudgetCreationJournalStorage';

type SQLiteJournal = ReturnType<typeof createSQLiteBudgetCreationJournal>;

interface BudgetCreationCapability {
  /** Opens an already provisioned database at the verified location; never initializes it. */
  open(): SQLiteJournal;
  isCurrentUid(uid: string): boolean;
  verifyAvailable?(): void;
  /** Product operations are fenced to the UID, epoch and ordinary slot admitted by Nuevo/resume. */
  ordinaryScope?: SQLiteBudgetCreationScope;
}

function creationScope(key: string, uid?: string): BudgetCreationScope | undefined {
  const prefix = `${DRAFT_KEY_PREFIX}:${uid}:`;
  if (!uid || !key.startsWith(prefix)) throw new BudgetCreationJournalError('invalid');
  const draftKey = key.slice(prefix.length);
  return draftKey === 'budget' || draftKey.startsWith('budget:lead:')
    ? { uid, draftKey }
    : undefined;
}

/** Local store composition, shared by mobile wiring and the host SQLite tests. */
export function createBudgetCreationBinding(capability?: BudgetCreationCapability) {
  if (!capability) return undefined;
  const { ordinaryScope } = capability;
  let connection: SQLiteJournal | undefined;
  const current = (uid: string) => {
    if (!capability.isCurrentUid(uid)) throw new BudgetCreationJournalError('stale');
  };
  const database = () => {
    if (connection) capability.verifyAvailable?.();
    return (connection ??= capability.open());
  };
  const active = (scope: BudgetCreationScope) => {
    if (ordinaryScope && (scope.uid !== ordinaryScope.uid || scope.draftKey !== 'budget'))
      throw new BudgetCreationJournalError('invalid');
    current(scope.uid);
    const db = database();
    return { db, scoped: ordinaryScope ?? db.activeScope(scope) };
  };
  const draftScope = (key: string, uid?: string) => {
    const scope = creationScope(key, uid);
    return ordinaryScope && scope?.draftKey !== 'budget' ? undefined : scope;
  };
  const journal: BudgetCreationJournal = {
    hasPrepared(scope) {
      const { db, scoped } = active(scope);
      return db.read(scoped).prepared !== null;
    },
    async read(scope) {
      const { db, scoped } = active(scope);
      return db.read(scoped).prepared?.attempt ?? null;
    },
    async prepareAndDispatch(scope, input, isCurrent, dispatch) {
      if (!isCurrent()) throw new BudgetCreationJournalError('stale');
      const { db, scoped } = active(scope);
      const prepared = await db.prepare(scoped, db.read(scoped).revision, input, isCurrent);
      if (!isCurrent()) throw new BudgetCreationJournalError('stale');
      current(scoped.uid);
      capability.verifyAvailable?.();
      // Recheck the epoch after crossing the COMMIT boundary, before handing off to transport.
      db.assertActive(scoped);
      return dispatch(prepared.attempt, budgetCreationRecord(prepared.attempt));
    },
    async clearConfirmed(attempt, isCurrent) {
      if (!isCurrent()) return false;
      const { db, scoped } = active(attempt);
      return db.clearConfirmed(scoped, { attempt, epoch: scoped.epoch }, isCurrent);
    },
  };

  function drafts(fallback: DraftStorage): DraftStorage {
    return {
      getItem(key, uid) {
        const scope = draftScope(key, uid);
        if (!scope) return fallback.getItem(key, uid);
        const { db, scoped } = active(scope);
        return db.read(scoped).editable;
      },
      setItem(key, raw, uid) {
        const scope = draftScope(key, uid);
        if (!scope) return fallback.setItem(key, raw, uid);
        const { db, scoped } = active(scope);
        const row = db.read(scoped);
        if (row.editable !== raw) db.writeEditable(scoped, row.revision, raw);
      },
      removeItem(key, uid) {
        const scope = draftScope(key, uid);
        if (!scope) return fallback.removeItem(key, uid);
        const { db, scoped } = active(scope);
        const row = db.read(scoped);
        if (row.prepared) throw new BudgetCreationJournalError('occupied');
        if (row.editable !== null) db.writeEditable(scoped, row.revision, null);
      },
      // D3 invokes purgeUid separately; enumerating individual SQLite drafts is not a reset API.
      keys: (prefix, uid) => fallback.keys(prefix, uid),
    };
  }

  return {
    drafts,
    journal,
    purgeUid(uid: string) {
      const db = database();
      const epoch = db.beginPurgeUid(uid);
      if (epoch !== undefined) db.finishPurge(uid, epoch);
    },
  };
}
