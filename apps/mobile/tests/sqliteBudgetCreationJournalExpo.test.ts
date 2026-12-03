import { openDatabaseSync } from 'expo-sqlite';
import { openExpoSQLiteBudgetCreationJournal } from '../src/platform/sqliteBudgetCreationJournalExpo';

const mockCloseSync = jest.fn();
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: jest.fn(() => ({
    closeSync: mockCloseSync,
    getFirstSync: jest.fn(() => ({ application_id: 0, user_version: 0 })),
  })),
}));

const dirname = '/synthetic/no-backup';
const makeLocation = (names: string[]) => ({
  resolveBackupExcludedDirectory: () => ({ dirname, entries: () => names }),
});

beforeEach(() => jest.clearAllMocks());

it('no abre SQLite por defecto ni cuando falta el almacén que se quería recuperar', () => {
  expect(openExpoSQLiteBudgetCreationJournal()).toBeUndefined();
  expect(() => openExpoSQLiteBudgetCreationJournal(makeLocation([]))).toThrow(
    expect.objectContaining({ reason: 'storage' }),
  );
  expect(openDatabaseSync).not.toHaveBeenCalled();
});

it('no provisiona encima de restos de un almacén anterior', () => {
  expect(() =>
    openExpoSQLiteBudgetCreationJournal(makeLocation(['budget-creation.sqlite-wal']), {
      initialize: true,
    }),
  ).toThrow(expect.objectContaining({ reason: 'corrupt' }));
  expect(openDatabaseSync).not.toHaveBeenCalled();
});

it('usa la ubicación excluida y cierra la conexión si el esquema no es válido', () => {
  expect(() =>
    openExpoSQLiteBudgetCreationJournal(makeLocation(['budget-creation.sqlite'])),
  ).toThrow(expect.objectContaining({ reason: 'corrupt' }));
  expect(openDatabaseSync).toHaveBeenCalledWith(
    'budget-creation.sqlite',
    { useNewConnection: true },
    dirname,
  );
  expect(mockCloseSync).toHaveBeenCalledTimes(1);
});
