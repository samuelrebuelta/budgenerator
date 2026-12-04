import { Alert, Dimensions, Linking, Platform, Share, type AlertButton } from 'react-native';
import * as Sharing from 'expo-sharing';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import {
  networkStore,
  reportNetworkUnavailable,
  setNetworkLink,
  setNetworkOnline,
} from '@bg/app-core/network';
import { registerFlusher } from '@bg/app-core/sync';
import { toastStore } from '@bg/app-core/toast';
import { budgetTotals, formatEuros } from '@bg/domain';
import { budgetView, type BudgetRecord } from '@bg/domain/budget/record';
import type { UserData } from '@bg/domain/types';
import { createBudgetRepository } from '@bg/firebase-api/budget';
import {
  coordinator,
  repositories,
  useAuthStore,
  useBudgetStore,
  useCatalogStore,
} from '../src/state/stores';
import * as nativePlatform from '../src/ui/platform';
import { mmkvDraftStorage } from '../src/platform/draftStorage';
import { setMockUser } from './helpers';
import { selectNativeDate } from './nativeDatePicker';
// Same fixtures as the domain and web tests: «Estudio de prueba», Pintura 2,5 m² × 10,75 €.
import { budgetRecord, sampleDocument, user } from '../../../packages/domain/tests/fixtures';
import { memoryFirestore } from '../../../packages/firebase-api/tests/memoryFirestore';

jest.mock('../src/platform/firebase', () => ({
  ...jest.requireActual('../src/platform/firebase'),
  isOrdinaryBudgetCreationEnabled: () => true,
}));

const mocked = <T,>(fn: T) => fn as unknown as jest.Mock;

const total = (record: BudgetRecord) => formatEuros(budgetTotals(budgetView(record)).total);

function answerAlerts(label: string) {
  return jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_title, _message, buttons?: AlertButton[]) =>
      buttons?.find((button) => button.text === label)?.onPress?.(),
    );
}

async function openApp(
  url: string,
  {
    records = [budgetRecord('b1')],
    account = {},
    emailVerified = false,
    uid = 'ana',
  }: {
    records?: BudgetRecord[];
    account?: Partial<UserData>;
    emailVerified?: boolean;
    uid?: string;
  } = {},
) {
  mocked(repositories.user.fetchUserData).mockResolvedValue({ ...user(uid), ...account });
  mocked(repositories.budget.fetchBudgets).mockResolvedValue(records);
  setMockUser({ uid, emailVerified } as never);
  await renderRouter('./app', { initialUrl: url });
}

function firstItem(record: BudgetRecord) {
  const chapter = budgetView(record).workItems[0]!;
  return { chapterId: chapter.id, itemId: chapter.tasks[0]!.id };
}

async function pullToRefresh() {
  const [refresh] = screen
    .getByTestId('budgets-list')
    .queryAll((node) => node.type === 'RCTRefreshControl');
  await fireEvent(refresh!, 'refresh');
}

const flushPendingWrites = jest.fn(async () => undefined);
registerFlusher(flushPendingWrites);

beforeEach(() => {
  coordinator.resetSession(null);
  useAuthStore.setState({ user: null, loading: true, error: null, emailVerified: false });
  jest.clearAllMocks();
  jest.restoreAllMocks();
  setNetworkOnline(true);
  toastStore.setState({ toast: null, offlineNoticeShown: false });
});

describe('lista de presupuestos', () => {
  it('muestra cada presupuesto con su total de @bg/domain, su estado y el valor presupuestado', async () => {
    const open = budgetRecord('b1');
    const accepted = budgetRecord('b2', {
      createdAt: '2026-11-01T10:00:00Z',
      acceptedAt: '2026-11-02T10:00:00Z',
      document: sampleDocument('budget', { clientName: 'Clínica Sur', budgetNumber: '2' }),
    });
    await openApp('/budgets', { records: [open, accepted] });

    const first = await screen.findByTestId('budget-row-b1');
    expect(within(first).getByText('Estudio de prueba')).toBeOnTheScreen();
    expect(within(first).getByText(total(open))).toBeOnTheScreen();
    const second = screen.getByTestId('budget-row-b2');
    expect(within(second).getByText('Presupuesto aceptado')).toBeOnTheScreen();
    const sum = budgetTotals(budgetView(open)).total + budgetTotals(budgetView(accepted)).total;
    expect(screen.getByTestId('budgets-total-value')).toHaveTextContent(formatEuros(sum));
  });

  it('borra con la acción de deslizar (y su acción accesible) tras confirmar', async () => {
    await openApp('/budgets');
    const alert = answerAlerts('Eliminar');
    await fireEvent(await screen.findByTestId('budget-row-b1'), 'accessibilityAction', {
      nativeEvent: { actionName: 'delete' },
    });

    expect(alert).toHaveBeenCalledWith(
      '¿Borrar presupuesto?',
      expect.any(String),
      expect.any(Array),
    );
    await waitFor(() =>
      expect(repositories.budget.deleteBudgetDoc).toHaveBeenCalledWith('ana', 'b1'),
    );
    expect(await screen.findByTestId('budgets-empty')).toBeOnTheScreen();
  });

  it('muestra el estado vacío y el aviso sin conexión', async () => {
    await openApp('/budgets', { records: [] });
    expect(await screen.findByText('No hay presupuestos')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Crear mi primer presupuesto' })).toBeOnTheScreen();

    await act(async () => setNetworkOnline(false));
    expect(screen.getByTestId('budgets-offline-notice')).toBeOnTheScreen();
  });

  it('avisa si falla la actualización y mantiene la última lista cargada', async () => {
    await openApp('/budgets');
    await screen.findByTestId('budget-row-b1');
    mocked(repositories.budget.fetchBudgets).mockRejectedValueOnce({ code: 'permission-denied' });

    await pullToRefresh();

    expect(
      await screen.findByText('No se han podido actualizar los presupuestos'),
    ).toBeOnTheScreen();
    expect(screen.getByText('No tienes permiso para realizar esta acción.')).toBeOnTheScreen();
    expect(screen.getByTestId('budget-row-b1')).toBeOnTheScreen();
  });

  it('reintenta con enlace activo aunque Firebase no esté disponible, sin enviar escrituras', async () => {
    await openApp('/budgets');
    await screen.findByTestId('budget-row-b1');
    await act(async () => {
      reportNetworkUnavailable({ code: 'unavailable' });
    });
    const fetch = jest.mocked(repositories.budget.fetchBudgetList);
    fetch.mockRejectedValueOnce({ code: 'unavailable' });
    await pullToRefresh();
    expect(
      await screen.findByText('No se han podido actualizar los presupuestos'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('budget-row-b1')).toBeOnTheScreen();
    expect(networkStore.getState().online).toBe(false);

    fetch.mockResolvedValueOnce({ records: [budgetRecord('server')], legacyCount: 0 });
    await pullToRefresh();
    expect(await screen.findByTestId('budget-row-server')).toBeOnTheScreen();
    expect(networkStore.getState().online).toBe(true);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(flushPendingWrites).not.toHaveBeenCalled();
  });

  it('ofrece Reintentar si la sesión abrió sin lista de presupuestos y el enlace está activo', async () => {
    const fetch = jest.mocked(repositories.budget.fetchBudgetList);
    fetch.mockRejectedValueOnce({ code: 'unavailable' });
    await openApp('/budgets', { uid: 'no-cached-budgets' });

    const retry = await screen.findByRole('button', { name: 'Reintentar carga de presupuestos' });
    expect(screen.queryByTestId('budgets-empty')).toBeNull();
    await fireEvent.press(retry);
    expect(await screen.findByTestId('budget-row-b1')).toBeOnTheScreen();
    expect(networkStore.getState().online).toBe(true);
  });

  it('no envía la consulta al intentar refrescar con el enlace inactivo', async () => {
    await openApp('/budgets');
    await screen.findByTestId('budget-row-b1');
    const fetch = jest.mocked(repositories.budget.fetchBudgetList);
    fetch.mockClear();
    await act(async () => setNetworkLink(false));
    await pullToRefresh();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('asistente de estructura', () => {
  const next = { name: 'Continuar' };
  const back = { name: 'Volver al paso anterior' };
  const close = { name: 'Cerrar asistente' };
  const confirm = { name: 'Crear estructura' };

  function getHeader() {
    const [header] = screen.container.queryAll(
      ({ type, props }) => type === 'RNSScreenStackHeaderConfig' && props.title === 'Estructura',
    );
    if (!header) throw new Error('No se encontró la cabecera nativa del asistente');
    return header;
  }

  function expectFirstStepExit() {
    const header = getHeader();
    if (Platform.OS === 'ios') {
      expect(header.props.hideBackButton).toBe(true);
      expect(within(header).getByRole('button', close)).toBeEnabled();
    } else {
      expect(header.props.hideBackButton).toBe(false);
      expect(within(header).queryByRole('button', close)).toBeNull();
      expect(within(header).queryByRole('button', back)).toBeNull();
    }
  }

  async function openStructure() {
    mocked(repositories.catalog.ensureCatalog).mockResolvedValueOnce({
      id: 'main',
      revision: 1,
      createdAt: '2026-10-14T10:00:00Z',
      updatedAt: '2026-10-14T10:00:00Z',
      document: sampleDocument('catalog'),
    });
    await openApp('/budgets/new');
    await waitFor(() => expect(useCatalogStore.getState().loaded).toBe(true));
    await fireEvent.press(await screen.findByTestId('budget-structure-button'));
    return within(await screen.findByTestId('structure-sheet'));
  }

  it('mantiene Continuar fuera del scroll en el primer paso', async () => {
    const body = await openStructure();

    expect(body.queryByRole('button', next)).toBeNull();
    expect(within(getHeader()).getByRole('button', next)).toBeDisabled();
    expect(within(getHeader()).queryByRole('button', back)).toBeNull();
  });

  it('sale desde el primer paso con Cerrar en iOS y con Atrás nativo en Android', async () => {
    await openStructure();

    expectFirstStepExit();
    if (Platform.OS === 'ios') {
      const closeButton = within(getHeader()).getByRole('button', close);
      expect(closeButton).toHaveStyle({ width: 44, height: 44 });
      await fireEvent.press(closeButton);
    } else {
      await fireEvent(screen.getByTestId('structure-sheet'), 'headerBackButtonClicked');
    }

    expect(screen).toHavePathname('/budgets/new');
    expect(screen.queryByTestId('structure-sheet')).toBeNull();
  });

  it.each(['ios', 'android'] as const)(
    'mantiene el desplazamiento del campo de cantidad y usa el cierre de teclado de %s',
    async (platform) => {
      jest.replaceProperty(nativePlatform, 'isIOS', platform === 'ios');
      jest.replaceProperty(nativePlatform, 'isAndroid', platform === 'android');
      try {
        await openStructure();
        await fireEvent.press(screen.getByRole('checkbox', { name: 'Pintura' }));
        await fireEvent.press(within(getHeader()).getByRole('button', next));
        await fireEvent.press(screen.getByRole('checkbox', { name: 'Original' }));

        const quantity = screen.getByLabelText('Cantidad para Original');
        const toolbar = screen.container.queryAll(
          ({ type, props }) => type === 'KeyboardToolbar.Done' && props.text === 'Hecho',
        );
        expect(toolbar).toHaveLength(platform === 'ios' ? 1 : 0);
        expect(screen.getByTestId('structure-sheet')).toHaveProp('bottomOffset', 96);

        if (platform === 'android') {
          expect(quantity).toHaveProp('returnKeyType', 'done');
          expect(quantity).toHaveProp('submitBehavior', 'blurAndSubmit');
          await fireEvent.changeText(quantity, '3,5');
          await fireEvent(quantity, 'submitEditing', { nativeEvent: { text: '3,5' } });
          expect(screen.getByLabelText('Cantidad para Original')).toHaveDisplayValue('3,5');
          expect(within(getHeader()).getByRole('button', next)).toBeEnabled();
          expect(screen.queryByRole('button', confirm)).toBeNull();
        }
      } finally {
        jest.restoreAllMocks();
      }
    },
  );

  it('avanza, vuelve y confirma desde la cabecera sin perder la selección ni la cantidad', async () => {
    const quantity = 'Cantidad para Original';
    await openStructure();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Pintura' }));
    await fireEvent.press(within(getHeader()).getByRole('button', next));

    expect(within(getHeader()).getByRole('button', back)).toBeEnabled();
    expect(within(getHeader()).queryByRole('button', close)).toBeNull();
    expect(within(screen.getByTestId('structure-sheet')).queryByRole('button', back)).toBeNull();
    expect(getHeader().props.hideBackButton).toBe(true);
    await fireEvent.press(within(getHeader()).getByRole('button', next));
    expect(within(getHeader()).getByRole('button', confirm)).toBeDisabled();
    await fireEvent.press(within(getHeader()).getByRole('button', back));

    const item = screen.getByRole('checkbox', { name: 'Original' });
    await fireEvent.press(item);
    await fireEvent.changeText(screen.getByLabelText(quantity), '3,5');
    await fireEvent.changeText(screen.getByLabelText('Buscar partidas'), 'sin coincidencias');
    await fireEvent.press(screen.getByRole('button', back));
    expectFirstStepExit();
    expect(screen.getByRole('checkbox', { name: 'Pintura' })).toBeChecked();
    await fireEvent.press(screen.getByRole('button', next));
    expect(screen.getByRole('checkbox', { name: 'Original' })).toBeChecked();
    expect(screen.getByLabelText(quantity)).toHaveDisplayValue('3,5');
    await fireEvent.press(screen.getByRole('button', next));

    expect(screen.queryByRole('button', next)).toBeNull();
    expect(within(screen.getByTestId('structure-sheet')).queryByRole('button', confirm)).toBeNull();
    await fireEvent.press(within(getHeader()).getByRole('button', confirm));
    expect(await screen.findByText('Original')).toBeOnTheScreen();
    const { draft } = useBudgetStore.getState();
    expect(budgetView(draft!).workItems[0]?.tasks[0]?.quantity).toBe(3.5);
  });

  it('bloquea avanzar y confirmar si cambia el catálogo y permite volver', async () => {
    await openStructure();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Pintura' }));
    await fireEvent.press(screen.getByRole('button', next));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Original' }));
    await fireEvent.press(screen.getByRole('button', next));
    expect(screen.getByRole('button', confirm)).toBeEnabled();

    await act(async () => {
      useCatalogStore.getState().addPart('Nuevo capítulo');
    });
    expect(screen.getByRole('button', confirm)).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', back));
    expect(screen.getByRole('button', next)).toBeDisabled();
  });

  it('mantiene la acción accesible con texto grande en una cabecera estrecha', async () => {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
    await openStructure();

    expect(within(getHeader()).queryByText('Continuar')).toBeNull();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Pintura' }));
    await fireEvent.press(within(getHeader()).getByRole('button', next));
    expect(screen.getByRole('checkbox', { name: 'Original' })).toBeOnTheScreen();
  });
});

describe('editor', () => {
  it('al cambiar la cantidad recalcula importe y total con budgetTotals y lo guarda con la WriteQueue', async () => {
    const record = budgetRecord('b1');
    const { itemId } = firstItem(record);
    await openApp('/budgets/b1', { records: [record] });

    expect(await screen.findByTestId('budget-total')).toHaveTextContent(total(record));
    await fireEvent.press(screen.getByTestId(`item-${itemId}`));
    await fireEvent.changeText(await screen.findByTestId('item-quantity'), '4');

    expect(screen.getByTestId('item-amount')).toHaveTextContent(formatEuros(43));
    const updated = useBudgetStore.getState().records.find((item) => item.id === 'b1')!;
    expect(budgetView(updated).workItems[0]!.tasks[0]!.quantity).toBe(4);
    await fireEvent.press(screen.getByTestId('item-done'));
    expect(await screen.findByTestId('budget-total')).toHaveTextContent(total(updated));
    expect(total(updated)).not.toBe(total(record));

    await waitFor(() => expect(repositories.budget.saveBudget).toHaveBeenCalled(), {
      timeout: 3000,
    });
    expect(mocked(repositories.budget.saveBudget).mock.calls.at(-1)?.slice(0, 1)).toEqual(['ana']);
    expect(await screen.findByTestId('budget-save-status')).toHaveProp(
      'accessibilityLabel',
      'Guardado',
    );
  });

  it('sin conexión bloquea la edición de un presupuesto guardado con el aviso de BG-012', async () => {
    const record = budgetRecord('b1');
    const { itemId } = firstItem(record);
    await openApp('/budgets/b1', { records: [record] });
    await fireEvent.press(await screen.findByTestId(`item-${itemId}`));
    const quantity = await screen.findByTestId('item-quantity');

    await act(async () => setNetworkOnline(false));
    await fireEvent.changeText(quantity, '9');

    expect(await screen.findByTestId('offline-mutation-toast')).toHaveTextContent(
      /Sin conexión. No se ha podido guardar el cambio./,
    );
    const stored = useBudgetStore.getState().records.find((item) => item.id === 'b1')!;
    expect(stored).toBe(record);
    // renderRouter runs on fake timers: past the WriteQueue debounce (700 ms) nothing was written.
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(repositories.budget.saveBudget).not.toHaveBeenCalled();
  });

  it('crea un presupuesto nuevo con cuota y lo abre guardado', async () => {
    await openApp('/budgets', { records: [] });
    mocked(repositories.budget.createBudget).mockImplementation(
      async (uid: string, pending: BudgetRecord) => ({
        userData: { ...user(uid), totalBudgetsCreated: 1 },
        record: {
          ...pending,
          revision: 1,
          number: 1,
          createdAt: 'now',
          updatedAt: 'now',
          document: {
            ...pending.document,
            business: { ...pending.document.business, budgetNumber: '1' },
          },
        },
      }),
    );
    await fireEvent.press(await screen.findByTestId('budget-create-button'));
    await fireEvent.changeText(await screen.findByTestId('budget-client-name'), 'Nuevo cliente');
    await fireEvent.press(screen.getByTestId('budget-add-chapter'));
    await fireEvent.press(await screen.findByRole('tab', { name: 'Personalizada' }));
    await fireEvent.changeText(screen.getByTestId('chapter-custom-name'), 'Fontanería');
    await fireEvent.press(screen.getByTestId('chapter-add'));
    expect(await screen.findByText('FONTANERÍA')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('budget-save'));
    await waitFor(() => expect(repositories.budget.createBudget).toHaveBeenCalled());
    const [uid, pending] = mocked(repositories.budget.createBudget).mock.calls[0]!;
    expect(uid).toBe('ana');
    expect(budgetView(pending).info.clientName).toBe('Nuevo cliente');
    await waitFor(() => expect(screen).toHavePathname(`/budgets/${pending.id}`));
    expect(await screen.findByTestId('budget-export-pdf')).toBeOnTheScreen();
  });

  it('no navega al alta anterior cuando el editor ya tiene el borrador de una solicitud', async () => {
    await openApp('/budgets/new', { records: [] });
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    mocked(repositories.budget.createBudget).mockImplementationOnce(
      async (uid: string, pending: BudgetRecord) => {
        entered.resolve();
        await finish.promise;
        return {
          userData: { ...user(uid), totalBudgetsCreated: 1 },
          record: {
            ...pending,
            revision: 1,
            number: 1,
            document: {
              ...pending.document,
              business: { ...pending.document.business, budgetNumber: '1' },
            },
          },
        };
      },
    );
    await fireEvent.changeText(await screen.findByTestId('budget-client-name'), 'Cliente A');
    await fireEvent.press(screen.getByTestId('budget-save'));
    await entered.promise;
    try {
      await act(async () => {
        useBudgetStore
          .getState()
          .startDraftFromLead({ id: 'lead-b', contact: { name: 'Cliente B' } });
      });
    } finally {
      await act(async () => finish.resolve());
    }
    expect(screen).toHavePathname('/budgets/new');
    expect(screen.getByTestId('budget-client-name')).toHaveProp('value', 'Cliente B');
    expect(useBudgetStore.getState().records).toEqual([]);
  });

  it('no publica ni descarta el alta si falla la relectura del intento local', async () => {
    await openApp('/budgets/new', { records: [] });
    const key = 'cimbra-draft:ana:budget';
    await fireEvent.changeText(await screen.findByTestId('budget-client-name'), 'Cliente A');
    let prepared: string | null = null;
    const remove = jest.spyOn(mmkvDraftStorage, 'removeItem');
    const read = jest.spyOn(mmkvDraftStorage, 'getItem');
    mocked(repositories.budget.createBudget).mockImplementationOnce(
      async (uid: string, pending: BudgetRecord) => {
        prepared = mmkvDraftStorage.getItem(key);
        read.mockImplementationOnce(() => {
          throw new Error('disk error');
        });
        return {
          userData: { ...user(uid), totalBudgetsCreated: 1 },
          record: {
            ...pending,
            revision: 1,
            number: 1,
            document: {
              ...pending.document,
              business: { ...pending.document.business, budgetNumber: '1' },
            },
          },
        };
      },
    );
    await fireEvent.press(screen.getByTestId('budget-save'));
    expect(await screen.findByText(/No se pudo cotejar la copia local/)).toBeOnTheScreen();
    expect(screen).toHavePathname('/budgets/new');
    expect(screen.queryByRole('button', { name: 'Abrir presupuesto guardado' })).toBeNull();
    expect(mmkvDraftStorage.getItem(key)).toBe(prepared);
    expect(remove).not.toHaveBeenCalled();
    expect(repositories.budget.createBudget).toHaveBeenCalledTimes(1);
  });

  it('Guardar recupera el mismo ID ordinario después de reabrir el borrador de MMKV', async () => {
    const uid = 'alta-ordinaria';
    const key = `cimbra-draft:${uid}:budget`;
    const firestore = memoryFirestore({ verifyTransactionReads: true });
    const accountPath = `users/${uid}`;
    firestore.data.set(accountPath, user(uid));
    let transactions = 0;
    const repository = createBudgetRepository({
      ...firestore,
      sdk: {
        ...firestore.sdk,
        async runTransaction(database, update) {
          const result = await firestore.sdk.runTransaction(database, update);
          if (++transactions === 1) throw new Error('ACK perdido');
          return result;
        },
      },
      currentUid: () => uid,
    });
    await openApp('/budgets/new', { uid, records: [] });
    mocked(repositories.budget.createBudget).mockImplementation(repository.createBudget);
    try {
      await fireEvent.changeText(await screen.findByTestId('budget-client-name'), 'Cliente A');
      await fireEvent.press(screen.getByTestId('budget-save'));
      const [original] = await repository.fetchBudgets(uid);
      expect(original?.id).toMatch(/^ord1_/);
      expect(mmkvDraftStorage.getItem(key)).toContain(original!.id);
      expect(screen).toHavePathname('/budgets/new');
      await act(async () => {
        useBudgetStore.getState().discardDraft(); // only unmounts the pending durable draft
        useBudgetStore.getState().startDraft();
      });
      await fireEvent.press(screen.getByTestId('budget-save'));
      await waitFor(() => expect(screen).toHavePathname(`/budgets/${original!.id}`));
      expect(await repository.fetchBudgets(uid)).toEqual([original]);
      expect(firestore.data.get(accountPath)?.totalBudgetsCreated).toBe(1);
      expect(mmkvDraftStorage.getItem(key)).toBeNull();
    } finally {
      mocked(repositories.budget.createBudget).mockReset();
    }
  });

  it('el editor permite cerrar A1 acreditado sin enviar A2 hasta otro Guardar', async () => {
    const uid = 'alta-reconciliada';
    const firestore = memoryFirestore({ verifyTransactionReads: true });
    firestore.data.set(`users/${uid}`, user(uid));
    let first = true;
    const repository = createBudgetRepository({
      ...firestore,
      sdk: {
        ...firestore.sdk,
        async runTransaction(db, update) {
          const result = await firestore.sdk.runTransaction(db, update);
          if (first) {
            first = false;
            throw new Error('ACK perdido');
          }
          return result;
        },
      },
      currentUid: () => uid,
    });
    await openApp('/budgets/new', { uid, records: [] });
    mocked(repositories.budget.createBudget).mockImplementation(repository.createBudget);
    jest
      .spyOn(repositories.budget, 'inspectOrdinaryBudgetCreation')
      .mockImplementation(repository.inspectOrdinaryBudgetCreation);
    try {
      await fireEvent.changeText(await screen.findByTestId('budget-client-name'), 'A1');
      await fireEvent.press(screen.getByTestId('budget-save'));
      await screen.findByTestId('budget-save-error');
      await fireEvent.changeText(screen.getByTestId('budget-client-name'), 'A2');
      const dialog = jest.spyOn(Alert, 'alert');
      await fireEvent.press(await screen.findByRole('button', { name: 'Resolver alta anterior' }));
      await act(async () =>
        dialog.mock.calls
          .at(-1)?.[2]
          ?.find((b) => b.text === 'Revisar y cerrar')
          ?.onPress?.(),
      );
      expect(await screen.findByText(/Los cambios siguen en el borrador/)).toBeOnTheScreen();
      expect(screen.getByTestId('budget-client-name')).toHaveProp('value', 'A2');
      expect(await repository.fetchBudgets(uid)).toHaveLength(1);
      await fireEvent.press(screen.getByTestId('budget-save'));
      await waitFor(async () => expect(await repository.fetchBudgets(uid)).toHaveLength(2));
    } finally {
      mocked(repositories.budget.createBudget).mockReset();
    }
  });

  it('permite cambiar la fecha desde el selector nativo cuando ya tiene fecha', async () => {
    const withDate = budgetRecord('b1');
    await openApp('/budgets/b1', { records: [withDate] });

    await selectNativeDate('budget-date', new Date(2026, 11, 20, 12), 'compact');
    const updated = useBudgetStore.getState().records.find((item) => item.id === 'b1')!;
    expect(budgetView(updated).info.date).toBe('2026-12-20');
  });

  it('permite elegir una fecha desde el selector nativo cuando está vacía', async () => {
    const emptyDate = budgetRecord('b2', {
      document: sampleDocument('budget', { date: '' }),
    });
    await openApp('/budgets/b2', { records: [emptyDate] });
    await selectNativeDate('budget-date', new Date(2026, 10, 5, 12), 'inline');
    const updatedEmpty = useBudgetStore.getState().records.find((item) => item.id === 'b2')!;
    expect(budgetView(updatedEmpty).info.date).toBe('2026-11-05');
  });

  it('permite quitar la fecha en un presupuesto editable y oculta el botón si es solo lectura', async () => {
    const editableBudget = budgetRecord('b1');
    const acceptedBudget = budgetRecord('b2', {
      acceptedAt: '2026-11-02T10:00:00Z',
    });
    await openApp('/budgets/b1', { records: [editableBudget, acceptedBudget] });

    const clearButton = await screen.findByRole('button', { name: 'Quitar fecha' });
    await fireEvent.press(clearButton);
    const updated = useBudgetStore.getState().records.find((item) => item.id === 'b1')!;
    expect(budgetView(updated).info.date).toBe('');
    expect(screen.queryByRole('button', { name: 'Quitar fecha' })).toBeNull();

    await openApp('/budgets/b2', { records: [editableBudget, acceptedBudget] });
    await screen.findByTestId('budget-date');
    expect(screen.queryByRole('button', { name: 'Quitar fecha' })).toBeNull();
  });

  it('muestra «Abrir en Mapas» cuando el presupuesto tiene dirección y abre la URL', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const withAddress = budgetRecord('b1', {
      document: sampleDocument('budget', { address: 'Calle Mayor 12, Madrid' }),
    });
    await openApp('/budgets/b1', { records: [withAddress] });
    await fireEvent.press(await screen.findByTestId('budget-open-maps'));
    expect(openURL).toHaveBeenCalledWith(
      Platform.OS === 'android'
        ? 'geo:0,0?q=Calle%20Mayor%2012%2C%20Madrid'
        : 'https://maps.apple.com/?q=Calle%20Mayor%2012%2C%20Madrid',
    );
  });

  it('oculta «Abrir en Mapas» cuando el presupuesto no tiene dirección', async () => {
    const withoutAddress = budgetRecord('b2', {
      document: sampleDocument('budget', { address: '   ' }),
    });
    await openApp('/budgets/b2', { records: [withoutAddress] });
    await screen.findByTestId('budget-client-name');
    expect(screen.queryByTestId('budget-open-maps')).toBeNull();
  });
});

describe('plan Free (D7)', () => {
  it('al llegar al límite muestra BudgetLimitReached sin precios ni llamada a comprar', async () => {
    await openApp('/budgets', { records: [], account: { totalBudgetsCreated: 3 } });
    await fireEvent.press(await screen.findByTestId('budget-create-button'));

    expect(await screen.findByTestId('budget-limit-reached')).toBeOnTheScreen();
    expect(screen.getByText('Has alcanzado el límite de tu plan.')).toBeOnTheScreen();
    expect(screen.getByText('3 de 3 presupuestos utilizados')).toBeOnTheScreen();
    expect(screen.queryByText(/€|premium|comprar|precio|suscri|@gmail/i)).toBeNull();
    expect(screen.queryByTestId('budget-save')).toBeNull();
  });
});

describe('PDF, enlace público y aceptación', () => {
  it('genera el PDF con @bg/domain y lo comparte con la hoja nativa', async () => {
    await openApp('/budgets/b1');
    await fireEvent.press(await screen.findByTestId('budget-export-pdf'));

    await waitFor(() =>
      expect(Sharing.shareAsync).toHaveBeenCalledWith(
        'file:///cache/presupuesto-1.pdf',
        expect.objectContaining({ mimeType: 'application/pdf', UTI: 'com.adobe.pdf' }),
      ),
    );
  });

  it('exige email verificado para el enlace público', async () => {
    await openApp('/budgets/b1');
    await fireEvent.press(await screen.findByTestId('budget-share-link'));

    expect(
      await screen.findByText(/Hasta entonces no podrás crear enlaces públicos./),
    ).toBeOnTheScreen();
    expect(repositories.budget.shareBudget).not.toHaveBeenCalled();
  });

  it('con email verificado crea el enlace y lo comparte con la hoja nativa', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await openApp('/budgets/b1', { emailVerified: true });
    await fireEvent.press(await screen.findByTestId('budget-share-link'));

    await waitFor(() =>
      expect(share).toHaveBeenCalledWith(
        expect.objectContaining({
          [Platform.OS === 'android' ? 'message' : 'url']:
            'https://budgenerator.web.app/shared/shared-token',
        }),
        expect.any(Object),
      ),
    );
    expect(mocked(repositories.budget.shareBudget).mock.calls[0]![0]).toMatchObject({
      scope: { uid: 'ana', documentId: 'b1' },
    });
    expect(
      await screen.findByText('Enlace de esta versión · válido durante 30 días.'),
    ).toBeOnTheScreen();
  });

  it('no comparte tras verificar email si Firebase Auth ya es B y el editor sigue en A', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await openApp('/budgets/b1', { emailVerified: true });
    jest.mocked(repositories.auth.refreshEmailVerification).mockImplementationOnce(async () => {
      setMockUser({ uid: 'other-auth-account' });
      return true;
    });
    await fireEvent.press(await screen.findByTestId('budget-share-link'));

    expect(await screen.findByTestId('budget-action-error')).toHaveTextContent(/sesión/i);
    expect(repositories.budget.shareBudget).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Abrir enlace' })).toBeNull();
  });

  it('no abre la hoja ni muestra el enlace si cambia Auth tras despachar el guardado', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await openApp('/budgets/b1', { emailVerified: true });
    let finish!: (token: string) => void;
    jest
      .mocked(repositories.budget.shareBudget)
      .mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await fireEvent.press(await screen.findByTestId('budget-share-link'));
    await waitFor(() => expect(repositories.budget.shareBudget).toHaveBeenCalledTimes(1));

    setMockUser({ uid: 'other-auth-account' });
    await act(async () => finish('resultado-tardio'));
    expect(await screen.findByTestId('budget-action-error')).toHaveTextContent(/sesión/i);
    expect(share).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Abrir enlace' })).toBeNull();
  });

  it('marca como aceptado tras confirmar y deja retirar la aceptación', async () => {
    mocked(repositories.budgetAcceptance.acceptBudget).mockResolvedValue(2);
    await openApp('/budgets/b1');
    answerAlerts('Marcar como aceptado');
    await fireEvent.press(await screen.findByTestId('budget-accept'));

    await waitFor(() =>
      expect(repositories.budgetAcceptance.acceptBudget).toHaveBeenCalledWith(
        'ana',
        'b1',
        expect.any(String),
        1,
      ),
    );
    expect(await screen.findByTestId('budget-withdraw')).toBeOnTheScreen();
    expect(screen.queryByTestId('budget-delete')).toBeNull();
  });
});
