import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

describe('network status', () => {
  const scheduleFlushWrites = vi.fn();
  let network: typeof import('../src/shared/model/network');

  beforeAll(async () => {
    // Another suite may have loaded the network model already in a shared worker.
    vi.resetModules();
    vi.doMock('@bg/app-core/sync', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@bg/app-core/sync')>()),
      scheduleFlushWrites,
    }));
    network = await import('../src/shared/model/network');
  });

  afterAll(() => {
    vi.doUnmock('@bg/app-core/sync');
    vi.resetModules();
  });

  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    network.useNetworkStore.setState(network.useNetworkStore.getInitialState());
    scheduleFlushWrites.mockClear();
  });

  it('marks the app disconnected after a Firebase network failure', () => {
    const error = Object.assign(new Error('offline'), { code: 'unavailable' });

    expect(network.reportNetworkUnavailable(error)).toBe(true);
    expect(network.useNetworkStore.getState().online).toBe(false);
    expect(network.useNetworkStore.getState().browserOnline).toBe(true);
    expect(network.isBrowserDisconnected()).toBe(false);
  });

  it.each([
    ['Firestore unavailable', Object.assign(new Error('offline'), { code: 'unavailable' })],
    [
      'callable unavailable',
      Object.assign(new Error('offline'), { code: 'functions/unavailable' }),
    ],
    ['failed request', Object.assign(new Error('offline'), { code: 'network-request-failed' })],
    ['fetch type error', new TypeError('Failed to fetch')],
  ])('recognizes %s as a network failure', (_label, error) => {
    expect(network.isNetworkUnavailable(error)).toBe(true);
  });

  it('does not mark an ordinary validation error as a network failure', () => {
    expect(network.reportNetworkUnavailable(new Error('Nombre no válido.'))).toBe(false);
    expect(network.useNetworkStore.getState().online).toBe(true);
  });

  it('schedules queued writes after Firebase recovers without a browser event', () => {
    network.reportNetworkUnavailable(Object.assign(new Error('offline'), { code: 'unavailable' }));

    network.markNetworkAvailable();

    expect(scheduleFlushWrites).toHaveBeenCalledOnce();
  });

  it('increments one recovery version for a browser reconnection', () => {
    network.setNetworkOnline(false);
    const recoveryVersion = network.useNetworkStore.getState().recoveryVersion;

    network.setNetworkOnline(true);
    network.setNetworkOnline(true);

    expect(network.useNetworkStore.getState()).toMatchObject({
      recoveryVersion: recoveryVersion + 1,
      recoverySource: 'browser',
    });
  });

  it('records a session probe as the source when Firebase recovers', () => {
    network.reportNetworkUnavailable(Object.assign(new Error('offline'), { code: 'unavailable' }));

    network.markNetworkAvailable('session');

    expect(network.useNetworkStore.getState()).toMatchObject({
      online: true,
      recoverySource: 'session',
    });
  });

  it('publishes a data refresh once per recovered connection', () => {
    network.setNetworkOnline(false);
    network.setNetworkOnline(true);
    const recoveryVersion = network.useNetworkStore.getState().recoveryVersion;

    network.completeRecoveryRefresh(recoveryVersion);
    network.completeRecoveryRefresh(recoveryVersion);

    expect(network.useNetworkStore.getState()).toMatchObject({
      dataRefreshVersion: 1,
      refreshedRecoveryVersion: recoveryVersion,
    });
  });

  it('keeps offline after a late response and flushes when the browser reconnects', () => {
    vi.stubGlobal('navigator', { onLine: false });
    network.setNetworkOnline(false);
    network.markNetworkAvailable();
    expect(network.useNetworkStore.getState()).toMatchObject({
      online: false,
      browserOnline: false,
    });
    expect(scheduleFlushWrites).not.toHaveBeenCalled();

    vi.stubGlobal('navigator', { onLine: true });
    network.setNetworkOnline(true);

    expect(network.useNetworkStore.getState()).toMatchObject({ online: true, browserOnline: true });
    expect(scheduleFlushWrites).toHaveBeenCalledOnce();
  });
});
