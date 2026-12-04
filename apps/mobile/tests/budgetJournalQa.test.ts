import { createBudgetJournalQa, JOURNAL_QA_CONSENT } from '../src/platform/budgetJournalQa';
import { isBudgetJournalQaBuild } from '../budget-journal-qa.cjs';

const uid = 'bg018:qa:a';

it('solo selecciona el bundle QA con gate exacto, development explícito, sin EAS ni host externo', () => {
  expect(isBudgetJournalQaBuild({ APP_VARIANT: 'development' })).toBe(false);
  const qa = { APP_VARIANT: 'development', BG018_SQLITE_JOURNAL_QA: '1' };
  expect(isBudgetJournalQaBuild(qa)).toBe(true);
  for (const override of [
    { BG018_SQLITE_JOURNAL_QA: 'true' },
    { APP_VARIANT: undefined },
    { APP_VARIANT: 'preview' },
    { APP_VARIANT: 'production' },
    { EAS_BUILD_PROFILE: 'development' },
    { BG_STARTER_MODE: 'demo' },
    { EXPO_PUBLIC_EMULATOR_HOST: '10.0.2.3' },
  ])
    expect(() => isBudgetJournalQaBuild({ ...qa, ...override })).toThrow();
});

function fixture() {
  const native = {
    canProvision: jest.fn(() => true),
    provision: jest.fn(),
    seal: jest.fn(),
    consumeAckFault: jest.fn(() => false),
    resolve: jest.fn(() => ({
      dirname: '/synthetic/no-backup',
      entries: ['budget-creation.sqlite'],
      identity: 'fixture',
    })),
  };
  const activateAccount = jest.fn();
  const open = jest.fn(() => ({ journal: { activateAccount }, close: jest.fn() }));
  let actor = uid;
  let enabled = true;
  const qa = createBudgetJournalQa({
    native,
    open: open as unknown as Parameters<typeof createBudgetJournalQa>[0]['open'],
    isEnabled: () => enabled,
    isCurrentUid: (candidate) => actor === candidate,
  });
  return {
    qa,
    native,
    open,
    activateAccount,
    changeUser: () => {
      actor = 'other';
    },
    disable: () => {
      enabled = false;
    },
  };
}

it('no inicia, no abre y no enumera nada al montar la composición', () => {
  const { open, native } = fixture();
  expect(open).not.toHaveBeenCalled();
  expect(native.canProvision).not.toHaveBeenCalled();
  expect(native.resolve).not.toHaveBeenCalled();
});

it('exige entorno, UID actual, consentimiento exacto y prueba nativa de primera creación', () => {
  const { qa, native, open, activateAccount, changeUser, disable } = fixture();
  expect(() => qa.provision(uid, 'true')).toThrow();
  native.canProvision.mockReturnValueOnce(false);
  expect(() => qa.provision(uid, JOURNAL_QA_CONSENT)).toThrow();
  expect(open).not.toHaveBeenCalled();
  qa.provision(uid, JOURNAL_QA_CONSENT);
  expect(open).toHaveBeenCalledWith(expect.anything(), { initialize: true });
  expect(activateAccount.mock.calls).toEqual([
    ['bg018:qa:a', 0],
    ['bg018:qa:b', 0],
  ]);
  expect(native.seal).toHaveBeenCalledTimes(1);
  changeUser();
  expect(qa.canProvision(uid)).toBe(false);
  disable();
  expect(qa.canProvision(uid)).toBe(false);
  expect(open).toHaveBeenCalledTimes(1);
});

it('si falla la apertura normal no intenta provisionar ni volver a MMKV', async () => {
  const { qa, open, native } = fixture();
  open.mockImplementation(() => {
    throw new Error('IO');
  });
  await expect(qa.binding.journal.read({ uid, draftKey: 'budget' })).rejects.toThrow('IO');
  expect(open).toHaveBeenCalledWith(expect.anything());
  expect(native.canProvision).not.toHaveBeenCalled();
  expect(native.provision).not.toHaveBeenCalled();
});

it('no sella un aprovisionamiento incompleto y no acepta un fichero cambiado tras abrir', async () => {
  const { qa, native, open, activateAccount } = fixture();
  activateAccount.mockImplementationOnce(() => {
    throw new Error('IO');
  });
  expect(() => qa.provision(uid, JOURNAL_QA_CONSENT)).toThrow('IO');
  expect(native.seal).not.toHaveBeenCalled();
  const pending = { attemptId: 'original' };
  const read = jest.fn(() => ({ prepared: { attempt: pending } }));
  open.mockImplementationOnce(() => ({
    journal: { activateAccount, activeScope: jest.fn(), read },
    close: jest.fn(),
  }));
  await expect(qa.binding.journal.read({ uid, draftKey: 'budget' })).resolves.toEqual(pending);
  native.resolve.mockReturnValueOnce({
    dirname: '/synthetic/no-backup',
    entries: ['budget-creation.sqlite'],
    identity: 'other',
  });
  await expect(qa.binding.journal.read({ uid, draftKey: 'budget' })).rejects.toMatchObject({
    reason: 'storage',
  });
  expect(read).toHaveBeenCalledTimes(1);
});
