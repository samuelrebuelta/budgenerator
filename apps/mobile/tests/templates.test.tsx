import { Alert } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { createEmptyDocument, projectWorkItems } from '@bg/domain/construction-document';
import { coordinator, repositories, useBudgetStore } from '../src/state/stores';
import { setMockUser } from './helpers';
import { budgetRecord } from '../../../packages/domain/tests/fixtures';

beforeEach(() => {
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid: 'templates-test' });
  jest.clearAllMocks();
});
afterEach(() => {
  setNetworkOnline(true);
  jest.restoreAllMocks();
});

const template = {
  id: 'template-1',
  document: createEmptyDocument('template', { name: 'Mi estructura' }),
  revision: 1,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};

it('crea una plantilla sin modificar el borrador de presupuestos', async () => {
  await renderRouter('./app', { initialUrl: '/menu/templates' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Crear plantilla' }));
  await fireEvent.changeText(
    await screen.findByLabelText('Nombre de la plantilla'),
    'Reforma de baño',
  );
  const save = screen.getByRole('button', { name: 'Guardar plantilla' });
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(save);
  expect(repositories.template.createTemplate).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(save);
  expect(await screen.findByText('Reforma de baño')).toBeOnTheScreen();
  expect(useBudgetStore.getState().draft).toBeNull();
});

it('usa una plantilla sin conexión y abre un borrador local', async () => {
  (repositories.template.fetchTemplates as jest.Mock).mockResolvedValueOnce([template]);
  await renderRouter('./app', { initialUrl: '/menu/templates' });
  const use = await screen.findByRole('button', { name: 'Usar plantilla' });
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(use);
  await waitFor(() => expect(screen).toHavePathname('/budgets/new'));
  expect(useBudgetStore.getState().draft?.document.kind).toBe('budget');
  expect(repositories.budget.createBudget).not.toHaveBeenCalled();
});

it('edita una plantilla con capítulos y partidas sin tocar el borrador activo', async () => {
  (repositories.template.fetchTemplates as jest.Mock).mockResolvedValueOnce([template]);
  await renderRouter('./app', { initialUrl: '/menu/templates' });
  const edit = await screen.findByRole('button', { name: 'Editar plantilla' });
  await act(async () => useBudgetStore.getState().startDraft());
  const draft = useBudgetStore.getState().draft;
  await fireEvent.press(edit);
  await fireEvent.changeText(
    await screen.findByLabelText('Nombre de la plantilla'),
    'Estructura actualizada',
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Añadir capítulo' }));
  await fireEvent.changeText(screen.getByLabelText('Nombre del capítulo'), 'Instalaciones');
  await fireEvent.press(screen.getByRole('button', { name: 'Aplicar capítulo' }));
  expect(screen.getByRole('button', { name: 'Añadir partida' }).props.accessibilityHint).toBe(
    'Instalaciones',
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Añadir partida' }));
  await fireEvent.changeText(screen.getByLabelText('Descripción'), 'Toma eléctrica');
  await fireEvent.press(screen.getByRole('button', { name: 'Aplicar partida' }));
  expect(screen.getByRole('button', { name: 'Quitar partida' }).props.accessibilityHint).toBe(
    'Toma eléctrica',
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar plantilla' }));
  expect(await screen.findByText('Estructura actualizada')).toBeOnTheScreen();
  expect(screen.getByText('1 capítulo · 1 partida')).toBeOnTheScreen();
  const persisted = (repositories.template.saveTemplate as jest.Mock).mock.calls[0]?.[1];
  expect(projectWorkItems(persisted.document)).toEqual([
    expect.objectContaining({
      name: 'Instalaciones',
      tasks: [expect.objectContaining({ description: 'Toma eléctrica' })],
    }),
  ]);
  expect(useBudgetStore.getState().draft).toBe(draft);
});

it('explica el error numérico de la partida y lo retira al corregirlo', async () => {
  await renderRouter('./app', { initialUrl: '/menu/templates' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Crear plantilla' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Añadir capítulo' }));
  await fireEvent.changeText(screen.getByLabelText('Nombre del capítulo'), 'Instalaciones');
  await fireEvent.press(screen.getByRole('button', { name: 'Aplicar capítulo' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Añadir partida' }));
  await fireEvent.changeText(screen.getByLabelText('Descripción'), 'Toma eléctrica');
  const quantity = screen.getByLabelText('Cantidad');
  const apply = screen.getByRole('button', { name: 'Aplicar partida' });
  const message = 'La cantidad, el precio y el coste deben ser iguales o mayores que cero.';
  await fireEvent.changeText(quantity, '-1');
  expect(screen.getByText(message)).toBeOnTheScreen();
  expect(apply).toBeDisabled();
  await fireEvent.changeText(quantity, '0');
  expect(screen.queryByText(message)).toBeNull();
  expect(apply).toBeEnabled();
});

it('pide confirmación al borrar y bloquea incluso si la conexión se pierde al confirmar', async () => {
  (repositories.template.fetchTemplates as jest.Mock).mockResolvedValueOnce([template]);
  await renderRouter('./app', { initialUrl: '/menu/templates' });
  const remove = await screen.findByRole('button', { name: 'Eliminar plantilla' });
  const alert = jest.spyOn(Alert, 'alert');
  const confirm = () =>
    alert.mock.calls
      .at(-1)?.[2]
      ?.find((button) => button.style === 'destructive')
      ?.onPress?.();
  await fireEvent.press(remove);
  expect(repositories.template.deleteTemplateDoc).not.toHaveBeenCalled();
  await act(async () => {
    setNetworkOnline(false);
    confirm();
  });
  expect(repositories.template.deleteTemplateDoc).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(remove);
  await act(async () => confirm());
  expect(repositories.template.deleteTemplateDoc).toHaveBeenCalledWith(
    'templates-test',
    'template-1',
  );
  expect(await screen.findByText('Aún no tienes plantillas')).toBeOnTheScreen();
});

it('respeta la cuota gratuita al usar la plantilla y no ofrece comprar', async () => {
  (repositories.template.fetchTemplates as jest.Mock).mockResolvedValueOnce([template]);
  (repositories.user.fetchUserData as jest.Mock).mockResolvedValueOnce({
    uid: 'templates-test',
    email: 'templates-test@example.com',
    accountData: { plan: 'free', isAdmin: false },
    totalBudgetsCreated: 3,
  });
  await renderRouter('./app', { initialUrl: '/menu/templates' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Usar plantilla' }));
  expect(await screen.findByTestId('budget-limit-reached')).toBeOnTheScreen();
  expect(screen.queryByText(/€|comprar|hazte premium/i)).toBeNull();
  expect(screen).toHavePathname('/menu/templates');
  expect(useBudgetStore.getState().draft).toBeNull();
});

it('guarda un presupuesto como plantilla, sin copiar el cliente', async () => {
  (repositories.budget.fetchBudgets as jest.Mock).mockResolvedValueOnce([budgetRecord('b1')]);
  await renderRouter('./app', { initialUrl: '/budgets/b1' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Guardar como plantilla' }));
  await fireEvent.changeText(screen.getByLabelText('Nombre de la plantilla'), 'Mi base de pintura');
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar plantilla' }));
  expect(await screen.findByText('Plantilla guardada')).toBeOnTheScreen();
  expect(repositories.template.createTemplate).toHaveBeenCalledWith(
    'templates-test',
    expect.any(String),
    expect.objectContaining({
      kind: 'template',
      business: expect.objectContaining({ name: 'Mi base de pintura', clientName: '' }),
    }),
  );
});
