import {
  BudgetCreationJournalError,
  budgetCreationJournalKey,
  createBudgetCreationJournal,
  isBudgetCreationDraftSnapshot,
  readBudgetCreationAttempt,
  type BudgetCreationAttempt,
  type BudgetCreationScope,
  type PrepareBudgetCreation,
} from '@bg/app-core/stores/budgetCreationJournal';

type BindValue = number | string | null;

/** A dedicated SQLite connection; never share it with app queries or another adapter. */
export interface BudgetCreationSQLiteConnection {
  execSync(sql: string): void;
  getFirstSync<T>(sql: string, ...args: BindValue[]): T | null;
  getAllSync<T>(sql: string): T[];
  runSync(sql: string, ...args: BindValue[]): void;
}

export interface SQLiteBudgetCreationScope extends BudgetCreationScope {
  readonly epoch: number;
}

interface SQLitePreparedAttempt {
  readonly attempt: BudgetCreationAttempt;
  readonly epoch: number;
}

type Account = { epoch: number; state: 'active' | 'pending' | 'purged' | 'blocked' };
type Slot = {
  revision: number;
  editable: string | null;
  prepared: string | null;
  preparedRevision: number | null;
};

const APPLICATION_ID = 0x42474a31; // BGJ1
const SCHEMA_VERSION = 1;

export interface BudgetCreationSQLiteOptions {
  initialize?: boolean;
  /** Product stores are deliberately not interchangeable with QA/unbound stores. */
  installationId?: string;
}

function localError(error: unknown) {
  if (error instanceof BudgetCreationJournalError) return error;
  const corrupt =
    error instanceof Error &&
    /file is not a database|database disk image is malformed|database corruption|no such table|no such column/i.test(
      error.message,
    );
  return new BudgetCreationJournalError(corrupt ? 'corrupt' : 'storage');
}

function validRevision(value: number, min = 0) {
  return Number.isSafeInteger(value) && value >= min;
}

function nextRevision(value: number) {
  if (!validRevision(value + 1, 1)) throw new BudgetCreationJournalError('storage');
  return value + 1;
}

/** Unbound, first-cut storage. Only the explicit provisioning flow may initialize a database. */
export function createSQLiteBudgetCreationJournal(
  db: BudgetCreationSQLiteConnection,
  { initialize = false, installationId }: BudgetCreationSQLiteOptions = {},
) {
  const product = installationId !== undefined;
  const versionExpected = product ? SCHEMA_VERSION + 1 : SCHEMA_VERSION;
  let inTransaction = false;
  let unusable = false;

  function transaction<T>(write: boolean, action: () => T): T {
    if (inTransaction || unusable) throw new BudgetCreationJournalError('storage');
    inTransaction = true;
    let begun = false;
    let committing = false;
    try {
      db.execSync(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
      begun = true;
      const result = action();
      committing = true;
      db.execSync('COMMIT');
      return result;
    } catch (error) {
      if (begun) {
        try {
          db.execSync('ROLLBACK');
        } catch {
          unusable = true;
        }
      }
      if (write && committing) {
        unusable = true;
        throw new BudgetCreationJournalError('ambiguous');
      }
      throw localError(error);
    } finally {
      inTransaction = false;
    }
  }

  try {
    if (product && !installationId) throw new BudgetCreationJournalError('corrupt');
    const app = () =>
      db.getFirstSync<{ application_id: number }>('PRAGMA application_id')?.application_id;
    const version = () =>
      db.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version;
    if (
      initialize
        ? app() !== 0 || version() !== 0
        : app() !== APPLICATION_ID || version() !== versionExpected
    )
      throw new BudgetCreationJournalError('corrupt');
    db.execSync(
      'PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON',
    );
    if (
      db.getFirstSync<{ journal_mode: string }>('PRAGMA journal_mode=DELETE')?.journal_mode !==
        'delete' ||
      db.getFirstSync<{ synchronous: number }>('PRAGMA synchronous')?.synchronous !== 2 ||
      db.getFirstSync<{ fullfsync: number }>('PRAGMA fullfsync')?.fullfsync !== 1 ||
      db.getFirstSync<{ secure_delete: number }>('PRAGMA secure_delete')?.secure_delete !== 1 ||
      db.getFirstSync<{ temp_store: number }>('PRAGMA temp_store')?.temp_store !== 2 ||
      db.getFirstSync<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys !== 1
    )
      throw new BudgetCreationJournalError('storage');
    if (initialize) {
      transaction(true, () => {
        if (
          app() !== 0 ||
          version() !== 0 ||
          db.getFirstSync('SELECT 1 FROM sqlite_schema LIMIT 1')
        )
          throw new BudgetCreationJournalError('corrupt');
        db.execSync(`
          CREATE TABLE account (
            uid TEXT PRIMARY KEY NOT NULL, epoch INTEGER NOT NULL CHECK (epoch > 0),
            state TEXT NOT NULL CHECK (state IN ('active', 'pending', 'purged'${product ? ", 'blocked'" : ''}))
          ) STRICT;
          CREATE TABLE slot (
            uid TEXT NOT NULL REFERENCES account(uid), draft_key TEXT NOT NULL${product ? " CHECK (draft_key = 'budget')" : ''},
            revision INTEGER NOT NULL CHECK (revision > 0), editable TEXT,
            prepared TEXT, prepared_revision INTEGER,
            CHECK ((prepared IS NULL) = (prepared_revision IS NULL)),
            CHECK (prepared_revision BETWEEN 1 AND revision),
            PRIMARY KEY (uid, draft_key)
          ) STRICT;
          PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${versionExpected};
        `);
        if (product) {
          db.execSync('CREATE TABLE installation (id TEXT PRIMARY KEY NOT NULL) STRICT');
          db.runSync('INSERT INTO installation (id) VALUES (?)', installationId);
        }
      });
    }
    if (product) {
      transaction(false, () => {
        const installations = db.getAllSync<{ id: string }>('SELECT id FROM installation');
        if (
          installations.length !== 1 ||
          installations[0]?.id !== installationId ||
          db.getFirstSync<{ quick_check: string }>('PRAGMA quick_check(1)')?.quick_check !== 'ok' ||
          db.getFirstSync('PRAGMA foreign_key_check')
        )
          throw new BudgetCreationJournalError('corrupt');
        db.getFirstSync('SELECT uid, epoch, state FROM account LIMIT 0');
        db.getFirstSync(
          'SELECT uid, draft_key, revision, editable, prepared, prepared_revision FROM slot LIMIT 0',
        );
      });
    }
  } catch (error) {
    throw localError(error);
  }

  function account(uid: string): Account | null {
    budgetCreationJournalKey({ uid, draftKey: 'budget' });
    const row = db.getFirstSync<Account>('SELECT epoch, state FROM account WHERE uid = ?', uid);
    if (
      row &&
      (!validRevision(row.epoch, 1) ||
        !['active', 'pending', 'purged', ...(product ? ['blocked'] : [])].includes(row.state))
    )
      throw new BudgetCreationJournalError('corrupt');
    return row;
  }

  function requireActive({ uid, epoch }: SQLiteBudgetCreationScope) {
    const row = account(uid);
    if (!row || row.state !== 'active' || row.epoch !== epoch)
      throw new BudgetCreationJournalError('stale');
  }

  function validateScope(scope: BudgetCreationScope) {
    budgetCreationJournalKey(scope);
    if (product && scope.draftKey !== 'budget') throw new BudgetCreationJournalError('invalid');
  }

  function readSlot(scope: SQLiteBudgetCreationScope): Slot {
    validateScope(scope);
    requireActive(scope);
    const row = db.getFirstSync<Slot>(
      'SELECT revision, editable, prepared, prepared_revision AS preparedRevision FROM slot WHERE uid = ? AND draft_key = ?',
      scope.uid,
      scope.draftKey,
    );
    if (!row) return { revision: 0, editable: null, prepared: null, preparedRevision: null };
    if (
      !validRevision(row.revision, 1) ||
      (row.editable !== null && !isBudgetCreationDraftSnapshot(scope, row.editable)) ||
      (row.prepared === null
        ? row.preparedRevision !== null
        : row.preparedRevision === null ||
          !validRevision(row.preparedRevision, 1) ||
          row.preparedRevision > row.revision)
    )
      throw new BudgetCreationJournalError('corrupt');
    return row;
  }

  function activate(uid: string, previousEpoch: number): number {
    const epoch = nextRevision(previousEpoch);
    db.runSync(
      `INSERT INTO account (uid, epoch, state) VALUES (?, ?, 'active')
      ON CONFLICT(uid) DO UPDATE SET epoch = excluded.epoch, state = 'active'`,
      uid,
      epoch,
    );
    return epoch;
  }

  return {
    assertActive(scope: SQLiteBudgetCreationScope): void {
      transaction(false, () => requireActive(scope));
    },

    activeScope(scope: BudgetCreationScope): SQLiteBudgetCreationScope {
      return transaction(false, () => {
        validateScope(scope);
        const row = account(scope.uid);
        if (!row || row.state !== 'active') throw new BudgetCreationJournalError('stale');
        return { ...scope, epoch: row.epoch };
      });
    },

    activateAccount(uid: string, previousEpoch: number): number {
      return transaction(true, () => {
        if (product) throw new BudgetCreationJournalError('invalid');
        const row = account(uid);
        if (row ? row.state !== 'purged' || row.epoch !== previousEpoch : previousEpoch !== 0)
          throw new BudgetCreationJournalError('stale');
        return activate(uid, previousEpoch);
      });
    },

    /** A prospective Nuevo; neither a prepared intent nor an editable copy can be replaced. */
    admitOrdinaryBudget(uid: string): SQLiteBudgetCreationScope {
      return transaction(true, () => {
        if (!product) throw new BudgetCreationJournalError('invalid');
        const row = account(uid);
        if (row?.state === 'pending' || row?.state === 'blocked')
          throw new BudgetCreationJournalError('stale');
        const draftKey = 'budget';
        if (row?.state === 'active') {
          const scope = { uid, draftKey, epoch: row.epoch };
          const slot = readSlot(scope);
          if (slot.editable !== null || readBudgetCreationAttempt(slot.prepared, scope))
            throw new BudgetCreationJournalError('occupied');
          return scope;
        }
        if (db.getFirstSync('SELECT 1 FROM slot WHERE uid = ? LIMIT 1', uid))
          throw new BudgetCreationJournalError('corrupt');
        return { uid, draftKey, epoch: activate(uid, row?.epoch ?? 0) };
      });
    },

    read(scope: SQLiteBudgetCreationScope) {
      return transaction(false, () => {
        const { revision, editable, prepared } = readSlot(scope);
        const attempt = readBudgetCreationAttempt(prepared, scope);
        return { revision, editable, prepared: attempt && { attempt, epoch: scope.epoch } };
      });
    },

    writeEditable(
      scope: SQLiteBudgetCreationScope,
      expectedRevision: number,
      editable: string | null,
    ) {
      return transaction(true, () => {
        const row = readSlot(scope);
        const prepared = readBudgetCreationAttempt(row.prepared, scope);
        if (prepared && editable === null) throw new BudgetCreationJournalError('occupied');
        if (row.revision !== expectedRevision) throw new BudgetCreationJournalError('stale');
        if (editable !== null && !isBudgetCreationDraftSnapshot(scope, editable))
          throw new BudgetCreationJournalError('invalid');
        const revision = nextRevision(row.revision);
        db.runSync(
          `INSERT INTO slot (uid, draft_key, revision, editable) VALUES (?, ?, ?, ?)
          ON CONFLICT(uid, draft_key) DO UPDATE SET revision = excluded.revision, editable = excluded.editable`,
          scope.uid,
          scope.draftKey,
          revision,
          editable,
        );
        return revision;
      });
    },

    /** Returns only after COMMIT and the epoch recheck. Does not install a transport. */
    prepare(
      scope: SQLiteBudgetCreationScope,
      expectedRevision: number,
      input: PrepareBudgetCreation,
      isCurrent: () => boolean,
    ) {
      const captured = { ...scope };
      const request = { ...input };
      const journal = createBudgetCreationJournal({
        read: async () => transaction(false, () => readSlot(captured).prepared),
        update: async (_scope, change) =>
          transaction(true, () => {
            const row = readSlot(captured);
            const prepared = change(row.prepared);
            if (typeof prepared !== 'string') throw new BudgetCreationJournalError('invalid');
            if (row.revision !== expectedRevision || row.editable !== request.snapshot)
              throw new BudgetCreationJournalError('stale');
            db.runSync(
              'UPDATE slot SET prepared = ?, prepared_revision = ? WHERE uid = ? AND draft_key = ?',
              prepared,
              expectedRevision,
              captured.uid,
              captured.draftKey,
            );
          }),
      });
      return journal.prepareAndDispatch(captured, request, isCurrent, async (attempt) => {
        transaction(false, () => requireActive(captured));
        return { attempt, epoch: captured.epoch };
      });
    },

    /** The caller must have confirmed the exact canonical attempt on the server. */
    clearConfirmed(
      scope: SQLiteBudgetCreationScope,
      { attempt, epoch }: SQLitePreparedAttempt,
      isCurrent: () => boolean,
    ) {
      const captured = { ...scope };
      const expected = { ...attempt };
      return transaction(true, () => {
        if (!isCurrent() || epoch !== captured.epoch) return false;
        const row = readSlot(captured);
        const stored = readBudgetCreationAttempt(row.prepared, captured);
        if (
          !stored ||
          stored.uid !== expected.uid ||
          stored.draftKey !== expected.draftKey ||
          stored.attemptId !== expected.attemptId ||
          stored.version !== expected.version ||
          stored.phase !== expected.phase ||
          stored.sourceLeadId !== expected.sourceLeadId ||
          stored.snapshot !== expected.snapshot ||
          stored.totalBudgetsCreatedBefore !== expected.totalBudgetsCreatedBefore ||
          row.revision !== row.preparedRevision ||
          row.editable !== stored.snapshot
        )
          return false;
        db.runSync(
          'UPDATE slot SET revision = ?, editable = NULL, prepared = NULL, prepared_revision = NULL WHERE uid = ? AND draft_key = ?',
          nextRevision(row.revision),
          captured.uid,
          captured.draftKey,
        );
        return true;
      });
    },

    beginPurge(uid: string, epoch: number) {
      transaction(true, () => {
        const row = account(uid);
        if (!row || row.epoch !== epoch) throw new BudgetCreationJournalError('stale');
        if (row.state === 'active')
          db.runSync("UPDATE account SET state = 'pending' WHERE uid = ?", uid);
      });
    },

    beginPurgeUid(uid: string): number | undefined {
      return transaction(true, () => {
        const row = account(uid);
        if (!row || row.state === 'purged' || row.state === 'blocked') return undefined;
        if (row.state === 'active')
          db.runSync("UPDATE account SET state = 'pending' WHERE uid = ?", uid);
        return row.epoch;
      });
    },

    pendingPurges(): { uid: string; epoch: number }[] {
      return transaction(false, () =>
        db.getAllSync("SELECT uid, epoch FROM account WHERE state = 'pending' ORDER BY uid"),
      );
    },

    finishPurge(uid: string, epoch: number) {
      transaction(true, () => {
        const row = account(uid);
        if (!row || row.epoch !== epoch || row.state === 'active')
          throw new BudgetCreationJournalError('stale');
        if (row.state === 'purged' || row.state === 'blocked') return;
        // The payload and its IDs are deleted either way. Only the UID, epoch and blocking
        // state survive, in the same commit, even if the prepared bytes cannot be decoded.
        const uncertain =
          product &&
          db.getFirstSync('SELECT 1 FROM slot WHERE uid = ? AND prepared IS NOT NULL LIMIT 1', uid);
        db.runSync('DELETE FROM slot WHERE uid = ?', uid);
        db.runSync(
          'UPDATE account SET state = ? WHERE uid = ?',
          uncertain ? 'blocked' : 'purged',
          uid,
        );
      });
    },
  };
}
