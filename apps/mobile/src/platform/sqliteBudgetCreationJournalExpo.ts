import { BudgetCreationJournalError } from '@bg/app-core/stores/budgetCreationJournal';
import { openDatabaseSync } from 'expo-sqlite';
import {
  createSQLiteBudgetCreationJournal,
  type BudgetCreationSQLiteOptions,
} from './sqliteBudgetCreationJournalStorage';

const filename = 'budget-creation.sqlite';

/**
 * Intended for a verified native implementation: iOS backup exclusion on the directory or
 * Android noBackupFilesDir. The directory must already exist and listing errors must throw.
 * Do not substitute Expo SQLite's default path or a cache directory.
 */
export interface BudgetCreationSQLiteLocation {
  resolveBackupExcludedDirectory(): { dirname: string; entries(): readonly string[] };
}

/** No default path, provisioning, Firebase transport, or app binding. */
export function openExpoSQLiteBudgetCreationJournal(
  location?: BudgetCreationSQLiteLocation,
  { initialize = false, installationId }: BudgetCreationSQLiteOptions = {},
) {
  if (!location) return undefined;
  let db: ReturnType<typeof openDatabaseSync> | undefined;
  try {
    const directory = location.resolveBackupExcludedDirectory();
    if (!directory.dirname.startsWith('/')) throw new BudgetCreationJournalError('storage');
    const entries = directory.entries();
    const existing = entries.includes(filename);
    const sidecar = entries.some((name) => name.startsWith(`${filename}-`));
    if ((initialize && existing) || (!existing && sidecar))
      throw new BudgetCreationJournalError('corrupt');
    if (!existing && !initialize) throw new BudgetCreationJournalError('storage');
    db = openDatabaseSync(filename, { useNewConnection: true }, directory.dirname);
    const connection = db;
    const journal = createSQLiteBudgetCreationJournal(connection, { initialize, installationId });
    const main = connection.getFirstSync<{ file: string }>(
      "SELECT file FROM pragma_database_list WHERE name = 'main'",
    );
    if (main?.file !== `${directory.dirname}/${filename}`)
      throw new BudgetCreationJournalError('storage');
    return { journal, close: () => connection.closeSync() };
  } catch (error) {
    try {
      db?.closeSync();
    } catch {
      // Do not replace the original diagnostic or return the unusable connection.
    }
    if (error instanceof BudgetCreationJournalError) throw error;
    throw new BudgetCreationJournalError('storage');
  }
}
