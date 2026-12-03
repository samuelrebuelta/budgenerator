import { Alert } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { createEmptyDocument } from '@bg/domain/construction-document';
import { coordinator, repositories, useBudgetStore } from '../src/state/stores';
import { setMockUser } from './helpers';

beforeEach(() => {
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid: 'unsaved-changes-test' });
});

afterEach(() => {
  jest.restoreAllMocks();
});

function captureDiscardPrompt() {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  return {
    alert,
    async answer(style: 'cancel' | 'destructive') {
      const button = alert.mock.lastCall?.[2]?.find((option) => option.style === style);
      expect(button).toBeDefined();
      await act(async () => button?.onPress?.());
    },
  };
}

it.each([
  ['Crear plantilla', 'new'],
  ['Editar plantilla', 'template-1'],
])(
  '%s: Atrás conserva los cambios al cancelar y sale una sola vez al confirmar',
  async (action, id) => {
    (repositories.template.fetchTemplates as jest.Mock).mockResolvedValueOnce([
      {
        id: 'template-1',
        document: createEmptyDocument('template', { name: 'Mi estructura' }),
        revision: 1,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ]);
    await renderRouter('./app', { initialUrl: '/budgets' });
    await screen.findByTestId('budgets-list');
    await fireEvent.press(screen.getAllByTestId('account-menu-button')[0]!);
    await fireEvent.press(await screen.findByText('Plantillas de presupuestos'));
    await fireEvent.press(await screen.findByRole('button', { name: action }));
    const name = await screen.findByLabelText('Nombre de la plantilla');
    await fireEvent.changeText(name, 'Cambios sin guardar');
    const { alert, answer } = captureDiscardPrompt();

    // UIKit draws the back button; exercise its event on the real Expo Router stack.
    await fireEvent(name, 'headerBackButtonClicked');
    expect(alert).toHaveBeenCalledTimes(1);
    await answer('cancel');
    expect(screen).toHavePathname(`/menu/template/${id}`);
    expect(screen.getByLabelText('Nombre de la plantilla')).toHaveProp(
      'value',
      'Cambios sin guardar',
    );

    await fireEvent(name, 'headerBackButtonClicked');
    expect(alert).toHaveBeenCalledTimes(2);
    await answer('destructive');
    expect(alert).toHaveBeenCalledTimes(2);
    expect(screen).toHavePathname('/menu/templates');
  },
);

it('Cerrar Menú pide confirmación si se está editando una plantilla con cambios', async () => {
  await renderRouter('./app', { initialUrl: '/budgets' });
  await screen.findByTestId('budgets-list');
  await fireEvent.press(screen.getAllByTestId('account-menu-button')[0]!);
  await fireEvent.press(await screen.findByRole('button', { name: 'Plantillas de presupuestos' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Crear plantilla' }));
  const name = await screen.findByLabelText('Nombre de la plantilla');
  await fireEvent.changeText(name, 'Plantilla sin guardar');
  const { alert, answer } = captureDiscardPrompt();

  await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.lastCall?.[1]).toBe('Perderás los cambios de esta plantilla.');
  await answer('cancel');
  expect(screen).toHavePathname('/menu/template/new');
  expect(screen.getByLabelText('Nombre de la plantilla')).toHaveProp(
    'value',
    'Plantilla sin guardar',
  );
  expect(screen.getByRole('button', { name: 'Guardar plantilla' })).toBeOnTheScreen();

  await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
  expect(alert).toHaveBeenCalledTimes(2);
  await answer('destructive');
  expect(alert).toHaveBeenCalledTimes(2);
  expect(screen).toHavePathname('/budgets');
});

it('Nuevo presupuesto: Atrás conserva el borrador al cancelar y lo descarta al confirmar', async () => {
  await renderRouter('./app', { initialUrl: '/budgets' });
  await fireEvent.press(await screen.findByTestId('budget-create-button'));
  const client = await screen.findByTestId('budget-client-name');
  await fireEvent.changeText(client, 'Cliente del borrador');
  const draft = useBudgetStore.getState().draft;
  const { alert, answer } = captureDiscardPrompt();

  await fireEvent(client, 'headerBackButtonClicked');
  expect(alert).toHaveBeenCalledTimes(1);
  await answer('cancel');
  expect(screen).toHavePathname('/budgets/new');
  expect(screen.getByTestId('budget-client-name')).toHaveProp('value', 'Cliente del borrador');
  expect(useBudgetStore.getState().draft).toBe(draft);

  await fireEvent(client, 'headerBackButtonClicked');
  expect(alert).toHaveBeenCalledTimes(2);
  await answer('destructive');
  expect(alert).toHaveBeenCalledTimes(2);
  expect(screen).toHavePathname('/budgets');
  expect(useBudgetStore.getState().draft).toBeNull();
});

it('Cerrar Menú tras descartar una plantilla conserva Proyectos y el borrador de Presupuestos', async () => {
  await renderRouter('./app', { initialUrl: '/budgets' });
  await fireEvent.press(await screen.findByTestId('budget-create-button'));
  const client = await screen.findByTestId('budget-client-name');
  await fireEvent.changeText(client, 'Cliente del borrador');
  const draft = useBudgetStore.getState().draft;
  const { alert, answer } = captureDiscardPrompt();

  // UIKit draws the tab bar. Fire its selection event without navigating to a URL.
  await fireEvent(client, 'tabSelected', {
    nativeEvent: { selectedScreenKey: 'projects', provenance: 1, actionOrigin: 'user' },
  });
  expect(screen).toHavePathname('/projects');
  const projects = await screen.findByTestId('projects-empty');
  // The budget editor has no menu button; Proyectos is the first rendered tab-root header.
  await fireEvent.press(screen.getAllByTestId('account-menu-button')[0]!);
  expect(screen).toHavePathname('/menu');
  await fireEvent.press(screen.getByRole('button', { name: 'Plantillas de presupuestos' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Crear plantilla' }));
  const name = await screen.findByLabelText('Nombre de la plantilla');
  await fireEvent.changeText(name, 'Plantilla sin guardar');
  await fireEvent(name, 'headerBackButtonClicked');
  expect(alert).toHaveBeenCalledTimes(1);
  await answer('destructive');
  expect(screen).toHavePathname('/menu/templates');
  await fireEvent(
    screen.getByRole('button', { name: 'Crear plantilla' }),
    'headerBackButtonClicked',
  );
  expect(screen).toHavePathname('/menu');
  expect(alert).toHaveBeenCalledTimes(1);
  alert.mockClear();

  await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
  expect(alert).not.toHaveBeenCalled();
  expect(screen).toHavePathname('/projects');
  expect(screen.getByTestId('projects-empty')).toBe(projects);

  await fireEvent(projects, 'tabSelected', {
    nativeEvent: { selectedScreenKey: 'budgets', provenance: 2, actionOrigin: 'user' },
  });
  expect(screen).toHavePathname('/budgets/new');
  expect(screen.getByTestId('budget-client-name')).toBe(client);
  expect(client).toHaveProp('value', 'Cliente del borrador');
  expect(useBudgetStore.getState().draft).toBe(draft);
  expect(alert).not.toHaveBeenCalled();
});
