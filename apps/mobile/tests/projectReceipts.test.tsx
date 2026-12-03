import { AppState, Platform, type AppStateStatus } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { getAuth } from '@react-native-firebase/auth';
import { setNetworkOnline } from '@bg/app-core/network';
import { calculateProjectProgress } from '@bg/domain/project/progress';
import type { ProjectDetail } from '@bg/domain/project/types';
import { ProjectReadError } from '@bg/firebase-api/project';
import { projectReceiptsHostFixture } from '../../../packages/firebase-api/tests/projectReceiptsHostFixture';
import { initFirebase } from '../src/platform/firebase';
import { configureLocalPaymentsDemo } from '../src/platform/localPayments';
import { nativeSessionAuthority } from '../src/session/nativeSessionAuthority';
import { coordinator, repositories } from '../src/state/stores';
import { emitAuthUser, fakeUser, setMockUser } from './helpers';
import { selectNativeDate } from './nativeDatePicker';

const mockLegacyCall = jest.fn();
jest.mock('../src/platform/functions', () => ({
  nativeFunctions: { httpsCallable: () => mockLegacyCall() },
}));
let mockProject = 'demo-bg019-receipt-deletion';
jest.mock('@react-native-firebase/app', () => ({
  getApp: () => ({ options: { projectId: mockProject } }),
}));
jest.mock('../src/platform/variant', () => ({ appVariant: 'development' }));
let mockProductRuntime = false;
jest.mock('../src/platform/projectReceiptProductMetadata', () => ({
  get projectReceiptProductMetadata() {
    return mockProductRuntime ? { uid, projectId } : undefined;
  },
}));
jest.mock('../src/platform/firebase', () => ({
  ...jest.requireActual('../src/platform/firebase'),
  isLocalPaymentDemoConnected: () => true,
  isProductionProjectReceiptsRuntime: () => mockProductRuntime,
}));
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: () => mockFixture.database,
  connectFirestoreEmulator: jest.fn(),
  terminate: jest.fn(async () => undefined),
  clearPersistence: jest.fn(async () => undefined),
  doc: (...args: Parameters<typeof mockFixture.sdk.doc>) => mockFixture.sdk.doc(...args),
  collection: (...args: Parameters<typeof mockFixture.sdk.collection>) =>
    mockFixture.sdk.collection(...args),
  getDocFromServer: (...args: Parameters<typeof mockFixture.sdk.getDocFromServer>) =>
    mockFixture.sdk.getDocFromServer(...args),
  getDocsFromServer: (...args: Parameters<typeof mockFixture.sdk.getDocsFromServer>) =>
    mockFixture.sdk.getDocsFromServer(...args),
  runTransaction: (...args: Parameters<typeof mockFixture.sdk.runTransaction>) =>
    mockFixture.sdk.runTransaction(...args),
  serverTimestamp: () => mockFixture.sdk.serverTimestamp(),
}));

const uid = 'bg019-receipt-qa-8d549aac-8fcf-4010-8b77-990fc9789baf';
const projectId = `qa-work-${uid}`;
const oldAppState = AppState.currentState;
const oldEmulatorHost = process.env.EXPO_PUBLIC_EMULATOR_HOST;
let mockFixture: ReturnType<typeof projectReceiptsHostFixture>;

const project: ProjectDetail = {
  id: projectId,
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

beforeEach(() => {
  mockProject = 'demo-bg019-receipt-deletion';
  mockFixture = projectReceiptsHostFixture(uid, projectId, 'firestore/permission-denied');
  process.env.EXPO_PUBLIC_EMULATOR_HOST = Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1';
  initFirebase();
  coordinator.resetSession(null);
  configureLocalPaymentsDemo('demo-bg019-payments');
  setNetworkOnline(true);
  setMockUser({ uid });
  AppState.currentState = 'active';
  mockLegacyCall.mockClear();
  jest.mocked(repositories.project.fetchProject).mockResolvedValue(project);
});

afterEach(() => {
  mockProductRuntime = false;
  delete process.env.EXPO_PUBLIC_BG019_RECEIPTS;
  if (oldEmulatorHost === undefined) delete process.env.EXPO_PUBLIC_EMULATOR_HOST;
  else process.env.EXPO_PUBLIC_EMULATOR_HOST = oldEmulatorHost;
  AppState.currentState = oldAppState;
  configureLocalPaymentsDemo(undefined);
  jest.restoreAllMocks();
});

function enable() {
  process.env.EXPO_PUBLIC_BG019_RECEIPTS = 'true';
}

async function detail() {
  await renderRouter('./app', { initialUrl: `/projects/${projectId}` });
  await screen.findByText('Avance estimado');
}

async function press(name: string) {
  await fireEvent.press(await screen.findByRole('button', { name }));
}

async function fillReceipt() {
  await fireEvent.changeText(screen.getByLabelText('Importe (€)'), '10,50');
  await selectNativeDate('receipt-date', new Date(2024, 1, 29, 12), 'inline');
}

it('no consulta al montar la ruta durante un reemplazo del mismo UID aunque el render de sesión siga listo', async () => {
  enable();
  await detail();
  expect(screen.getByRole('button', { name: 'Consultar cobros' })).toBeOnTheScreen();
  nativeSessionAuthority.beforeAuthReplacement();
  await act(async () => router.push(`/projects/${projectId}/payments`));
  expect(mockFixture.reads).toEqual([]);
  expect(screen.queryByLabelText('Importe (€)')).toBeNull();
});

it('A→B→A durante el get transaccional no prepara un alta con el actor de la primera A', async () => {
  enable();
  let release!: () => void;
  mockFixture.faults.pauseTransactionRead = new Promise((resolve) => {
    release = resolve;
  });
  await renderRouter('./app', { initialUrl: `/projects/${projectId}/payments` });
  await screen.findByText('Pendiente no disponible');
  await fillReceipt();
  await press('Registrar cobro');
  expect(mockFixture.transactions).toEqual([[mockFixture.projectPath]]);
  await act(async () => {
    emitAuthUser(fakeUser('b'));
    emitAuthUser(fakeUser(uid));
    release();
  });
  expect(mockFixture.transactions).toEqual([[mockFixture.projectPath]]);
  expect(mockFixture.writes).toEqual([]);
  expect(screen.queryByText('Cobro registrado.')).toBeNull();
});

it('arranca OFF desde enlace directo aunque esté activo el flag legado', async () => {
  await renderRouter('./app', { initialUrl: `/projects/${projectId}/payments` });
  expect(await screen.findByText('Cobros no está habilitado.')).toBeOnTheScreen();
  expect(mockFixture.reads).toEqual([]);
  expect(mockFixture.transactions).toEqual([]);
  expect(mockLegacyCall).not.toHaveBeenCalled();
});

it('no usa un proyecto que no sea el sintético dedicado, incluso con flag ON', async () => {
  enable();
  mockProject = 'demo-other';
  await detail();
  expect(screen.queryByRole('button', { name: 'Consultar cobros' })).toBeNull();
  expect(mockFixture.reads).toEqual([]);
});

it('con el fixture de producto no consulta hasta abrir Cobros y deja el permiso a Rules', async () => {
  mockProductRuntime = true;
  const nativeAuth = getAuth();
  jest.spyOn(require('@react-native-firebase/auth'), 'getAuth').mockImplementation(() => ({
    emulatorConfig: null,
    get currentUser() {
      const current = nativeAuth.currentUser;
      return current && { ...current, tenantId: null };
    },
  }));
  mockFixture.faults.denyHistory = true;
  await detail();
  expect(mockFixture.reads).toEqual([]);
  await press('Consultar cobros');
  expect(await screen.findByText('No tienes acceso al historial de cobros.')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Importe (€)')).toBeNull();
  expect(screen.queryByText('Historial')).toBeNull();
  expect(mockFixture.reads).toEqual([
    mockFixture.projectPath,
    `users/${uid}/budgets/missing`,
    mockFixture.receiptsPath,
  ]);
  expect(mockFixture.transactions).toEqual([]);
  expect(mockLegacyCall).not.toHaveBeenCalled();
});

it('solo consulta al abrir la ruta, no monta el formulario durante list y presenta la denegación sin vacío', async () => {
  enable();
  let release!: () => void;
  mockFixture.faults.pauseHistory = new Promise((resolve) => {
    release = resolve;
  });
  mockFixture.faults.denyHistory = true;
  await detail();
  expect(mockFixture.reads).toEqual([]);
  await press('Consultar cobros');
  expect(await screen.findByText('Consultando historial…')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Registrar cobro' })).toBeNull();
  await act(async () => release());
  expect(await screen.findByText('No tienes acceso al historial de cobros.')).toBeOnTheScreen();
  expect(screen.queryByText('Todavía no hay cobros registrados.')).toBeNull();
  expect(screen.queryByLabelText('Importe (€)')).toBeNull();
  expect(mockFixture.reads).toEqual([
    mockFixture.projectPath,
    `users/${uid}/budgets/missing`,
    mockFixture.receiptsPath,
  ]);
  expect(mockFixture.transactions).toEqual([]);
  expect(mockLegacyCall).not.toHaveBeenCalled();
});

it('con red local no acepta un historial vacío que el SDK marque como caché', async () => {
  enable();
  mockFixture.faults.cacheHistory = true;
  await renderRouter('./app', { initialUrl: `/projects/${projectId}/payments` });
  expect(await screen.findByText(/No se ha podido consultar el historial/)).toBeOnTheScreen();
  expect(screen.queryByText('Todavía no hay cobros registrados.')).toBeNull();
  expect(screen.queryByLabelText('Importe (€)')).toBeNull();
  mockFixture.faults.cacheHistory = false;
  await press('Consultar historial');
  expect(await screen.findByText('Todavía no hay cobros registrados.')).toBeOnTheScreen();
});

it('usa la fecha del selector y solo reenvía explícitamente el mismo ID que perdió el ACK', async () => {
  enable();
  mockFixture.faults.loseAck = true;
  await detail();
  await press('Consultar cobros');
  expect(await screen.findByText('Pendiente no disponible')).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Importe (€)'), '10,50');
  await selectNativeDate('receipt-date', new Date(2024, 1, 29, 12), 'inline');
  await press('Registrar cobro');
  expect(await screen.findByText('No se pudo confirmar el cobro')).toBeOnTheScreen();
  const [path] = mockFixture.writes;
  expect(path?.slice(mockFixture.receiptsPath.length + 1)).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  expect(mockFixture.data).toEqual(
    mockFixture.baseline.set(path!, {
      amountCents: 1050,
      receivedDay: 19782,
      createdAt: mockFixture.createdAt,
    }),
  );
  expect(screen.queryByText('Cobro registrado.')).toBeNull();
  await act(async () => setNetworkOnline(false));
  expect(screen.getByRole('button', { name: 'Reintentar registro' })).toBeDisabled();
  await act(async () => setNetworkOnline(true));
  expect(mockFixture.transactions).toHaveLength(1);
  expect(screen.queryByText('Cobro registrado.')).toBeNull();
  await press('Reintentar registro');
  expect(mockFixture.transactions).toEqual([
    [mockFixture.projectPath, path],
    [mockFixture.projectPath, path],
  ]);
  expect(mockFixture.writes).toEqual([path]);
  expect(await screen.findByText('Cobro registrado.')).toBeOnTheScreen();
  expect(screen.getByText('Pendiente no disponible')).toBeOnTheScreen();
  expect(screen.getByText('29/02/2024')).toBeOnTheScreen();
  expect(mockLegacyCall).not.toHaveBeenCalled();
});

it('no muestra historial ni habilita reenvío tras una relectura denegada del ACK', async () => {
  enable();
  mockFixture.faults.loseAck = true;
  mockFixture.faults.denyReread = true;
  await renderRouter('./app', { initialUrl: `/projects/${projectId}/payments` });
  await screen.findByText('Pendiente no disponible');
  await fillReceipt();
  await press('Registrar cobro');
  const [path] = mockFixture.writes;
  expect(await screen.findByText('No tienes acceso al historial de cobros.')).toBeOnTheScreen();
  expect(screen.queryByText('Historial')).toBeNull();
  expect(screen.queryByText('Cobro registrado.')).toBeNull();
  expect(screen.getByText(/10,50.*29\/02\/2024/)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Reintentar registro' })).toBeDisabled();
  mockFixture.faults.denyHistory = true;
  await press('Consultar historial');
  expect(screen.getByRole('button', { name: 'Reintentar registro' })).toBeDisabled();
  mockFixture.faults.denyHistory = false;
  await press('Consultar historial');
  expect(screen.queryByText('Cobro registrado.')).toBeNull();
  expect(mockFixture.transactions).toEqual([[mockFixture.projectPath, path]]);
  await press('Reintentar registro');
  expect(mockFixture.transactions).toEqual([
    [mockFixture.projectPath, path],
    [mockFixture.projectPath, path],
  ]);
  expect(mockFixture.writes).toEqual([path]);
});

it('tras recrear el host del cobro incierto no recupera intento ni ACK de memoria', async () => {
  enable();
  mockFixture.faults.loseAck = true;
  mockFixture.faults.denyReread = true;
  const view = await renderRouter('./app', { initialUrl: `/projects/${projectId}/payments` });
  await screen.findByText('Pendiente no disponible');
  await fillReceipt();
  await press('Registrar cobro');
  await screen.findByText('No se pudo confirmar el cobro');
  const [path] = mockFixture.writes;
  // React/Expo remount with a retained server fixture, not a native process restart.
  await view.unmount();
  coordinator.resetSession(null);
  mockFixture.faults.denyHistory = true;
  await renderRouter('./app', { initialUrl: `/projects/${projectId}/payments` });
  await screen.findByText('No tienes acceso al historial de cobros.');
  expect(screen.queryByRole('button', { name: 'Reintentar registro' })).toBeNull();
  expect(screen.queryByLabelText('Importe (€)')).toBeNull();
  mockFixture.faults.denyHistory = false;
  await press('Consultar historial');
  expect(await screen.findByText('29/02/2024')).toBeOnTheScreen();
  expect(screen.queryByText('Cobro registrado.')).toBeNull();
  expect(mockFixture.transactions).toEqual([[mockFixture.projectPath, path]]);
});

it('no inicia lecturas mientras la aplicación está en segundo plano', async () => {
  enable();
  const listeners: ((state: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener);
    return { remove() {} } as ReturnType<typeof AppState.addEventListener>;
  });
  await detail();
  AppState.currentState = 'background';
  await press('Consultar cobros');
  expect(mockFixture.reads).toEqual([]);
  await act(async () => {
    AppState.currentState = 'active';
    for (const listener of listeners) listener('active');
  });
  expect(await screen.findByText('Pendiente no disponible')).toBeOnTheScreen();
});

it('descarta el list tardío si cambia el proyecto de la ruta', async () => {
  enable();
  let release!: () => void;
  mockFixture.faults.pauseHistory = new Promise((resolve) => {
    release = resolve;
  });
  await detail();
  await press('Consultar cobros');
  expect(await screen.findByText('Consultando historial…')).toBeOnTheScreen();
  await act(async () => router.setParams({ projectId: 'p2' }));
  await act(async () => release());
  expect(screen.queryByText('Pendiente no disponible')).toBeNull();
  expect(screen.queryByLabelText('Importe (€)')).toBeNull();
  expect(mockFixture.transactions).toEqual([]);
});

it('permite consultar el historial si el proyecto existe pero no se puede leer su presupuesto aceptado', async () => {
  enable();
  jest
    .mocked(repositories.project.fetchProject)
    .mockRejectedValue(new ProjectReadError('source.root', 'missing'));
  await renderRouter('./app', { initialUrl: `/projects/${projectId}` });
  await screen.findByText('No se ha podido cargar el proyecto');
  await press('Consultar cobros');
  expect(await screen.findByText('Pendiente no disponible')).toBeOnTheScreen();
  expect(screen.getByText('Historial')).toBeOnTheScreen();
  expect(mockLegacyCall).not.toHaveBeenCalled();
});
