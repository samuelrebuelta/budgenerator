// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { networkStore } from '@bg/app-core/network';
import { setSessionUid } from '@bg/app-core/session';
import { getProjectLocalDateKey } from '@bg/domain/project/history';
import { calculateProjectProgress } from '@bg/domain/project/progress';
import type { ProjectDetail } from '@bg/domain/project/types';
import { projectReceiptsHostFixture } from '../packages/firebase-api/tests/projectReceiptsHostFixture';
import { ProjectDetailPage } from '@/pages/project-detail/ProjectDetailPage';

const firebaseAuth = vi.hoisted(() => ({ currentUser: { uid: 'owner' } }));
vi.mock('@/shared/firebase/auth', () => ({ auth: firebaseAuth }));
vi.mock('@/entities/auth', () => ({
  useAuthStore: (select: (state: { user: { uid: string } }) => unknown) =>
    select({ user: { uid: 'owner' } }),
}));
vi.mock('@/entities/budget', () => ({ useBudgetStore: () => undefined }));
vi.mock('@/entities/project', () => ({
  getProjectLocalDateKey: (value: string) => getProjectLocalDateKey(value),
  ProjectProgressBar: () => null,
  ProjectStatusTag: () => null,
  useProjectStore: (select: (state: typeof projectStore) => unknown) => select(projectStore),
  calculateProjectProgressHistory: () => [],
  workItemProgress: () => {
    throw new Error('No work items in this fixture');
  },
}));
vi.mock('@/pages/project-detail/ProjectTeamAssignments', () => ({
  ProjectTeamAssignments: () => null,
}));

vi.mock('firebase/firestore', async () => ({
  doc: (...args: Parameters<typeof fixture.sdk.doc>) => fixture.sdk.doc(...args),
  collection: (...args: Parameters<typeof fixture.sdk.collection>) =>
    fixture.sdk.collection(...args),
  getDocFromServer: (...args: Parameters<typeof fixture.sdk.getDocFromServer>) =>
    fixture.sdk.getDocFromServer(...args),
  getDocsFromServer: (...args: Parameters<typeof fixture.sdk.getDocsFromServer>) =>
    fixture.sdk.getDocsFromServer(...args),
  runTransaction: (...args: Parameters<typeof fixture.sdk.runTransaction>) =>
    fixture.sdk.runTransaction(...args),
  serverTimestamp: () => fixture.sdk.serverTimestamp(),
  ...Object.fromEntries(
    [
      'setDoc',
      'updateDoc',
      'deleteDoc',
      'deleteField',
      'query',
      'where',
      'writeBatch',
      'getDoc',
      'getDocs',
    ].map((name) => [
      name,
      () => {
        throw new Error(`Unexpected ${name}`);
      },
    ]),
  ),
  getFirestore: () => ({}),
  connectFirestoreEmulator: () => undefined,
}));

const target = vi.hoisted(() => ({
  project: 'demo-bg019-receipt-deletion',
  emulator: true,
  remote: false,
}));
vi.mock('@/shared/firebase/app', () => ({
  firebaseApp: {
    get options() {
      return { projectId: target.project };
    },
  },
  get useFirebaseEmulators() {
    return target.emulator;
  },
  get webFirebaseEmulatorEndpoints() {
    return {
      authUrl: 'http://127.0.0.1:58413',
      firestoreHost: target.remote ? 'remote.invalid' : '127.0.0.1',
      firestorePort: '58417',
      functionsHost: '127.0.0.1',
      functionsPort: '58415',
    };
  },
}));

let fixture: ReturnType<typeof projectReceiptsHostFixture>;
let container: HTMLDivElement;
let root: Root;
const activeProject: ProjectDetail = {
  id: 'project',
  sourceBudgetId: 'missing',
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
const projectStore = {
  activeProject,
  loadProject: async (_uid: string, projectId: string) =>
    projectId === activeProject.id ? activeProject : null,
};

async function show(projectId = 'project') {
  await act(async () => {
    if (window.location.pathname !== `/projects/${projectId}`) {
      window.history.pushState({ key: projectId }, '', `/projects/${projectId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
    root.render(
      createElement(
        BrowserRouter,
        null,
        createElement(
          Routes,
          null,
          createElement(Route, {
            path: '/projects/:projectId',
            element: createElement(ProjectDetailPage),
          }),
        ),
      ),
    );
  });
}

function button(name: string) {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent === name);
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}

async function fill(name: string, value: string) {
  const label = [...container.querySelectorAll('label')].find((item) => item.textContent === name);
  const input = label?.control;
  if (!(input instanceof HTMLInputElement)) throw new Error(`Missing field: ${name}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const text = () => container.textContent?.replace(/\s+/g, ' ');

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('VITE_BG019_PAYMENTS_DEMO', 'true');
  vi.stubEnv('VITE_BG019_RECEIPTS', '');
  firebaseAuth.currentUser.uid = 'owner';
  setSessionUid('owner');
  target.project = 'demo-bg019-receipt-deletion';
  target.emulator = true;
  target.remote = false;
  networkStore.setState(networkStore.getInitialState());
  fixture = projectReceiptsHostFixture('owner', 'project', 'permission-denied');
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setSessionUid(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function enable() {
  vi.stubEnv('VITE_BG019_RECEIPTS', 'true');
}

it('no hace tráfico OFF con el flag legado ni admite un destino distinto del local dedicado', async () => {
  await show();
  expect(text()).toContain('Proyecto de prueba');
  expect(text()).not.toContain('Cobros');
  enable();
  for (const [id, loopback, useEmulator] of [
    ['budgenerator-prod', true, true],
    ['demo-bg019-receipt-deletion', false, true],
    ['demo-bg019-receipt-deletion', true, false],
  ] as const) {
    target.project = id;
    target.remote = !loopback;
    target.emulator = useEmulator;
    await show();
    expect(text()).not.toContain('Cobros');
  }
  expect(fixture.reads).toEqual([]);
  expect(fixture.transactions).toEqual([]);
});

it('no monta el formulario mientras el list está pendiente ni convierte la denegación en vacío', async () => {
  enable();
  let release!: () => void;
  fixture.faults.pauseHistory = new Promise((resolve) => {
    release = resolve;
  });
  fixture.faults.denyHistory = true;
  await show();
  expect(text()).toContain('Consultando historial…');
  expect(container.querySelector('form')).toBeNull();
  await act(async () => release());
  expect(text()).toContain('No tienes acceso al historial de cobros');
  expect(text()).not.toContain('Todavía no hay cobros');
  expect(container.querySelector('form')).toBeNull();
  expect(fixture.reads).toEqual([
    fixture.projectPath,
    'users/owner/budgets/missing',
    fixture.receiptsPath,
  ]);
  expect(fixture.transactions).toEqual([]);
});

it('no toma un historial de caché por una consulta autorizada desde el servidor', async () => {
  enable();
  fixture.faults.cacheHistory = true;
  await show();
  expect(text()).toContain('No se ha podido consultar el historial');
  expect(text()).not.toContain('Todavía no hay cobros');
  expect(text()).not.toContain('Registrar cobro');
  fixture.faults.cacheHistory = false;
  await act(async () => button('Consultar historial').click());
  expect(text()).toContain('Todavía no hay cobros registrados.');
});

it('conserva importe, día civil e ID por pérdida de ACK y nunca acredita el pendiente desde la raíz', async () => {
  enable();
  fixture.faults.loseAck = true;
  await show();
  expect(text()).toContain('Pendiente no disponible');
  await fill('Importe (€)', '10,50');
  await fill('Fecha del cobro', '2024-02-29');
  await act(async () => button('Registrar cobro').click());
  expect(text()).toContain('No se pudo confirmar el cobro');
  expect(text()).toContain('10,50 € · 29/02/2024');
  expect(text()).not.toContain('Cobro registrado');
  const [path] = fixture.writes;
  expect(path?.slice(fixture.receiptsPath.length + 1)).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  expect(fixture.data).toEqual(
    fixture.baseline.set(path!, {
      amountCents: 1050,
      receivedDay: 19782,
      createdAt: fixture.createdAt,
    }),
  );
  await act(async () => button('Reintentar registro').click());
  expect(fixture.transactions).toEqual([
    [fixture.projectPath, path],
    [fixture.projectPath, path],
  ]);
  expect(fixture.writes).toEqual([path]);
  expect(fixture.options).toEqual([{ maxAttempts: 1 }, { maxAttempts: 1 }]);
  expect(text()).toContain('Cobro registrado');
  expect(text()).toContain('Pendiente no disponible');
  expect(container.querySelector('time')?.dateTime).toBe('2024-02-29');
});

it('no abre para otro Auth y descarta la respuesta de una revisión anterior aunque el UID sea igual', async () => {
  enable();
  firebaseAuth.currentUser.uid = 'otro';
  await show();
  expect(fixture.reads).toEqual([]);
  firebaseAuth.currentUser.uid = 'owner';
  let release!: () => void;
  fixture.faults.pauseHistory = new Promise((resolve) => {
    release = resolve;
  });
  await show();
  expect(text()).toContain('Consultando historial');
  setSessionUid('owner');
  await act(async () => release());
  expect(text()).not.toContain('Pendiente no disponible');
});

it('descarta el list en curso al navegar a un proyecto distinto y exige otro list al volver', async () => {
  enable();
  let release!: () => void;
  fixture.faults.pauseHistory = new Promise((resolve) => {
    release = resolve;
  });
  await show();
  expect(text()).toContain('Consultando historial');
  await show('otro');
  await act(async () => release());
  expect(text()).not.toContain('Pendiente no disponible');
  fixture.faults.denyHistory = true;
  await show();
  expect(text()).toContain('No tienes acceso al historial de cobros');
  expect(fixture.reads.filter((path) => path === fixture.receiptsPath)).toHaveLength(2);
});

it('deja de ofrecer el formulario si el get exacto de la transacción pierde el permiso', async () => {
  enable();
  await show();
  await fill('Importe (€)', '10,50');
  await fill('Fecha del cobro', '2024-02-29');
  fixture.faults.denyRecordGet = true;
  await act(async () => button('Registrar cobro').click());
  expect(text()).toContain('No tienes acceso al historial de cobros');
  expect(text()).not.toContain('Cobro registrado');
  expect(button('Reintentar registro').disabled).toBe(true);
  expect(fixture.writes).toEqual([]);
});

async function submitWithLostAck(denyReread: boolean) {
  enable();
  fixture.faults.loseAck = true;
  fixture.faults.denyReread = denyReread;
  await show();
  await fill('Importe (€)', '10,50');
  await fill('Fecha del cobro', '2024-02-29');
  await act(async () => button('Registrar cobro').click());
  expect(text()).toContain('No se pudo confirmar el cobro');
  return fixture.writes[0]!;
}

it('retiene el intento pero oculta el historial al denegarse la relectura tras perder el ACK', async () => {
  const path = await submitWithLostAck(true);
  expect(text()).toContain('No tienes acceso al historial de cobros');
  expect(text()).not.toContain('Todavía no hay cobros');
  expect(text()).not.toContain('Pendiente no disponible');
  expect(text()).not.toContain('Cobro registrado');
  expect(text()).toContain('10,50 € · 29/02/2024');
  expect(button('Reintentar registro').disabled).toBe(true);
  fixture.faults.denyHistory = true;
  await act(async () => button('Consultar historial').click());
  expect(button('Reintentar registro').disabled).toBe(true);
  fixture.faults.denyHistory = false;
  await act(async () => button('Consultar historial').click());
  expect(text()).not.toContain('Cobro registrado');
  expect(fixture.transactions).toEqual([[fixture.projectPath, path]]);
  await act(async () => button('Reintentar registro').click());
  expect(fixture.transactions).toEqual([
    [fixture.projectPath, path],
    [fixture.projectPath, path],
  ]);
  expect(fixture.writes).toEqual([path]);
});

it('tras recrear el host después de perder el ACK, solo el historial acredita la fila', async () => {
  const path = await submitWithLostAck(true);
  // Models a cold restart of the view/flow; this isn't a browser process restart. The server
  // fixture deliberately survives. An in-memory attempt/ACK must not survive the new mount.
  await act(async () => root.unmount());
  setSessionUid('owner');
  root = createRoot(container);
  fixture.faults.denyHistory = true;
  await show();
  expect(text()).toContain('No tienes acceso al historial de cobros');
  expect(text()).not.toContain('Reintentar registro');
  expect(text()).not.toContain('Registrar cobro');
  fixture.faults.denyHistory = false;
  await act(async () => button('Consultar historial').click());
  expect(container.querySelector('time')?.dateTime).toBe('2024-02-29');
  expect(text()).not.toContain('Cobro registrado');
  expect(fixture.transactions).toEqual([[fixture.projectPath, path]]);
});
