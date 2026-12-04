import { getAuth } from '@react-native-firebase/auth';
import * as copyRuntime from '../src/platform/bc3CopyRuntime.internal';
import { getBc3CopyBinding } from '../src/features/bc3-export/binding';
import { reconcileDeviceSession } from '../src/session/deviceSession';
import { createNativeSessionAuthority } from '../src/session/nativeSessionAuthority';
import { readNativeBc3CopySession, repositories, useAuthStore } from '../src/state/stores';
import { emitAuthUser, fakeUser, setMockUser } from './helpers';

afterEach(() => jest.restoreAllMocks());

it('cerca A→B→A antes del claim y de publicar cada Auth aunque no haya render', async () => {
  const a = fakeUser('a');
  setMockUser(null);
  const stop = useAuthStore.getState().init();
  try {
    emitAuthUser(a);
    await Promise.resolve();
    const observed: (string | undefined)[] = [];
    jest.spyOn(copyRuntime, 'fenceMobileBc3Copy').mockImplementation(() => {
      observed.push(useAuthStore.getState().user?.uid);
      return 'unknown';
    });
    let finishB!: (isAdmin: boolean) => void;
    jest
      .mocked(repositories.auth.readAdminClaim)
      .mockImplementationOnce(() => new Promise((resolve) => (finishB = resolve)));

    emitAuthUser(fakeUser('b'));
    emitAuthUser(a);
    expect(observed).toEqual(['a', 'a']);
    await Promise.resolve();
    finishB(true);
    await Promise.resolve();
    expect(useAuthStore.getState()).toMatchObject({ user: a, isAdmin: false });
    expect(getBc3CopyBinding()).toBeNull();
    expect(readNativeBc3CopySession()).toBeNull();
  } finally {
    stop();
  }
});

it('descarta el foco y el documento de la encarnación anterior aun con el mismo UID', () => {
  let retained = { focus: Symbol(), document: { id: 'old' } } as object | null;
  const duringFence: (symbol | null | undefined)[] = [];
  const authority = createNativeSessionAuthority({
    fenceCopy: () => {
      duringFence.push(authority.readCopyIncarnation());
      retained = null;
    },
    readCopyIsolation: () => 'clear',
  });
  const first = authority.observeAuth('same');
  authority.markReconciled(first);
  expect(authority.readCopyIncarnation()).toBe(first);
  retained = { focus: Symbol(), document: { id: 'old' } };
  const next = authority.observeAuth('same');
  authority.markReconciled(first);
  expect(retained).toBeNull();
  expect(authority.readCopyIncarnation()).toBeNull();
  authority.markReconciled(next);
  expect(authority.readCopyIncarnation()).toBe(next);
  const signedOut = authority.observeAuth(null);
  authority.markReconciled(signedOut);
  expect(authority.readCopyIncarnation()).toBeNull();
  expect(duringFence).toEqual([null, null, null]);
});

it('cerca y publica un login del mismo UID aunque el SDK no emita otro evento', async () => {
  const before = fakeUser('same', { email: 'before@example.com' });
  const after = fakeUser('same', { email: 'after@example.com' });
  setMockUser(before);
  const stop = useAuthStore.getState().init();
  try {
    await Promise.resolve();
    const fence = jest.spyOn(copyRuntime, 'fenceMobileBc3Copy');
    jest.mocked(repositories.auth.signInWithEmail).mockImplementationOnce(async () => {
      expect(fence).toHaveBeenCalled();
      setMockUser(after);
      return { user: getAuth().currentUser! };
    });
    await useAuthStore.getState().signIn('after@example.com', 'password');
    expect(useAuthStore.getState().user?.email).toBe('after@example.com');
  } finally {
    stop();
  }
});

it('no readmite A por el fallo de otro reemplazo mientras el primero aún puede cambiar Auth sin evento', async () => {
  const before = fakeUser('same', { email: 'before@example.com' });
  const after = fakeUser('same', { email: 'after@example.com' });
  setMockUser(before);
  const stop = useAuthStore.getState().init();
  const signUp = jest.mocked(repositories.auth.signUpWithEmail);
  const originalSignUp = signUp.getMockImplementation()!;
  signUp.mockClear().mockRejectedValueOnce({ code: 'auth/invalid-credential' });
  let release!: () => void;
  const paused = new Promise<void>((resolve) => (release = resolve));
  jest.mocked(repositories.auth.signInWithEmail).mockImplementationOnce(async () => {
    await paused;
    setMockUser(after); // Successful same-UID SDK replacement, without onAuthStateChanged.
    return { user: getAuth().currentUser! };
  });
  try {
    const beforeActor = await reconcileDeviceSession(before.uid);
    const first = useAuthStore.getState().signIn('after@example.com', 'first');
    const second = await useAuthStore.getState().signUp('other@example.com', 'second');
    const during = await reconcileDeviceSession(before.uid);
    const pending = useAuthStore.getState();
    release();
    await first;
    const current = await reconcileDeviceSession(after.uid);

    expect(during).toBeNull();
    expect(second).toBeNull();
    expect(signUp).not.toHaveBeenCalled();
    expect(pending).toMatchObject({
      loading: true,
      error: 'Ya hay un intento de acceso en curso.',
    });
    expect(useAuthStore.getState()).toMatchObject({ user: after, error: null });
    expect(current?.incarnation).not.toBe(beforeActor?.incarnation);
    expect(current?.incarnation).toBe(useAuthStore.getState().incarnation);
  } finally {
    release();
    signUp.mockReset().mockImplementation(originalSignUp);
    stop();
  }
});

it('un login fallido tardío no readmite ni repone autoridad sobre un Auth nuevo observado', async () => {
  setMockUser(fakeUser('initial'));
  const stop = useAuthStore.getState().init();
  let rejectOld!: (reason: unknown) => void;
  jest
    .mocked(repositories.auth.signInWithEmail)
    .mockImplementationOnce(() => new Promise((_, reject) => (rejectOld = reject)));
  try {
    await Promise.resolve();
    const old = useAuthStore.getState().signIn('initial@example.com', 'old');
    emitAuthUser(fakeUser('winner'));
    await Promise.resolve();
    const winner = useAuthStore.getState().incarnation;
    rejectOld({ code: 'auth/invalid-credential' });
    await old;
    expect(useAuthStore.getState().user?.uid).toBe('winner');
    expect(useAuthStore.getState().incarnation).toBe(winner);
  } finally {
    stop();
  }
});

it('un login fallido tardío no repone la sesión tras un sign-out observado', async () => {
  setMockUser(fakeUser('leaving'));
  const stop = useAuthStore.getState().init();
  const signIn = jest.mocked(repositories.auth.signInWithEmail);
  signIn.mockClear();
  let rejectOld!: (reason: unknown) => void;
  jest
    .mocked(repositories.auth.signInWithEmail)
    .mockImplementationOnce(() => new Promise((_, reject) => (rejectOld = reject)));
  try {
    const attempt = useAuthStore.getState().signIn('leaving@example.com', 'old');
    emitAuthUser(null);
    const signedOut = useAuthStore.getState().incarnation;
    expect(useAuthStore.getState().loading).toBe(false); // Auth published, SDK still pending.
    await useAuthStore.getState().signIn('not-queued@example.com', 'blocked');
    expect(useAuthStore.getState().error).toBe('Ya hay un intento de acceso en curso.');
    rejectOld({ code: 'auth/invalid-credential' });
    await attempt;
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().incarnation).toBe(signedOut);
    expect(signIn).toHaveBeenCalledTimes(1);

    await useAuthStore.getState().signIn('retry@example.com', 'explicit');
    expect(signIn).toHaveBeenCalledTimes(2);
    expect(useAuthStore.getState().user?.uid).toBe('retry');
  } finally {
    stop();
  }
});

it('un registro pendiente impide otro login y su respuesta tardía no vuelve a publicar Auth', async () => {
  setMockUser(null);
  const stop = useAuthStore.getState().init();
  const signIn = jest.mocked(repositories.auth.signInWithEmail);
  signIn.mockClear();
  let release!: () => void;
  const paused = new Promise<void>((resolve) => (release = resolve));
  jest.mocked(repositories.auth.signUpWithEmail).mockImplementationOnce(async () => {
    emitAuthUser(fakeUser('registered'));
    const user = getAuth().currentUser!;
    await paused;
    return { user };
  });
  try {
    const registering = useAuthStore.getState().signUp('registered@example.com', 'first');
    emitAuthUser(fakeUser('winner'));
    await Promise.resolve();
    const winner = useAuthStore.getState().incarnation;
    await useAuthStore.getState().signIn('not-queued@example.com', 'blocked');
    expect(useAuthStore.getState().error).toBe('Ya hay un intento de acceso en curso.');
    release();
    await registering;
    expect(signIn).not.toHaveBeenCalled();
    expect(useAuthStore.getState()).toMatchObject({ user: { uid: 'winner' }, incarnation: winner });
  } finally {
    release();
    stop();
  }
});

describe('puerto de aislamiento de copia', () => {
  it('sin puerto en el binario («none») admite la cuenta pero no habilita la copia', () => {
    const authority = createNativeSessionAuthority({
      fenceCopy: () => {
        throw new Error('sin registro');
      },
      readCopyIsolation: () => 'none',
    });
    const incarnation = authority.observeAuth('a');
    authority.markReconciled(incarnation);
    expect(() => authority.assertPrivateAdmission()).not.toThrow();
    expect(authority.readCopyIncarnation()).toBeNull();
  });

  it('con puerto exacto «clear» habilita la copia de la encarnación reconciliada', () => {
    const authority = createNativeSessionAuthority({
      fenceCopy: () => {},
      readCopyIsolation: () => 'clear',
    });
    const incarnation = authority.observeAuth('a');
    expect(() => authority.assertPrivateAdmission()).not.toThrow();
    authority.markReconciled(incarnation);
    expect(authority.readCopyIncarnation()).toBe(incarnation);
  });

  it.each([
    ['desconocido', () => 'unknown' as const],
    [
      'excepción',
      () => {
        throw new Error('nativo');
      },
    ],
  ])('un puerto %s bloquea la admisión y la copia', (_label, readCopyIsolation) => {
    const authority = createNativeSessionAuthority({ fenceCopy: () => {}, readCopyIsolation });
    const incarnation = authority.observeAuth('a');
    authority.markReconciled(incarnation);
    expect(() => authority.assertPrivateAdmission()).toThrow(/aislamiento de la copia BC3/);
    expect(authority.readCopyIncarnation()).toBeNull();
  });

  it('una cerca fallida con puerto instalado no se da por limpia', () => {
    const authority = createNativeSessionAuthority({
      fenceCopy: () => {
        throw new Error('cerca');
      },
      readCopyIsolation: () => 'clear',
    });
    const incarnation = authority.observeAuth('a');
    authority.markReconciled(incarnation);
    expect(() => authority.assertPrivateAdmission()).toThrow();
    expect(authority.readCopyIncarnation()).toBeNull();
  });
});
