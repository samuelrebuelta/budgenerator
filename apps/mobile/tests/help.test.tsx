import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { coordinator } from '../src/state/stores';
import { setMockUser } from './helpers';

it('busca sin tildes, despliega los pasos y abre Mi empresa en la app', async () => {
  coordinator.resetSession(null);
  setMockUser({ uid: 'help-test' });
  await renderRouter('./app', { initialUrl: '/menu/help' });
  const search = await screen.findByLabelText('Buscar en ayuda');
  expect(screen.getByText('Primeros pasos')).toBeOnTheScreen();
  await act(async () => setNetworkOnline(false));
  try {
    await fireEvent.changeText(search, 'como añado mi empresa');
    expect(screen.queryByText('Primeros pasos')).toBeNull();
    const topic = screen.getByRole('button', { name: 'Empresa y perfil' });
    const question = { name: '¿Cómo añado mi empresa y el logo?' };
    await fireEvent.press(topic);
    expect(screen.queryByRole('button', question)).toBeNull();
    await fireEvent.press(topic);
    await fireEvent.press(screen.getByRole('button', question));
    expect(screen.getByText('Sube tu logo y revisa la vista previa.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Completar mi empresa' }));
    await waitFor(() => expect(screen).toHavePathname('/menu/profile'));
  } finally {
    await act(async () => setNetworkOnline(true));
  }
});

it('busca en los pasos que se muestran en la app y no en el texto de la PWA', async () => {
  coordinator.resetSession(null);
  setMockUser({ uid: 'help-test' });
  await renderRouter('./app', { initialUrl: '/menu/help' });
  const search = await screen.findByLabelText('Buscar en ayuda');
  await fireEvent.changeText(search, 'borrador');
  const question = { name: '¿Qué hago si falla el guardado o no tengo conexión?' };
  await fireEvent.press(screen.getByRole('button', question));
  expect(screen.getByText(/trabajar en un borrador de presupuesto/)).toBeOnTheScreen();
  await fireEvent.changeText(search, 'PWA');
  expect(screen.queryByRole('button', question)).toBeNull();
  expect(screen.getByText('Sin resultados')).toBeOnTheScreen();
});
