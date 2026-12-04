import { createMMKV } from 'react-native-mmkv';
import { getAuth, signOut } from '@react-native-firebase/auth';
import { OFFLINE_TASK_OPS_KEY } from '../src/features/projects/offlineTasks';
import * as copyRuntime from '../src/platform/bc3CopyRuntime.internal';
import * as firebasePlatform from '../src/platform/firebase';
import * as sessionReset from '../src/platform/sessionReset';
import { existingUserStorage, userStorage } from '../src/platform/userStorage';
import {
  deleteAccountAndWipe,
  deviceSessionUid,
  reconcileDeviceSession,
  signOutAndWipe,
} from '../src/session';
import { signOutForeignAccount } from '../src/session/deviceSession';
import { coordinator, repositories, useAuthStore } from '../src/state/stores';
import {
  createNativeSessionAuthority,
  nativeSessionAuthority,
} from '../src/session/nativeSessionAuthority';
import { emitAuthUser, fakeUser, setMockUser } from './helpers';

let stopAuth: (() => void) | undefined;

async function admit(user: ReturnType<typeof fakeUser>) {
  setMockUser(user);
  stopAuth = useAuthStore.getState().init();
  const session = await reconcileDeviceSession(user.uid);
  if (!session) throw new Error('D3 no admitió la sesión del test');
  return session;
}

afterEach(() => {
  stopAuth?.();
  stopAuth = undefined;
  jest.restoreAllMocks();
});

describe('cerca de copia BC3 en D3', () => {
  it('el logout termina sin esperar, pero la deuda desconocida bloquea la siguiente cuenta', async () => {
    const uid = 'copy-debt-a';
    const actor = await admit(fakeUser(uid));
    userStorage(uid).set('draft', 'privado');
    const debt = createNativeSessionAuthority({
      fenceCopy: () => undefined,
      readCopyIsolation: () => 'unknown',
    });
    jest
      .spyOn(nativeSessionAuthority, 'assertPrivateAdmission')
      .mockImplementation(debt.assertPrivateAdmission);

    await signOutAndWipe(actor, async () => true);
    expect(getAuth().currentUser).toBeNull();
    expect(existingUserStorage(uid)).toBeNull();
    await reconcileDeviceSession(null);
    setMockUser({ uid: 'copy-debt-b' });
    await expect(reconcileDeviceSession('copy-debt-b')).rejects.toThrow('aislamiento');
    expect(deviceSessionUid()).toBeNull();
  });

  it('un borrado despachado no cierra otra encarnación del mismo UID al responder', async () => {
    const a = fakeUser('copy-erase-replaced');
    const actor = await admit(a);
    jest.mocked(repositories.auth.deleteAccount).mockImplementationOnce(async (_, dispatch) => {
      dispatch?.(a.uid);
      emitAuthUser(fakeUser(a.uid, { email: 'new@example.com' }));
    });
    await deleteAccountAndWipe(actor, 'Anterior1');
    expect(getAuth().currentUser?.email).toBe('new@example.com');
    expect(deviceSessionUid()).toBeNull();
  });
  it('no cerca al cancelar y cerca antes del flush al aceptar, incluso si falla', async () => {
    const actor = await admit(fakeUser('copy-logout'));
    const fence = jest.spyOn(copyRuntime, 'fenceMobileBc3Copy');
    const flush = jest.spyOn(coordinator, 'prepareSignOut').mockImplementationOnce(async () => {
      expect(fence).toHaveBeenCalled();
      throw new Error('flush');
    });

    await signOutAndWipe(actor, async () => false);
    expect(fence).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
    await expect(signOutAndWipe(actor, async () => true)).rejects.toThrow('flush');
    expect(getAuth().currentUser?.uid).toBe('copy-logout');
  });

  it('descarta una confirmación antigua tras A→B→A en Auth', async () => {
    const a = fakeUser('copy-old-logout');
    const actor = await admit(a);
    const flush = jest.spyOn(coordinator, 'prepareSignOut');
    await signOutAndWipe(actor, async () => {
      emitAuthUser(fakeUser('copy-other'));
      emitAuthUser(a);
      return true;
    });
    expect(flush).not.toHaveBeenCalled();
    expect(getAuth().currentUser?.uid).toBe(a.uid);
  });

  it('no revive un logout previo al recuperar la misma cuenta tras un login fallido', async () => {
    const user = fakeUser('copy-recovered');
    const actor = await admit(user);
    const flush = jest.spyOn(coordinator, 'prepareSignOut');
    let answer!: (accepted: boolean) => void;
    let confirmed!: () => void;
    const showing = new Promise<void>((resolve) => (confirmed = resolve));
    const logout = signOutAndWipe(actor, () => {
      confirmed();
      return new Promise((resolve) => (answer = resolve));
    });
    await showing;
    jest
      .mocked(repositories.auth.signInWithEmail)
      .mockRejectedValueOnce({ code: 'auth/invalid-credential' });
    await useAuthStore.getState().signIn('copy-recovered@example.com', 'invalid');
    const recovered = await reconcileDeviceSession(user.uid);
    answer(true);
    await logout;
    expect(recovered).toMatchObject(actor);
    expect(recovered).not.toBe(actor);
    expect(flush).not.toHaveBeenCalled();
    expect(getAuth().currentUser?.uid).toBe(user.uid);
  });

  it('cerca antes de registrar y despachar el borrado, sin confundir su preflight con retiro', async () => {
    const uid = 'copy-erase';
    const actor = await admit(fakeUser(uid));
    const fence = jest.spyOn(copyRuntime, 'fenceMobileBc3Copy');
    jest.mocked(repositories.auth.deleteAccount).mockImplementationOnce(async (_, dispatch) => {
      dispatch?.(uid);
      expect(fence).toHaveBeenCalled();
      throw Object.assign(new Error('preflight'), { code: 'functions/unauthenticated' });
    });
    await expect(deleteAccountAndWipe(actor, 'Anterior1')).rejects.toThrow('preflight');
    expect(getAuth().currentUser?.uid).toBe(uid);
  });

  it('no acepta una sesión ausente o fabricada aunque coincida el UID y la encarnación', async () => {
    const actor = await admit(fakeUser('copy-forged'));
    jest.mocked(repositories.auth.deleteAccount).mockClear();
    const confirm = jest.fn(async () => true);
    await signOutAndWipe(null, confirm);
    await signOutAndWipe({ ...actor }, confirm);
    await expect(deleteAccountAndWipe(null, 'Anterior1')).rejects.toThrow('ha cambiado');
    await expect(deleteAccountAndWipe({ ...actor }, 'Anterior1')).rejects.toThrow('ha cambiado');
    expect(confirm).not.toHaveBeenCalled();
    expect(repositories.auth.deleteAccount).not.toHaveBeenCalled();
  });
});

describe('cambio de cuenta (D3)', () => {
  it('borra los datos de la cuenta anterior sin cerrar la sesión de la nueva', async () => {
    const reset = jest.spyOn(sessionReset, 'resetSession');
    setMockUser({ uid: 'alice' });
    createMMKV({ id: 'device-session' }).remove('session.lastUid');
    await reconcileDeviceSession('alice');
    expect(deviceSessionUid()).toBe('alice');
    expect(reset).not.toHaveBeenCalled();
    userStorage('alice').set('navigation.lastTab', 'team');
    userStorage('alice').set(OFFLINE_TASK_OPS_KEY, 'pendiente');

    setMockUser({ uid: 'bob' });
    await reconcileDeviceSession('bob');

    expect(reset).toHaveBeenCalledWith('alice', undefined, { signOut: false });
    expect(existingUserStorage('alice')?.getString('navigation.lastTab')).toBeUndefined();
    expect(existingUserStorage('alice')?.getString(OFFLINE_TASK_OPS_KEY)).toBeUndefined();
    expect(existingUserStorage('bob')?.getString(OFFLINE_TASK_OPS_KEY)).toBeUndefined();
    expect(deviceSessionUid()).toBe('bob');
  });

  it('bloquea la sesión nueva si no se puede borrar la anterior y lo reintenta', async () => {
    setMockUser({ uid: 'carol' });
    await reconcileDeviceSession('carol');
    const reset = jest
      .spyOn(sessionReset, 'resetSession')
      .mockRejectedValueOnce(new sessionReset.SessionResetError([]));

    setMockUser({ uid: 'dave' });
    await expect(reconcileDeviceSession('dave')).rejects.toThrow(sessionReset.SessionResetError);
    expect(deviceSessionUid()).toBe('carol');

    await reconcileDeviceSession('dave');
    expect(reset).toHaveBeenLastCalledWith('carol', undefined, { signOut: false });
    expect(deviceSessionUid()).toBe('dave');
  });

  it('reintenta el borrado fallido aunque se vuelva a autenticar el UID anterior', async () => {
    setMockUser({ uid: 'returning-a' });
    await reconcileDeviceSession('returning-a');
    userStorage('returning-a').set('draft', 'privado');
    const reset = jest.spyOn(sessionReset, 'resetSession').mockRejectedValueOnce(new Error('disk'));

    setMockUser({ uid: 'switch-b' });
    await expect(reconcileDeviceSession('switch-b')).rejects.toThrow('disk');
    expect(createMMKV({ id: 'device-session' }).getString('session.pendingWipe')).toBe(
      JSON.stringify({ uid: 'returning-a', signOut: false }),
    );
    setMockUser({ uid: 'returning-a' });
    await reconcileDeviceSession('returning-a');

    expect(reset.mock.calls).toEqual([
      ['returning-a', undefined, { signOut: false }],
      ['returning-a', undefined, { signOut: false }],
    ]);
    expect(existingUserStorage('returning-a')).toBeNull();
    expect(deviceSessionUid()).toBe('returning-a');
  });

  it('mantiene el journal D3 y bloquea la nueva cuenta si falla la purga BC3', async () => {
    setMockUser({ uid: 'bc3-alice' });
    await reconcileDeviceSession('bc3-alice');
    const purge = jest
      .spyOn(sessionReset.nativeSessionResetPort, 'purgeBc3Files')
      .mockRejectedValueOnce(new Error('purga no confirmada'));
    setMockUser({ uid: 'bc3-bob' });

    await expect(reconcileDeviceSession('bc3-bob')).rejects.toMatchObject({
      failures: [{ step: 'purgeBc3Files' }],
    });
    expect(deviceSessionUid()).toBe('bc3-alice');
    const disk = createMMKV({ id: 'device-session' });
    expect(disk.getString('session.pendingWipe')).toBe(
      JSON.stringify({ uid: 'bc3-alice', signOut: false }),
    );

    await reconcileDeviceSession('bc3-bob');
    expect(purge.mock.calls).toEqual([['bc3-alice'], ['bc3-alice']]);
    expect(disk.getString('session.pendingWipe')).toBeUndefined();
    expect(deviceSessionUid()).toBe('bc3-bob');
    expect(getAuth().currentUser?.uid).toBe('bc3-bob');
  });

  it('reanuda en frío un wipe persistido aunque lastUid coincida con Auth', async () => {
    const disk = createMMKV({ id: 'device-session' });
    disk.set('session.lastUid', 'cold-a');
    disk.set('session.pendingWipe', JSON.stringify({ uid: 'cold-a', signOut: false }));
    userStorage('cold-a').set('secret', 'previo al reinicio');
    setMockUser({ uid: 'cold-a' });

    await reconcileDeviceSession('cold-a');

    expect(existingUserStorage('cold-a')).toBeNull();
    expect(disk.getString('session.pendingWipe')).toBeUndefined();
    expect(disk.getString('session.lastUid')).toBe('cold-a');
  });

  it('limpia el cierre pendiente de A sin cerrar la sesión ya autenticada de B', async () => {
    const disk = createMMKV({ id: 'device-session' });
    disk.set('session.lastUid', 'stale-logout-a');
    disk.set('session.pendingWipe', JSON.stringify({ uid: 'stale-logout-a', signOut: true }));
    userStorage('stale-logout-a').set('draft', 'privado');
    setMockUser({ uid: 'active-b' });
    jest.mocked(signOut).mockClear();

    await reconcileDeviceSession('active-b');

    expect(signOut).not.toHaveBeenCalled();
    expect(getAuth().currentUser?.uid).toBe('active-b');
    expect(existingUserStorage('stale-logout-a')).toBeNull();
    expect(deviceSessionUid()).toBe('active-b');
  });
});

describe('journal RGPD (D3)', () => {
  it.each(['a', 'b'])(
    'recupera en frío el journal capturado antes de la respuesta con Auth %s',
    async (active) => {
      const uid = `delete-${active}-a`;
      const other = `delete-${active}-b`;
      const actor = await admit(fakeUser(uid));
      const disk = createMMKV({ id: 'device-session' });
      let saved: string | undefined;
      const remote = jest.mocked(repositories.auth.deleteAccount);
      remote.mockClear();
      remote.mockImplementationOnce(async (_password, beforeDispatch) => {
        beforeDispatch?.(uid);
        // Take the persisted snapshot at dispatch, before Auth or the callable responds.
        saved = disk.getString('session.pendingWipe');
      });

      await deleteAccountAndWipe(actor, 'Anterior1');
      expect(saved).toBe(JSON.stringify({ uid, signOut: true }));

      // Replay the disk at the crash point: private data and the pending journal both exist.
      disk.set('session.lastUid', uid);
      disk.set('session.pendingWipe', saved!);
      userStorage(uid).set('draft', 'privado');
      const next = active === 'a' ? uid : other;
      setMockUser({ uid: next });
      jest.mocked(signOut).mockClear();
      await reconcileDeviceSession(next);

      expect(existingUserStorage(uid)).toBeNull();
      expect(getAuth().currentUser?.uid).toBe(active === 'a' ? undefined : other);
      expect(signOut).toHaveBeenCalledTimes(active === 'a' ? 1 : 0);
      expect(remote).toHaveBeenCalledTimes(1);
    },
  );
});

describe('BG-018 piloto de Guardar con otra cuenta', () => {
  it('la cuenta ajena solo cierra su sesión Auth y no purga los datos del piloto', async () => {
    const pilot = 'pilot-save-a';
    jest.spyOn(firebasePlatform, 'savePilotUid').mockReturnValue(pilot);
    await admit(fakeUser(pilot));
    userStorage(pilot).set('draft', 'borrador del piloto');
    const reset = jest.spyOn(sessionReset, 'resetSession');

    emitAuthUser(fakeUser('foreign-b'));
    await signOutForeignAccount('foreign-b');
    expect(getAuth().currentUser).toBeNull();
    await reconcileDeviceSession(null);

    expect(reset).not.toHaveBeenCalled();
    expect(existingUserStorage(pilot)?.getString('draft')).toBe('borrador del piloto');
    expect(deviceSessionUid()).toBe(pilot);
    // The pilot account comes back without a D3 wipe of its own data.
    setMockUser(fakeUser(pilot));
    await reconcileDeviceSession(pilot);
    expect(existingUserStorage(pilot)?.getString('draft')).toBe('borrador del piloto');
  });

  it('no aplica a la propia cuenta del piloto ni fuera de un build piloto', async () => {
    const pilot = 'pilot-save-b';
    const pilotUid = jest.spyOn(firebasePlatform, 'savePilotUid').mockReturnValue(pilot);
    await admit(fakeUser(pilot));
    await signOutForeignAccount(pilot);
    expect(getAuth().currentUser?.uid).toBe(pilot);

    pilotUid.mockReturnValue(null);
    userStorage(pilot).set('draft', 'x');
    emitAuthUser(fakeUser('foreign-c'));
    await signOutForeignAccount('foreign-c');
    expect(getAuth().currentUser?.uid).toBe('foreign-c');
  });

  it('un cierre normal de sesión sin marca del piloto sigue purgando (D3)', async () => {
    const pilot = 'pilot-save-c';
    jest.spyOn(firebasePlatform, 'savePilotUid').mockReturnValue(pilot);
    await admit(fakeUser(pilot));
    userStorage(pilot).set('draft', 'x');
    emitAuthUser(null);
    await reconcileDeviceSession(null);
    expect(existingUserStorage(pilot)).toBeNull();
    expect(deviceSessionUid()).toBeNull();
  });
});
