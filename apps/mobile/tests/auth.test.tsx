import { Alert, Linking } from 'react-native';
import { Text } from 'react-native';
import { createMMKV } from 'react-native-mmkv';
import { act, render } from '@testing-library/react-native';
import { signOut } from '@react-native-firebase/auth';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { LEGAL_TERMS_VERSION } from '@bg/domain/lib/legal';
import * as sessionReset from '../src/platform/sessionReset';
import { userStorage } from '../src/platform/userStorage';
import { LAST_TAB_KEY } from '../src/navigation/lastTab';
import { coordinator, repositories, useAuthStore } from '../src/state/stores';
import { SessionProvider, useSession } from '../src/session';
import { setMockUser } from './helpers';

beforeEach(() => {
  coordinator.resetSession(null);
  useAuthStore.setState({ user: null, loading: true, error: null, emailVerified: false });
  jest.clearAllMocks();
});

const STRONG_PASSWORD = 'Reforma2026';

it.each(['signIn', 'signUp'] as const)(
  'reconcilia al mismo Auth si %s falla mientras D3 esperaba',
  async (method) => {
    const disk = createMMKV({ id: 'device-session' });
    disk.set('session.lastUid', 'old-device-user');
    setMockUser({ uid: 'still-signed-in' });
    let finishReset!: () => void;
    const reset = jest
      .spyOn(sessionReset, 'resetSession')
      .mockImplementationOnce(() => new Promise<void>((resolve) => (finishReset = resolve)));
    const auth =
      method === 'signIn' ? repositories.auth.signInWithEmail : repositories.auth.signUpWithEmail;
    jest.mocked(auth).mockImplementationOnce(async () => {
      // An ID token refresh may replace the SDK snapshot without emitting onAuthStateChanged.
      if (method === 'signUp') setMockUser({ uid: 'still-signed-in' });
      throw { code: 'auth/invalid-credential' };
    });
    function Probe() {
      const { uid, deviceReady } = useSession();
      return <Text>{deviceReady ? `Listo ${uid}` : `Pendiente ${uid}`}</Text>;
    }
    try {
      await render(
        <SessionProvider>
          <Probe />
        </SessionProvider>,
      );
      await waitFor(() => expect(reset).toHaveBeenCalledTimes(1));
      expect(screen.getByText('Pendiente still-signed-in')).toBeOnTheScreen();
      await act(async () => {
        await useAuthStore.getState()[method]('same@example.com', STRONG_PASSWORD);
      });
      await act(async () => finishReset());
      expect(await screen.findByText('Listo still-signed-in')).toBeOnTheScreen();
      expect(disk.getString('session.lastUid')).toBe('still-signed-in');
    } finally {
      finishReset?.();
      reset.mockRestore();
    }
  },
);

describe('registro', () => {
  it('exige aceptar las condiciones y guarda la versión aceptada al crear la cuenta', async () => {
    setMockUser(null);
    await renderRouter('./app', { initialUrl: '/register' });

    await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.com');
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), STRONG_PASSWORD);
    const submit = screen.getByRole('button', { name: 'Registrarse' });
    expect(submit).toBeDisabled();

    // The legal texts open on the web in the system browser.
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await fireEvent.press(screen.getByText('condiciones de uso'));
    expect(openURL).toHaveBeenCalledWith('https://budgenerator.web.app/legal/condiciones');

    await fireEvent.press(
      screen.getByRole('checkbox', {
        name: 'He leído y acepto las condiciones de uso y la política de privacidad',
      }),
    );
    expect(submit).toBeEnabled();
    await fireEvent.press(submit);

    await waitFor(() =>
      expect(repositories.auth.signUpWithEmail).toHaveBeenCalledWith(
        'ana@example.com',
        STRONG_PASSWORD,
      ),
    );
    expect(await screen.findByTestId('email-verification-notice')).toBeOnTheScreen();
    expect(repositories.user.saveUserData).toHaveBeenCalledWith(
      'new-ana',
      expect.objectContaining({ uid: 'new-ana', email: 'ana@example.com' }),
      LEGAL_TERMS_VERSION,
    );
  });

  it('no deja registrarse con una contraseña que no cumple los requisitos', async () => {
    setMockUser(null);
    await renderRouter('./app', { initialUrl: '/register' });

    await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.com');
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'corta');
    await fireEvent.press(screen.getByRole('checkbox'));
    expect(screen.getByRole('button', { name: 'Registrarse' })).toBeDisabled();
    expect(screen.getByLabelText('Mínimo 8 caracteres: pendiente')).toBeOnTheScreen();
  });
});

describe('login', () => {
  it('muestra los mensajes de error de la web', async () => {
    setMockUser(null);
    (repositories.auth.signInWithEmail as jest.Mock).mockRejectedValueOnce({
      code: 'auth/invalid-credential',
    });
    await renderRouter('./app', { initialUrl: '/login' });

    await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.com');
    await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'mala');
    await fireEvent.press(screen.getByRole('button', { name: 'Entrar' }));

    expect(await screen.findByText('Email o contraseña incorrectos')).toBeOnTheScreen();
    expect(screen).toHavePathname('/login');
  });
});

describe('recuperar contraseña', () => {
  it('envía el enlace al email del login y muestra los textos de la web', async () => {
    setMockUser(null);
    await renderRouter('./app', { initialUrl: '/login' });
    await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.com');
    await fireEvent.press(screen.getByRole('button', { name: '¿Olvidaste tu contraseña?' }));

    expect(await screen.findByLabelText('Email')).toHaveDisplayValue('ana@example.com');
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar enlace' }));

    expect(repositories.auth.sendPasswordReset).toHaveBeenCalledWith('ana@example.com');
    expect(
      await screen.findByText(
        'Se ha enviado un email con instrucciones para restablecer tu contraseña. Revisa tu bandeja de entrada.',
      ),
    ).toBeOnTheScreen();
  });
});

describe('cerrar sesión (D3)', () => {
  it('muestra Reintentar si Auth falla con el mismo UID sin volver a cargar sus stores', async () => {
    const nativeSignOut = jest
      .mocked(signOut)
      .mockRejectedValueOnce(new Error('auth no disponible'));
    const load = jest.spyOn(coordinator, 'loadSession');
    const reset = jest.spyOn(sessionReset, 'resetSession');
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    setMockUser({ uid: 'retry-signout' });
    await renderRouter('./app', { initialUrl: '/menu/account' });
    const close = await screen.findByRole('button', { name: 'Cerrar sesión' });
    load.mockClear();
    await fireEvent.press(close);

    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    expect(screen.queryByTestId('account-email')).toBeNull();
    expect(nativeSignOut).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    await fireEvent.press(retry);
    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(reset).toHaveBeenCalledTimes(2);
    expect(nativeSignOut).toHaveBeenCalledTimes(2);
    expect(load).not.toHaveBeenCalled();
    load.mockRestore();
    reset.mockRestore();
  });

  it('borra la cuenta del dispositivo con resetSession y vuelve al login', async () => {
    const reset = jest.spyOn(sessionReset, 'resetSession');
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    setMockUser({ uid: 'leaving' });
    await renderRouter('./app', { initialUrl: '/' });
    await screen.findByTestId('budgets-list');
    expect(userStorage('leaving').getString(LAST_TAB_KEY)).toBe('budgets');

    // Every tab stack has its header mounted; the first account button is Presupuestos'.
    await fireEvent.press(screen.getAllByRole('button', { name: 'Menú de la cuenta' })[0]!);
    await fireEvent.press(await screen.findByRole('button', { name: 'Mi cuenta' }));
    expect(await screen.findByTestId('account-email')).toHaveTextContent('leaving@example.com');
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar sesión' }));

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(reset).toHaveBeenCalledWith('leaving', undefined, { canSignOut: expect.any(Function) });
    // MMKV of the UID (last tab included) is gone.
    expect(userStorage('leaving').getString(LAST_TAB_KEY)).toBeUndefined();
  });
});
