import { BudgetCreationJournalError } from '@bg/app-core/stores/budgetCreationJournal';
import { UserFacingError } from '@bg/domain/lib/errors';
import type { BudgetRepository } from '@bg/firebase-api/budget';
import { createBudgetCreationBinding } from './budgetCreationBinding';
import type {
  BudgetCreationSQLiteLocation,
  openExpoSQLiteBudgetCreationJournal,
} from './sqliteBudgetCreationJournalExpo';

const accounts = ['bg018:qa:a', 'bg018:qa:b'];
export const JOURNAL_QA_CONSENT = 'bg018-qa-create-synthetic-journal-v1';
type Location = { dirname: string; entries: string[]; identity: string };

export interface BudgetJournalQaNative {
  resolve(): Location;
  canProvision(): boolean;
  provision(): Location;
  seal(): void;
  consumeAckFault(): boolean;
}

interface Options {
  native?: BudgetJournalQaNative | null;
  open: typeof openExpoSQLiteBudgetCreationJournal;
  isEnabled(): boolean;
  isCurrentUid(uid: string): boolean;
}

export function createBudgetJournalQa({ native, open, isEnabled, isCurrentUid }: Options) {
  const current = (uid: string) => isEnabled() && accounts.includes(uid) && isCurrentUid(uid);
  const checkedNative = () => {
    if (!isEnabled() || !native) throw new BudgetCreationJournalError('storage');
    return native;
  };
  const location = (snapshot: () => Location): BudgetCreationSQLiteLocation => ({
    resolveBackupExcludedDirectory() {
      try {
        const { dirname, entries } = snapshot();
        return { dirname, entries: () => entries };
      } catch {
        throw new BudgetCreationJournalError('storage');
      }
    },
  });
  let opened: Location | undefined;
  const currentLocation = () => {
    try {
      const current = checkedNative().resolve();
      if (
        !current.identity ||
        !current.entries.includes('budget-creation.sqlite') ||
        (opened && (opened.dirname !== current.dirname || opened.identity !== current.identity))
      )
        throw new BudgetCreationJournalError('storage');
      return current;
    } catch {
      throw new BudgetCreationJournalError('storage');
    }
  };
  const local = createBudgetCreationBinding({
    isCurrentUid: current,
    open() {
      opened = currentLocation();
      const handle = open(location(() => currentLocation()));
      if (!handle) throw new BudgetCreationJournalError('storage');
      try {
        currentLocation();
      } catch (error) {
        handle.close();
        throw error;
      }
      return handle.journal;
    },
    verifyAvailable() {
      currentLocation();
    },
  })!;

  const canProvision = (uid: string) => {
    try {
      return current(uid) && checkedNative().canProvision() === true;
    } catch {
      return false;
    }
  };
  return {
    binding: {
      ...local,
      purgeUid(uid: string) {
        if (!accounts.includes(uid)) return;
        if (checkedNative().canProvision()) return; // A proven, unused first-install ticket.
        local.purgeUid(uid);
      },
    },
    canProvision,
    wrapRepository<T extends Pick<BudgetRepository, 'createBudget'>>(repository: T): T {
      return {
        ...repository,
        async createBudget(uid, draft, assertCurrent) {
          const result = await repository.createBudget(uid, draft, assertCurrent);
          // Single-use fixture after the real commit. B never consumes A's ticket.
          if (uid === accounts[0] && assertCurrent && current(uid)) {
            assertCurrent();
            if (checkedNative().consumeAckFault())
              throw new UserFacingError('QA: respuesta de guardado perdida después del commit.');
          }
          return result;
        },
      };
    },
    provision(uid: string, consent: string) {
      if (consent !== JOURNAL_QA_CONSENT || !canProvision(uid))
        throw new BudgetCreationJournalError('storage');
      const port = checkedNative();
      const handle = open(
        location(() => port.provision()),
        { initialize: true },
      );
      if (!handle) throw new BudgetCreationJournalError('storage');
      try {
        for (const account of accounts) handle.journal.activateAccount(account, 0);
      } finally {
        handle.close();
      }
      port.seal();
    },
  };
}
