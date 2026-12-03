import { requireOptionalNativeModule } from 'expo';
import { getAuth } from '@react-native-firebase/auth';
import { sessionUid } from '@bg/app-core/session';
import { BudgetCreationJournalError } from '@bg/app-core/stores/budgetCreationJournal';
import { createBudgetJournalQa, type BudgetJournalQaNative } from './budgetJournalQa';
import { isBudgetJournalQaEnvironment } from './firebase';
import type { openExpoSQLiteBudgetCreationJournal } from './sqliteBudgetCreationJournalExpo';

const open: typeof openExpoSQLiteBudgetCreationJournal = (...args) => {
  let adapter: typeof import('./sqliteBudgetCreationJournalExpo');
  try {
    // Load the native SQLite module only after verifying the separate QA bridge and environment.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    adapter = require('./sqliteBudgetCreationJournalExpo');
  } catch {
    throw new BudgetCreationJournalError('storage');
  }
  return adapter.openExpoSQLiteBudgetCreationJournal(...args);
};

export const budgetJournalQa = createBudgetJournalQa({
  native: requireOptionalNativeModule<BudgetJournalQaNative>('BgBudgetJournalQa'),
  open,
  isEnabled: isBudgetJournalQaEnvironment,
  isCurrentUid: (uid) => sessionUid() === uid && getAuth().currentUser?.uid === uid,
});
