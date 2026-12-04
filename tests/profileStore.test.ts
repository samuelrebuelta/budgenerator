import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  saveProfile: vi.fn(),
}));

vi.mock('../src/entities/profile/api/firestore', () => mocks);
// The shared store (@bg/app-core) uses its real write queue and offline cache (in memory here).

import { resetProfileStore, useProfileStore } from '../src/entities/profile/model/store';
import { setSessionUid } from '../src/shared/model/session';
import { createProfileStore } from '@bg/app-core/stores/profile';
import { sessionRevision } from '@bg/app-core/session';
import { setNetworkOnline } from '@bg/app-core/network';
import {
  restoreOfflineStores,
  waitForOfflinePersistence,
  withOfflinePersistenceSuspended,
  writeOfflineValue,
} from '@bg/app-core/offlineStateCache';
import { createProfileRepository } from '@bg/firebase-api/profile';
import { memoryFirestore } from '../packages/firebase-api/tests/memoryFirestore';

describe('profile store', () => {
  const legacyDraft = { name: 'Borrador', cif: '', address: '', phone: '555', email: '' };

  function recover() {
    const action = useProfileStore.getState().discardLegacyDraftAndReload;
    expect(typeof action).toBe('function');
    return action;
  }
  beforeEach(() => {
    vi.resetAllMocks();
    setSessionUid('alice');
    resetProfileStore();
    mocks.fetchProfile.mockResolvedValue({ name: 'Remote', email: 'remote@example.test' });
    mocks.saveProfile.mockResolvedValue(undefined);
  });

  it('preserves an unsaved profile draft during a session refresh', async () => {
    useProfileStore.setState({
      profile: { name: 'Company', cif: '', address: '', phone: '', email: 'owner@example.test' },
      loaded: true,
    });
    useProfileStore.getState().updateProfile({ name: 'Draft name' });

    await useProfileStore.getState().loadProfile('alice', 'owner@example.test');

    expect(mocks.fetchProfile).not.toHaveBeenCalled();
    expect(useProfileStore.getState().profile.name).toBe('Draft name');
    expect(useProfileStore.getState().loaded).toBe(true);
  });

  it('keeps edits made while a profile refresh is in flight', async () => {
    let resolveProfile: ((profile: { name: string; email: string }) => void) | undefined;
    mocks.fetchProfile.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveProfile = resolve;
      }),
    );

    const loading = useProfileStore.getState().loadProfile('alice', 'owner@example.test');
    useProfileStore.getState().updateProfile({ name: 'Draft during refresh' });
    resolveProfile?.({ name: 'Remote', email: 'remote@example.test' });
    await loading;

    expect(useProfileStore.getState().profile.name).toBe('Draft during refresh');
  });

  it('allows a remote profile refresh after the draft has been saved', async () => {
    useProfileStore.getState().updateProfile({ name: 'Saved name' });
    await useProfileStore.getState().saveProfile();

    await useProfileStore.getState().loadProfile('alice', 'owner@example.test');

    expect(mocks.fetchProfile).toHaveBeenCalledWith('alice', 'default', expect.any(Function));
    expect(useProfileStore.getState().profile.name).toBe('Remote');
  });

  it('keeps a legacy offline draft in off clients without saving a partial subset', async () => {
    await waitForOfflinePersistence();
    const profile = { name: 'Empresa', cif: '', address: '', phone: '555', email: '' };
    await writeOfflineValue('session:alice:profile', { profile, loaded: true, dirty: true });
    await restoreOfflineStores('alice');
    useProfileStore.getState().updateProfile({ name: 'Nuevo nombre' });

    await expect(useProfileStore.getState().saveProfile()).rejects.toThrow(/borrador/);
    expect(mocks.saveProfile).not.toHaveBeenCalled();
    await waitForOfflinePersistence();
    withOfflinePersistenceSuspended(resetProfileStore);
    await restoreOfflineStores('alice');
    await useProfileStore.getState().loadProfile('alice');
    expect(useProfileStore.getState()).toMatchObject({
      dirty: true,
      profile: { ...profile, name: 'Nuevo nombre' },
    });
    await expect(useProfileStore.getState().saveProfile()).rejects.toThrow(/borrador/);
    expect(mocks.saveProfile).not.toHaveBeenCalled();
  });

  it('discards only after strict server data arrives, then saves only the next edit', async () => {
    useProfileStore.setState({ profile: legacyDraft, dirty: true, loaded: true });
    mocks.fetchProfile.mockResolvedValueOnce({
      name: 'Servidor',
      phone: '123',
      email: 'contacto@example.test',
    });

    expect(await recover()()).toBe(true);
    expect(mocks.fetchProfile).toHaveBeenCalledWith('alice', 'server', expect.any(Function));
    expect(mocks.saveProfile).not.toHaveBeenCalled();
    expect(useProfileStore.getState()).toMatchObject({
      dirty: false,
      profile: { name: 'Servidor', phone: '123', email: 'contacto@example.test' },
    });
    useProfileStore.getState().updateProfile({ name: 'Edición posterior' });
    await useProfileStore.getState().saveProfile();
    expect(mocks.saveProfile).toHaveBeenCalledWith(
      'alice',
      { name: 'Edición posterior' },
      expect.any(Object),
    );
  });

  it('keeps the legacy draft on a failed strict read and allows a new attempt', async () => {
    useProfileStore.setState({ profile: legacyDraft, dirty: true, loaded: true });
    mocks.fetchProfile.mockRejectedValueOnce(new Error('Sin servidor'));
    await expect(recover()()).rejects.toThrow();
    expect(useProfileStore.getState()).toMatchObject({ profile: legacyDraft, dirty: true });
    mocks.fetchProfile.mockResolvedValueOnce(null);
    expect(await recover()()).toBe(true);
    expect(useProfileStore.getState()).toMatchObject({
      dirty: false,
      profile: { name: '', phone: '' },
    });
    expect(mocks.saveProfile).not.toHaveBeenCalled();
  });

  it('does not request recovery offline or publish its result if the connection drops', async () => {
    useProfileStore.setState({ profile: legacyDraft, dirty: true, loaded: true });
    try {
      setNetworkOnline(false);
      await expect(recover()()).rejects.toThrow(/conexión/);
      expect(mocks.fetchProfile).not.toHaveBeenCalled();

      setNetworkOnline(true);
      let reply!: (profile: typeof legacyDraft) => void;
      mocks.fetchProfile.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
      const read = recover()();
      setNetworkOnline(false);
      reply({ ...legacyDraft, name: 'Servidor' });
      await expect(read).rejects.toThrow(/conexión/);
      expect(useProfileStore.getState()).toMatchObject({ profile: legacyDraft, dirty: true });
      expect(mocks.saveProfile).not.toHaveBeenCalled();
    } finally {
      setNetworkOnline(true);
    }
  });

  it.each(['same UID after relogin', 'edited draft'])(
    'ignores a concurrent discard and protects the %s',
    async (scenario) => {
      useProfileStore.setState({ profile: legacyDraft, dirty: true, loaded: true });
      let reply!: (profile: typeof legacyDraft) => void;
      mocks.fetchProfile.mockReturnValueOnce(
        new Promise((resolve) => {
          reply = resolve;
        }),
      );
      const first = recover()();
      expect(await recover()()).toBe(false);
      expect(mocks.fetchProfile).toHaveBeenCalledTimes(1);
      if (scenario === 'same UID after relogin') {
        setSessionUid('bob');
        resetProfileStore();
        setSessionUid('alice');
        resetProfileStore();
        useProfileStore.setState({ profile: legacyDraft, dirty: true, loaded: true });
      }
      useProfileStore.getState().updateProfile({ name: 'No descartar' });
      reply({ ...legacyDraft, name: 'Respuesta anterior' });
      if (scenario === 'edited draft') await expect(first).rejects.toThrow();
      else expect(await first).toBe(false);
      expect(useProfileStore.getState()).toMatchObject({
        dirty: true,
        profile: { ...legacyDraft, name: 'No descartar' },
      });
    },
  );

  it('loads the real legacy fallback without migrating or sending the draft', async () => {
    const memory = memoryFirestore();
    const source = 'users/alice/settings/profile';
    memory.data.set(source, { name: 'Legado remoto', phone: '123' });
    const profile = createProfileStore({
      repository: createProfileRepository(memory),
      normalizeLogo: async () => '',
    });
    profile.store.setState({ profile: legacyDraft, dirty: true, loaded: true });
    const action = profile.store.getState().discardLegacyDraftAndReload;
    expect(typeof action).toBe('function');
    expect(await action()).toBe(true);
    expect(profile.store.getState()).toMatchObject({
      dirty: false,
      profile: { name: 'Legado remoto', phone: '123' },
    });
    expect([...memory.data.entries()]).toEqual([[source, { name: 'Legado remoto', phone: '123' }]]);
  });

  it('integrates setup metadata into a dirty profile and persists only changed business fields', async () => {
    const profile = createProfileStore({ repository: mocks, normalizeLogo: async () => '' });
    await profile.store.getState().loadProfile('alice');
    profile.store.getState().updateProfile({ name: 'Borrador', trades: [] });
    profile.applySetupProfile('alice', sessionRevision(), {
      name: 'Remoto',
      cif: '',
      address: '',
      phone: '555',
      email: '',
      trades: ['pintura'],
      setup: { status: 'skipped' },
    });
    expect(profile.store.getState()).toMatchObject({
      dirty: true,
      profile: {
        name: 'Borrador',
        trades: ['pintura'],
        setup: { status: 'skipped' },
      },
    });
    await profile.store.getState().saveProfile();
    expect(mocks.saveProfile).toHaveBeenCalledWith(
      'alice',
      { name: 'Borrador' },
      expect.objectContaining({ assertCurrent: expect.any(Function) }),
    );
    expect(profile.store.getState().dirty).toBe(false);
  });

  it('keeps the setup contact if setup wins the first read, without writing or accepting a stale session', async () => {
    const profile = createProfileStore({ repository: mocks, normalizeLogo: async () => '' });
    const revision = sessionRevision();
    let reply!: (profile: { name: string; email: string }) => void;
    mocks.fetchProfile.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
    const loading = profile.store.getState().loadProfile('alice', 'auth@example.test');
    const setup = { name: 'Empresa', email: 'contacto@example.test' };

    profile.applySetupProfile('alice', revision - 1, setup);
    profile.applySetupProfile('bob', revision, setup);
    expect(profile.store.getState().loaded).toBe(false);
    profile.applySetupProfile('alice', revision, setup);
    reply({ name: 'Lectura anterior', email: 'anterior@example.test' });
    await loading;

    expect(profile.store.getState()).toMatchObject({ loaded: true, dirty: false, profile: setup });
    expect(mocks.saveProfile).not.toHaveBeenCalled();
  });

  it.each(['phone', 'name', 'legacy'] as const)(
    'merges the confirmed setup name only when the local draft does not own it (%s)',
    async (draft) => {
      const memory = memoryFirestore();
      const repository = createProfileRepository(memory);
      const profile = createProfileStore({ repository, normalizeLogo: async () => '' });
      await repository.saveProfile('alice', {
        name: draft === 'name' ? 'Anterior' : '',
        phone: '111',
      });
      await profile.store.getState().loadProfile('alice');
      if (draft === 'name') profile.store.getState().updateProfile({ name: '' });
      profile.store.getState().updateProfile({ phone: '222' });
      if (draft === 'legacy') profile.store.setState({ draftPatch: null });

      const path = 'users/alice/profile/data';
      await memory.sdk.updateDoc(memory.reference(path), {
        name: 'De alta',
        setup: { status: 'skipped' },
      });
      const snapshot = (await repository.fetchProfile('alice', 'server'))!;
      const save = vi.spyOn(repository, 'saveProfile');
      profile.applySetupProfile('alice', sessionRevision(), snapshot);

      expect(profile.store.getState()).toMatchObject({
        profile: {
          name: draft === 'phone' ? 'De alta' : '',
          phone: '222',
          setup: { status: 'skipped' },
        },
        dirty: true,
        draftPatch:
          draft === 'legacy'
            ? null
            : draft === 'name'
              ? { name: '', phone: '222' }
              : { phone: '222' },
      });
      expect(save).not.toHaveBeenCalled();
      expect(await repository.fetchProfile('alice', 'server')).toEqual(snapshot);
      if (draft === 'phone') {
        await profile.store.getState().saveProfile();
        expect(save).toHaveBeenCalledExactlyOnceWith('alice', { phone: '222' }, expect.any(Object));
        expect(await repository.fetchProfile('alice', 'server')).toEqual({
          ...snapshot,
          phone: '222',
        });
      }
    },
  );

  it('initializes the read-only auth email on the first business save but does not replace a remote contact', async () => {
    const memory = memoryFirestore();
    const repository = createProfileRepository(memory);
    const profile = createProfileStore({ repository, normalizeLogo: async () => '' });
    await profile.store.getState().loadProfile('alice', 'auth@example.test');
    profile.store.getState().updateProfile({ name: 'Mi empresa' });
    await profile.store.getState().saveProfile();
    expect(await repository.fetchProfile('alice', 'server')).toEqual({
      name: 'Mi empresa',
      email: 'auth@example.test',
    });
    await repository.saveProfile('alice', { email: 'contacto@example.test' });
    profile.store.getState().updateProfile({ name: 'Mi empresa 2' });
    await profile.store.getState().saveProfile();
    expect(await repository.fetchProfile('alice', 'server')).toEqual({
      name: 'Mi empresa 2',
      email: 'contacto@example.test',
    });
  });

  it('loads the saved contact instead of the login email and allows an explicit change', async () => {
    const repository = createProfileRepository(memoryFirestore());
    await repository.saveProfile('alice', { name: 'Mi empresa', email: 'contacto@example.test' });
    const profile = createProfileStore({ repository, normalizeLogo: async () => '' });

    await profile.store.getState().loadProfile('alice', 'auth@example.test');
    expect(profile.store.getState().profile.email).toBe('contacto@example.test');
    profile.store.getState().updateProfile({ email: 'auth@example.test' });
    await profile.store.getState().saveProfile();

    expect(await repository.fetchProfile('alice', 'server')).toEqual({
      name: 'Mi empresa',
      email: 'auth@example.test',
    });
  });

  it('does not resend an acknowledged generation or lose a newer unsaved edit', async () => {
    const repository = createProfileRepository(memoryFirestore());
    await repository.saveProfile('alice', { name: 'Empresa', phone: '123' });
    let release!: () => void;
    const reply = new Promise<void>((resolve) => {
      release = resolve;
    });
    const profile = createProfileStore({
      repository: {
        ...repository,
        async saveProfile(...args) {
          await repository.saveProfile(...args);
          if (args[1].name === 'Primera edición') await reply;
        },
      },
      normalizeLogo: async () => '',
    });
    await profile.store.getState().loadProfile('alice');
    profile.store.getState().updateProfile({ name: 'Primera edición' });
    const first = profile.store.getState().saveProfile();
    await vi.waitFor(async () =>
      expect((await repository.fetchProfile('alice', 'server'))?.name).toBe('Primera edición'),
    );
    profile.store.getState().updateProfile({ phone: '555' });
    const second = profile.store.getState().saveProfile();
    profile.store.getState().updateProfile({ name: 'Tercera edición sin guardar' });
    await repository.saveProfile('alice', { name: 'Edición remota posterior' });
    release();
    await Promise.all([first, second]);
    expect(await repository.fetchProfile('alice', 'server')).toEqual({
      name: 'Edición remota posterior',
      phone: '555',
    });
    expect(profile.store.getState()).toMatchObject({
      dirty: true,
      profile: { name: 'Tercera edición sin guardar', phone: '555' },
    });
    expect(profile.store.getState().draftPatch).toEqual({ name: 'Tercera edición sin guardar' });
  });

  it('does not regress a completed profile or overwrite a just-saved contact with a late setup snapshot', async () => {
    const profile = createProfileStore({ repository: mocks, normalizeLogo: async () => '' });
    await profile.store.getState().loadProfile('alice');
    const revision = sessionRevision();
    const base = { name: 'Empresa', cif: '', address: '', phone: '123', email: '' };
    const completed = {
      status: 'completed' as const,
      version: 1,
      completedAt: { seconds: 1, nanoseconds: 0 },
    };
    profile.applySetupProfile('alice', revision, {
      ...base,
      setup: completed,
      trades: ['pintura'],
    });
    profile.store.getState().updateProfile({ phone: '555' });
    await profile.store.getState().saveProfile();
    profile.applySetupProfile('alice', revision, { ...base, setup: { status: 'skipped' } });
    expect(profile.store.getState().profile).toMatchObject({
      phone: '555',
      setup: completed,
      trades: ['pintura'],
    });
  });
});
