import { budgetJournalProductBinding } from '../src/platform/budgetJournalProductBinding';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn(() => ({ exists: true })) }));

it('no consulta ni habilita el motor de producto aunque Expo pueda descubrir el módulo', () => {
  expect(budgetJournalProductBinding).toBeUndefined();
  expect(jest.requireMock('expo').requireOptionalNativeModule).not.toHaveBeenCalled();
});
