import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, screen, waitFor } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { setNetworkLink, setNetworkOnline } from '@bg/app-core/network';
import { calculateProjectProgress } from '@bg/domain/project/progress';
import type { ProjectDetail } from '@bg/domain/project/types';
import type { PaymentMovement, PaymentsPage } from '@bg/firebase-api/projectPayments';
import { formatProjectPaymentCents } from '../src/features/projects/model';
import { configureLocalPaymentsDemo } from '../src/platform/localPayments';
import { coordinator, repositories } from '../src/state/stores';
import { setMockUser } from './helpers';
import { renderLegacyProjectPayments as renderRouter } from './fixtures/legacyProjectPaymentsRouter';

const mockDemoBound = jest.fn(() => true);
const mockInvoke = jest.fn();
const mockCallable = jest.fn(() => mockInvoke);
jest.mock('../src/platform/firebase', () => ({
  ...jest.requireActual('../src/platform/firebase'),
  isLocalPaymentDemoConnected: () => mockDemoBound(),
}));
jest.mock('../src/platform/functions', () => ({
  nativeFunctions: { httpsCallable: (...args: []) => mockCallable(...args) },
}));

const project: ProjectDetail = {
  id: 'p1',
  sourceBudgetId: 'b1',
  sourceBudgetNumber: '1',
  title: 'Proyecto de prueba',
  clientName: 'Cliente ficticio',
  address: '',
  budgetDate: '2026-03-01',
  acceptedAt: '2026-03-01T10:00:00.000Z',
  createdAt: '2026-03-01T10:00:00.000Z',
  subtotal: 100,
  iva: 21,
  total: 121,
  ivaRate: 0.21,
  workItemCount: 0,
  ...calculateProjectProgress([]),
  supplementsSubtotal: 0,
  supplementsIva: 0,
  updatedTotal: 121,
  workItems: [],
  assignments: [],
  supplements: [],
  supplementVoids: [],
};

function page(
  ledgerRevision: number,
  method: 'cash' | 'transfer',
  nextCursor: string | null = null,
) {
  const movement: PaymentMovement = {
    id: `${ledgerRevision}`.repeat(20),
    revision: ledgerRevision,
    kind: 'receipt',
    method,
    recordedAt: '2026-03-01T10:00:00.000Z',
    effectiveDate: '2026-02-28',
    timeZone: 'Europe/Madrid',
    baseCents: 101,
    vatCents: 21,
  };
  return {
    data: {
      ledgerRevision,
      summary: { status: 'unavailable', reason: 'unverifiable_amount' },
      movements: [movement],
      nextCursor,
    } satisfies PaymentsPage,
  };
}

const initialAppState = AppState.currentState;
const demo = 'demo-bg019-payments';
beforeEach(() => {
  coordinator.resetSession(null);
  configureLocalPaymentsDemo(undefined);
  mockDemoBound.mockReturnValue(true);
  mockInvoke.mockReset();
  mockCallable.mockClear();
  setNetworkOnline(true);
  setMockUser({ uid: 'payments-test' });
  AppState.currentState = 'active';
  jest.mocked(repositories.project.fetchProject).mockResolvedValue(project);
});

afterEach(() => {
  configureLocalPaymentsDemo(undefined);
  AppState.currentState = initialAppState;
});

it('arranca OFF y un enlace directo no llama a Pagos aun en un entorno elegible', async () => {
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  expect(await screen.findByText('Pagos no está habilitado.')).toBeOnTheScreen();
  expect(mockCallable).not.toHaveBeenCalled();
});

it.each([undefined, 'true', 'demo-bg019-payments '])(
  'rechaza el enlace directo y no llama a Firebase con opt-in %s',
  async (flag) => {
    configureLocalPaymentsDemo(flag);
    await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
    expect(await screen.findByText('Pagos no está habilitado.')).toBeOnTheScreen();
    expect(mockCallable).not.toHaveBeenCalled();
  },
);

it('no muestra la entrada ni consulta si el entorno estricto no autoriza la activación', async () => {
  mockDemoBound.mockReturnValue(false);
  configureLocalPaymentsDemo(demo);
  await renderRouter('./app', { initialUrl: '/projects/p1' });
  expect(await screen.findByText('Avance estimado')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Consultar pagos' })).toBeNull();
  expect(mockCallable).not.toHaveBeenCalled();
});

it('consulta solo desde la hija y relee cabecera si el cursor devuelve otra revisión', async () => {
  configureLocalPaymentsDemo(demo);
  const cursor = '1'.repeat(20);
  mockInvoke
    .mockResolvedValueOnce(page(1, 'cash', cursor))
    .mockResolvedValueOnce(page(2, 'cash'))
    .mockResolvedValueOnce(page(2, 'transfer'));
  await renderRouter('./app', { initialUrl: '/projects/p1' });
  await screen.findByText('Avance estimado');
  expect(mockCallable).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Consultar pagos' }));
  expect(await screen.findByText(/Cobro · Efectivo/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Ver más movimientos' }));
  expect(await screen.findByText(/Cobro · Transferencia/)).toBeOnTheScreen();
  expect(screen.queryByText(/Cobro · Efectivo/)).toBeNull();
  expect(mockInvoke.mock.calls).toEqual([
    [{ projectId: 'p1' }],
    [{ projectId: 'p1', cursor }],
    [{ projectId: 'p1' }],
  ]);
  expect(mockCallable.mock.calls).toEqual(Array.from({ length: 3 }, () => ['getProjectPayments']));
});

it('no consulta al reconectar en segundo plano y descarta la respuesta anterior al volver', async () => {
  const original = AppState.addEventListener;
  const callbacks = new Set<(state: AppStateStatus) => void>();
  AppState.addEventListener = (event, listener) => {
    if (event === 'change') callbacks.add(listener as (state: AppStateStatus) => void);
    return { remove: () => callbacks.delete(listener as (state: AppStateStatus) => void) };
  };
  const changeState = (state: AppStateStatus) => {
    AppState.currentState = state;
    for (const callback of callbacks) callback(state);
  };
  try {
    configureLocalPaymentsDemo(demo);
    let reply!: (result: ReturnType<typeof page>) => void;
    mockInvoke.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
    mockInvoke.mockResolvedValue(page(2, 'transfer'));
    await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    await act(async () => {
      changeState('background');
      setNetworkLink(false);
    });
    await act(async () => setNetworkOnline(true));
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    await act(async () => {
      changeState('active');
      reply(page(1, 'cash'));
    });
    expect(await screen.findByText(/Cobro · Transferencia/)).toBeOnTheScreen();
    expect(screen.queryByText(/Cobro · Efectivo/)).toBeNull();
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  } finally {
    AppState.addEventListener = original;
  }
});

it('descarta el resultado si Auth cambia antes de publicar la respuesta', async () => {
  configureLocalPaymentsDemo(demo);
  let reply!: (result: ReturnType<typeof page>) => void;
  mockInvoke.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
  setMockUser({ uid: 'payments-other' });
  await act(async () => reply(page(1, 'cash')));
  expect(screen.queryByText(/Cobro · Efectivo/)).toBeNull();
  await act(async () => router.replace('/projects'));
  expect(mockInvoke).toHaveBeenCalledTimes(1);
});

it('abandona la consulta sin foco y vuelve a leer cabecera al regresar a la hija', async () => {
  configureLocalPaymentsDemo(demo);
  let reply!: (result: ReturnType<typeof page>) => void;
  mockInvoke.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
  mockInvoke.mockResolvedValue(page(2, 'transfer'));
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
  await act(async () => router.push('/projects/p1'));
  await act(async () => reply(page(1, 'cash')));
  expect(mockInvoke).toHaveBeenCalledTimes(1);
  await act(async () => router.back());
  expect(await screen.findByText(/Cobro · Transferencia/)).toBeOnTheScreen();
  expect(screen.queryByText(/Cobro · Efectivo/)).toBeNull();
  expect(mockInvoke.mock.calls).toEqual([[{ projectId: 'p1' }], [{ projectId: 'p1' }]]);
});

it.each([
  [0, '0,00\u00a0€'],
  [-1, '-0,01\u00a0€'],
  [123450, '1234,50\u00a0€'],
  [Number.MAX_SAFE_INTEGER, '90.071.992.547.409,91\u00a0€'],
])('formatea %s céntimos de forma exacta sin formatToParts', (cents, output) => {
  const formatToParts = jest
    .spyOn(Intl.NumberFormat.prototype, 'formatToParts')
    .mockImplementation(() => {
      throw new Error('No disponible en este runtime');
    });
  try {
    expect(formatProjectPaymentCents(cents)).toBe(output);
    expect(formatToParts).not.toHaveBeenCalled();
  } finally {
    formatToParts.mockRestore();
  }
});
