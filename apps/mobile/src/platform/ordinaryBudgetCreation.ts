import { BudgetCreationJournalError } from '@bg/app-core/stores/budgetCreationJournal';
import { createBudgetCreationBinding } from './budgetCreationBinding';
import type {
  BudgetCreationSQLiteLocation,
  openExpoSQLiteBudgetCreationJournal,
} from './sqliteBudgetCreationJournalExpo';

type Directory = { dirname: string; entries: readonly string[] };
type Ready = Directory & { state: 'ready'; installationId: string; identity: string };
export type BudgetCreationInstallation = { state: 'unused' } | { state: 'issued' } | Ready;

interface InstallationPort {
  /** Unused requires a successful native inventory with no markers, journal or incompatible remnants. */
  inspect(): BudgetCreationInstallation;
  /** Recheck unused; durably write a unique installation ID before creating the excluded directory. */
  issue(): Directory & { installationId: string };
  /** Seal that ID and the verified DB file identity durably; never repair or replace either marker. */
  seal(installationId: string): void;
}

interface SessionCapture {
  uid: string;
  /** Includes reconciled Auth, session revision and D3 generation, not merely UID equality. */
  isCurrent(): boolean;
}

interface Options {
  native: InstallationPort;
  open: typeof openExpoSQLiteBudgetCreationJournal;
  /** Do not use nullable DraftStorage. Distinguish a verified inspection from unreadable evidence. */
  inspectLegacyDraft(uid: string): 'absent' | 'present' | 'unknown';
}

const filename = 'budget-creation.sqlite';
const location = ({ dirname, entries }: Directory): BudgetCreationSQLiteLocation => ({
  resolveBackupExcludedDirectory: () => ({ dirname, entries: () => entries }),
});

/** Product seam only. Nothing here mounts the journal, enables UI or performs network I/O. */
export function createOrdinaryBudgetCreation({ native, open, inspectLegacyDraft }: Options) {
  const inspect = () => {
    try {
      return native.inspect();
    } catch {
      throw new BudgetCreationJournalError('storage');
    }
  };
  const ready = (): Ready => {
    const state = inspect();
    if (
      state.state !== 'ready' ||
      !state.installationId ||
      !state.identity ||
      !state.dirname.startsWith('/') ||
      !state.entries.includes(filename)
    )
      throw new BudgetCreationJournalError('storage');
    return state;
  };

  function openReady(issuedId?: string) {
    const expected = ready();
    if (issuedId !== undefined && expected.installationId !== issuedId)
      throw new BudgetCreationJournalError('corrupt');
    const verify = () => {
      const state = ready();
      if (
        expected.installationId !== state.installationId ||
        expected.dirname !== state.dirname ||
        expected.identity !== state.identity
      )
        throw new BudgetCreationJournalError('storage');
    };
    const handle = open(location(expected), { installationId: expected.installationId });
    if (!handle) throw new BudgetCreationJournalError('storage');
    try {
      verify();
    } catch (error) {
      handle.close();
      throw error;
    }
    return { ...handle, verify };
  }

  function assertCurrent(session: SessionCapture) {
    if (!session.uid || !session.isCurrent()) throw new BudgetCreationJournalError('stale');
  }

  function bind(session: SessionCapture, admit: boolean, issuedId?: string) {
    const { uid, isCurrent } = session;
    const handle = openReady(issuedId);
    try {
      assertCurrent({ uid, isCurrent });
      const scope = admit
        ? handle.journal.admitOrdinaryBudget(uid)
        : handle.journal.activeScope({ uid, draftKey: 'budget' });
      if (!admit) {
        const { editable, prepared } = handle.journal.read(scope);
        if (editable === null && !prepared) throw new BudgetCreationJournalError('invalid');
      }
      let closed = false;
      const verify = () => {
        if (closed) throw new BudgetCreationJournalError('stale');
        handle.verify();
      };
      verify();
      assertCurrent({ uid, isCurrent });
      const binding = createBudgetCreationBinding({
        ordinaryScope: scope,
        isCurrentUid: (actor) => actor === uid && isCurrent(),
        open() {
          verify();
          return handle.journal;
        },
        verifyAvailable: verify,
      })!;
      return {
        journal: binding.journal,
        drafts: binding.drafts,
        close() {
          if (closed) return;
          closed = true;
          handle.close();
        },
      };
    } catch (error) {
      handle.close();
      throw error;
    }
  }

  return {
    /** Call exclusively at the explicit Nuevo gesture. No legacy drafts are adopted. */
    admitNew(session: SessionCapture) {
      assertCurrent(session);
      let legacy: ReturnType<typeof inspectLegacyDraft>;
      try {
        legacy = inspectLegacyDraft(session.uid);
      } catch {
        throw new BudgetCreationJournalError('storage');
      }
      if (legacy !== 'absent')
        throw new BudgetCreationJournalError(legacy === 'present' ? 'occupied' : 'storage');
      let issuedId: string | undefined;
      if (inspect().state === 'unused') {
        assertCurrent(session);
        const issued = native.issue();
        if (!issued.installationId || !issued.dirname.startsWith('/') || issued.entries.length)
          throw new BudgetCreationJournalError('storage');
        const handle = open(location(issued), {
          initialize: true,
          installationId: issued.installationId,
        });
        if (!handle) throw new BudgetCreationJournalError('storage');
        handle.close();
        assertCurrent(session);
        native.seal(issued.installationId);
        issuedId = issued.installationId;
      }
      return bind(session, true, issuedId);
    },

    /** Restores only an already admitted slot; cannot provision or start another budget. */
    resume(session: SessionCapture) {
      assertCurrent(session);
      return bind(session, false);
    },

    /** D3 runs after invalidating the outgoing session, without requiring that UID in Auth. */
    purgeUid(uid: string) {
      if (inspect().state === 'unused') return;
      const handle = openReady();
      try {
        const epoch = handle.journal.beginPurgeUid(uid);
        if (epoch !== undefined) {
          handle.verify();
          handle.journal.finishPurge(uid, epoch);
          handle.verify();
        }
      } finally {
        handle.close();
      }
    },
  };
}
