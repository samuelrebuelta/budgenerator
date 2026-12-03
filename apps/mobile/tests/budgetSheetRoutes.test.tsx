import type { PropsWithChildren } from 'react';
import { router } from 'expo-router';
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import {
  ProtectedBudgetBinding,
  type ProtectedBudgetDependencies,
} from '../src/platform/protectedBudgetBinding';
import { coordinator, repositories, useBudgetStore, useSessionStore } from '../src/state/stores';
import { setMockUser } from './helpers';

const uid = 'sheet-routes';

beforeEach(() => {
  coordinator.resetSession(null);
  setMockUser({ uid });
  jest.clearAllMocks();
});

it.each(['chapter', 'item', 'structure'] as const)(
  'el enlace directo de la hoja protegida %s se cierra sin binding',
  async (sheet) => {
    const app = await renderRouter('./app', { initialUrl: `/budgets/bc3-draft/${sheet}` });
    expect(
      await screen.findByText('Esta hoja del borrador protegido BC3 no está disponible.'),
    ).toBeOnTheScreen();
    expect(app.getSegments()).toContain('bc3-draft');
    expect(app.getSegments()).not.toContain('[budgetId]');
    expect(useBudgetStore.getState().draft).toBeNull();
    expect(repositories.budget.createBudget).not.toHaveBeenCalled();
  },
);

it.each(['chapter', 'item', 'structure'] as const)(
  'la hoja protegida %s no adopta un borrador de solicitud ni consulta el puerto aunque se inyecte',
  async (sheet) => {
    const resolveCallable = jest.fn(() => {
      throw Error('La hoja no debe resolver callables');
    });
    const readStorage = jest.fn(() => ({ copies: [] }));
    const updateStorage = jest.fn(() => false);
    const value: ProtectedBudgetDependencies = {
      transport: {
        functions: { httpsCallable: resolveCallable },
        names: { status: 'status', newDraft: 'newDraft', commit: 'commit' },
        decodeDocument: () => null,
      },
      readAccess: () => ({ read: true, write: true }),
      subscribeAccess: () => () => {},
      storage: { read: readStorage, update: updateStorage },
    };
    const app = await renderRouter('./app', {
      initialUrl: '/budgets',
      wrapper: ({ children }: PropsWithChildren) => (
        <ProtectedBudgetBinding value={value}>{children}</ProtectedBudgetBinding>
      ),
    });
    await waitFor(() => expect(useSessionStore.getState().status).toBe('ready'));
    await act(async () =>
      useBudgetStore.getState().startDraftFromLead({
        id: 'lead-1',
        contact: { name: 'Cliente de la solicitud' },
      }),
    );
    const draft = useBudgetStore.getState().draft;
    expect(draft?.sourceLeadId).toBe('lead-1');
    await act(async () => router.push(`/budgets/bc3-draft/${sheet}?budgetId=new&leadId=lead-1`));
    expect(
      await screen.findByText('Esta hoja del borrador protegido BC3 no está disponible.'),
    ).toBeOnTheScreen();
    expect(app.getSegments()).toContain('bc3-draft');
    expect(app.getSegments()).not.toContain('[budgetId]');
    expect(useBudgetStore.getState().draft).toBe(draft);
    expect(resolveCallable).not.toHaveBeenCalled();
    expect(readStorage).not.toHaveBeenCalled();
    expect(updateStorage).not.toHaveBeenCalled();
    expect(repositories.budget.createBudget).not.toHaveBeenCalled();
    expect(repositories.budget.saveBudget).not.toHaveBeenCalled();
  },
);
