import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { build } from 'vite';
import { afterEach, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => ({
  sdkLoaded: vi.fn(),
  isSupported: vi.fn(async () => true),
  getToken: vi.fn(async () => 'fixture-token'),
  getMessaging: vi.fn(),
  deleteToken: vi.fn(async () => true),
  onMessage: vi.fn(() => () => {}),
  getNotificationSettings: vi.fn(async () => ({
    devices: [{ installationId: '01234567-0123-4123-a123-0123456789ab', enabled: true }],
  })),
  registerPushDevice: vi.fn(async () => {}),
  revokePushDevice: vi.fn(async () => {}),
  setNotificationPreferences: vi.fn(async () => {}),
}));

vi.mock('@/shared/firebase/config', () => ({
  auth: { currentUser: { uid: 'demo-user' } },
  firebaseApp: {},
}));
vi.mock('@/entities/notifications', () => push);
vi.mock('firebase/messaging', () => {
  push.sdkLoaded();
  return push;
});

afterEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function pushEnv(mode: 'demo' | 'off' | undefined) {
  vi.stubEnv('VITE_STARTER_RELEASE_MODE', mode);
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-cimbra');
  vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', 'true');
  vi.stubEnv('VITE_FIREBASE_VAPID_KEY', 'fixture-vapid');
}

function browser(permission: NotificationPermission) {
  const requestPermission = vi.fn(async () => 'granted');
  const getRegistration = vi.fn(async () => ({ active: {} }));
  const getItem = vi.fn(() => '01234567-0123-4123-a123-0123456789ab');
  const setItem = vi.fn();
  vi.stubGlobal('Notification', { permission, requestPermission });
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration } });
  vi.stubGlobal('localStorage', { getItem, setItem });
  return { requestPermission, getRegistration, getItem, setItem };
}

it.each(['granted', 'default'] as const)(
  'demo is inert with VAPID, cached device and permission %s',
  async (permission) => {
    pushEnv('demo');
    const sideEffects = browser(permission);
    const model = await import('@/features/notifications/model/push');
    expect(await model.getPushAvailability()).toBe('unsupported');
    await expect(model.enablePushNotifications(false, true)).rejects.toThrow('push_unsupported');
    await model.synchronizeActivePushInstallation('demo-user');
    await model.listenForForegroundLeadNotifications(vi.fn());
    expect(await model.revokePushOnThisDevice()).toBe(false);
    expect(await model.revokeCurrentDeviceBeforeSignOut('demo-user')).toBeNull();
    await model.refreshPushOwner('demo-user');
    expect(push.sdkLoaded).not.toHaveBeenCalled();
    expect(push.getToken).not.toHaveBeenCalled();
    expect(push.deleteToken).not.toHaveBeenCalled();
    expect(push.getNotificationSettings).not.toHaveBeenCalled();
    expect(push.registerPushDevice).not.toHaveBeenCalled();
    expect(push.revokePushDevice).not.toHaveBeenCalled();
    expect(push.setNotificationPreferences).not.toHaveBeenCalled();
    for (const effect of Object.values(sideEffects)) expect(effect).not.toHaveBeenCalled();
  },
);

it('preserves foreground, token and synchronization behavior when BG-015 defaults to off', async () => {
  pushEnv(undefined);
  browser('granted');
  const model = await import('@/features/notifications/model/push');
  expect(await model.getPushAvailability()).toBe('ready');
  await model.enablePushNotifications(false);
  await model.listenForForegroundLeadNotifications(vi.fn());
  await model.synchronizeActivePushInstallation('demo-user');
  expect(push.getToken).toHaveBeenCalledTimes(2);
  expect(push.registerPushDevice).toHaveBeenCalledTimes(2);
  expect(push.onMessage).toHaveBeenCalledOnce();
});

it.each(['demo', 'off'] as const)(
  'builds the stable fcm-sw.js URL with Messaging side effects only in off (%s)',
  async (mode) => {
    pushEnv(mode);
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'fixture-key');
    vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '123');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123:web:fixture');
    const stubs: Record<string, string> = {
      'firebase/app': `globalThis.events.push('app-sdk');
      export function initializeApp() { globalThis.events.push('initialize'); }`,
      'firebase/messaging/sw': `globalThis.events.push('messaging-sdk');
      export function getMessaging() { globalThis.events.push('getMessaging'); }
      export function onBackgroundMessage() { globalThis.events.push('background'); }`,
    };
    const result = await build({
      configFile: path.resolve('vite.notifications-sw.config.ts'),
      logLevel: 'silent',
      build: { write: false },
      plugins: [
        {
          name: 'test-messaging-sw-sdk',
          enforce: 'pre',
          resolveId: (id) => (Object.hasOwn(stubs, id) ? `\0${id}` : undefined),
          load: (id) => (id.startsWith('\0') ? stubs[id.slice(1)] : undefined),
        },
      ],
    });
    const outputs = Array.isArray(result) ? result : [result];
    const worker = outputs
      .flatMap((output) => ('output' in output ? output.output : []))
      .find((item) => item.type === 'chunk' && item.fileName === 'fcm-sw.js');
    if (worker?.type !== 'chunk') throw new Error('Expected the fcm-sw.js bundle');
    const events: string[] = [];
    runInNewContext(worker.code, { events });
    expect(events).toEqual(
      mode === 'off'
        ? ['app-sdk', 'messaging-sdk', 'initialize', 'getMessaging', 'background']
        : [],
    );
  },
);
