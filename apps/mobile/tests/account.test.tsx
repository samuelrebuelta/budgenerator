import { Alert } from 'react-native';
import { createMMKV } from 'react-native-mmkv';
import { getAuth, signOut } from '@react-native-firebase/auth';
import { OFFLINE_TASK_OPS_KEY } from '../src/features/projects/offlineTasks';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { toastStore } from '@bg/app-core/toast';
import { prepareProjectSnapshot } from '@bg/domain/project/conversion';
import { calculateProjectProgress } from '@bg/domain/project/progress';
import type { ProjectDetail } from '@bg/domain/project/types';
import type { TaskCompletionReceipt } from '@bg/firebase-api/project';
import * as Haptics from 'expo-haptics';
import * as sessionReset from '../src/platform/sessionReset';
import { existingUserStorage, userStorage } from '../src/platform/userStorage';
import { coordinator, offlineTasks, repositories, useAuthStore } from '../src/state/stores';
import { budget } from '../../../packages/domain/tests/fixtures';
import { emitAuthUser, fakeUser, setMockUser } from './helpers';

jest.mock(
  'react-native/Libraries/Components/Switch/AndroidSwitchNativeComponent',
  () => require('./androidSwitchMock').default,
);

beforeEach(() => {
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid: 'account-test' });
  jest.clearAllMocks();
});

afterEach(() => {
  setNetworkOnline(true);
  jest.restoreAllMocks();
});

it.each(['logout', 'RGPD'])(
  'no autoriza %s de A contra B con su claim pendiente',
  async (action) => {
    const reset = jest.spyOn(sessionReset, 'resetSession');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    const erase = action === 'RGPD';
    await renderRouter('./app', { initialUrl: erase ? '/menu/delete-account' : '/menu/account' });
    if (erase) {
      await fireEvent.changeText(await screen.findByLabelText('Contraseña actual'), 'Anterior1');
      await fireEvent.changeText(screen.getByLabelText('Escribe BORRAR'), 'BORRAR');
    }
    const submit = await screen.findByRole('button', {
      name: erase ? 'Borrar cuenta definitivamente' : 'Cerrar sesión',
    });
    const b = 'pending-claim-b';
    userStorage(b).set('marker', 'privado de B');
    let finishClaim!: (admin: boolean) => void;
    jest
      .mocked(repositories.auth.readAdminClaim)
      .mockImplementationOnce(() => new Promise((resolve) => (finishClaim = resolve)));
    reset.mockClear();
    await act(async () => emitAuthUser(fakeUser(b)));
    expect(useAuthStore.getState().user?.uid).toBe('account-test');
    expect(getAuth().currentUser?.uid).toBe(b);
    try {
      await fireEvent.press(submit);
      expect(repositories.auth.deleteAccount).not.toHaveBeenCalled(); // Includes reauthentication.
      expect(signOut).not.toHaveBeenCalled();
      expect(reset).not.toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
      expect(getAuth().currentUser?.uid).toBe(b);
      expect(userStorage(b).getString('marker')).toBe('privado de B');
    } finally {
      await act(async () => finishClaim(false));
    }
  },
);

it('cambia la contraseña solo si cumple las reglas y coincide', async () => {
  await renderRouter('./app', { initialUrl: '/menu/change-password' });
  const current = await screen.findByLabelText('Contraseña actual');
  await fireEvent.changeText(current, 'Anterior1');
  await fireEvent.changeText(screen.getByLabelText('Nueva contraseña'), 'Reforma2026');
  expect(screen.getByLabelText('Mínimo 8 caracteres: cumplido')).toBeOnTheScreen();
  const submit = screen.getByRole('button', { name: 'Cambiar contraseña' });
  expect(submit).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Confirmar nueva contraseña'), 'Reforma2026');
  await fireEvent.press(submit);
  expect(repositories.auth.changePassword).toHaveBeenCalledWith('Anterior1', 'Reforma2026');
  expect(await screen.findByText('Contraseña actualizada')).toBeOnTheScreen();
});

it.each([
  ['auth/wrong-password', 'La contraseña actual no es correcta'],
  ['auth/invalid-credential', 'La contraseña actual no es correcta'],
  ['auth/too-many-requests', 'Demasiados intentos. Espera unos minutos.'],
])('muestra un error recuperable para %s y no envía offline', async (code, message) => {
  (repositories.auth.changePassword as jest.Mock).mockRejectedValueOnce({ code });
  await renderRouter('./app', { initialUrl: '/menu/change-password' });
  await fireEvent.changeText(await screen.findByLabelText('Contraseña actual'), 'Anterior1');
  await fireEvent.changeText(screen.getByLabelText('Nueva contraseña'), 'Reforma2026');
  await fireEvent.changeText(screen.getByLabelText('Confirmar nueva contraseña'), 'Reforma2026');
  const submit = screen.getByRole('button', { name: 'Cambiar contraseña' });
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(submit);
  expect(repositories.auth.changePassword).not.toHaveBeenCalled();
  expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Warning);
  expect(toastStore.getState().toast?.message).toContain('Sin conexión');
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(submit);
  expect(await screen.findByText(message)).toBeOnTheScreen();
});

it('muestra el plan sin compra y permite configurar avisos y revocar un dispositivo', async () => {
  (repositories.notifications.getNotificationSettings as jest.Mock).mockResolvedValueOnce({
    preferences: { pushEnabled: false },
    devices: [
      {
        installationId: 'old-device',
        enabled: true,
        lastSeenAt: null,
        createdAt: null,
        recoveryRequired: false,
      },
    ],
  });
  await renderRouter('./app', { initialUrl: '/menu/account' });
  const toggle = await screen.findByRole('switch', { name: 'Avisos push' });
  expect(screen.getByText('Plan Gratuito')).toBeOnTheScreen();
  expect(screen.queryByText(/€|comprar|hazte premium/i)).toBeNull();
  expect(toggle).not.toBeChecked();
  await fireEvent(toggle, 'change', { nativeEvent: { value: true } });
  expect(repositories.notifications.setNotificationPreferences).toHaveBeenCalledWith({
    pushEnabled: true,
  });
  await waitFor(() => expect(toggle).toBeChecked());
  await fireEvent.press(screen.getByRole('button', { name: 'Revocar' }));
  expect(repositories.notifications.revokePushDevice).toHaveBeenCalledWith('old-device');
  expect(await screen.findByText('No hay dispositivos vinculados.')).toBeOnTheScreen();
});

it('bloquea el borrado offline y requiere BORRAR literal antes de limpiar la sesión', async () => {
  const reset = jest.spyOn(sessionReset, 'resetSession');
  let finishDelete!: () => void;
  const deleting = new Promise<void>((resolve) => {
    finishDelete = resolve;
  });
  jest
    .mocked(repositories.auth.deleteAccount)
    .mockImplementationOnce(async (_pass, beforeDispatch) => {
      beforeDispatch?.('account-test');
      emitAuthUser(null);
      await deleting;
    });
  await renderRouter('./app', { initialUrl: '/menu/delete-account' });
  await fireEvent.changeText(await screen.findByLabelText('Contraseña actual'), 'Anterior1');
  const submit = screen.getByRole('button', { name: 'Borrar cuenta definitivamente' });
  userStorage('account-test').set('private-test-marker', 'saved');
  await fireEvent.changeText(screen.getByLabelText('Escribe BORRAR'), 'borrar');
  expect(submit).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Escribe BORRAR'), 'BORRAR');
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(submit);
  expect(repositories.auth.deleteAccount).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(submit);
  expect(repositories.auth.deleteAccount).toHaveBeenCalledWith('Anterior1', expect.any(Function), {
    uid: 'account-test',
    isCurrent: expect.any(Function),
  });
  const resetsBeforeDeleteReturns = reset.mock.calls.length;
  await act(async () => finishDelete());
  await waitFor(() => expect(screen).toHavePathname('/login'));
  expect(resetsBeforeDeleteReturns).toBe(0);
  expect(reset.mock.calls).toEqual([
    ['account-test', undefined, { canSignOut: expect.any(Function) }],
  ]);
  expect(userStorage('account-test').getString('private-test-marker')).toBeUndefined();
});

it('no limpia la sesión si falla la reautenticación de cuenta', async () => {
  const reset = jest.spyOn(sessionReset, 'resetSession');
  (repositories.auth.deleteAccount as jest.Mock).mockRejectedValueOnce({
    code: 'auth/wrong-password',
  });
  await renderRouter('./app', { initialUrl: '/menu/delete-account' });
  await fireEvent.changeText(await screen.findByLabelText('Contraseña actual'), 'Anterior1');
  userStorage('account-test').set('private-test-marker', 'saved');
  await fireEvent.changeText(screen.getByLabelText('Escribe BORRAR'), 'BORRAR');
  await fireEvent.press(screen.getByRole('button', { name: 'Borrar cuenta definitivamente' }));
  expect(await screen.findByText('La contraseña actual no es correcta')).toBeOnTheScreen();
  expect(screen).toHavePathname('/menu/delete-account');
  expect(reset).not.toHaveBeenCalled();
  expect(userStorage('account-test').getString('private-test-marker')).toBe('saved');
  expect(createMMKV({ id: 'device-session' }).getString('session.pendingWipe')).toBeUndefined();
});

it('reintenta la limpieza desde el guard de sesión sin volver a borrar la cuenta', async () => {
  let uidAtReset: string | null | undefined;
  const reset = jest.spyOn(sessionReset, 'resetSession').mockImplementationOnce(async () => {
    uidAtReset = coordinator.sessionStore.getState().uid;
    throw new sessionReset.SessionResetError([]);
  });
  await renderRouter('./app', { initialUrl: '/menu/delete-account' });
  await fireEvent.changeText(await screen.findByLabelText('Contraseña actual'), 'Anterior1');
  await fireEvent.changeText(screen.getByLabelText('Escribe BORRAR'), 'BORRAR');
  await fireEvent.press(screen.getByRole('button', { name: 'Borrar cuenta definitivamente' }));
  expect(
    await screen.findByText('No se ha podido borrar la sesión anterior de este dispositivo.'),
  ).toBeOnTheScreen();
  expect(uidAtReset).toBeNull();
  expect(reset).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
  await waitFor(() => expect(screen).toHavePathname('/login'));
  expect(reset).toHaveBeenCalledTimes(2);
  expect(reset).toHaveBeenLastCalledWith('account-test', undefined, {
    canSignOut: expect.any(Function),
  });
  expect(repositories.auth.deleteAccount).toHaveBeenCalledTimes(1);
});

it('reintenta el cierre de Auth del UID borrado sin repetir el borrado remoto', async () => {
  // The RGPD callable completed; D3 owns the sign-out and its retry.
  jest.mocked(repositories.auth.deleteAccount).mockResolvedValueOnce(undefined);
  const nativeSignOut = jest.mocked(signOut).mockRejectedValueOnce(new Error('auth no disponible'));
  await renderRouter('./app', { initialUrl: '/menu/delete-account' });
  await fireEvent.changeText(await screen.findByLabelText('Contraseña actual'), 'Anterior1');
  await fireEvent.changeText(screen.getByLabelText('Escribe BORRAR'), 'BORRAR');
  await fireEvent.press(screen.getByRole('button', { name: 'Borrar cuenta definitivamente' }));

  await fireEvent.press(await screen.findByRole('button', { name: 'Reintentar' }));
  await waitFor(() => expect(screen).toHavePathname('/login'));
  expect(nativeSignOut).toHaveBeenCalledTimes(2);
  expect(repositories.auth.deleteAccount).toHaveBeenCalledTimes(1);
});

it.each([
  ['functions/unauthenticated', 'recent_login_required'],
  ['unauthenticated', 'recent_login_required'],
  ['functions/permission-denied', 'account_uid_mismatch'],
  ['permission-denied', 'account_uid_mismatch'],
  ['functions/invalid-argument', 'account_delete_invalid_payload'],
  ['invalid-argument', 'account_delete_invalid_payload'],
])('conserva la sesión ante un rechazo confirmado previo (%s)', async (code, reason) => {
  const reset = jest.spyOn(sessionReset, 'resetSession');
  jest
    .mocked(repositories.auth.deleteAccount)
    .mockImplementationOnce(async (_pass, beforeDispatch) => {
      beforeDispatch?.('account-test');
      throw { code, details: { reason } };
    });
  await renderRouter('./app', { initialUrl: '/menu/delete-account' });
  userStorage('account-test').set('private-test-marker', 'saved');
  await fireEvent.changeText(await screen.findByLabelText('Contraseña actual'), 'Anterior1');
  await fireEvent.changeText(screen.getByLabelText('Escribe BORRAR'), 'BORRAR');
  await fireEvent.press(screen.getByRole('button', { name: 'Borrar cuenta definitivamente' }));

  expect(
    await screen.findByText(
      code.endsWith('unauthenticated')
        ? /Por seguridad, vuelve a introducir tu contraseña/
        : /No se ha podido borrar la cuenta/,
    ),
  ).toBeOnTheScreen();
  expect(screen).toHavePathname('/menu/delete-account');
  expect(reset).not.toHaveBeenCalled();
  expect(userStorage('account-test').getString('private-test-marker')).toBe('saved');
  expect(createMMKV({ id: 'device-session' }).getString('session.pendingWipe')).toBeUndefined();
});

it('ante una respuesta ambigua limpia la sesión sin indicar éxito ni repetir el borrado remoto', async () => {
  const remote = jest.mocked(repositories.auth.deleteAccount);
  remote.mockImplementationOnce(async (_pass, beforeDispatch) => {
    beforeDispatch?.('account-test');
    throw { code: 'functions/deadline-exceeded' };
  });
  await renderRouter('./app', { initialUrl: '/menu/delete-account' });
  userStorage('account-test').set('private-test-marker', 'saved');
  await fireEvent.changeText(await screen.findByLabelText('Contraseña actual'), 'Anterior1');
  await fireEvent.changeText(screen.getByLabelText('Escribe BORRAR'), 'BORRAR');
  await fireEvent.press(screen.getByRole('button', { name: 'Borrar cuenta definitivamente' }));

  await waitFor(() => expect(screen).toHavePathname('/login'));
  expect(
    await screen.findByText(/No se ha podido confirmar el borrado de la cuenta/),
  ).toBeOnTheScreen();
  expect(existingUserStorage('account-test')).toBeNull();
  expect(signOut).toHaveBeenCalledTimes(1);
  expect(remote).toHaveBeenCalledTimes(1);
});

it('permite cancelar y conservar partidas o descartarlas junto con los demás datos D3', async () => {
  const reset = jest.spyOn(sessionReset, 'resetSession');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await renderRouter('./app', { initialUrl: '/menu/account' });
  const button = await screen.findByRole('button', { name: 'Cerrar sesión' });
  const uid = 'account-test';
  const storage = userStorage(uid);
  await act(async () => {
    setNetworkOnline(false);
    offlineTasks.enqueue(
      { projectId: 'p', workItemId: 'w', taskId: 't' },
      {
        completed: true,
        completionDate: '2026-11-14T09:00:00.000Z',
      },
    );
    storage.set('private-test-marker', 'saved');
  });
  const answer = async (label: string) => {
    const callback = alert.mock.lastCall?.[2]?.find((entry) => entry.text === label)?.onPress;
    expect(callback).toBeDefined();
    await act(async () => {
      callback?.();
    });
  };
  const openDiscard = async () => {
    await fireEvent.press(button);
    await waitFor(() =>
      expect(alert.mock.lastCall?.[1]).toBe(
        'Hay partidas pendientes de sincronizar. Si cierras sesión, se perderán los cambios que aún no se hayan enviado.',
      ),
    );
  };
  await openDiscard();
  await answer('Cancelar');
  expect(screen).toHavePathname('/menu/account');
  expect(offlineTasks.store.getState().ops['p::w::t']).toBeDefined();
  expect(storage.getString(OFFLINE_TASK_OPS_KEY)).toContain('p::w::t');
  expect(reset).not.toHaveBeenCalled();
  await openDiscard();
  await answer('Descartar y cerrar sesión');
  await waitFor(() => expect(screen).toHavePathname('/login'));
  expect(reset).toHaveBeenCalledWith(uid, undefined, { canSignOut: expect.any(Function) });
  expect(offlineTasks.store.getState().ops).toEqual({});
  expect(userStorage(uid).getString(OFFLINE_TASK_OPS_KEY)).toBeUndefined();
  expect(userStorage(uid).getString('private-test-marker')).toBeUndefined();
});

it('sincroniza un envío rápido antes de pedir el cierre de sesión sin ofrecer descarte', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const date = '2026-11-14T09:00:00.000Z';
  const { project, workItems } = prepareProjectSnapshot(
    { ...budget(), acceptedAt: date },
    'p',
    date,
  );
  const detail: ProjectDetail = {
    ...project,
    workItems,
    assignments: [],
    supplements: [],
    supplementVoids: [],
  };
  const item = workItems[0]!;
  const workItem = { ...item, tasks: item.tasks.map((task) => ({ ...task, completedAt: date })) };
  const mutation: TaskCompletionReceipt = {
    project: { ...project, ...calculateProjectProgress([workItem]), completedAt: date },
    workItem,
    completed: Object.fromEntries(item.tasks.map(({ id }) => [id, date])),
    structure: detail,
  };
  jest.spyOn(repositories.project, 'fetchProjectForTaskConfirmation').mockResolvedValueOnce({
    ...detail,
    ...mutation.project,
    workItems: [workItem],
  });
  (repositories.project.setTaskCompletion as jest.Mock).mockImplementationOnce(
    () => new Promise((resolve) => setTimeout(() => resolve(mutation), 100)),
  );
  await renderRouter('./app', { initialUrl: '/menu/account' });
  const button = await screen.findByRole('button', { name: 'Cerrar sesión' });
  jest.useFakeTimers();
  try {
    await act(async () => {
      offlineTasks.enqueue(
        { projectId: project.id, workItemId: item.id, taskId: item.tasks[0]!.id },
        { completed: true, completionDate: date },
      );
    });
    await fireEvent.press(button);
    expect(alert).not.toHaveBeenCalled();

    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(offlineTasks.store.getState().ops).toEqual({});
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.lastCall?.[2]?.map(({ text }) => text)).toEqual([
      'Cancelar',
      'Cerrar sesión',
    ]);
    await act(async () => alert.mock.lastCall?.[2]?.[0]?.onPress?.());
  } finally {
    jest.useRealTimers();
  }
});
