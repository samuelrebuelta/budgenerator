import { Linking } from 'react-native';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { coordinator, repositories } from '../src/state/stores';
import { openLegalDocument } from '../src/platform/webLinks';
import { setMockUser } from './helpers';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { appVariant: 'development', starterSetup: { mode: 'demo' } } } },
}));
jest.mock('../src/platform/bootstrap', () => ({}));

afterEach(() => jest.restoreAllMocks());

it('Demo informa en registro y no abre las páginas legales de producción', async () => {
  coordinator.resetSession(null);
  setMockUser(null);
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/register' });
  expect(
    await screen.findByText(/Los textos legales no se abren en esta demo local/),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('link', { name: 'condiciones de uso' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Privacidad' })).toBeNull();
  await openLegalDocument('condiciones');
  await openLegalDocument('privacidad');
  await openLegalDocument('aviso-legal');
  await openLegalDocument('cookies');
  expect(openURL).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('Email'), 'ana@example.test');
  await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'Reforma2026');
  await fireEvent.press(screen.getByRole('checkbox', { name: /solo usaré datos ficticios/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Registrarse' }));
  await waitFor(() =>
    expect(repositories.auth.signUpWithEmail).toHaveBeenCalledWith(
      'ana@example.test',
      'Reforma2026',
    ),
  );
  await waitFor(() =>
    expect(repositories.user.saveUserData).toHaveBeenCalledWith(
      'new-ana',
      expect.objectContaining({ email: 'ana@example.test' }),
      undefined,
    ),
  );
  expect(openURL).not.toHaveBeenCalled();
});
