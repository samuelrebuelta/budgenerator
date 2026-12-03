import { Alert, AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, screen, waitFor } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { setNetworkLink, setNetworkOnline } from '@bg/app-core/network';
import { calculateProjectPayments } from '@bg/domain/project/payments';
import { calculateProjectProgress } from '@bg/domain/project/progress';
import type { ProjectDetail } from '@bg/domain/project/types';
import type {
  PaymentMovement,
  PaymentsPage,
  RecordPaymentInput,
  VoidPaymentInput,
} from '@bg/firebase-api/projectPayments';
import { configureLocalPaymentsDemo } from '../src/platform/localPayments';
import { coordinator, repositories } from '../src/state/stores';
import type { ButtonProps } from '../src/ui';
import { setMockUser } from './helpers';
import { renderLegacyProjectPayments as renderRouter } from './fixtures/legacyProjectPaymentsRouter';
import { selectNativeDate } from './nativeDatePicker';

const mockGet = jest.fn();
const mockRecord = jest.fn<Promise<unknown>, [RecordPaymentInput]>();
const mockVoid = jest.fn<Promise<unknown>, [VoidPaymentInput]>();
const mockCaptureConfirm = jest.fn<void, [ButtonProps['onPress']]>();
jest.mock('../src/ui', () => {
  const actual = jest.requireActual<typeof import('../src/ui')>('../src/ui');
  return {
    ...actual,
    Button: (props: ButtonProps) => {
      if (props.label === 'Confirmar y registrar') mockCaptureConfirm(props.onPress);
      return <actual.Button {...props} />;
    },
  };
});
jest.mock('../src/platform/firebase', () => ({
  ...jest.requireActual('../src/platform/firebase'),
  isLocalPaymentDemoConnected: () => true,
}));
jest.mock('../src/platform/functions', () => ({
  nativeFunctions: {
    httpsCallable(name: string) {
      if (name === 'getProjectPayments') return mockGet;
      if (name === 'recordProjectPayment') return mockRecord;
      if (name === 'voidProjectPayment') return mockVoid;
      throw new Error(`Unexpected payment callable: ${name}`);
    },
  },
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

function verifiedPage(
  receipt?: Extract<PaymentMovement, { kind: 'receipt' }>,
  reversal?: Extract<PaymentMovement, { kind: 'void' }>,
) {
  const amounts = { baseCents: 10_000, vatCents: 2_100, totalCents: 12_100 };
  const summary = calculateProjectPayments({
    snapshot: amounts,
    canonicalAccepted: amounts,
    supplements: [],
    supplementVoids: [],
    paymentVoids: reversal ? [reversal] : [],
    payments: receipt ? [{ ...receipt, receivedOn: receipt.effectiveDate }] : [],
    today: '2026-03-01',
  });
  if (summary.status !== 'verified') throw new Error('Invalid project test fixture');
  return {
    ledgerRevision: reversal?.revision ?? receipt?.revision ?? 0,
    summary,
    movements: reversal && receipt ? [reversal, receipt] : receipt ? [receipt] : [],
    nextCursor: null,
  } satisfies PaymentsPage;
}

function committed(input: RecordPaymentInput) {
  const { baseCents, vatCents, effectiveDate, timeZone, method } = input;
  const movement = {
    kind: 'receipt',
    id: '01234567890123456789',
    revision: 1,
    baseCents,
    vatCents,
    effectiveDate,
    timeZone,
    method,
    recordedAt: '2026-03-01T11:00:00.000Z',
  } as const;
  const page = verifiedPage(movement);
  return { page, response: { data: { movement, summary: page.summary } } };
}

const localDay = '2026-02-28';
const date = new Date(2026, 1, 28, 12);
const token = 'a'.repeat(64);
const initialState = AppState.currentState;
const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

beforeEach(() => {
  coordinator.resetSession(null);
  configureLocalPaymentsDemo('demo-bg019-payments');
  setNetworkOnline(true);
  setMockUser({ uid: 'payments-ui' });
  AppState.currentState = 'active';
  mockGet.mockReset().mockResolvedValue({ data: verifiedPage() });
  mockRecord.mockReset().mockRejectedValue(new Error('Unexpected receipt write'));
  mockVoid.mockReset().mockRejectedValue(new Error('Unexpected void write'));
  jest.mocked(repositories.project.fetchProject).mockResolvedValue(project);
});

afterEach(() => {
  configureLocalPaymentsDemo(undefined);
  AppState.currentState = initialState;
  jest.restoreAllMocks();
});

async function openDraft(amount = '10,00') {
  await press('Registrar cobro');
  await fireEvent.changeText(screen.getByLabelText('Importe recibido (€)'), amount);
  await selectNativeDate('payment-date', date, 'compact');
}

it('presenta el exceso, permite cerrar sin enviar y confirma el mismo cobro solo tras la acción explícita', async () => {
  mockRecord
    .mockRejectedValueOnce({
      details: {
        reason: 'excess_confirmation_required',
        confirmationToken: token,
        pending: { baseCents: 0, vatCents: 2_070, totalCents: 2_070 },
        excess: { baseCents: 2_071, vatCents: 0, totalCents: 2_071 },
      },
    })
    .mockImplementationOnce(async (input) => {
      const saved = committed(input);
      mockGet.mockResolvedValueOnce({ data: saved.page });
      return saved.response;
    });
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await openDraft('121,01');
  await fireEvent.press(screen.getByRole('radio', { name: 'Bizum' }));
  await fireEvent.press(screen.getByRole('radio', { name: 'Indicar el IVA recibido' }));
  await fireEvent.changeText(screen.getByLabelText('IVA recibido (€)'), '0,30');
  await press('Guardar cobro');
  expect(await screen.findByText('Confirma el exceso del cobro')).toBeOnTheScreen();
  expect(screen.getByText(/^Exceso · Base .*20,71/)).toBeOnTheScreen();
  expect(screen.getByText(/^Pendiente · Base .*20,70/)).toBeOnTheScreen();
  const original = mockRecord.mock.calls[0]?.[0];
  expect(original).toEqual({
    projectId: 'p1',
    effectiveDate: localDay,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    method: 'bizum',
    baseCents: 12_071,
    vatCents: 30,
    operationId: expect.stringMatching(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    ),
  });
  await press('Cerrar revisión');
  expect(screen.queryByRole('button', { name: 'Confirmar y registrar' })).toBeNull();
  expect(mockRecord.mock.calls).toEqual([[original]]);
  await press('Revisar exceso');
  await press('Confirmar y registrar');
  expect(await screen.findByText(/Cobro · Bizum/)).toBeOnTheScreen();
  expect(mockRecord.mock.calls).toEqual([[original], [{ ...original, confirmationToken: token }]]);
  expect(mockGet.mock.calls).toEqual([[{ projectId: 'p1' }], [{ projectId: 'p1' }]]);
});

it('cancela el borrador sin escritura y lo abre de nuevo vacío', async () => {
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await openDraft();
  await press('Cancelar');
  expect(screen.queryByLabelText('Importe recibido (€)')).toBeNull();
  expect(mockRecord).not.toHaveBeenCalled();
  await press('Registrar cobro');
  expect(screen.getByLabelText('Importe recibido (€)')).toHaveProp('value', '');
  expect(mockGet).toHaveBeenCalledTimes(1);
});

it('un callback de confirmación anterior no autoriza el nuevo exceso que muestra la pantalla', async () => {
  const nextToken = 'b'.repeat(64);
  const excess = { baseCents: 500, vatCents: 0, totalCents: 500 };
  const zero = { baseCents: 0, vatCents: 0, totalCents: 0 };
  const challenge = (confirmationToken: string) => ({
    details: { reason: 'excess_confirmation_required', confirmationToken, pending: zero, excess },
  });
  mockRecord
    .mockRejectedValueOnce(challenge(token))
    .mockRejectedValueOnce(challenge(nextToken))
    .mockImplementationOnce(async (input) => {
      const saved = committed(input);
      mockGet.mockResolvedValueOnce({ data: saved.page });
      return saved.response;
    });
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await openDraft('126,00');
  await press('Guardar cobro');
  await screen.findByText('Confirma el exceso del cobro');
  const oldPress = mockCaptureConfirm.mock.lastCall?.[0];
  expect(oldPress).toBeDefined();
  await press('Confirmar y registrar');
  await screen.findByText('Confirma el exceso del cobro');
  await act(async () => oldPress?.({} as Parameters<NonNullable<typeof oldPress>>[0]));
  expect(mockRecord).toHaveBeenCalledTimes(2);
  await press('Confirmar y registrar');
  expect(await screen.findByText(/Cobro · Transferencia/)).toBeOnTheScreen();
  expect(mockRecord.mock.lastCall?.[0].confirmationToken).toBe(nextToken);
});

it('no reenvía al volver de segundo plano, avisa al intentar salir y solo recupera el mismo cobro a petición', async () => {
  const listeners = new Set<(status: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, listener) => {
    if (type === 'change') listeners.add(listener as (status: AppStateStatus) => void);
    return { remove: () => listeners.delete(listener as (status: AppStateStatus) => void) };
  });
  const change = (status: AppStateStatus) => {
    AppState.currentState = status;
    for (const listener of listeners) listener(status);
  };
  let release!: () => void;
  mockRecord
    .mockImplementationOnce(
      (input) =>
        new Promise((resolve) => {
          release = () => resolve(committed(input).response);
        }),
    )
    .mockImplementationOnce(async (input) => {
      const saved = committed(input);
      mockGet.mockResolvedValueOnce({ data: saved.page });
      return saved.response;
    });
  await renderRouter('./app', { initialUrl: '/projects/p1' });
  await press('Consultar pagos');
  await openDraft();
  await press('Guardar cobro');
  await waitFor(() => expect(mockRecord).toHaveBeenCalledTimes(1));
  await act(async () => {
    change('background');
    setNetworkLink(false);
  });
  await act(async () => {
    setNetworkOnline(true);
    release();
  });
  expect(mockGet).toHaveBeenCalledTimes(1);
  await act(async () => change('active'));
  expect(await screen.findByRole('button', { name: 'Revisar cobro pendiente' })).toBeOnTheScreen();
  expect(mockGet).toHaveBeenCalledTimes(2);
  expect(mockRecord).toHaveBeenCalledTimes(1);
  const exit = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => router.back());
  expect(exit).toHaveBeenCalledWith(
    '¿Salir de Pagos?',
    expect.stringContaining('historial'),
    expect.any(Array),
  );
  await press('Revisar cobro pendiente');
  await press('Reintentar el mismo envío');
  expect(await screen.findByText(/Cobro · Transferencia/)).toBeOnTheScreen();
  expect(mockRecord.mock.calls[1]).toEqual(mockRecord.mock.calls[0]);
  expect(mockGet).toHaveBeenCalledTimes(3);
});

it('tras guardar y fallar la cabecera muestra confirmación y reintenta solo la lectura', async () => {
  mockRecord.mockImplementationOnce(async (input) => {
    const saved = committed(input);
    mockGet
      .mockRejectedValueOnce(new Error('Read failed'))
      .mockResolvedValueOnce({ data: saved.page });
    return saved.response;
  });
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await openDraft();
  await press('Guardar cobro');
  expect(
    await screen.findByText('Cobro guardado. El historial está pendiente de actualizar.'),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Registrar cobro' })).toBeNull();
  expect(mockGet).toHaveBeenCalledTimes(2);
  await press('Volver a consultar');
  expect(await screen.findByText(/Cobro · Transferencia/)).toBeOnTheScreen();
  expect(mockRecord).toHaveBeenCalledTimes(1);
  expect(mockGet).toHaveBeenCalledTimes(3);
});

const receipt = {
  id: '01234567890123456789',
  revision: 1,
  kind: 'receipt',
  method: 'cash',
  baseCents: 500,
  vatCents: 105,
  effectiveDate: localDay,
  timeZone: 'Europe/Madrid',
  recordedAt: '2026-03-01T10:00:00.000Z',
} as const;
const reversed = {
  id: '11234567890123456789',
  revision: 2,
  kind: 'void',
  paymentId: receipt.id,
  reason: 'duplicate',
  baseCents: receipt.baseCents,
  vatCents: receipt.vatCents,
  recordedAt: '2026-03-01T11:00:00.000Z',
} as const;

async function openVoid() {
  await press('Anular anotación');
  expect(screen.getByText('Anular la anotación no devuelve dinero.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Confirmar anulación' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('radio', { name: 'Duplicado' }));
}

it('permite cancelar y solo envía una anulación con motivo tras confirmar; espera la nueva cabecera', async () => {
  mockGet.mockResolvedValueOnce({ data: verifiedPage(receipt) });
  const head = verifiedPage(receipt, reversed);
  let releaseRead!: () => void;
  mockVoid.mockImplementationOnce(async () => {
    mockGet.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseRead = () => resolve({ data: head });
        }),
    );
    return { data: { movement: reversed, summary: head.summary } };
  });
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await openVoid();
  await press('Cancelar');
  expect(mockVoid).not.toHaveBeenCalled();
  await openVoid();
  await press('Confirmar anulación');
  expect(
    await screen.findByText('Anulación guardada. Consultando el historial…'),
  ).toBeOnTheScreen();
  expect(screen.queryByText(/^Anulación · Duplicado/)).toBeNull();
  expect(mockVoid.mock.calls).toEqual([
    [
      {
        projectId: 'p1',
        paymentId: receipt.id,
        reason: 'duplicate',
        operationId: expect.any(String),
      },
    ],
  ]);
  await act(async () => releaseRead());
  expect(await screen.findByText(/^Anulación · Duplicado/)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Anular anotación' })).toBeNull();
  expect(mockGet.mock.calls).toEqual([[{ projectId: 'p1' }], [{ projectId: 'p1' }]]);
  expect(mockRecord).not.toHaveBeenCalled();
});

it('muestra la anulación ajena como rechazo y actualiza el historial sin otro envío', async () => {
  mockGet
    .mockResolvedValueOnce({ data: verifiedPage(receipt) })
    .mockResolvedValueOnce({ data: verifiedPage(receipt, reversed) });
  mockVoid.mockRejectedValueOnce({ details: { reason: 'payment_already_voided' } });
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await openVoid();
  await press('Confirmar anulación');
  expect(await screen.findByText('Esta anotación ya se había anulado.')).toBeOnTheScreen();
  expect(await screen.findByText(/^Anulación · Duplicado/)).toBeOnTheScreen();
  expect(screen.queryByText(/^Anulación guardada/)).toBeNull();
  expect(mockVoid).toHaveBeenCalledTimes(1);
  expect(mockGet).toHaveBeenCalledTimes(2);
});

it('una anulación incierta bloquea el alta y solo permite reenviar el mismo motivo, cobro e ID', async () => {
  mockGet.mockResolvedValueOnce({ data: verifiedPage(receipt) });
  mockVoid
    .mockRejectedValueOnce(new Error('timeout'))
    .mockRejectedValueOnce({ details: { reason: 'payment_already_voided' } });
  await renderRouter('./app', { initialUrl: '/projects/p1/payments' });
  await openVoid();
  await press('Confirmar anulación');
  expect(await screen.findByText('Anulación pendiente de confirmar')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Registrar cobro' })).toBeNull();
  await press('Cerrar revisión');
  await press('Revisar anulación pendiente');
  await press('Reintentar el mismo envío');
  expect(await screen.findByText('Anulación pendiente de confirmar')).toBeOnTheScreen();
  expect(mockVoid.mock.calls).toEqual([mockVoid.mock.calls[0], mockVoid.mock.calls[0]]);
  expect(mockGet).toHaveBeenCalledTimes(1);
});
