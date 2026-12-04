// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, matchRoutes, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/shared/i18n';
import { takeLegalAcceptance, LEGAL_TERMS_VERSION } from '@/shared/lib/legal';
import { isWelcomeTourPending, markWelcomeTourComplete } from '@/features/app-tour/model';
import { safeNotificationLoginReturnPath } from '@/features/notifications/model/navigation';
import { useAuthStore } from '@/entities/auth';

const repository = vi.hoisted(() => ({
  signInWithEmail: vi.fn(),
  signUpWithEmail: vi.fn(),
  sendPasswordReset: vi.fn(),
  signOut: vi.fn(),
  onAuthChange: vi.fn(),
  readAdminClaim: vi.fn().mockResolvedValue(false),
  refreshEmailVerification: vi.fn(),
}));
vi.mock('@/entities/auth/api/firebase', () => repository);
// Vite injects the edition-specific binding in the real build.
vi.mock('@/features/company-setup/dataset', () => ({
  get setupRoutePath() {
    return setupEnabled ? '/setup' : null;
  },
  readStarterDataset: () => (setupEnabled ? {} : null),
}));

const account = { uid: 'demo-test-user', emailVerified: false };
const email = 'cuenta@example.test';
const password = 'Test-Only-42';
let container: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter> | undefined;
let emitAuth: (user: typeof account | null) => void;
let unsubscribe: () => void;
let setupEnabled = false;

// jsdom does not implement the native dialog methods used by Modal.
HTMLDialogElement.prototype.showModal ??= function () {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function () {
  this.open = false;
};

beforeEach(() => {
  setupEnabled = false;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  repository.onAuthChange.mockImplementation((callback: typeof emitAuth) => {
    emitAuth = callback;
    callback(null);
    return () => {};
  });
  repository.signInWithEmail.mockImplementation(async () => emitAuth(account));
  repository.signUpWithEmail.mockImplementation(async () => {
    emitAuth(account);
    return { user: account };
  });
  repository.sendPasswordReset.mockResolvedValue(undefined);
  unsubscribe = useAuthStore.getState().init();
  useAuthStore.getState().clearError();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  router = undefined;
  container.remove();
  unsubscribe();
  takeLegalAcceptance();
  markWelcomeTourComplete(account.uid);
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function openLogin(from?: unknown, uid?: string | null) {
  const { LoginPage } = await import('@/pages/login');
  const destination = () => createElement('main', null, 'Destino');
  const result = createMemoryRouter(
    [
      { path: '/login', Component: LoginPage },
      { path: '*', Component: destination },
    ],
    {
      initialEntries: [
        {
          pathname: '/login',
          state: from === undefined ? null : uid === undefined ? { from } : { from, uid },
        },
      ],
    },
  );
  router = result;
  await act(async () => root.render(createElement(RouterProvider, { router: result })));
  return result;
}

function button(name: string) {
  const result = [...container.querySelectorAll('button')].find(
    (item) => item.textContent === name,
  );
  if (!result) throw new Error(`No se encontró el botón ${name}`);
  return result;
}

function fill(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function fillCredentials(value = password) {
  await act(async () => {
    fill('email', email);
    fill('password', value);
  });
}

describe('LoginPage', () => {
  it('carga el formulario en la ruta pública /login del router web', async ({ onTestFinished }) => {
    window.history.replaceState(null, '', '/login');
    const { router: webRouter } = await import('@/app/router');
    let unsubscribe: (() => void) | undefined;
    onTestFinished(() => {
      unsubscribe?.();
      webRouter.dispose();
      window.history.replaceState(null, '', '/');
    });
    await new Promise<void>((resolve) => {
      const onReady = () => {
        if (!webRouter.state.initialized) return;
        unsubscribe?.();
        unsubscribe = undefined;
        resolve();
      };
      unsubscribe = webRouter.subscribe(onReady);
      onReady();
    });
    await act(async () => root.render(createElement(RouterProvider, { router: webRouter })));
    expect(webRouter.state.location.pathname).toBe('/login');
    expect(container.querySelector('main h2')?.textContent).toBe(t('login.signIn'));
    expect(button(t('login.enter')).type).toBe('submit');
  });

  it('inicia sesión y vuelve al destino del guard conservando búsqueda y ancla', async () => {
    const activeRouter = await openLogin({
      pathname: '/projects/proyecto',
      search: '?tab=presupuestos',
      hash: '#detalle',
    });
    expect(container.querySelector('label[for="email"]')?.textContent).toBe(t('login.email'));
    await fillCredentials();
    await act(async () => button(t('login.enter')).click());
    expect(repository.signInWithEmail).toHaveBeenCalledWith(email, password);
    expect(activeRouter.state.location).toMatchObject({
      pathname: '/projects/proyecto',
      search: '?tab=presupuestos',
      hash: '#detalle',
    });
    expect(activeRouter.state.historyAction).toBe('REPLACE');
  });

  it.each([
    ['la misma cuenta', account.uid, '/catalog'],
    ['un enlace sin cuenta previa', null, '/catalog'],
    ['otra cuenta', 'otra-cuenta', '/budgets'],
  ])('tras cerrar sesión, solo vuelve a la ruta previa con %s', async (_label, uid, expected) => {
    const activeRouter = await openLogin({ pathname: '/catalog' }, uid);
    await fillCredentials();
    await act(async () => button(t('login.enter')).click());
    expect(activeRouter.state.location.pathname).toBe(expected);
  });

  it.each([
    undefined,
    { pathname: '//externo.example.test' },
    { pathname: 'https://externo.example.test/' },
    { pathname: '/\\externo.example.test' },
    { pathname: '/\t/externo.example.test' },
    { pathname: '/projects?tab=presupuestos' },
    { pathname: '/projects', search: '//externo.example.test' },
    { pathname: '/projects', hash: [] },
    { pathname: '/projects/../LOGIN/' },
    { pathname: '/%6cogin//' },
    { pathname: '/setup', search: '?mode=manual&from=catalog' },
    { pathname: '/profile/solicitudes', search: '?leadId=uno&leadId=dos' },
    { pathname: '/profile/solicitudes', search: '?leadId=uno&otro=dos' },
    { pathname: '/profile/solicitudes/', search: '?leadId=uno&%6ceadId=dos', hash: '#detalle' },
    { pathname: '/PROFILE/%73olicitudes/', search: '?%6ceadId=uno&lead%49d=dos' },
    { pathname: '/profile/solicitudes/', search: '?leadId=%2Fexterno' },
    { pathname: '/profile/solicitudes/', search: '?leadId=%2573olicitud_1' },
    { pathname: '/profile/solicitudes/', search: '?%256ceadId=solicitud_1' },
    { pathname: '/profile/solicitudes/', search: '?utm_source=guia&%25256ceadId=solicitud_1' },
    { pathname: '/profile/solicitudes/', search: '?leadId=solicitud_1%ZZ' },
    { pathname: '/profile/solicitudes/', search: '?leadId=' },
    { pathname: '/profile/solicitudes', search: '?lea\tdId=solicitud_1' },
  ])('usa Presupuestos cuando el destino es ausente o inválido: %j', async (from) => {
    const activeRouter = await openLogin(from);
    await act(async () => emitAuth(account));
    expect(activeRouter.state.location).toMatchObject({
      pathname: '/budgets',
      search: '',
      hash: '',
    });
  });

  it.each([
    ['?mode=manual&from=catalog&step=review', '?mode=manual&from=catalog'],
    ['?mode=manual&from=help', '?mode=manual&from=help'],
    ['?mode=manual&from=//externo.example.test', '?mode=manual'],
    ['?step=review&from=catalog', ''],
  ])('normaliza el retorno a /setup cuando está habilitado: %s', async (search, expected) => {
    setupEnabled = true;
    const activeRouter = await openLogin({ pathname: '/setup', search, hash: '#detalle' });
    await act(async () => emitAuth(account));
    expect(activeRouter.state.location).toMatchObject({
      pathname: '/setup',
      search: expected,
      hash: '',
    });
  });

  it('conserva el destino legítimo de una notificación al restaurar la sesión', async () => {
    const activeRouter = await openLogin({
      pathname: '/profile/solicitudes',
      search: '?leadId=solicitud_1',
      hash: '',
    });
    await act(async () => emitAuth(account));
    expect(activeRouter.state.location).toMatchObject({
      pathname: '/profile/solicitudes',
      search: '?leadId=solicitud_1',
    });
  });

  it.each([
    { pathname: '/profile/solicitudes/', search: '?leadId=solicitud_1', hash: '#detalle' },
    { pathname: '/PROFILE/%73olicitudes/', search: '?%6ceadId=%73olicitud_1', hash: '#detalle' },
    { pathname: '/profile/solicitudes/', search: '', hash: '#solicitudes' },
    { pathname: '/profile/solicitudes/', search: '?utm_source=guia', hash: '#detalle' },
    {
      pathname: '/profile/solicitudes',
      search: '?utm_source=leadId&ref%25=%256ceadId&%2574ab=detalle',
      hash: '#detalle',
    },
  ])('conserva la ruta interna de solicitudes con sus componentes: %j', async (from) => {
    expect(matchRoutes([{ path: '/profile/solicitudes' }], from)).not.toBeNull();
    const activeRouter = await openLogin(from);
    await act(async () => emitAuth(account));
    expect(activeRouter.state.location).toMatchObject(from);
  });

  it.each([
    '/profile/solicitudes/?leadId=solicitud_1',
    '/profile/solicitudes?leadId=solicitud_1#detalle',
    '/profile/solicitudes?%6ceadId=%73olicitud_1',
  ])('mantiene el contrato push canónico y rechaza %s', (path) => {
    expect(safeNotificationLoginReturnPath(path)).toBeNull();
  });

  it('muestra el error de credenciales sin abandonar /login y permite reintentar', async () => {
    repository.signInWithEmail.mockRejectedValueOnce({ code: 'auth/invalid-credential' });
    const activeRouter = await openLogin();
    await fillCredentials();
    await act(async () => button(t('login.enter')).click());
    expect(activeRouter.state.location.pathname).toBe('/login');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      t('login.errorInvalidCredentials'),
    );
    expect(button(t('login.enter')).disabled).toBe(false);
    await act(async () => button(t('login.enter')).click());
    expect(activeRouter.state.location.pathname).toBe('/budgets');
  });

  it('exige contraseña válida y aceptación legal, y prepara el tour tras el alta', async () => {
    const activeRouter = await openLogin();
    await act(async () => button(t('login.noAccount')).click());
    await fillCredentials('debil');
    expect(button(t('login.register')).disabled).toBe(true);
    await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    expect(button(t('login.register')).disabled).toBe(true);
    await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    await fillCredentials();
    expect(button(t('login.register')).disabled).toBe(true);
    await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    expect(container.querySelector('label a[href="/legal/condiciones"]')).not.toBeNull();
    expect(container.querySelector('label a[href="/legal/privacidad"]')).not.toBeNull();
    await act(async () => button(t('login.register')).click());
    expect(repository.signUpWithEmail).toHaveBeenCalledWith(email, password);
    expect(takeLegalAcceptance()).toBe(LEGAL_TERMS_VERSION);
    expect(isWelcomeTourPending(account.uid)).toBe(true);
    expect(activeRouter.state.location.pathname).toBe('/budgets');
  });

  it('no conserva la aceptación ni activa el tour si el alta falla', async () => {
    repository.signUpWithEmail.mockRejectedValueOnce({ code: 'auth/email-already-in-use' });
    const activeRouter = await openLogin();
    await act(async () => button(t('login.noAccount')).click());
    await fillCredentials();
    await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    await act(async () => button(t('login.register')).click());
    expect(activeRouter.state.location.pathname).toBe('/login');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(t('login.errorEmailInUse'));
    expect(takeLegalAcceptance()).toBeNull();
    expect(isWelcomeTourPending(account.uid)).toBe(false);
  });

  it('conserva la aceptación del alta pero reserva el tour al asistente en demo', async () => {
    setupEnabled = true;
    await openLogin();
    await act(async () => button(t('login.noAccount')).click());
    await fillCredentials();
    await act(async () => container.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    await act(async () => button(t('login.register')).click());
    expect(takeLegalAcceptance()).toBe(LEGAL_TERMS_VERSION);
    expect(isWelcomeTourPending(account.uid)).toBe(false);
  });

  it('ofrece recuperación accesible, anuncia el error y confirma el reintento', async () => {
    repository.sendPasswordReset.mockRejectedValueOnce({ code: 'auth/too-many-requests' });
    const activeRouter = await openLogin();
    await fillCredentials();
    await act(async () => button(t('login.forgotPassword')).click());
    const dialog = container.querySelector('dialog');
    expect(dialog?.getAttribute('aria-label')).toBe(t('login.resetPasswordTitle'));
    expect(dialog?.querySelector('label[for="resetEmail"]')?.textContent).toBe(t('login.email'));
    expect(dialog?.querySelector<HTMLInputElement>('#resetEmail')?.value).toBe(email);
    await act(async () => button(t('login.resetPasswordButton')).click());
    expect(dialog?.querySelector('[role="alert"]')?.textContent).toBe(
      t('login.errorTooManyRequests'),
    );
    await act(async () => button(t('login.resetPasswordButton')).click());
    expect(repository.sendPasswordReset).toHaveBeenLastCalledWith(email);
    expect(dialog?.querySelector('[role="status"]')?.textContent).toBe(
      t('login.resetPasswordSent'),
    );
    expect(activeRouter.state.location.pathname).toBe('/login');
  });
});
