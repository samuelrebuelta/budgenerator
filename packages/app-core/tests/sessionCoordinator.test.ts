import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSessionCoordinator,
  type SessionCoordinatorOptions,
  type SessionUser,
} from '../src/sessionCoordinator';
import {
  configureOfflineStorage,
  readOfflineValue,
  writeOfflineValue,
} from '../src/offlineStateCache';
import { getMemoryResource, setMemoryResource } from '../src/memoryResourceCache';
import { networkStore, setConnectivityPort, setNetworkOnline } from '../src/network';
import { sessionUid } from '../src/session';
import { memoryDraftStorage, memoryKeyValueStore } from './memoryPorts';

const alice: SessionUser = { uid: 'alice', email: 'alice@example.test' };

function coordinator(
  overrides: Partial<Pick<SessionCoordinatorOptions<SessionUser>, 'loadStores'>> = {},
) {
  const { drafts, items } = memoryDraftStorage();
  const resetStores = vi.fn();
  const loadStores = vi.fn(overrides.loadStores ?? (async () => undefined));
  const probe = vi.fn(async () => undefined);
  const session = createSessionCoordinator({ resetStores, loadStores, probe, drafts });
  return { session, items, resetStores, loadStores, probe };
}

describe('coordinador de sesión compartido', () => {
  beforeEach(() => {
    configureOfflineStorage(memoryKeyValueStore().store);
    setConnectivityPort({ isOnline: () => true });
    setNetworkOnline(true);
  });

  it('al cambiar de cuenta borra datos offline, recursos y borradores de la anterior', async () => {
    const { session, items, resetStores } = coordinator();
    session.resetSession('alice');
    items.set('cimbra-draft:alice:budget', '{}');
    items.set('cimbra-draft:bob:budget', '{}');
    await writeOfflineValue('session:alice:projects', { projects: [] });
    setMemoryResource('private:alice:leads', []);

    session.resetSession('bob');
    await vi.waitFor(async () =>
      expect(await readOfflineValue('session:alice:projects')).toBeUndefined(),
    );

    expect(sessionUid()).toBe('bob');
    expect(getMemoryResource('private:alice:leads')).toBeUndefined();
    expect([...items.keys()]).toEqual(['cimbra-draft:bob:budget']);
    expect(resetStores).toHaveBeenCalledTimes(2);
    expect(session.sessionStore.getState()).toEqual({
      uid: 'bob',
      status: 'idle',
      error: null,
      startupDiagnostic: null,
    });
  });

  it('reset_clears_only_the_outgoing_setup_key_and_preserves_unrelated_budget_draft_during_setup', () => {
    const setup = memoryDraftStorage(new Map([['bg-setup-draft:alice', 'A']]));
    const session = createSessionCoordinator({
      resetStores() {},
      async loadStores() {},
      async probe() {},
      drafts: setup.drafts,
      clearSetupDraft: (uid) => setup.drafts.removeItem(`bg-setup-draft:${uid}`),
    });
    session.resetSession('alice');
    setup.items.set('bg-setup-draft:bob', 'B');
    setup.items.set('cimbra-draft:bob:budget', 'presupuesto');
    session.resetSession('alice');
    expect(setup.items.get('bg-setup-draft:alice')).toBe('A');
    session.resetSession('bob');
    expect([...setup.items]).toEqual([
      ['bg-setup-draft:bob', 'B'],
      ['cimbra-draft:bob:budget', 'presupuesto'],
    ]);
  });

  it('carga las stores y queda lista; sin red abre el shell con lo restaurado', async () => {
    const online = coordinator();
    await online.session.loadSession(alice);
    expect(online.loadStores).toHaveBeenCalledWith(alice, expect.any(Function));
    expect(online.session.sessionStore.getState().status).toBe('ready');

    setConnectivityPort({ isOnline: () => false });
    const offline = coordinator();
    offline.session.resetSession(null);
    await offline.session.loadSession(alice);
    expect(offline.loadStores).not.toHaveBeenCalled();
    expect(offline.session.sessionStore.getState().status).toBe('ready');
    await expect(offline.session.probeSessionConnection(alice)).resolves.toBe(false);
  });

  it('un fallo sólo de red deja la sesión lista y marca la app sin conexión', async () => {
    const { session } = coordinator({
      async loadStores(_user, report) {
        report('profile/loadProfile · unavailable');
        throw Object.assign(new Error('offline'), { code: 'unavailable' });
      },
    });
    session.resetSession(null);
    await session.loadSession(alice);
    expect(session.sessionStore.getState()).toMatchObject({
      status: 'ready',
      error: null,
      startupDiagnostic: null,
    });
    expect(networkStore.getState().online).toBe(false);
  });

  it('no publica diagnósticos de una carga anterior si cambia la cuenta', async () => {
    const old = Promise.withResolvers<void>();
    const bob: SessionUser = { uid: 'bob', email: 'bob@example.test' };
    const { session, loadStores } = coordinator({
      async loadStores(user, report) {
        if (user.uid !== alice.uid) return;
        await old.promise;
        report('profile/loadProfile · permission-denied');
        throw { code: 'permission-denied' };
      },
    });

    const oldSession = session.loadSession(alice);
    await vi.waitFor(() => expect(loadStores).toHaveBeenCalledWith(alice, expect.any(Function)));
    await session.loadSession(bob);
    old.resolve();
    await oldSession;

    expect(session.sessionStore.getState()).toMatchObject({
      uid: bob.uid,
      status: 'ready',
      error: null,
      startupDiagnostic: null,
    });
  });
});
