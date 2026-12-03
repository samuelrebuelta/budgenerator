import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator } from 'expo-image-manipulator';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { setSessionUid } from '@bg/app-core/session';
import { coordinator, repositories, useProfileStore } from '../src/state/stores';
import { setMockUser } from './helpers';

const profileSaveOptions = {
  assertCurrent: expect.any(Function),
  initialEmail: 'profile-test@example.com',
};

const legacyDraft = { name: 'Borrador anterior', cif: '', address: '', phone: '555', email: '' };
const savedProfile = { ...legacyDraft, name: 'Empresa guardada', email: 'contacto@example.test' };
const discardLabel = 'Descartar borrador y cargar el perfil guardado';

async function openLegacyProfile() {
  await renderRouter('./app', { initialUrl: '/menu/profile' });
  await screen.findByLabelText('Nombre de empresa');
  await act(async () =>
    useProfileStore.setState({ profile: legacyDraft, dirty: true, draftPatch: null }),
  );
  jest.mocked(repositories.profile.fetchProfile).mockClear();
  return jest.spyOn(Alert, 'alert');
}

async function askToDiscard(alert: jest.SpiedFunction<typeof Alert.alert>, choice: string) {
  await fireEvent.press(screen.getByRole('button', { name: discardLabel }));
  const action = alert.mock.lastCall?.[2]?.find((button) => button.text === choice);
  expect(action).toBeDefined();
  return action!;
}

beforeEach(() => {
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid: 'profile-test' });
  jest.clearAllMocks();
});

afterEach(() => {
  setNetworkOnline(true);
  jest.restoreAllMocks();
});

it('en off conserva el borrador al cancelar y recupera solo al confirmar, sin escribir', async () => {
  const alert = await openLegacyProfile();
  expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  const cancel = await askToDiscard(alert, 'Cancelar');
  await act(async () => cancel.onPress?.());
  expect(screen.getByLabelText('Nombre de empresa')).toHaveDisplayValue(legacyDraft.name);
  expect(repositories.profile.fetchProfile).not.toHaveBeenCalled();
  expect(repositories.profile.saveProfile).not.toHaveBeenCalled();

  jest.mocked(repositories.profile.fetchProfile).mockResolvedValueOnce(savedProfile);
  const confirm = await askToDiscard(alert, 'Descartar borrador');
  await act(async () => confirm.onPress?.());
  expect(repositories.profile.fetchProfile).toHaveBeenCalledWith(
    'profile-test',
    'server',
    expect.any(Function),
  );
  expect(screen.getByLabelText('Nombre de empresa')).toHaveDisplayValue(savedProfile.name);
  expect(screen.getByLabelText('Email')).toHaveDisplayValue(savedProfile.email);
  expect(repositories.profile.saveProfile).not.toHaveBeenCalled();
  expect(repositories.quoteEstimator.publishHostedPrivacyNotice).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('Nombre de empresa'), 'Empresa nueva');
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
  expect(repositories.profile.saveProfile).toHaveBeenCalledTimes(1);
  expect(repositories.profile.saveProfile).toHaveBeenCalledWith(
    'profile-test',
    { name: 'Empresa nueva' },
    profileSaveOptions,
  );
});

it('conserva el borrador si se pierde la red antes de confirmar o falla la lectura', async () => {
  const alert = await openLegacyProfile();
  const confirm = await askToDiscard(alert, 'Descartar borrador');
  await act(async () => setNetworkOnline(false));
  await act(async () => confirm.onPress?.());
  expect(repositories.profile.fetchProfile).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Nombre de empresa')).toHaveDisplayValue(legacyDraft.name);

  await act(async () => setNetworkOnline(true));
  jest.mocked(repositories.profile.fetchProfile).mockRejectedValueOnce(new Error('Sin servidor'));
  const retry = await askToDiscard(alert, 'Descartar borrador');
  await act(async () => retry.onPress?.());
  expect(await screen.findByText(/No se ha podido cargar el perfil guardado/)).toBeOnTheScreen();
  expect(screen.getByLabelText('Nombre de empresa')).toHaveDisplayValue(legacyDraft.name);
  expect(repositories.profile.saveProfile).not.toHaveBeenCalled();
});

it('una confirmación pendiente no lee ni modifica el perfil tras cambiar la revisión del UID', async () => {
  const alert = await openLegacyProfile();
  const confirm = await askToDiscard(alert, 'Descartar borrador');
  await act(async () => setSessionUid('profile-test'));
  await act(async () => confirm.onPress?.());
  expect(screen.getByLabelText('Nombre de empresa')).toHaveDisplayValue(legacyDraft.name);
  expect(repositories.profile.fetchProfile).not.toHaveBeenCalled();
  expect(repositories.profile.saveProfile).not.toHaveBeenCalled();
});

it('muestra el correo de contacto y lo escribe solo si se edita de forma explícita', async () => {
  jest.mocked(repositories.profile.fetchProfile).mockResolvedValueOnce(savedProfile);
  await renderRouter('./app', { initialUrl: '/menu/profile' });
  const email = await screen.findByLabelText('Email');
  expect(email).toHaveDisplayValue(savedProfile.email);
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
  expect(repositories.profile.saveProfile).not.toHaveBeenCalled();
  await fireEvent.changeText(email, 'profile-test@example.com');
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
  expect(repositories.profile.saveProfile).toHaveBeenCalledTimes(1);
  expect(repositories.profile.saveProfile).toHaveBeenCalledWith(
    'profile-test',
    { email: 'profile-test@example.com' },
    profileSaveOptions,
  );
});

it('valida la URL, bloquea sin conexión y guarda el nombre con aviso alojado', async () => {
  await renderRouter('./app', { initialUrl: '/menu/profile' });
  await fireEvent.changeText(await screen.findByLabelText('Nombre de empresa'), 'Reformas Sur');
  const url = screen.getByLabelText('URL del aviso de privacidad');
  const save = screen.getByRole('button', { name: 'Guardar' });
  await fireEvent.changeText(url, 'http://example.com');
  await fireEvent.press(save);
  expect(
    await screen.findByText('El aviso de privacidad debe tener una URL HTTPS válida.'),
  ).toBeOnTheScreen();
  await fireEvent.changeText(
    url,
    'https://budgenerator.web.app/aviso-privacidad/abcdefghijklmnopqrstuv',
  );
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(save);
  expect(repositories.profile.saveProfile).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(save);
  expect(await screen.findByText('Datos guardados')).toBeOnTheScreen();
  expect(repositories.profile.saveProfile).toHaveBeenCalledWith(
    'profile-test',
    {
      name: 'Reformas Sur',
      privacyPolicyUrl: 'https://budgenerator.web.app/aviso-privacidad/abcdefghijklmnopqrstuv',
    },
    profileSaveOptions,
  );
  expect(repositories.quoteEstimator.publishHostedPrivacyNotice).toHaveBeenCalledTimes(1);
});

it('muestra solo el aviso de error si no se publica el aviso de privacidad alojado', async () => {
  (repositories.quoteEstimator.publishHostedPrivacyNotice as jest.Mock).mockRejectedValueOnce(
    new Error('Publicación no disponible'),
  );
  await renderRouter('./app', { initialUrl: '/menu/profile' });
  await fireEvent.changeText(
    await screen.findByLabelText('URL del aviso de privacidad'),
    'https://budgenerator.web.app/aviso-privacidad/abcdefghijklmnopqrstuv',
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
  expect(await screen.findByText(/no se ha podido actualizar el aviso alojado/)).toBeOnTheScreen();
  expect(screen.queryByText('Datos guardados')).toBeNull();
});

it('no abre las fotos offline y explica qué hacer si se deniega el permiso', async () => {
  (ImagePicker.launchImageLibraryAsync as jest.Mock).mockRejectedValueOnce({
    code: 'ERR_MEDIA_LIBRARY_PERMISSIONS',
  });
  (ImagePicker.requestMediaLibraryPermissionsAsync as jest.Mock).mockResolvedValueOnce({
    granted: false,
  });
  await renderRouter('./app', { initialUrl: '/menu/profile' });
  const select = await screen.findByRole('button', { name: 'Subir logo' });
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(select);
  expect(ImagePicker.launchImageLibraryAsync).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(select);
  expect(await screen.findByText(/No se ha concedido acceso a las fotos/)).toBeOnTheScreen();
  expect(repositories.profile.saveProfile).not.toHaveBeenCalled();
});

it('elige un logo y solo lo elimina tras confirmar', async () => {
  (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: 'file:///logo.png', width: 100, height: 80 }],
  });
  (ImageManipulator.manipulate as jest.Mock).mockReturnValueOnce({
    resize: jest.fn().mockReturnThis(),
    renderAsync: async () => ({ saveAsync: async () => ({ base64: 'abc' }) }),
  });
  const alert = jest.spyOn(Alert, 'alert');
  await renderRouter('./app', { initialUrl: '/menu/profile' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Subir logo' }));
  expect(ImageManipulator.manipulate).toHaveBeenCalledWith('file:///logo.png');
  expect(await screen.findByText('Logo guardado')).toBeOnTheScreen();
  expect(repositories.profile.saveProfile).toHaveBeenLastCalledWith(
    'profile-test',
    { logo: 'data:image/webp;base64,abc' },
    profileSaveOptions,
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Eliminar logo' }));
  expect(repositories.profile.saveProfile).toHaveBeenCalledTimes(1);
  const confirm = alert.mock.calls[0]?.[2]?.find((button) => button.style === 'destructive');
  await act(async () => confirm?.onPress?.());
  expect(await screen.findByText('Logo eliminado')).toBeOnTheScreen();
  expect(repositories.profile.saveProfile).toHaveBeenLastCalledWith(
    'profile-test',
    { logo: '' },
    profileSaveOptions,
  );
});
