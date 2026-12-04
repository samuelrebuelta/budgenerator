import { act, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { setMockUser } from './helpers';
import { coordinator, repositories } from '../src/state/stores';

it('off no admite /setup ni muestra una entrada manual en Ayuda', async () => {
  coordinator.resetSession(null);
  setMockUser({ uid: 'starter-off' });
  await renderRouter('./app', { initialUrl: '/setup?mode=onboarding' });
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
  expect(repositories.profile.fetchProfile).not.toHaveBeenCalledWith(
    'starter-off',
    'server',
    expect.any(Function),
  );
  await act(async () => router.push('/menu/help'));
  expect(await screen.findByLabelText('Buscar en ayuda')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Catálogo base por oficio' })).toBeNull();
});
