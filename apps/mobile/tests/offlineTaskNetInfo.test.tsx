import { act, render, waitFor } from '@testing-library/react-native';
import { networkStore, reportNetworkUnavailable } from '@bg/app-core/network';
import { SessionProvider } from '../src/session/SessionProvider';
import { coordinator, offlineTasks, repositories } from '../src/state/stores';
import { setMockUser } from './helpers';
import { emitAuthUser, fakeUser } from './fakeRepositories';

jest.mock('@react-native-community/netinfo', () => {
  const listeners: Set<(state: unknown) => void> = new Set();
  return {
    __esModule: true,
    default: {
      addEventListener(listener: (state: unknown) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    emitLink(online: boolean) {
      for (const listener of listeners)
        listener({ isConnected: online, isInternetReachable: online });
    },
  };
});

it('D4 espera un flanco real de NetInfo y no reinicia el backoff con estados repetidos', async () => {
  const send = jest.mocked(repositories.project.setTaskCompletion);
  send.mockRejectedValue({ code: 'firestore/unavailable' });
  const probe = jest.mocked(repositories.probeConnection);
  probe.mockRejectedValue({ code: 'unavailable' });
  const { emitLink } = jest.requireMock<{ emitLink(online: boolean): void }>(
    '@react-native-community/netinfo',
  );
  const reportLink = (online: boolean) => act(async () => emitLink(online));
  setMockUser({ uid: 'netinfo-d4' });
  jest.useFakeTimers();
  const app = await render(<SessionProvider>{null}</SessionProvider>);
  try {
    await waitFor(() => expect(coordinator.sessionStore.getState().status).toBe('ready'));
    reportNetworkUnavailable({ code: 'unavailable' });
    await reportLink(true); // First NetInfo result agrees with the default physical state.
    expect(networkStore.getState()).toMatchObject({ online: false, browserOnline: true });
    await reportLink(false);
    await act(async () => {
      offlineTasks.enqueue(
        { projectId: 'p', workItemId: 'w', taskId: 't' },
        { completed: true, completionDate: '2026-11-14T09:00:00.000Z' },
      );
    });
    expect(send).not.toHaveBeenCalled();

    const observed: boolean[] = [];
    const unsubscribe = networkStore.subscribe((state) => observed.push(state.online));
    await reportLink(true);
    unsubscribe();
    expect(observed).not.toContain(true);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    await reportLink(true);
    expect(send).toHaveBeenCalledTimes(1);
    await reportLink(false);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    expect(send).toHaveBeenCalledTimes(1);

    await reportLink(true);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    await app.unmount();
    jest.useRealTimers();
  }
});

it.each([false, true])(
  'sin cola, un flanco espera respuesta del servidor y no la aplica a otro UID: cambio=%s',
  async (switchUid) => {
    const probe = jest.mocked(repositories.probeConnection);
    probe.mockClear();
    let recover!: () => void;
    probe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          recover = resolve;
        }),
    );
    const { emitLink } = jest.requireMock<{ emitLink(online: boolean): void }>(
      '@react-native-community/netinfo',
    );
    setMockUser({ uid: 'netinfo-no-queue' });
    const app = await render(<SessionProvider>{null}</SessionProvider>);
    try {
      await waitFor(() =>
        expect(coordinator.sessionStore.getState()).toMatchObject({
          uid: 'netinfo-no-queue',
          status: 'ready',
        }),
      );
      await act(async () => {
        emitLink(false);
        emitLink(true);
        emitLink(true);
      });
      expect(probe).toHaveBeenCalledTimes(1);
      expect(networkStore.getState()).toMatchObject({ online: false, browserOnline: true });
      if (switchUid) {
        await act(async () => emitAuthUser(fakeUser('netinfo-new-uid')));
        await waitFor(() =>
          expect(coordinator.sessionStore.getState()).toMatchObject({
            uid: 'netinfo-new-uid',
            status: 'ready',
          }),
        );
        reportNetworkUnavailable({ code: 'unavailable' });
      }
      await act(async () => recover());
      expect(networkStore.getState()).toMatchObject({ online: !switchUid, browserOnline: true });
    } finally {
      await app.unmount();
    }
  },
);
