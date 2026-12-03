import { router } from 'expo-router';
import { AppState, BackHandler } from 'react-native';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import {
  addChapter,
  addItem,
  chapterSlots,
  createEmptyDocument,
} from '@bg/domain/construction-document';
import type { CatalogRecord } from '@bg/domain/catalog/record';
import { budgetView } from '@bg/domain/budget/record';
import { RevisionConflictError } from '@bg/firebase-api/storedDocument';
import { networkStore, setNetworkLink, setNetworkOnline } from '@bg/app-core/network';
import { sessionRevision } from '@bg/app-core/session';
import { user } from '../../../packages/domain/tests/fixtures';
import {
  coordinator,
  repositories,
  shouldOpenSetup,
  useBudgetStore,
  useCatalogStore,
  useProfileStore,
} from '../src/state/stores';
import { userStorage } from '../src/platform/userStorage';
import { emitAuthUser, fakeUser, setMockUser } from './helpers';

jest.mock('@mobile/setup-binding', () => require('../src/features/setup/binding.demo'), {
  virtual: true,
});
jest.mock('../src/platform/setupEnvironment', () => ({ canUseSetupDemo: () => true }));
jest.mock(
  'react-native/Libraries/Components/Switch/AndroidSwitchNativeComponent',
  () => require('./androidSwitchMock').default,
);
jest.mock('react-native/Libraries/Components/Switch/SwitchNativeComponent', () => ({
  __esModule: true,
  default: 'RCTSwitch',
  Commands: { setValue: jest.fn() },
}));

const creationTime = '2026-11-29T00:00:00Z';
const completedAt = { seconds: Date.parse(creationTime) / 1000, nanoseconds: 0 };
const record: CatalogRecord = {
  id: 'main',
  revision: 1,
  createdAt: creationTime,
  updatedAt: creationTime,
  document: createEmptyDocument('catalog', { name: 'Mi catálogo' }),
};

beforeEach(() => {
  coordinator.resetSession(null);
  setNetworkOnline(true);
  jest.clearAllMocks();
  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue(record);
  jest.mocked(repositories.profile.fetchProfile).mockResolvedValue(null);
});

function appStack(view: Awaited<ReturnType<typeof renderRouter>>) {
  return view
    .getRouterState()
    ?.routes.find((route) => route.name === '__root')
    ?.state?.routes.find((route) => route.name === '(app)')?.state;
}

it.each([
  ['/budgets', false],
  ['/projects', true],
] as const)(
  'guarda el primer presupuesto desde %s y Atrás vuelve a la lista',
  async (initialUrl, hasDraft) => {
    const uid = `setup-first-budget-${hasDraft ? 'resumed' : 'new'}`;
    setMockUser(Object.assign(fakeUser(uid), { metadata: { creationTime } }));
    const commit = jest.mocked(repositories.catalog.commitSetupImport);
    commit.mockImplementationOnce(async (_uid, document) => ({
      result: { kind: 'imported', addedParts: 1, addedConcepts: 2 },
      catalog: { ...record, document, revision: 2 },
      profile: null,
    }));
    const create = jest.mocked(repositories.budget.createBudget);
    create.mockImplementationOnce(async (owner, pending) => ({
      userData: { ...user(owner), totalBudgetsCreated: 1 },
      record: {
        ...pending,
        revision: 1,
        number: 1,
        document: {
          ...pending.document,
          business: {
            ...pending.document.business,
            budgetNumber: pending.document.business.budgetNumber.trim() || '1',
          },
        },
      },
    }));
    const view = await renderRouter('./app', { initialUrl });
    await fireEvent.press(await screen.findByRole('button', { name: 'Continuar' }));
    if (hasDraft) {
      await act(async () => {
        useBudgetStore.getState().startDraft();
        useBudgetStore.getState().updateInfo({ clientName: 'Cliente del borrador' });
      });
    }
    await fireEvent.press(screen.getByRole('checkbox', { name: /Electricidad/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Revisar propuesta' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Añadir al catálogo' }));
    await fireEvent.press(
      await screen.findByRole('button', {
        name: hasDraft ? 'Continuar mi borrador' : 'Crear mi primer presupuesto',
      }),
    );
    expect(screen).toHavePathname('/budgets/new');
    const client = await screen.findByTestId('budget-client-name');
    if (hasDraft) expect(client).toHaveDisplayValue('Cliente del borrador');
    else await fireEvent.changeText(client, 'Cliente nuevo');

    const budgetStack = () =>
      appStack(view)
        ?.routes.find(({ name }) => name === '(tabs)')
        ?.state?.routes.find(({ name }) => name === 'budgets')?.state;
    const onDraft = budgetStack();
    await fireEvent.press(screen.getByTestId('budget-save'));
    expect(await screen.findByTestId('budget-accept')).toBeOnTheScreen();
    const saved = create.mock.calls[0]?.[1];
    expect(screen).toHavePathname(`/budgets/${saved?.id}`);
    const onSaved = budgetStack();
    await act(async () => router.back());
    expect(screen).toHavePathname('/budgets');
    for (const stack of [onDraft, onSaved]) {
      expect(stack?.index).toBe(1);
      expect(stack?.routes.map(({ name }) => name)).toEqual(['index', '[budgetId]/index']);
    }
    expect(budgetStack()?.index).toBe(0);
    expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
    expect(create).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(1);
  },
);

it('abre Catálogo desde el final del alta sobre las tabs y Cerrar vuelve con una sola pulsación', async () => {
  const uid = 'setup-done-catalog';
  setMockUser(Object.assign(fakeUser(uid), { metadata: { creationTime } }));
  const commit = jest.mocked(repositories.catalog.commitSetupImport);
  commit.mockImplementationOnce(async (_uid, document) => ({
    result: { kind: 'imported', addedParts: 1, addedConcepts: 2 },
    catalog: { ...record, document, revision: 2 },
    profile: null,
  }));
  const view = await renderRouter('./app', { initialUrl: '/budgets' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Continuar' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: /Electricidad/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Revisar propuesta' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Añadir al catálogo' }));
  const openCatalog = await screen.findByRole('button', { name: 'Ver mi catálogo' });

  // The actual screen actions must work through their tree's router, not the global singleton.
  const spies = (['push', 'replace', 'back', 'dismiss'] as const).map((method) =>
    jest.spyOn(router, method).mockImplementation(() => {
      throw new Error(`Router global desenlazado: ${method}`);
    }),
  );
  try {
    await fireEvent.press(openCatalog);
    expect(await screen.findByLabelText('Buscar en catálogo')).toBeOnTheScreen();
    expect(screen).toHavePathname('/menu/catalog');
    const stackOnCatalog = appStack(view);

    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen).toHavePathname('/budgets');
    expect(stackOnCatalog?.index).toBe(1);
    expect(stackOnCatalog?.routes.map(({ name }) => name)).toEqual(['(tabs)', 'menu']);
    expect(appStack(view)?.index).toBe(0);
    expect(screen.getByTestId('budgets-list')).toBeOnTheScreen();
    await fireEvent.press(screen.getAllByTestId('account-menu-button')[0]!);
    await fireEvent.press(screen.getByRole('button', { name: 'Mi cuenta' }));
    expect(screen).toHavePathname('/menu/account');
    expect(commit).toHaveBeenCalledTimes(1);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

it.each(['/menu/catalog', '/budgets'])(
  'Cerrar mantiene la navegación habitual desde %s',
  async (initialUrl) => {
    setMockUser(fakeUser('setup-catalog-control'));
    const view = await renderRouter('./app', { initialUrl });
    if (initialUrl === '/budgets') {
      await screen.findByTestId('budgets-list');
      await fireEvent.press(screen.getAllByTestId('account-menu-button')[0]!);
      await fireEvent.press(screen.getByRole('button', { name: 'Catálogo' }));
    }
    expect(await screen.findByLabelText('Buscar en catálogo')).toBeOnTheScreen();
    expect(appStack(view)?.routes.map(({ name }) => name)).toEqual(['(tabs)', 'menu']);
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
    expect(appStack(view)?.index).toBe(0);
    expect(appStack(view)?.routes[0]?.name).toBe('(tabs)');
    expect(repositories.catalog.commitSetupImport).not.toHaveBeenCalled();
  },
);

it('evalúa el alta autenticada directa en servidor y oculta las tabs hasta omitir', async () => {
  setMockUser(null);
  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValueOnce(null);
  jest.mocked(repositories.auth.signUpWithEmail).mockImplementationOnce(async () => {
    const user = fakeUser('setup-registration');
    Object.assign(user, { metadata: { creationTime } });
    emitAuthUser(user);
    return { user } as Awaited<ReturnType<typeof repositories.auth.signUpWithEmail>>;
  });
  await renderRouter('./app', { initialUrl: '/register' });
  await fireEvent.changeText(await screen.findByLabelText('Email'), 'ana@example.test');
  await fireEvent.changeText(screen.getByLabelText('Contraseña'), 'Reforma2026');
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByRole('button', { name: 'Registrarse' }));

  expect(await screen.findByText('Configura tu empresa')).toBeOnTheScreen();
  expect(screen.queryByTestId('budgets-list')).toBeNull();
  expect(repositories.profile.fetchProfile).toHaveBeenCalledWith(
    'setup-registration',
    'server',
    expect.any(Function),
  );
  expect(repositories.catalog.ensureCatalog).toHaveBeenCalledWith(
    'setup-registration',
    expect.objectContaining({ tree: [] }),
    expect.any(Function),
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Ahora no, empezar en blanco' }));
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  expect(repositories.profile.skipSetup).toHaveBeenCalledTimes(1);

  await act(async () => router.push('/menu/help'));
  await fireEvent.press(await screen.findByRole('button', { name: 'Catálogo base por oficio' }));
  expect(await screen.findByText('Elige tus oficios')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Atrás' }));
  expect(await screen.findByLabelText('Buscar en ayuda')).toBeOnTheScreen();
});

it.each(['/leads/demo-lead', '/budgets/new'])(
  'respeta el enlace inicial %s sin lanzar el alta',
  async (initialUrl) => {
    setMockUser(Object.assign(fakeUser('setup-link'), { metadata: { creationTime } }));
    await renderRouter('./app', { initialUrl });
    await waitFor(() => expect(coordinator.sessionStore.getState().status).toBe('ready'));
    expect(screen).toHavePathname(initialUrl);
    expect(screen.queryByText('Configura tu empresa')).toBeNull();
    expect(repositories.profile.fetchProfile).not.toHaveBeenCalledWith(
      'setup-link',
      'server',
      expect.any(Function),
    );
  },
);

it('preserva leadId de una notificación a través del login para una cuenta nueva', async () => {
  setMockUser(null);
  await renderRouter('./app', { initialUrl: '/profile/solicitudes?leadId=lead-1' });
  await waitFor(() => expect(screen).toHavePathname('/login'));
  expect(screen).toHaveSearchParams({ returnTo: '/profile/solicitudes?leadId=lead-1' });
  await act(async () =>
    emitAuthUser(Object.assign(fakeUser('setup-notification'), { metadata: { creationTime } })),
  );
  await waitFor(() => expect(screen).toHavePathname('/leads/lead-1'));
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
});

it('da prioridad a una notificación que llega mientras el alta está visible', async () => {
  setMockUser(Object.assign(fakeUser('setup-live-notification'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  expect(await screen.findByText('Configura tu empresa')).toBeOnTheScreen();
  await act(async () =>
    router.push({ pathname: '/profile/solicitudes', params: { leadId: 'lead-live' } }),
  );
  await waitFor(() => expect(screen).toHavePathname('/leads/lead-live'));
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
});

it('no repite el asistente si la autoridad de servidor ya tiene el marcador', async () => {
  const completed = { name: 'Ya configurada', setup: { status: 'skipped' as const } };
  jest
    .mocked(repositories.profile.fetchProfile)
    .mockImplementation(async (_uid, source) =>
      source === 'server'
        ? (completed as Awaited<ReturnType<typeof repositories.profile.fetchProfile>>)
        : null,
    );
  setMockUser(Object.assign(fakeUser('setup-settled'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
});

it('no redirige una cuenta nueva con catálogo existente ni lo reemplaza por uno vacío', async () => {
  const chapter = addChapter(record.document, 'Mi pintura');
  const { document } = addItem(chapter.document, chapter.chapterId, {
    description: 'Pintura a medida',
    unit: 'm2',
    price: 0,
    cost: 0,
  });
  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue({ ...record, document });
  setMockUser(Object.assign(fakeUser('setup-existing-catalog'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
  expect(repositories.catalog.ensureCatalog).not.toHaveBeenCalled();
});

it('un enlace directo al catálogo de una cuenta nueva muestra lo guardado sin sembrar', async () => {
  const { document } = addChapter(record.document, 'Mi capítulo guardado');
  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue({ ...record, document });
  setMockUser(Object.assign(fakeUser('setup-catalog-link'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  expect(await screen.findByText('Mi capítulo guardado')).toBeOnTheScreen();
  expect(screen).toHavePathname('/menu/catalog');
  expect(repositories.catalog.ensureCatalog).not.toHaveBeenCalled();
});

it('permite Salir por ahora del alta offline, conserva el borrador y solo reabre a petición', async () => {
  const uid = 'setup-defer-offline';
  setMockUser(Object.assign(fakeUser(uid), { metadata: { creationTime } }));
  const view = await renderRouter('./app', { initialUrl: '/budgets' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Continuar' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: /^Electricidad/ }));
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(screen.getByRole('button', { name: 'Salir por ahora' }));
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  expect(userStorage(uid).getString(`bg-setup-draft:${uid}`)).toContain('electricidad');
  expect(repositories.profile.skipSetup).not.toHaveBeenCalled();
  expect(repositories.catalog.commitSetupImport).not.toHaveBeenCalled();

  await act(async () => setNetworkOnline(true));
  expect(await shouldOpenSetup(uid, sessionRevision(), () => true)).toBe(false);
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
  await act(async () => router.push('/menu/help'));
  await fireEvent.press(await screen.findByRole('button', { name: 'Catálogo base por oficio' }));
  expect(await screen.findByRole('checkbox', { name: /^Electricidad/ })).toBeChecked();
  await view.unmount();

  coordinator.resetSession(null);
  setMockUser(Object.assign(fakeUser(uid), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  expect(await screen.findByText('Configura tu empresa')).toBeOnTheScreen();
});

it('un fallo del catálogo por enlace directo permite reintentar sin sembrar', async () => {
  const { document } = addChapter(record.document, 'Mi capítulo restaurado');
  jest
    .mocked(repositories.catalog.fetchCatalog)
    .mockRejectedValueOnce(new Error('Lectura no disponible'))
    .mockResolvedValue({ ...record, document });
  setMockUser(Object.assign(fakeUser('setup-retry-link'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  expect(await screen.findByText('No se pudo cargar el catálogo')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Salir' })).toBeEnabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByText('Mi capítulo restaurado')).toBeOnTheScreen();
  expect(repositories.catalog.ensureCatalog).not.toHaveBeenCalled();
});

it('Atrás offline abandona una lectura de revisión pendiente sin perder el borrador', async () => {
  const uid = 'setup-offline-pending';
  const listeners = jest.spyOn(BackHandler, 'addEventListener');
  try {
    setMockUser(Object.assign(fakeUser(uid), { metadata: { creationTime } }));
    await renderRouter('./app', { initialUrl: '/budgets' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Continuar' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: /^Electricidad/ }));
    let reply!: (value: CatalogRecord) => void;
    jest
      .mocked(repositories.catalog.fetchCatalog)
      .mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)));
    await fireEvent.press(screen.getByRole('button', { name: 'Revisar propuesta' }));
    await waitFor(() => expect(reply).toBeDefined());
    await act(async () => setNetworkOnline(false));
    expect(screen.getByRole('button', { name: 'Salir por ahora' })).toBeEnabled();
    const back = listeners.mock.calls.at(-1)?.[1];
    expect(back).toBeDefined();
    await act(async () => {
      expect(back?.({ type: 'hardwareBackPress', timeStamp: 1 })).toBe(true);
      expect(back?.({ type: 'hardwareBackPress', timeStamp: 2 })).toBe(true);
    });
    expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
    await act(async () => reply({ ...record, revision: 90 }));
    expect(useCatalogStore.getState().record?.revision).not.toBe(90);
    expect(userStorage(uid).getString(`bg-setup-draft:${uid}`)).toContain('"step":"review"');
    expect(repositories.catalog.commitSetupImport).not.toHaveBeenCalled();
    expect(repositories.profile.skipSetup).not.toHaveBeenCalled();
  } finally {
    listeners.mockRestore();
  }
});

it('no confirma una propuesta después de salir por ahora, aunque vuelva la red', async () => {
  const uid = 'setup-offline-stale-confirm';
  setMockUser(Object.assign(fakeUser(uid), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Continuar' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: /^Electricidad/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Revisar propuesta' }));
  const add = await screen.findByRole('button', { name: 'Añadir al catálogo' });
  expect(add).toBeEnabled();
  // Capture the composite onPress (the native host only exposes Pressability's onClick).
  let fiber = add.unstable_fiber;
  while (fiber && typeof fiber.memoizedProps?.onPress !== 'function') fiber = fiber.return;
  const queuedConfirmation = fiber?.memoizedProps.onPress;
  expect(typeof queuedConfirmation).toBe('function');
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(screen.getByRole('button', { name: 'Salir por ahora' }));
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  await act(async () => {
    setNetworkOnline(true);
    queuedConfirmation();
  });
  expect(repositories.catalog.commitSetupImport).not.toHaveBeenCalled();
  expect(userStorage(uid).getString(`bg-setup-draft:${uid}`)).toContain('electricidad');
});

it('distingue catálogo ausente de offline y recupera al volver la conexión', async () => {
  const { document } = addChapter(record.document, 'Catálogo recuperado');
  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue(null);
  setMockUser(Object.assign(fakeUser('setup-reconnect-link'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  expect(await screen.findByText('Todavía no tienes catálogo')).toBeOnTheScreen();
  await act(async () => setNetworkOnline(false));
  expect(screen.getByText('Sin conexión')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Salir' })).toBeEnabled();
  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue({ ...record, document });
  await act(async () => setNetworkOnline(true));
  expect(await screen.findByText('Catálogo recuperado')).toBeOnTheScreen();
  expect(repositories.catalog.ensureCatalog).not.toHaveBeenCalled();
});

it.each(['catalogo', 'ausente'] as const)(
  'al volver a primer plano sale de offline solo tras confirmar en servidor: %s',
  async (kind) => {
    setMockUser(Object.assign(fakeUser(`setup-appstate-${kind}`), { metadata: { creationTime } }));
    jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue(null);
    jest
      .mocked(repositories.probeConnection)
      .mockRejectedValueOnce(new Error('Sonda no disponible'));
    const addListener = AppState.addEventListener;
    const listeners = jest.fn<
      ReturnType<typeof AppState.addEventListener>,
      Parameters<typeof AppState.addEventListener>
    >(() => ({ remove: jest.fn() }));
    AppState.addEventListener = listeners;
    try {
      await renderRouter('./app', { initialUrl: '/menu/catalog' });
      expect(await screen.findByText('Todavía no tienes catálogo')).toBeOnTheScreen();
      const state = listeners.mock.calls.find(([event]) => event === 'change')?.[1];
      expect(state).toBeDefined();
      await act(async () => {
        state?.('background');
        setNetworkLink(false);
        state?.('active');
      });
      let reply!: (value: CatalogRecord | null) => void;
      jest
        .mocked(repositories.catalog.fetchCatalog)
        .mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)));
      await act(async () => setNetworkLink(true));
      expect(networkStore.getState().online).toBe(false);
      expect(screen.getByText('Sin conexión')).toBeOnTheScreen();

      const { document } = addChapter(record.document, 'Catálogo confirmado');
      await act(async () => reply(kind === 'catalogo' ? { ...record, document } : null));
      expect(screen.queryByText('Sin conexión')).toBeNull();
      expect(
        screen.getByText(
          kind === 'catalogo' ? 'Catálogo confirmado' : 'Todavía no tienes catálogo',
        ),
      ).toBeOnTheScreen();
      expect(repositories.catalog.ensureCatalog).not.toHaveBeenCalled();
    } finally {
      AppState.addEventListener = addListener;
    }
  },
);

it('el catálogo por enlace directo deja de cargar y descarta la respuesta de una lectura vencida', async () => {
  const { document } = addChapter(record.document, 'Respuesta vencida');
  let reply!: (value: CatalogRecord) => void;
  jest
    .mocked(repositories.catalog.fetchCatalog)
    .mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)));
  setMockUser(
    Object.assign(fakeUser('setup-timeout-catalog-link'), { metadata: { creationTime } }),
  );
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  expect(
    await screen.findByText('No se pudo cargar el catálogo', {}, { timeout: 6500 }),
  ).toBeOnTheScreen();
  await act(async () => reply({ ...record, document }));
  expect(screen.queryByText('Respuesta vencida')).toBeNull();
  expect(screen.getByRole('button', { name: 'Reintentar' })).toBeEnabled();
  expect(repositories.catalog.ensureCatalog).not.toHaveBeenCalled();
});

it('no siembra un catálogo ausente si la lectura estricta de perfil no se resuelve', async () => {
  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue(null);
  jest.mocked(repositories.profile.fetchProfile).mockImplementation(async (_uid, source) => {
    if (source === 'server') throw new Error('Servidor no disponible');
    return null;
  });
  setMockUser(Object.assign(fakeUser('setup-unknown-catalog'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
  expect(repositories.catalog.ensureCatalog).not.toHaveBeenCalled();
});

it('restaura la selección, separa reconciliar de guardar y no pisa el borrador de presupuesto', async () => {
  const uid = 'setup-resume';
  userStorage(uid).set(
    `bg-setup-draft:${uid}`,
    JSON.stringify({
      datasetKind: 'demo',
      version: 1,
      mode: 'onboarding',
      step: 'review',
      companyName: '',
      selection: {
        tradeIds: ['electricidad'],
        excludedChapterIds: [],
        excludedItemCodes: [],
        priceAdjustment: 5,
      },
    }),
  );
  setMockUser(Object.assign(fakeUser(uid), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  expect(await screen.findByText('Revisa tu catálogo')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: '+5 %', checked: true })).toBeOnTheScreen();
  await act(async () => {
    useBudgetStore.getState().startDraft();
    useBudgetStore.getState().updateInfo({ clientName: 'No tocar este borrador' });
  });
  const commit = jest.mocked(repositories.catalog.commitSetupImport);
  commit
    .mockRejectedValueOnce(new RevisionConflictError())
    .mockImplementationOnce(async (_uid, document) => ({
      result: { kind: 'imported', addedParts: 1, addedConcepts: 2 },
      catalog: { ...record, document, revision: 3 },
      profile: {
        ...useProfileStore.getState().profile,
        trades: ['electricidad'],
        setup: { status: 'completed', version: 1, completedAt },
      },
    }));
  const add = await screen.findByRole('button', { name: 'Añadir al catálogo' });
  await fireEvent.press(add);
  const review = await screen.findByRole('button', { name: 'Revisar catálogo actualizado' });
  await act(async () => setNetworkLink(false));
  expect(review).toBeDisabled();
  await act(async () => setNetworkOnline(true));
  expect(screen.getByRole('radio', { name: '+5 %', checked: true })).toBeOnTheScreen();

  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue({ ...record, revision: 2 });
  await fireEvent.press(review);
  expect(commit).toHaveBeenCalledTimes(1);
  await fireEvent.press(await screen.findByRole('button', { name: 'Añadir al catálogo' }));
  expect(await screen.findByText('2 partidas añadidas a tu catálogo.')).toBeOnTheScreen();
  expect(useProfileStore.getState().profile).toMatchObject({
    trades: ['electricidad'],
    setup: { status: 'completed', version: 1, completedAt },
  });
  expect(commit).toHaveBeenCalledTimes(2);
  expect(commit.mock.calls.map((call) => call[2])).toEqual([
    { mode: 'onboarding', tradeIds: ['electricidad'], version: 1, expectedRevision: 1 },
    { mode: 'onboarding', tradeIds: ['electricidad'], version: 1, expectedRevision: 2 },
  ]);
  expect(userStorage(uid).getString(`bg-setup-draft:${uid}`)).toBeUndefined();
  await fireEvent.press(screen.getByRole('button', { name: 'Continuar mi borrador' }));
  await waitFor(() => expect(screen).toHavePathname('/budgets/new'));
  expect(budgetView(useBudgetStore.getState().draft!).info.clientName).toBe(
    'No tocar este borrador',
  );
});

it('conserva el arranque legado y no siembra si falta la fecha de Auth', async () => {
  setMockUser(
    Object.assign(fakeUser('setup-legacy'), { metadata: { creationTime: '2026-11-28T00:00:00Z' } }),
  );
  await renderRouter('./app', { initialUrl: '/budgets' });
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  const ensure = jest.mocked(repositories.catalog.ensureCatalog);
  expect(chapterSlots(ensure.mock.calls[0]![1]).some(({ items }) => items.length)).toBe(true);

  await act(async () => emitAuthUser(fakeUser('setup-unknown')));
  await waitFor(() =>
    expect(coordinator.sessionStore.getState()).toMatchObject({
      uid: 'setup-unknown',
      status: 'ready',
    }),
  );
  expect(ensure).toHaveBeenCalledTimes(1);
  expect(repositories.catalog.fetchCatalog).toHaveBeenCalledWith(
    'setup-unknown',
    'server',
    expect.any(Function),
  );
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
});

it('una lectura tardía del UID anterior no abre el asistente del siguiente', async () => {
  let release!: () => void;
  jest.mocked(repositories.profile.fetchProfile).mockImplementation(async (uid, source, check) => {
    if (uid === 'setup-delay-A' && source === 'server') {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      check?.();
    }
    return null;
  });
  setMockUser(Object.assign(fakeUser('setup-delay-A'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  await waitFor(() => expect(release).toBeDefined());
  expect(screen.queryByTestId('budgets-list')).toBeNull();
  await act(async () => emitAuthUser(fakeUser('setup-delay-B')));
  expect(await screen.findByTestId('budgets-list')).toBeOnTheScreen();
  await act(async () => release());
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
});

it('abre el espacio de trabajo tras el plazo de elegibilidad sin aceptar la respuesta tardía', async () => {
  let release!: () => void;
  jest.mocked(repositories.profile.fetchProfile).mockImplementation(async (_uid, source, check) => {
    if (source === 'server') {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      check?.();
    }
    return null;
  });
  setMockUser(Object.assign(fakeUser('setup-timeout'), { metadata: { creationTime } }));
  await renderRouter('./app', { initialUrl: '/budgets' });
  await waitFor(() => expect(release).toBeDefined());
  expect(screen.queryByTestId('budgets-list')).toBeNull();
  expect(await screen.findByTestId('budgets-list', {}, { timeout: 3500 })).toBeOnTheScreen();
  await act(async () => release());
  expect(screen.queryByText('Configura tu empresa')).toBeNull();
});

it('impide añadir cero partidas y conserva la selección al retroceder', async () => {
  setMockUser(fakeUser('setup-manual-empty'));
  await renderRouter('./app', { initialUrl: '/setup' });
  await fireEvent.press(await screen.findByRole('checkbox', { name: /Electricidad/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Revisar propuesta' }));
  const chapters = screen.getAllByRole('switch', { name: /Incluir/ });
  expect(chapters.length).toBeGreaterThan(0);
  await waitFor(() => expect(chapters[0]).toBeEnabled());
  for (const chapter of chapters)
    await fireEvent(chapter, 'change', { nativeEvent: { value: false } });
  const add = screen.getByRole('button', { name: 'Añadir al catálogo' });
  expect(add).toBeDisabled();
  await fireEvent.press(add);
  expect(repositories.catalog.commitSetupImport).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Atrás' }));
  expect(screen.getByRole('checkbox', { name: /Electricidad/, checked: true })).toBeOnTheScreen();
});

it('reanuda una bienvenida de alta en oficios al entrar manualmente y deja salir desde revisión', async () => {
  const uid = 'setup-manual-welcome';
  const key = `bg-setup-draft:${uid}`;
  userStorage(uid).set(
    key,
    JSON.stringify({
      datasetKind: 'demo',
      version: 1,
      mode: 'onboarding',
      step: 'welcome',
      companyName: 'Sin publicar',
      selection: {
        tradeIds: ['electricidad'],
        excludedChapterIds: [],
        excludedItemCodes: [],
        priceAdjustment: 5,
      },
    }),
  );
  setMockUser(fakeUser(uid));
  await renderRouter('./app', { initialUrl: '/menu/help' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Catálogo base por oficio' }));
  expect(await screen.findByText('Elige tus oficios')).toBeOnTheScreen();
  expect(screen.getByRole('checkbox', { name: /Electricidad/, checked: true })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Salir del asistente' })).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Revisar propuesta' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Salir del asistente' }));
  expect(await screen.findByLabelText('Buscar en ayuda')).toBeOnTheScreen();
  expect(JSON.parse(userStorage(uid).getString(key)!)).toMatchObject({
    mode: 'manual',
    step: 'review',
    companyName: 'Sin publicar',
    selection: { tradeIds: ['electricidad'], priceAdjustment: 5 },
  });
  expect(repositories.catalog.commitSetupImport).not.toHaveBeenCalled();
});
