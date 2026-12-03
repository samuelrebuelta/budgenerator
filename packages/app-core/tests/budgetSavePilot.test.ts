import { beforeEach, expect, it, vi } from 'vitest';
import { user } from '../../domain/tests/fixtures';
import { dismissToast } from '../src/toast';
import { setSessionUid } from '../src/session';
import { createBudgetStore } from '../src/stores/budget';
import { memoryDraftStorage } from './memoryPorts';

const key = 'cimbra-draft:alice:budget';

beforeEach(() => {
  dismissToast();
  setSessionUid('alice');
});

function blockedPilot(blockedReason?: string) {
  const { drafts, items } = memoryDraftStorage();
  const createBudget = vi.fn(async () => ({ userData: user(), record: undefined as never }));
  const saveBudget = vi.fn();
  const { store } = createBudgetStore({
    repository: {
      fetchBudgets: vi.fn(),
      fetchBudget: vi.fn(),
      saveBudget,
      deleteBudgetDoc: vi.fn(),
      createBudget,
    },
    acceptance: { acceptBudget: vi.fn(), withdrawBudgetAcceptance: vi.fn() },
    user: { canCreateBudget: () => true, setUserData: vi.fn() },
    drafts,
    ordinaryCreation: {
      enabled: false,
      blocked: true,
      blockedReason,
      capture: () => () => true,
      acknowledgeBudgetCreation: vi.fn(),
      inspect: vi.fn(),
    },
  });
  return { state: store.getState, items, createBudget, saveBudget };
}

it('un piloto configurado pero inválido bloquea Guardar sin volver al escritor anterior', async () => {
  const { state, items, createBudget, saveBudget } = blockedPilot();
  state().startDraft();
  const draft = state().draft;
  await expect(state().saveDraft()).rejects.toThrow(/no puede guardar presupuestos nuevos/);
  expect(createBudget).not.toHaveBeenCalled();
  expect(saveBudget).not.toHaveBeenCalled();
  expect(state().draft).toBe(draft);
  // A second attempt is refused the same way: the block is not a one-shot.
  await expect(state().saveDraft()).rejects.toThrow(/no puede guardar presupuestos nuevos/);
  expect(createBudget).not.toHaveBeenCalled();
  expect(items.has(key) || state().draft !== null).toBe(true);
});

it('el aviso de un piloto bloqueado lleva solo el código de diagnóstico', async () => {
  const { state, createBudget } = blockedPilot('script');
  state().startDraft();
  await expect(state().saveDraft()).rejects.toThrow(
    'Esta compilación de prueba no puede guardar presupuestos nuevos. El borrador sigue en el dispositivo. (código: script)',
  );
  expect(createBudget).not.toHaveBeenCalled();
});
