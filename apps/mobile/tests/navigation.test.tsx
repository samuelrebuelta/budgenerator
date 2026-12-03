import { router } from 'expo-router';
import { Platform } from 'react-native';
import { createMMKV } from 'react-native-mmkv';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { networkStore, setNetworkLink, setNetworkOnline } from '@bg/app-core/network';
import { createBudgetRepository } from '@bg/firebase-api/budget';
import { legacyBudget } from '../../../packages/firebase-api/tests/legacyBudgetFixture';
import { memoryFirestore } from '../../../packages/firebase-api/tests/memoryFirestore';
import { budgetRecord, user } from '../../../packages/domain/tests/fixtures';
import { coordinator, repositories, useAuthStore } from '../src/state/stores';
import { LAST_TAB_KEY, readLastTab } from '../src/navigation/lastTab';
import { TAB_SCREENS } from '../src/navigation/tabs';
import { userStorage } from '../src/platform/userStorage';
import * as variant from '../src/platform/variant';
import { nativeTabBar, setMockUser } from './helpers';

jest.mock('../src/platform/variant', () => ({ __esModule: true, appVariant: 'development' }));

const tabScreens = [
  ['budgets', 'budgets-list'],
  ['projects', 'projects-empty'],
  ['team', 'team-screen'],
  ['leads', 'leads-empty'],
] as const;

function tabState(view: Awaited<ReturnType<typeof renderRouter>>) {
  return view
    .getRouterState()
    ?.routes.find((route) => route.name === '__root')
    ?.state?.routes.find((route) => route.name === '(app)')
    ?.state?.routes.find((route) => route.name === '(tabs)')?.state;
}

function selectedTab(view: Awaited<ReturnType<typeof renderRouter>>) {
  const state = tabState(view);
  return state?.index === undefined ? undefined : state.routes[state.index]?.name;
}

beforeEach(() => {
  coordinator.resetSession(null);
  useAuthStore.setState({ user: null, loading: true, error: null, emailVerified: false });
});

describe('guard de sesión (equivalente a AuthGuard)', () => {
  it('lleva al login sin sesión y protege las rutas de la app', async () => {
    setMockUser(null);
    await renderRouter('./app', { initialUrl: '/projects' });

    await waitFor(() => expect(screen).toHavePathname('/login'));
    expect(screen.getByRole('header', { name: 'Iniciar sesión' })).toBeOnTheScreen();
    expect(screen.queryByTestId('projects-placeholder')).toBeNull();
  });

  it('no abre las tabs hasta que el coordinador tiene la sesión lista y permite reintentar', async () => {
    const fetchBudgets = repositories.budget.fetchBudgets as jest.Mock;
    fetchBudgets.mockRejectedValueOnce(new Error('permission-denied'));
    setMockUser({ uid: 'guard-error' });
    await renderRouter('./app', { initialUrl: '/' });

    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    expect(screen.queryByTestId('budgets-list')).toBeNull();

    await fireEvent.press(retry);
    expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  });

  it.each([true, false])(
    'arranca con datos pre-BC3 y canónicos presentes: %s',
    async (hasCurrent) => {
      const uid = hasCurrent ? 'mixed-budgets' : 'older-budgets';
      const firestore = memoryFirestore();
      firestore.data.set(`users/${uid}`, user(uid));
      firestore.data.set(`users/${uid}/budgets/old`, legacyBudget('old', 'sections'));
      const budgets = createBudgetRepository({ ...firestore, currentUid: () => uid });
      if (hasCurrent) await budgets.createBudget(uid, budgetRecord('current'));
      jest
        .mocked(repositories.budget.fetchBudgetList)
        .mockImplementationOnce((id) => budgets.fetchBudgetList(id));
      setMockUser({ uid });
      await renderRouter('./app', { initialUrl: '/' });

      expect(await screen.findByText('1 presupuesto anterior')).toBeOnTheScreen();
      expect(screen.getByText(/sigue guardado y no se puede editar en la app/i)).toBeOnTheScreen();
      expect(screen.queryByTestId('budget-row-old')).toBeNull();
      expect(screen.queryByText('No hay presupuestos')).toBeNull();
      if (hasCurrent) expect(screen.getByTestId('budget-row-current')).toBeOnTheScreen();
      else expect(screen.getByText('No hay presupuestos en el formato actual')).toBeOnTheScreen();
    },
  );

  it.each([
    [new Error('datos privados'), 'no-code'],
    [{ code: 'firestore/unknown', message: 'datos privados' }, 'sdk-unknown'],
  ])('distingue en el arranque los fallos sin código de los del SDK (%s)', async (error, code) => {
    const uid = `startup-${code}`;
    const firestore = memoryFirestore();
    firestore.sdk.getDocs = jest.fn().mockRejectedValueOnce(error);
    const budgets = createBudgetRepository({ ...firestore, currentUid: () => uid });
    jest
      .mocked(repositories.budget.fetchBudgetList)
      .mockImplementationOnce(budgets.fetchBudgetList);
    setMockUser({ uid });
    await renderRouter('./app', { initialUrl: '/' });

    expect(
      await screen.findByText(`Diagnóstico: budget/loadBudgets · list/${code}`),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/datos privados/)).toBeNull();
    expect(screen.queryByTestId('budgets-list')).toBeNull();
  });

  it('muestra la operación inicial y el código RNFB en desarrollo, sin exponer el error original', async () => {
    (repositories.profile.fetchProfile as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('users/private-uid/settings/profile private@example.test'), {
        code: 'firestore/permission-denied',
      }),
    );
    setMockUser({ uid: 'startup-diagnostic' });
    await renderRouter('./app', { initialUrl: '/' });

    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    expect(
      await screen.findByText('Diagnóstico: profile/loadProfile · permission-denied'),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/private-uid|private@example\.test/)).toBeNull();
    expect(screen.queryByTestId('budgets-list')).toBeNull();

    await fireEvent.press(retry);
    expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
    expect(screen.queryByText(/Diagnóstico:/)).toBeNull();
  });

  it('no muestra cadenas arbitrarias de Plantillas en el error principal del arranque', async () => {
    jest
      .mocked(repositories.template.fetchTemplates)
      .mockRejectedValueOnce(new Error('marker-privado-sintetico@example.test'));
    setMockUser({ uid: 'startup-template-redaction' });
    await renderRouter('./app', { initialUrl: '/' });

    expect(
      await screen.findByText('Diagnóstico: template/loadTemplates · no-code'),
    ).toBeOnTheScreen();
    expect(screen.getByText('No hemos podido abrir tu espacio de trabajo.')).toBeOnTheScreen();
    expect(screen.queryByText(/marker-privado-sintetico/)).toBeNull();
  });

  it('clasifica sin conexión un fallo sin código de Plantillas sin mostrar su mensaje', async () => {
    let reject!: (error: Error) => void;
    const fetch = jest.mocked(repositories.template.fetchTemplates);
    fetch.mockClear().mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    );
    setMockUser({ uid: 'startup-template-offline' });
    const readyDuringOutage = jest.fn();
    const stop = coordinator.sessionStore.subscribe((state) => {
      if (state.status === 'ready') readyDuringOutage(networkStore.getState().online);
    });
    try {
      await renderRouter('./app', { initialUrl: '/' });
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      await act(async () => {
        reject(new Error('Network failed: marker-privado-offline@example.test'));
      });
      expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
      expect(screen.queryByText(/marker-privado-offline/)).toBeNull();
      expect(readyDuringOutage).toHaveBeenCalledWith(false);
    } finally {
      stop();
      await act(async () => setNetworkOnline(true));
    }
  });

  it('recupera el diagnóstico y Reintentar al volver el enlace tras un error de arranque', async () => {
    const fetchProfile = jest.mocked(repositories.profile.fetchProfile);
    fetchProfile.mockClear();
    fetchProfile.mockRejectedValueOnce({ code: 'firestore/permission-denied' });
    setMockUser({ uid: 'startup-reconnect' });
    await renderRouter('./app', { initialUrl: '/' });

    const diagnostic = 'Diagnóstico: profile/loadProfile · permission-denied';
    try {
      expect(await screen.findByText(diagnostic)).toBeOnTheScreen();

      await act(async () => setNetworkLink(false));
      expect(screen.getByText('Abriendo la última copia guardada…')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();

      await act(async () => setNetworkLink(true));
      expect(networkStore.getState()).toMatchObject({ browserOnline: true, online: false });
      expect(fetchProfile).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('budgets-list')).toBeNull();
      expect(screen.getByText(diagnostic)).toBeOnTheScreen();

      await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
      expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
      expect(fetchProfile).toHaveBeenCalledTimes(2);
      expect(networkStore.getState().online).toBe(true);
    } finally {
      await act(async () => setNetworkOnline(true));
    }
  });

  it.each([undefined, '1'])(
    'en producción solo muestra el diagnóstico con el flag de QA (%s)',
    async (flag) => {
      const build = jest.replaceProperty(variant, 'appVariant', 'production');
      const previousFlag = process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS;
      try {
        if (flag) process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS = flag;
        else delete process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS;
        (repositories.budget.fetchBudgets as jest.Mock).mockRejectedValueOnce({
          code: 'firestore/private-token',
          message: 'private@example.test',
        });
        setMockUser({ uid: 'startup-release' });
        await renderRouter('./app', { initialUrl: '/' });

        expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeOnTheScreen();
        if (flag)
          expect(
            await screen.findByText('Diagnóstico: budget/loadBudgets · sdk-unknown'),
          ).toBeOnTheScreen();
        else expect(screen.queryByText(/Diagnóstico:/)).toBeNull();
        expect(screen.queryByText(/private-token|private@example\.test/)).toBeNull();
        expect(screen.queryByTestId('budgets-list')).toBeNull();
      } finally {
        build.restore();
        if (previousFlag === undefined) delete process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS;
        else process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS = previousFlag;
      }
    },
  );
});

describe('tabs y D8', () => {
  it('resuelve un wipe en frío antes de restaurar la última pestaña del mismo UID', async () => {
    setMockUser({ uid: 'cold-return' });
    const disk = createMMKV({ id: 'device-session' });
    disk.set('session.lastUid', 'cold-return');
    disk.set('session.pendingWipe', JSON.stringify({ uid: 'cold-return', signOut: false }));
    userStorage('cold-return').set(LAST_TAB_KEY, 'team');

    await renderRouter('./app', { initialUrl: '/' });

    expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
    expect(screen).toHavePathname('/budgets');
    expect(disk.getString('session.pendingWipe')).toBeUndefined();
  });

  it('abre Presupuestos primero y verifica SF Symbols en iOS o el foco de las cuatro tabs en Android', async () => {
    setMockUser({ uid: 'first-time' });
    const view = await renderRouter('./app', { initialUrl: '/' });

    expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
    expect(screen).toHavePathname('/budgets');
    if (Platform.OS === 'android') {
      expect(
        tabState(view)
          ?.routes.map(({ name }) => name)
          .sort(),
      ).toEqual(tabScreens.map(([name]) => name).sort());
      for (const [tab, testID] of tabScreens) {
        await act(async () => router.navigate(`/${tab}`));
        await waitFor(() => expect(screen).toHavePathname(`/${tab}`));
        expect(selectedTab(view)).toBe(tab);
        expect(await screen.findByTestId(testID)).toBeOnTheScreen();
        expect(readLastTab('first-time')).toBe(tab);
      }
      return;
    }
    const tabBar = nativeTabBar(screen.toJSON());
    expect(tabBar.items).toEqual(
      TAB_SCREENS.map((tab) => ({
        key: tab.name,
        title: tab.title,
        icon: tab.sf.default,
        selectedIcon: tab.sf.selected,
        testID: `tab-${tab.name}`,
      })),
    );
    expect(tabBar.selected).toBe('budgets');
    // iOS 26: the Liquid Glass tab bar minimises while scrolling down.
    expect(tabBar.host.tabBarMinimizeBehavior).toBe('onScrollDown');
    // Inactive tabs are mounted too (one header per tab stack); the first is Presupuestos.
    expect(screen.getAllByRole('button', { name: 'Menú de la cuenta' })[0]).toBeOnTheScreen();
  });

  it('guarda la última tab en el MMKV del UID y vuelve a abrir en ella', async () => {
    setMockUser({ uid: 'returning' });
    const view = await renderRouter('./app', { initialUrl: '/' });
    await screen.findByTestId('budgets-list');

    // The tab bar is native: simulate the navigation that its focus triggers.
    await act(async () => {
      router.navigate('/team');
    });
    await waitFor(() => expect(screen).toHavePathname('/team'));
    expect(await screen.findByTestId('team-screen')).toBeOnTheScreen();
    expect(Platform.OS === 'ios' ? nativeTabBar(screen.toJSON()).selected : selectedTab(view)).toBe(
      'team',
    );
    expect(userStorage('returning').getString(LAST_TAB_KEY)).toBe('team');
    expect(readLastTab('returning')).toBe('team');
    expect(readLastTab('another-account')).toBe('budgets');
    await view.unmount();

    // Next launch.
    const relaunched = await renderRouter('./app', { initialUrl: '/' });
    await waitFor(() => expect(screen).toHavePathname('/team'));
    expect(selectedTab(relaunched)).toBe('team');
    expect(await screen.findByTestId('team-screen')).toBeOnTheScreen();
  });
});

describe('con el router global desenlazado', () => {
  function unbindGlobalRouter() {
    return (['push', 'dismiss', 'dismissTo', 'back', 'navigate'] as const).map((method) =>
      jest.spyOn(router, method).mockImplementation(() => {
        throw new Error(`El router global está desenlazado: ${method}`);
      }),
    );
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('abre Mi cuenta desde Proyectos, vuelve al menú y lo cierra', async () => {
    setMockUser({ uid: 'menu-from-projects' });
    await renderRouter('./app', { initialUrl: '/projects' });
    expect(await screen.findByTestId('projects-empty')).toBeOnTheScreen();
    // Inactive tabs also render their headers; Proyectos is the second tab.
    const accountMenu = screen.getAllByRole('button', { name: 'Menú de la cuenta' })[1];
    if (!accountMenu) throw new Error('No se encontró el menú de la cuenta de Proyectos');

    const spies = unbindGlobalRouter();
    await fireEvent.press(accountMenu);
    expect(screen).toHavePathname('/menu');
    await fireEvent.press(screen.getByRole('button', { name: 'Mi cuenta' }));
    expect(screen).toHavePathname('/menu/account');
    const account = screen.getByRole('button', { name: 'Cambiar contraseña' });
    expect(account).toBeOnTheScreen();

    // The native stack draws the back button; fire its event on the enclosing screen.
    await fireEvent(account, 'headerBackButtonClicked');
    expect(screen).toHavePathname('/menu');

    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
    await waitFor(() => expect(screen).toHavePathname('/projects'));
    expect(screen.getByTestId('projects-empty')).toBeOnTheScreen();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('Cerrar quita la hoja entera, incluso si Mi cuenta sigue en su pila', async () => {
    setMockUser({ uid: 'menu-nested-close' });
    await renderRouter('./app', { initialUrl: '/projects' });
    await screen.findByTestId('projects-empty');
    const spies = unbindGlobalRouter();
    await fireEvent.press(screen.getAllByTestId('account-menu-button')[1]!);
    await fireEvent.press(screen.getByRole('button', { name: 'Mi cuenta' }));
    expect(screen).toHavePathname('/menu/account');

    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen).toHavePathname('/projects');
    expect(screen.getByTestId('projects-empty')).toBeOnTheScreen();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ['/menu', 'Mi cuenta'],
    ['/menu/account', 'Cambiar contraseña'],
  ])('Cerrar tras una entrada directa a %s abre las pestañas', async (initialUrl, button) => {
    setMockUser({ uid: 'menu-direct' });
    const view = await renderRouter('./app', { initialUrl });
    await screen.findByRole('button', { name: button });
    expect(screen).toHavePathname(initialUrl);
    const selected = selectedTab(view);
    const tab = tabScreens.find(([name]) => name === selected);
    if (!tab) throw new Error('No hay una pestaña activa detrás del menú');
    if (Platform.OS === 'ios') expect(nativeTabBar(screen.toJSON()).selected).toBe(selected);

    const spies = unbindGlobalRouter();
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen).toHavePathname(`/${selected}`);
    expect(selectedTab(view)).toBe(selected);
    expect(await screen.findByTestId(tab[1])).toBeOnTheScreen();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('abre el resumen del estimador desde Solicitudes sin pasar por un placeholder', async () => {
    setMockUser({ uid: 'menu-from-leads' });
    await renderRouter('./app', { initialUrl: '/leads' });
    const configure = await screen.findByRole('button', {
      name: 'Configurar formulario de solicitudes',
    });

    const spies = unbindGlobalRouter();
    await fireEvent.press(configure);
    expect(await screen.findByRole('button', { name: 'Configurar en la web' })).toBeOnTheScreen();
    expect(screen).toHavePathname('/menu/estimator');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
