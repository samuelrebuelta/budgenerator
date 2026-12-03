import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import { BudgetCreationJournalError } from '@bg/app-core/stores/budgetCreationJournal';
import { createBudgetJournalQa } from './budgetJournalQa';

/** Ordinary builds never load SQLite. A mismatched Metro/native QA build must not fall back. */
const native = requireOptionalNativeModule<{ isQaBuild(): boolean }>('BgBudgetJournalQa');
export const budgetJournalQa =
  Constants.expoConfig?.extra?.budgetJournalQa === true || native?.isQaBuild() === true
    ? createBudgetJournalQa({
        isEnabled: () => false,
        isCurrentUid: () => false,
        open() {
          throw new BudgetCreationJournalError('storage');
        },
      })
    : undefined;
