import {
  AccessibilityInfo,
  Alert,
  Animated,
  AppState,
  Linking,
  Platform,
  type AlertButton,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import {
  markNetworkAvailable,
  networkStore,
  reportNetworkUnavailable,
  setNetworkLink,
  setNetworkOnline,
} from '@bg/app-core/network';
import { flushOfflineSnapshots } from '@bg/app-core/offlineStateCache';
import { toastStore } from '@bg/app-core/toast';
import { formatEuros } from '@bg/domain';
import type { BudgetRecord } from '@bg/domain/budget/record';
import { router } from 'expo-router';
import { buildProjectAssignment } from '@bg/domain/project/assignments';
import { calculateProjectProgressHistory } from '@bg/domain/project/history';
import { calculateProjectProgress, workItemProgress } from '@bg/domain/project/progress';
import { buildProjectSupplement, createSupplementWorkItem } from '@bg/domain/project/supplements';
import type {
  Project,
  ProjectDetail,
  ProjectTask,
  ProjectWorkItem,
} from '@bg/domain/project/types';
import type { WorkCrew, WorkforceMember } from '@bg/domain/workforce/types';
import { createProjectRepository, type TaskCompletionReceipt } from '@bg/firebase-api/project';
import {
  coordinator,
  offlineTasks,
  repositories,
  useAuthStore,
  useProjectStore,
  useWorkforceStore,
} from '../src/state/stores';
import { OFFLINE_TASK_OPS_KEY } from '../src/features/projects/offlineTasks';
import { userStorage } from '../src/platform/userStorage';
import { todayDateKey } from '../src/features/projects/model';
import { setMockUser } from './helpers';
import { confirmAndroidDate, openAndroidDateDialog, selectNativeDate } from './nativeDatePicker';
import { budgetRecord, user } from '../../../packages/domain/tests/fixtures';
import {
  legacyProject,
  linkedLegacyBudget,
} from '../../../packages/firebase-api/tests/legacyProjectFixture';
import { memoryFirestore } from '../../../packages/firebase-api/tests/memoryFirestore';

const mocked = <T,>(fn: T) => fn as unknown as jest.Mock;

function observeCheckMotion() {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const timing = jest.spyOn(Animated, 'timing');
  return () => timing.mock.calls.filter(([, config]) => config.duration === 120).length;
}

function task(id: string, description: string, quantity: number, price: number): ProjectTask {
  return {
    id,
    description,
    quantity,
    price,
    unit: 'm2',
    conceptId: '',
    code: '',
    cost: 0,
    measured: false,
    composed: false,
    shared: false,
  };
}

/** Project as the shared repository returns it: progress fields from `@bg/domain`. */
function projectDetail(
  workItems: ProjectWorkItem[],
  patch: Partial<ProjectDetail> = {},
): ProjectDetail {
  return {
    id: 'p1',
    sourceBudgetId: 'b1',
    sourceBudgetNumber: '1',
    title: 'Calle Mayor 1',
    clientName: 'Estudio de prueba',
    address: 'Calle Mayor 1',
    budgetDate: '2026-11-01',
    acceptedAt: '2026-11-02T10:00:00.000Z',
    createdAt: '2026-11-03T10:00:00.000Z',
    subtotal: 400,
    iva: 40,
    total: 440,
    ivaRate: 0.1,
    workItemCount: workItems.length,
    ...calculateProjectProgress(workItems),
    supplementsSubtotal: 0,
    supplementsIva: 0,
    updatedTotal: 440,
    workItems,
    assignments: [],
    supplements: [],
    supplementVoids: [],
    ...patch,
  };
}

const chapter = (tasks: ProjectTask[]): ProjectWorkItem => ({
  id: 'w1',
  name: 'Pintura',
  position: 0,
  tasks,
});

function summary(detail: ProjectDetail): Project {
  const { workItems, assignments, supplements, supplementVoids, ...rest } = detail;
  void workItems;
  void assignments;
  void supplements;
  void supplementVoids;
  return rest;
}

/** Server confirmation and the subsequent query both see the same confirmed state. */
function setCompletionLike(detail: ProjectDetail, onUpdate?: (project: ProjectDetail) => void) {
  let current = detail;
  return async (
    _uid: string,
    _projectId: string,
    workItemId: string,
    taskId: string,
    desired: { completed: boolean; completionDate: string | null },
  ) => {
    const workItems = current.workItems.map((item) =>
      item.id !== workItemId
        ? item
        : {
            ...item,
            tasks: item.tasks.map((entry) => {
              if (entry.id !== taskId || !!entry.completedAt === desired.completed) return entry;
              if (!desired.completed) {
                const reopened = { ...entry };
                delete reopened.completedAt;
                return reopened;
              }
              return { ...entry, completedAt: desired.completionDate! };
            }),
          },
    );
    current = { ...current, ...calculateProjectProgress(workItems), workItems };
    onUpdate?.(current);
    return {
      project: summary(current),
      workItem: workItems.find((i) => i.id === workItemId)!,
      structure: current,
      completed: Object.fromEntries(
        workItems.flatMap(({ tasks }) =>
          tasks.flatMap(({ id, completedAt }) => (completedAt ? [[id, completedAt]] : [])),
        ),
      ),
    };
  };
}

function answerAlerts(label: string) {
  return jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_title, _message, buttons?: AlertButton[]) =>
      buttons?.find((button) => button.text === label)?.onPress?.(),
    );
}

async function openApp(
  url: string,
  { projects = [] as ProjectDetail[], records = [budgetRecord('b1')] as BudgetRecord[] } = {},
) {
  mocked(repositories.user.fetchUserData).mockResolvedValue(user('ana'));
  mocked(repositories.budget.fetchBudgets).mockResolvedValue(records);
  mocked(repositories.project.fetchProjects).mockResolvedValue(projects.map(summary));
  mocked(repositories.project.fetchProject).mockImplementation(
    async (_uid: string, id: string) => projects.find((project) => project.id === id) ?? null,
  );
  setMockUser({ uid: 'ana' });
  return renderRouter('./app', { initialUrl: url });
}

beforeEach(() => {
  coordinator.resetSession(null);
  userStorage('ana').remove(OFFLINE_TASK_OPS_KEY);
  useAuthStore.setState({ user: null, loading: true, error: null, emailVerified: false });
  jest.clearAllMocks();
  jest.restoreAllMocks();
  setNetworkOnline(true);
  toastStore.setState({ toast: null, offlineNoticeShown: false });
});

const twoTasks = () =>
  projectDetail([chapter([task('t1', 'Paredes', 10, 10), task('t2', 'Techos', 10, 30)])]);

function legacyProjectRepository() {
  const memory = memoryFirestore();
  memory.data.set('users/ana/projects/old', legacyProject);
  memory.data.set('users/ana/budgets/old', linkedLegacyBudget);
  return createProjectRepository(memory);
}

describe('lista de proyectos', () => {
  it('muestra cada proyecto con avance, estado y total actualizado, y filtra por estado', async () => {
    const open = twoTasks();
    const done = projectDetail(
      [chapter([{ ...task('t9', 'Suelo', 1, 100), completedAt: '2026-11-10' }])],
      { id: 'p2', clientName: 'Clínica Sur', title: 'Avenida 2', updatedTotal: 1234.5 },
    );
    await openApp('/projects', { projects: [open, done] });

    const first = await screen.findByTestId('project-row-p1');
    expect(within(first).getByText('Estudio de prueba')).toBeOnTheScreen();
    expect(within(first).getByText('0%')).toBeOnTheScreen();
    expect(within(first).getByLabelText('Estado: Pendiente')).toBeOnTheScreen();
    const second = screen.getByTestId('project-row-p2');
    expect(within(second).getByText('100%')).toBeOnTheScreen();
    expect(second.props.accessibilityLabel).toContain(formatEuros(1234.5));

    await fireEvent.press(screen.getByTestId('projects-filter-completed'));
    expect(screen.queryByTestId('project-row-p1')).toBeNull();
    expect(screen.getByTestId('project-row-p2')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('projects-filter-in_progress'));
    expect(await screen.findByTestId('projects-no-results')).toBeOnTheScreen();
  });

  it('muestra el estado vacío con acceso a presupuestos y el aviso sin conexión', async () => {
    await openApp('/projects');
    expect(await screen.findByText('Aquí aparecerán tus proyectos')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Ver presupuestos' })).toBeOnTheScreen();

    await act(async () => setNetworkOnline(false));
    expect(screen.getByTestId('projects-offline-notice')).toBeOnTheScreen();
  });
});

describe('detalle del proyecto', () => {
  it('muestra el resumen histórico desde la lista sin ofrecer partidas, edición ni guardar un detalle', async () => {
    const api = legacyProjectRepository();
    mocked(repositories.project.fetchProject).mockImplementationOnce(api.fetchProject);
    const flag = process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS;
    process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS = '1';
    try {
      await openApp('/projects', { projects: [projectDetail([], legacyProject)] });
      await fireEvent.press(await screen.findByTestId('project-row-old'));
      const historical = await screen.findByTestId('project-legacy-summary');
      expect(within(historical).getByText('Proyecto anterior · solo resumen')).toBeOnTheScreen();
      expect(within(historical).getByText('Cliente anterior')).toBeOnTheScreen();
      expect(within(historical).getByText(formatEuros(11))).toBeOnTheScreen();
      expect(screen.getByText('project.detail · source.root/pre-bc3')).toBeOnTheScreen();
      expect(screen.queryByTestId('project-detail')).toBeNull();
      expect(screen.queryByTestId('project-edit')).toBeNull();
      expect(screen.queryByText('Capítulos de trabajo')).toBeNull();
      expect(useProjectStore.getState().activeProject).toBeNull();
      flushOfflineSnapshots();
      expect(userStorage('ana').getString('resource:private:ana:project:old')).toBeUndefined();
    } finally {
      if (flag === undefined) delete process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS;
      else process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS = flag;
    }
  });

  it('reabre el resumen histórico sin red tras reiniciar, separado del detalle y sin escrituras de negocio', async () => {
    mocked(repositories.project.fetchProject).mockImplementationOnce(
      legacyProjectRepository().fetchProject,
    );
    const app = await openApp('/projects', { projects: [projectDetail([], legacyProject)] });
    await fireEvent.press(await screen.findByTestId('project-row-old'));
    expect(await screen.findByTestId('project-legacy-summary')).toBeOnTheScreen();
    const storage = userStorage('ana');
    expect(storage.getString('resource:private:ana:project-legacy:old')).toBeDefined();
    expect(storage.getString('resource:private:ana:project:old')).toBeUndefined();
    await act(async () => setNetworkOnline(false));
    await act(async () => router.back());
    await fireEvent.press(await screen.findByTestId('project-row-old'));
    expect(await screen.findByTestId('project-legacy-summary')).toBeOnTheScreen();
    expect(repositories.project.fetchProject).toHaveBeenCalledTimes(1);
    await app.unmount();
    coordinator.resetSession('ana');
    setNetworkOnline(false);
    jest.clearAllMocks();
    await openApp('/projects/old');

    const saved = await screen.findByTestId('project-legacy-summary');
    expect(within(saved).getByText('Cliente anterior')).toBeOnTheScreen();
    expect(screen.queryByTestId('project-edit')).toBeNull();
    expect(repositories.project.fetchProject).not.toHaveBeenCalled();
    expect(repositories.project.addAssignment).not.toHaveBeenCalled();
    expect(repositories.project.setTaskCompletion).not.toHaveBeenCalled();
  });

  it('no muestra la copia histórica tras una denegación explícita de revalidación', async () => {
    mocked(repositories.project.fetchProject).mockImplementationOnce(
      legacyProjectRepository().fetchProject,
    );
    const app = await openApp('/projects/old');
    expect(await screen.findByTestId('project-legacy-summary')).toBeOnTheScreen();
    await app.unmount();
    coordinator.resetSession('ana');
    mocked(repositories.project.fetchProject).mockRejectedValueOnce({
      code: 'firestore/permission-denied',
      message: 'Network request rejected: uid privado',
    });
    const denied = await openApp('/projects/old');
    expect(await screen.findByText('No tienes acceso a este proyecto.')).toBeOnTheScreen();
    expect(screen.queryByTestId('project-legacy-summary')).toBeNull();
    expect(userStorage('ana').getString('resource:private:ana:project-legacy:old')).toBeUndefined();
    await denied.unmount();
    coordinator.resetSession('ana');
    setNetworkOnline(false);
    await openApp('/projects/old');
    expect(
      await screen.findByText(/El contenido de este proyecto aún no está disponible/),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('project-legacy-summary')).toBeNull();
  });

  it('una revalidación canónica elimina la marca y una respuesta histórica anterior no la repone', async () => {
    const api = legacyProjectRepository();
    mocked(repositories.project.fetchProject).mockImplementationOnce(api.fetchProject);
    const current = projectDetail(twoTasks().workItems, { id: 'old', title: 'Proyecto canónico' });
    const app = await openApp('/projects/old', { projects: [current] });
    expect(await screen.findByTestId('project-legacy-summary')).toBeOnTheScreen();
    expect(userStorage('ana').getString('resource:private:ana:project-legacy:old')).toBeDefined();
    let finish!: () => void;
    mocked(repositories.project.fetchProject).mockImplementationOnce(async (uid, id) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return api.fetchProject(uid, id);
    });
    await act(async () => {
      const { loadProject } = useProjectStore.getState();
      const older = loadProject('ana', 'old').catch(() => undefined);
      await loadProject('ana', 'old');
      finish();
      await older;
    });
    expect(userStorage('ana').getString('resource:private:ana:project-legacy:old')).toBeUndefined();
    await app.unmount();
    coordinator.resetSession('ana');
    setNetworkOnline(false);
    await openApp('/projects/old');
    expect(await screen.findByTestId('project-task-t1')).toBeOnTheScreen();
    expect(screen.queryByTestId('project-legacy-summary')).toBeNull();
  });

  it.each(['histórica', 'canónica'] as const)(
    'una denegación concurrente invalida la copia %s aunque otra lectura ya esté en vuelo',
    async (kind) => {
      const current = projectDetail(twoTasks().workItems, { id: 'old' });
      await openApp('/projects', { projects: [current] });
      await screen.findByTestId('project-row-old');
      const { loadProject } = useProjectStore.getState();
      const fetch = mocked(repositories.project.fetchProject);
      if (kind === 'histórica')
        fetch.mockImplementationOnce(legacyProjectRepository().fetchProject);
      await act(async () => {
        await loadProject('ana', 'old').catch(() => undefined);
      });

      let deny!: (error: unknown) => void;
      let unavailable!: (error: unknown) => void;
      fetch.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            deny = reject;
          }),
      );
      fetch.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            unavailable = reject;
          }),
      );
      await act(async () => {
        const older = loadProject('ana', 'old').catch(() => undefined);
        const newer = loadProject('ana', 'old');
        const result = expect(newer).rejects.toMatchObject({ code: 'permission-denied' });
        deny({ code: 'permission-denied' });
        await older;
        unavailable({ code: 'unavailable' });
        await result;
      });
      const storage = userStorage('ana');
      expect(storage.getString('resource:private:ana:project-legacy:old')).toBeUndefined();
      expect(storage.getString('resource:private:ana:project:old')).toBeUndefined();
      expect(useProjectStore.getState().activeProject).toBeNull();
    },
  );

  it.each(['antes', 'después'] as const)(
    'conserva el éxito autoritativo de una petición posterior si la denegación anterior llega %s',
    async (order) => {
      const current = projectDetail(twoTasks().workItems, { id: 'old' });
      await openApp('/projects', { projects: [current] });
      await screen.findByTestId('project-row-old');
      let deny!: (error: unknown) => void;
      let allow!: (detail: ProjectDetail) => void;
      const fetch = mocked(repositories.project.fetchProject);
      fetch.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            deny = reject;
          }),
      );
      fetch.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            allow = resolve;
          }),
      );
      await act(async () => {
        const { loadProject } = useProjectStore.getState();
        const older = loadProject('ana', 'old').catch(() => undefined);
        const newer = loadProject('ana', 'old');
        if (order === 'antes') {
          deny({ code: 'permission-denied' });
          await older;
        }
        allow(current);
        await expect(newer).resolves.toEqual(current);
        if (order === 'después') {
          deny({ code: 'permission-denied' });
          await older;
        }
      });
      expect(useProjectStore.getState().activeProject).toEqual(current);
      expect(userStorage('ana').getString('resource:private:ana:project:old')).toBeDefined();
    },
  );

  it('retira el resumen ya visible si la denegación termina después del fallback concurrente', async () => {
    const fetch = mocked(repositories.project.fetchProject);
    fetch.mockImplementationOnce(legacyProjectRepository().fetchProject);
    await openApp('/projects/old');
    expect(await screen.findByTestId('project-legacy-summary')).toBeOnTheScreen();
    let deny!: (error: unknown) => void;
    fetch.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          deny = reject;
        }),
    );
    fetch.mockRejectedValueOnce({ code: 'unavailable' });
    await act(async () => {
      const { loadProject } = useProjectStore.getState();
      const older = loadProject('ana', 'old').catch(() => undefined);
      await expect(loadProject('ana', 'old')).rejects.toMatchObject({ code: 'pre-bc3' });
      deny({ code: 'permission-denied' });
      await older;
    });
    expect(await screen.findByText('No tienes acceso a este proyecto.')).toBeOnTheScreen();
    expect(screen.queryByTestId('project-legacy-summary')).toBeNull();
  });

  it('una denegación tardía de otra revisión no borra el detalle verificado del mismo UID', async () => {
    const current = projectDetail(twoTasks().workItems, { id: 'old' });
    await openApp('/projects', { projects: [current] });
    await screen.findByTestId('project-row-old');
    let deny!: (error: unknown) => void;
    mocked(repositories.project.fetchProject).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          deny = reject;
        }),
    );
    await act(async () => {
      const { loadProject } = useProjectStore.getState();
      const older = loadProject('ana', 'old');
      coordinator.resetSession('ana');
      await expect(loadProject('ana', 'old')).resolves.toEqual(current);
      deny({ code: 'permission-denied' });
      await expect(older).resolves.toBeNull();
    });
    expect(useProjectStore.getState().activeProject).toEqual(current);
    expect(userStorage('ana').getString('resource:private:ana:project:old')).toBeDefined();
  });

  it('no guarda un resumen histórico que termina después de reiniciar la sesión del mismo UID', async () => {
    const api = legacyProjectRepository();
    await openApp('/projects');
    await screen.findByText('Aquí aparecerán tus proyectos');
    let finish!: () => void;
    mocked(repositories.project.fetchProject).mockImplementationOnce(async (uid, id) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return api.fetchProject(uid, id);
    });
    await act(async () => {
      const request = useProjectStore.getState().loadProject('ana', 'old');
      coordinator.resetSession('ana');
      finish();
      await expect(request).resolves.toBeNull();
    });
    expect(userStorage('ana').getString('resource:private:ana:project-legacy:old')).toBeUndefined();
  });

  it('no guarda una respuesta de la cuenta anterior mientras Auth cambia antes del reset', async () => {
    const api = legacyProjectRepository();
    await openApp('/projects');
    await screen.findByText('Aquí aparecerán tus proyectos');
    let finish!: () => void;
    mocked(repositories.project.fetchProject).mockImplementationOnce(async (uid, id) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return api.fetchProject(uid, id);
    });
    const request = useProjectStore.getState().loadProject('ana', 'old');
    // Let native Auth move before the session coordinator processes its notification.
    setMockUser({ uid: 'bea' });
    try {
      finish();
      await expect(request).resolves.toBeNull();
      expect(
        userStorage('ana').getString('resource:private:ana:project-legacy:old'),
      ).toBeUndefined();
    } finally {
      setMockUser({ uid: 'ana' });
    }
  });

  it.each([
    ['edit', 'project-edit-save', 'updateProjectMetadata'],
    ['supplement', 'supplement-save', 'addSupplement'],
    ['void?supplementId=legacy-extra', 'void-confirm', 'voidSupplement'],
  ] as const)(
    'no expone la mutación en la ruta directa histórica %s',
    async (route, button, method) => {
      mocked(repositories.project.fetchProject).mockImplementationOnce(
        legacyProjectRepository().fetchProject,
      );
      await openApp(`/projects/old/${route}`);
      expect(await screen.findByTestId('project-sheet-unavailable')).toBeOnTheScreen();
      expect(screen.queryByTestId(button)).toBeNull();
      expect(repositories.project[method]).not.toHaveBeenCalled();
    },
  );

  it('permite reintentar un acceso denegado sin mostrar el mensaje del SDK', async () => {
    const memory = memoryFirestore();
    const api = createProjectRepository({
      ...memory,
      sdk: {
        ...memory.sdk,
        getDoc: async () => {
          throw Object.assign(new Error('uid privado'), { code: 'firestore/permission-denied' });
        },
      },
    });
    mocked(repositories.project.fetchProject).mockImplementationOnce(api.fetchProject);
    await openApp('/projects/p1', { projects: [twoTasks()] });
    expect(await screen.findByText('No tienes acceso a este proyecto.')).toBeOnTheScreen();
    expect(screen.queryByText('uid privado')).toBeNull();
    expect(screen.queryByTestId('project-legacy-summary')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByTestId('project-task-t1')).toBeOnTheScreen();
  });

  it('conserva la copia verificada cuando el servicio deja de responder', async () => {
    await openApp('/projects', { projects: [twoTasks()] });
    await fireEvent.press(await screen.findByTestId('project-row-p1'));
    expect(await screen.findByTestId('project-task-t1')).toBeOnTheScreen();
    flushOfflineSnapshots();
    const storage = userStorage('ana');
    const key = 'resource:private:ana:project:p1';
    const verified = storage.getString(key);
    expect(verified).toBeDefined();
    await act(async () => router.back());

    const memory = memoryFirestore();
    const api = createProjectRepository({
      ...memory,
      sdk: {
        ...memory.sdk,
        getDoc: async () => {
          throw Object.assign(new Error('No response'), { code: 'firestore/unavailable' });
        },
      },
    });
    mocked(repositories.project.fetchProject).mockImplementationOnce(api.fetchProject);
    await fireEvent.press(await screen.findByTestId('project-row-p1'));
    expect(await screen.findByTestId('project-offline-notice')).toBeOnTheScreen();
    expect(screen.getByTestId('project-task-t1')).toBeOnTheScreen();
    expect(screen.queryByTestId('project-legacy-summary')).toBeNull();
    flushOfflineSnapshots();
    expect(storage.getString(key)).toBe(verified);
  });

  it('revalida el recibo tardío sin reescribir en MMKV el nombre ni la fecha publicados por una lectura posterior al envío', async () => {
    const a = task('t1', 'A', 1, 10);
    const b = { ...task('t2', 'B', 1, 10), completedAt: '2026-11-15' };
    const first = chapter([a]);
    const second = { ...chapter([b]), id: 'w2', position: 1 };
    const base = projectDetail([first, second], { title: 'Nombre anterior' });
    const confirmedA = chapter([{ ...a, completedAt: '2026-11-14' }]);
    const old = projectDetail([confirmedA, second], { title: base.title });
    const newer = projectDetail(
      [confirmedA, { ...second, tasks: [{ ...b, completedAt: '2026-11-16' }] }],
      { title: 'Nombre nuevo' },
    );
    const receipt: TaskCompletionReceipt = {
      project: summary(old),
      workItem: confirmedA,
      structure: old,
      completed: { t1: '2026-11-14', t2: '2026-11-15' },
    };
    let finish!: (value: TaskCompletionReceipt) => void;
    mocked(repositories.project.setTaskCompletion).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mocked(repositories.project.fetchProjectForTaskConfirmation).mockResolvedValueOnce(newer);
    const projects = [base];
    await openApp('/projects/p1', { projects });
    await fireEvent.press(await screen.findByTestId('project-task-t1'));
    await waitFor(() => expect(repositories.project.setTaskCompletion).toHaveBeenCalledTimes(1));
    const storage = userStorage('ana');
    flushOfflineSnapshots();
    const put = jest.spyOn(storage, 'set');
    try {
      projects[0] = newer;
      await act(async () => {
        await useProjectStore.getState().loadProject('ana', 'p1');
      });
      flushOfflineSnapshots();
      const beforeReceipt = put.mock.calls.length;
      await act(async () => {
        finish(receipt);
        await offlineTasks.kick();
      });
      flushOfflineSnapshots();
      expect(repositories.project.fetchProjectForTaskConfirmation).toHaveBeenCalledWith(
        'ana',
        'p1',
      );
      expect(offlineTasks.store.getState().ops).toEqual({});
      expect(useProjectStore.getState().activeProject).toEqual(newer);
      const entries = put.mock.calls.flatMap(([key, raw]) => {
        if (typeof raw !== 'string') return [];
        if (key === 'resource:private:ana:project:p1') return [JSON.parse(raw).value];
        if (key === 'session:ana:projects') return [JSON.parse(raw).value.activeProject];
        return [];
      });
      expect(entries.length).toBeGreaterThan(0);
      for (const detail of entries) expect(detail).toEqual(newer);
      const summaries = put.mock.calls
        .slice(beforeReceipt)
        .flatMap(([key, raw]) =>
          key === 'session:ana:projects' && typeof raw === 'string'
            ? [JSON.parse(raw).value.projects]
            : [],
        );
      expect(summaries.length).toBeGreaterThan(0);
      for (const projects of summaries) expect(projects).toEqual([summary(newer)]);
      expect(JSON.parse(storage.getString('resource:private:ana:project:p1')!).value).toEqual(
        newer,
      );
    } finally {
      put.mockRestore();
    }
  });

  it('mantiene la intención en MMKV si no puede guardar el detalle confirmado y reintenta el no-op', async () => {
    const pulses = observeCheckMotion();
    const detail = twoTasks();
    mocked(repositories.project.setTaskCompletion).mockImplementation(setCompletionLike(detail));
    await openApp('/projects/p1', { projects: [detail] });
    const checkbox = await screen.findByTestId('project-task-t1');
    const storage = userStorage('ana');
    const key = 'resource:private:ana:project:p1';
    const put = storage.set;
    const spy = jest.spyOn(storage, 'set').mockImplementation((entry, value) => {
      if (entry === key) throw new Error('MMKV');
      put(entry, value);
    });
    try {
      await fireEvent.press(checkbox);
      expect(screen.getByTestId('project-task-t1')).toBeChecked();
      expect(pulses()).toBe(1);
      await waitFor(() => expect(offlineTasks.store.getState().error).toMatch(/guardar/i));
      expect(useProjectStore.getState().activeProject?.completedConcepts).toBe(0);
      const queue = JSON.parse(storage.getString(OFFLINE_TASK_OPS_KEY)!);
      expect(queue.ops['p1::w1::t1']).toMatchObject({ completed: true });
      expect(JSON.parse(storage.getString(key)!).value.completedConcepts).toBe(0);
    } finally {
      spy.mockRestore();
    }
    await act(async () => offlineTasks.kick());
    expect(pulses()).toBe(1);
    expect(repositories.project.setTaskCompletion).toHaveBeenCalledTimes(2);
    expect(JSON.parse(storage.getString(OFFLINE_TASK_OPS_KEY)!).ops).toEqual({});
    expect(JSON.parse(storage.getString(key)!).value.completedConcepts).toBe(1);
  });

  it('marcar una partida actualiza el progreso con workItemProgress y vibra', async () => {
    const detail = twoTasks();
    mocked(repositories.project.setTaskCompletion).mockImplementation(setCompletionLike(detail));
    await openApp('/projects/p1', { projects: [detail] });

    expect(await screen.findByTestId('project-percent')).toHaveTextContent('0%');
    await fireEvent.press(screen.getByTestId('project-task-t1'));

    await waitFor(() =>
      expect(repositories.project.setTaskCompletion).toHaveBeenCalledWith('ana', 'p1', 'w1', 't1', {
        completed: true,
        completionDate: expect.any(String),
      }),
    );
    const updated = useProjectStore.getState().activeProject!;
    const expected = workItemProgress(updated.workItems[0]!, updated.mode);
    expect(expected.percent).toBe(25);
    expect(await screen.findByTestId('project-percent')).toHaveTextContent(`${updated.percent}%`);
    expect(screen.getByTestId('work-item-progress-w1')).toHaveTextContent(
      `1 de 2 partidas · ${expected.percent}%`,
    );
    expect(screen.getByTestId('project-task-t1')).toBeChecked();
    expect(Haptics.selectionAsync).toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('project-task-t1'));
    await waitFor(() => expect(screen.getByTestId('project-task-t1')).not.toBeChecked());
    expect(Haptics.selectionAsync).toHaveBeenCalled();
    expect(screen.getByTestId('project-percent')).toHaveTextContent('0%');
  });

  it('rehidrata los toques offline en detalle, historial y lista, y confirma al reconectar', async () => {
    const pulses = observeCheckMotion();
    const projects = [twoTasks()];
    const app = await openApp('/projects/p1', { projects });
    await screen.findByTestId('project-task-t1');
    await act(async () => setNetworkOnline(false));
    expect(screen.getByTestId('project-offline-notice')).toHaveTextContent(
      /Puedes seguir marcando/,
    );
    await fireEvent.press(screen.getByTestId('project-task-t1'));
    await fireEvent.press(screen.getByTestId('project-task-t2'));
    await fireEvent.press(screen.getByTestId('project-task-t2'));
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(3);
    flushOfflineSnapshots();
    await app.unmount();
    coordinator.resetSession('ana'); // Restart in memory, keeping the same device MMKV.
    jest.clearAllMocks();
    const restarted = await openApp('/projects/p1', { projects });

    expect(await screen.findByTestId('project-task-t1')).toBeChecked();
    expect(pulses()).toBe(0);
    expect(screen.getByTestId('project-task-t2')).not.toBeChecked();
    expect(screen.getByTestId('project-percent')).toHaveTextContent('25%');
    expect(
      within(screen.getByTestId('project-summary')).getByText('Pendiente de sincronizar'),
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('project-task-t2')).getByText('Pendiente de sincronizar'),
    ).toBeOnTheScreen();
    expect(repositories.project.fetchProject).not.toHaveBeenCalled();
    expect(repositories.project.fetchProjects).not.toHaveBeenCalled();
    expect(repositories.project.setTaskCompletion).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('project-history-button'));
    const history = await screen.findByTestId('project-history');
    expect(within(history).getByText('Pendiente de sincronizar')).toBeOnTheScreen();
    expect(
      within(screen.getByTestId(`project-history-${todayDateKey()}`)).getByText('25%'),
    ).toBeOnTheScreen();
    expect(repositories.project.fetchProject).not.toHaveBeenCalled();
    await act(async () => {
      router.back();
    });
    await act(async () => {
      router.navigate('/projects');
    });
    const row = await screen.findByTestId('project-row-p1');
    expect(within(row).getByText('25%')).toBeOnTheScreen();
    expect(within(row).getAllByText(/Pendiente de sincronizar/)).toHaveLength(1);
    expect(row.props.accessibilityLabel).toContain('Pendiente de sincronizar');
    mocked(repositories.project.setTaskCompletion).mockImplementation(
      setCompletionLike(projects[0]!, (project) => {
        projects[0] = project;
      }),
    );
    mocked(repositories.project.fetchProjects).mockImplementation(async () =>
      projects.map(summary),
    );
    await act(async () => setNetworkOnline(true));
    await waitFor(() => expect(screen.queryByText('Pendiente de sincronizar')).toBeNull());
    expect(repositories.project.setTaskCompletion).toHaveBeenNthCalledWith(
      1,
      'ana',
      'p1',
      'w1',
      't1',
      { completed: true, completionDate: expect.any(String) },
    );
    expect(repositories.project.setTaskCompletion).toHaveBeenNthCalledWith(
      2,
      'ana',
      'p1',
      'w1',
      't2',
      { completed: false, completionDate: null },
    );
    expect(repositories.project.toggleTask).not.toHaveBeenCalled();
    expect(repositories.project.fetchProjects).toHaveBeenCalledWith('ana');
    await fireEvent.press(screen.getByTestId('project-row-p1'));
    expect(await screen.findByTestId('project-task-t1')).toBeChecked();
    expect(screen.getByTestId('project-task-t2')).not.toBeChecked();
    expect(screen.queryByText('Pendiente de sincronizar')).toBeNull();
    // The verified acknowledgement remains available after another offline restart.
    await act(async () => setNetworkOnline(false));
    await restarted.unmount();
    coordinator.resetSession('ana');
    jest.clearAllMocks();
    await openApp('/projects/p1', { projects });
    expect(await screen.findByTestId('project-task-t1')).toBeChecked();
    expect(screen.getByTestId('project-percent')).toHaveTextContent('25%');
    expect(screen.queryByText('Pendiente de sincronizar')).toBeNull();
    expect(repositories.project.fetchProject).not.toHaveBeenCalled();
    expect(repositories.project.setTaskCompletion).not.toHaveBeenCalled();
  });

  it.each(['lista', 'detalle', 'foreground', 'Equipo', 'detalle oculto'])(
    'agota el backoff y recupera D4 por %s con enlace estable, no por oscilaciones del servicio',
    async (trigger) => {
      const appState = jest.spyOn(AppState, 'addEventListener');
      let detail = twoTasks();
      let firebaseAvailable = false;
      const send = mocked(repositories.project.setTaskCompletion);
      const fetchList = mocked(repositories.project.fetchProjects);
      const fetchDetail = mocked(repositories.project.fetchProject);
      const down = { code: 'firestore/unavailable' };
      const update = setCompletionLike(detail, (project) => {
        detail = project;
      });
      await openApp('/projects/p1', { projects: [detail] });
      const task = await screen.findByTestId('project-task-t1');
      fetchList.mockImplementation(async () => [summary(detail)]);
      fetchDetail.mockImplementation(async (_uid, id) => {
        if (!firebaseAvailable) throw new Error('network unavailable');
        return id === detail.id ? detail : null;
      });
      send.mockImplementation(async (...args) => {
        if (!firebaseAvailable) throw down;
        return Reflect.apply(update, undefined, args);
      });
      if (trigger !== 'foreground') {
        await act(async () => {
          reportNetworkUnavailable({ code: 'unavailable' });
        });
      }
      await fireEvent.press(task);
      expect(send).toHaveBeenCalledTimes(1);
      expect(networkStore.getState()).toMatchObject({ online: false, browserOnline: true });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(6000);
      });
      expect(send).toHaveBeenCalledTimes(4);
      expect(screen.getByTestId('project-task-t1')).toBeChecked();
      expect(
        JSON.parse(userStorage('ana').getString(OFFLINE_TASK_OPS_KEY)!).ops['p1::w1::t1'],
      ).toBeDefined();
      expect(screen.getByRole('alert')).toHaveTextContent(/No se ha podido sincronizar/);

      if (trigger === 'Equipo') {
        const schedule = mocked(repositories.project.fetchTeamSchedule);
        const jobs = mocked(repositories.workforce.fetchTeamJobs);
        schedule.mockImplementation(async () => {
          if (!firebaseAvailable) throw new Error('network unavailable');
          return { assignmentsByProjectId: {}, overridesByProjectDate: {} };
        });
        jobs.mockResolvedValue([]);
        await act(async () => router.navigate('/team'));
        expect(await screen.findByTestId('team-screen')).toBeOnTheScreen();
        expect(schedule).toHaveBeenCalled();
        expect(jobs).toHaveBeenCalled();
        const counts = [schedule.mock.calls.length, jobs.mock.calls.length];
        await act(async () => {
          await jest.advanceTimersByTimeAsync(30_000);
        });
        expect([schedule.mock.calls.length, jobs.mock.calls.length]).toEqual(counts);
        expect(send).toHaveBeenCalledTimes(4);
        await act(async () => router.navigate('/projects'));
      }

      if (trigger === 'lista' || trigger === 'Equipo') {
        await act(async () => router.navigate('/projects'));
        expect(screen.getByRole('alert')).toHaveTextContent(/No se ha podido sincronizar/);
      }

      await act(async () => {
        for (let i = 0; i < 3; i++) {
          markNetworkAvailable();
          reportNetworkUnavailable({ code: 'unavailable' });
          await jest.advanceTimersByTimeAsync(30_000);
        }
      });
      expect(send).toHaveBeenCalledTimes(4);
      expect(networkStore.getState()).toMatchObject({ online: false, browserOnline: true });
      fetchList.mockClear();
      fetchDetail.mockClear();
      firebaseAvailable = true;
      if (trigger === 'detalle oculto') {
        await act(async () => router.navigate('/budgets'));
        expect(screen).toHavePathname('/budgets');
      }
      if (trigger === 'foreground' || trigger === 'detalle oculto') {
        await act(async () => {
          for (const [event, listener] of appState.mock.calls) {
            if (event === 'change') {
              listener('background');
              listener('active');
              listener('active');
            }
          }
        });
      } else {
        await fireEvent.press(screen.getByRole('button', { name: 'Reintentar sincronización' }));
      }

      expect(send).toHaveBeenCalledTimes(5);
      expect(networkStore.getState()).toMatchObject({ online: true, browserOnline: true });
      expect(screen.queryByText(/No se ha podido sincronizar/)).toBeNull();
      expect(JSON.parse(userStorage('ana').getString(OFFLINE_TASK_OPS_KEY)!).ops).toEqual({});
      expect(fetchList).toHaveBeenCalledTimes(1);
      if (trigger === 'lista' || trigger === 'Equipo') {
        await fireEvent.press(screen.getByTestId('project-row-p1'));
        expect(await screen.findByTestId('project-task-t1')).toBeChecked();
      }
      if (trigger === 'detalle oculto') {
        expect(fetchDetail).not.toHaveBeenCalled();
        await act(async () => router.navigate('/projects/p1'));
        expect(await screen.findByTestId('project-task-t1')).toBeChecked();
        expect(fetchDetail).toHaveBeenCalledTimes(1);
        await act(async () => router.navigate('/budgets'));
        await act(async () => router.navigate('/projects/p1'));
      }
      expect(fetchDetail).toHaveBeenCalledTimes(1);
    },
  );

  it('no consume el refresco del detalle ni habilita editar al volver solo el enlace', async () => {
    let detail = twoTasks();
    const fetchDetail = mocked(repositories.project.fetchProject);
    const probe = mocked(repositories.probeConnection);
    const unavailable = { code: 'firestore/unavailable' };
    let allowServerResponse!: () => void;
    probe.mockRejectedValueOnce(unavailable).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          allowServerResponse = resolve;
        }),
    );
    let finish!: () => void;
    const update = setCompletionLike(detail, (project) => {
      detail = project;
    });
    mocked(repositories.project.setTaskCompletion).mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return Reflect.apply(update, undefined, args);
    });
    await openApp('/projects/p1', { projects: [detail] });
    await fireEvent.press(await screen.findByTestId('project-task-t1'));
    await act(async () => {
      setNetworkLink(false);
      finish();
    });
    expect(offlineTasks.store.getState().ops).toEqual({});

    let serverAvailable = false;
    // Other reads that wake on a physical edge use server source in production.
    const reads = [
      repositories.project.fetchProjects,
      repositories.project.fetchTeamSchedule,
      repositories.workforce.fetchMembers,
      repositories.workforce.fetchCrews,
      repositories.workforce.fetchTeamJobs,
    ].map((read) => {
      const mock = mocked(read);
      const normalRead = mock.getMockImplementation()!;
      mock.mockImplementation((...args) =>
        serverAvailable ? normalRead(...args) : Promise.reject({ code: 'unavailable' }),
      );
      return () => mock.mockImplementation(normalRead);
    });
    try {
      fetchDetail.mockClear();
      // A native default-source read can resolve with a cached result before the probe succeeds.
      fetchDetail.mockImplementation(async () => detail);
      await act(async () => setNetworkLink(true));
      expect(screen.getByTestId('project-task-t1')).toBeChecked();
      expect(networkStore.getState()).toMatchObject({ online: false, browserOnline: true });
      expect(fetchDetail).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('project-edit'));
      expect(screen.queryByTestId('project-edit-sheet')).toBeNull();

      await act(async () => {
        setNetworkLink(false);
        setNetworkLink(true);
      });
      expect(fetchDetail).not.toHaveBeenCalled();
      detail = { ...detail, title: 'Detalle del servidor' };
      serverAvailable = true;
      await act(async () => allowServerResponse());
      expect(await screen.findByText('Detalle del servidor')).toBeOnTheScreen();
      expect(fetchDetail).toHaveBeenCalledTimes(1);
      expect(networkStore.getState().online).toBe(true);
      await fireEvent.press(screen.getByTestId('project-edit'));
      expect(await screen.findByTestId('project-edit-sheet')).toBeOnTheScreen();
    } finally {
      reads.forEach((restore) => restore());
    }
  });

  it('proyecta el avance de la lista sobre el mismo detalle que contiene las partidas', async () => {
    const detail = projectDetail([
      chapter([
        { ...task('t1', 'Paredes', 10, 10), completedAt: '2026-11-10' },
        task('t2', 'Techos', 10, 30),
      ]),
    ]);
    await openApp('/projects/p1', { projects: [detail] });
    await screen.findByTestId('project-task-t2');
    await act(async () => {
      setNetworkOnline(false);
      useProjectStore.setState({ projects: [summary(twoTasks())] });
    });
    await fireEvent.press(screen.getByTestId('project-task-t2'));
    await act(async () => router.navigate('/projects'));

    const row = await screen.findByTestId('project-row-p1');
    expect(within(row).getByText('100%')).toBeOnTheScreen();
    expect(row.props.accessibilityLabel).toContain('2 de 2 partidas');
  });

  it('permite cerrar el aviso de conflicto desde el detalle', async () => {
    const pulses = observeCheckMotion();
    mocked(repositories.project.setTaskCompletion).mockRejectedValueOnce({
      code: 'permission-denied',
    });
    const completed = projectDetail([
      chapter([{ ...task('t1', 'Paredes', 10, 10), completedAt: '2026-11-10' }]),
    ]);
    await openApp('/projects/p1', { projects: [completed] });
    await fireEvent.press(await screen.findByTestId('project-task-t1'));
    expect(await screen.findByTestId('project-task-sync-notice')).toHaveTextContent(/permiso/i);
    expect(screen.getByTestId('project-task-t1')).toBeChecked();
    expect(pulses()).toBe(0);

    await fireEvent.press(screen.getByRole('button', { name: 'Entendido' }));

    expect(screen.queryByTestId('project-task-sync-notice')).toBeNull();
  });

  it('no cambia la partida ni anima si no se puede escribir la intención local', async () => {
    const pulses = observeCheckMotion();
    await openApp('/projects/p1', { projects: [twoTasks()] });
    const checkbox = await screen.findByTestId('project-task-t1');
    const storage = userStorage('ana');
    const put = storage.set;
    const spy = jest.spyOn(storage, 'set').mockImplementation((entry, value) => {
      if (entry === OFFLINE_TASK_OPS_KEY) throw new Error('MMKV');
      put(entry, value);
    });
    try {
      await fireEvent.press(checkbox);
      expect(screen.getByTestId('project-task-t1')).not.toBeChecked();
      expect(pulses()).toBe(0);
      expect(repositories.project.setTaskCompletion).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('bloquea capítulo, fechas, ampliaciones y anulaciones offline y mientras hay avance en vuelo', async () => {
    const base = twoTasks();
    const supplement = buildProjectSupplement(
      base,
      's1',
      {
        description: 'Rozas',
        quantity: 1,
        unit: 'ud',
        unitPrice: 40,
      },
      '2026-11-13T10:00:00.000Z',
    );
    const detail = projectDetail([...base.workItems, createSupplementWorkItem(supplement, 1)], {
      supplements: [supplement],
    });
    mocked(repositories.project.setTaskCompletion).mockImplementation(() => new Promise(() => {}));
    await openApp('/projects/p1', { projects: [detail] });
    await screen.findByTestId('project-task-t1');
    await act(async () => setNetworkOnline(false));
    await fireEvent.press(screen.getByTestId('project-task-t1'));
    expect(await screen.findByTestId('project-task-t1')).toBeChecked();
    const blockedActions = async () => {
      await fireEvent.press(screen.getByTestId('work-item-complete-w1'));
      await selectNativeDate('project-task-date-t1', new Date(2026, 10, 10, 12), 'compact');
      await fireEvent.press(screen.getByTestId('project-supplement-add'));
      await fireEvent.press(screen.getByRole('button', { name: 'Anular ampliación Rozas' }));
      expect(screen).toHavePathname('/projects/p1');
      expect(repositories.project.completeWorkItem).not.toHaveBeenCalled();
      expect(repositories.project.setTaskCompletionDate).not.toHaveBeenCalled();
      expect(repositories.project.addSupplement).not.toHaveBeenCalled();
      expect(repositories.project.voidSupplement).not.toHaveBeenCalled();
    };
    await blockedActions();
    expect(await screen.findByTestId('offline-mutation-toast')).toHaveTextContent(
      /Sin conexión. No se ha podido guardar el cambio./,
    );
    expect(repositories.project.setTaskCompletion).not.toHaveBeenCalled();
    await act(async () => setNetworkOnline(true));
    await blockedActions();
    expect(await screen.findByTestId('project-action-error')).toHaveTextContent(
      /Se está sincronizando el avance/,
    );
    expect(repositories.project.setTaskCompletion).toHaveBeenCalledTimes(1);
  });

  it('guarda la fecha estimada de fin elegida en el selector nativo', async () => {
    await openApp('/projects/p1', { projects: [twoTasks()] });
    await selectNativeDate('project-estimated-end', new Date(2026, 11, 20, 12), 'inline');

    await waitFor(() =>
      expect(repositories.project.setEstimatedEndDate).toHaveBeenCalledWith(
        'ana',
        'p1',
        '2026-12-20',
      ),
    );
    expect(useProjectStore.getState().activeProject?.estimatedEndDate).toBe('2026-12-20');
  });

  if (Platform.OS === 'android') {
    it('no guarda la fecha de un diálogo anterior al corte de red y sí la de una nueva apertura', async () => {
      await openApp('/projects/p1', { projects: [twoTasks()] });
      const previous = await openAndroidDateDialog('project-estimated-end');
      await act(async () => setNetworkOnline(false));
      await confirmAndroidDate(previous, new Date(2026, 11, 19, 12));
      expect(repositories.project.setEstimatedEndDate).not.toHaveBeenCalled();
      expect(screen.queryByTestId('offline-mutation-toast')).toBeNull();
      expect(useProjectStore.getState().activeProject?.estimatedEndDate).toBeUndefined();

      await act(async () => setNetworkOnline(true));
      const current = await openAndroidDateDialog('project-estimated-end');
      await confirmAndroidDate(previous, new Date(2026, 11, 19, 12));
      expect(repositories.project.setEstimatedEndDate).not.toHaveBeenCalled();
      await confirmAndroidDate(current, new Date(2026, 11, 20, 12));
      expect(repositories.project.setEstimatedEndDate).toHaveBeenCalledTimes(1);
      expect(repositories.project.setEstimatedEndDate).toHaveBeenCalledWith(
        'ana',
        'p1',
        '2026-12-20',
      );
    });
  }

  it('muestra «Abrir en Mapas» cuando hay dirección y abre la URL esperada', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await openApp('/projects/p1', {
      projects: [{ ...twoTasks(), address: 'Calle Mayor 12, Madrid' }],
    });
    await fireEvent.press(await screen.findByTestId('project-open-maps'));
    expect(openURL).toHaveBeenCalledWith(
      Platform.OS === 'android'
        ? 'geo:0,0?q=Calle%20Mayor%2012%2C%20Madrid'
        : 'https://maps.apple.com/?q=Calle%20Mayor%2012%2C%20Madrid',
    );
  });

  it('oculta «Abrir en Mapas» cuando el proyecto no tiene dirección', async () => {
    await openApp('/projects/p2', {
      projects: [{ ...twoTasks(), id: 'p2', address: '   ' }],
    });
    await screen.findByTestId('project-detail');
    expect(screen.queryByTestId('project-open-maps')).toBeNull();
  });

  it('añade una ampliación con los importes de buildProjectSupplement', async () => {
    const detail = twoTasks();
    mocked(repositories.project.addSupplement).mockImplementation(
      async (_uid: string, _projectId: string, id: string, input) => {
        const supplement = buildProjectSupplement(detail, id, input, '2026-11-14T10:00:00.000Z');
        const project = summary({
          ...detail,
          supplementsSubtotal: supplement.subtotal,
          supplementsIva: supplement.iva,
          updatedTotal: detail.total + supplement.total,
        });
        return {
          project,
          supplement,
          workItem: { id: supplement.workItemId, name: supplement.description, tasks: [] },
        };
      },
    );
    await openApp('/projects/p1', { projects: [detail] });
    await fireEvent.press(await screen.findByTestId('project-supplement-add'));
    await fireEvent.changeText(await screen.findByTestId('supplement-description'), 'Rozas');
    await fireEvent.changeText(screen.getByTestId('supplement-quantity'), '2');
    await fireEvent.changeText(screen.getByTestId('supplement-price'), '12,5');

    const expected = buildProjectSupplement(
      detail,
      'preview',
      { description: 'Rozas', quantity: 2, unit: 'ud', unitPrice: 12.5 },
      '2026-11-14T10:00:00.000Z',
    );
    expect(screen.getByTestId('supplement-total')).toHaveTextContent(formatEuros(expected.total));
    await fireEvent.press(screen.getByTestId('supplement-save'));

    await waitFor(() => expect(repositories.project.addSupplement).toHaveBeenCalled());
    expect(mocked(repositories.project.addSupplement).mock.calls[0]!.slice(0, 2)).toEqual([
      'ana',
      'p1',
    ]);
    expect(
      await within(screen.getByTestId('project-supplements')).findByText('Rozas'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('project-updated-total')).toHaveTextContent(
      formatEuros(detail.total + expected.total),
    );
  });

  it('muestra el historial de avance por fecha de calculateProjectProgressHistory', async () => {
    const detail = projectDetail([
      chapter([
        { ...task('t1', 'Paredes', 10, 10), completedAt: '2026-11-05T09:00:00.000Z' },
        { ...task('t2', 'Techos', 10, 30), completedAt: '2026-11-09T09:00:00.000Z' },
        task('t3', 'Zócalos', 10, 10),
      ]),
    ]);
    const points = calculateProjectProgressHistory(detail.workItems, detail.mode);
    await openApp('/projects/p1', { projects: [detail] });
    await fireEvent.press(await screen.findByTestId('project-history-button'));

    expect(await screen.findByTestId('project-history')).toBeOnTheScreen();
    expect(points).toHaveLength(2);
    for (const point of points) {
      const row = screen.getByTestId(`project-history-${point.date}`);
      expect(within(row).getByText(`${point.percent}%`)).toBeOnTheScreen();
      expect(within(row).getByText(`${point.completedConcepts} de 3`)).toBeOnTheScreen();
    }
  });

  it('no muestra el historial directo de un detalle restaurado mientras revalida ni tras una denegación', async () => {
    const detail = projectDetail([
      chapter([{ ...task('t1', 'Paredes', 10, 10), completedAt: '2026-11-05' }]),
    ]);
    const app = await openApp('/projects/p1', { projects: [detail] });
    await screen.findByTestId('project-task-t1');
    flushOfflineSnapshots();
    await app.unmount();
    coordinator.resetSession('ana');
    let deny!: (error: unknown) => void;
    mocked(repositories.project.fetchProject).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          deny = reject;
        }),
    );
    await openApp('/projects/p1/history');
    expect(await screen.findByText('Verificando proyecto…')).toBeOnTheScreen();
    expect(screen.queryByTestId('project-history')).toBeNull();
    await act(async () => deny({ code: 'permission-denied' }));
    expect(await screen.findByText('No tienes acceso a este proyecto.')).toBeOnTheScreen();
    expect(screen.queryByTestId('project-history-2026-11-05')).toBeNull();
  });

  it('abre el historial canónico directamente sin un detalle previo', async () => {
    const detail = projectDetail([
      chapter([{ ...task('t1', 'Paredes', 10, 10), completedAt: '2026-11-05' }]),
    ]);
    await openApp('/projects/p1/history', { projects: [detail] });
    expect(await screen.findByTestId('project-history-2026-11-05')).toBeOnTheScreen();
    expect(repositories.project.fetchProject).toHaveBeenCalledWith('ana', 'p1');
  });

  it('muestra el 87 % confirmado en el historial y el 100 % proyectado en la última fecha activa', async () => {
    const second = {
      id: 'w2',
      name: 'Ampliación',
      position: 1,
      tasks: [task('t2', 'Extra', 1000, 0.004)],
    };
    const detail = projectDetail(
      [
        chapter([{ ...task('t1', 'Original', 2.5, 10.75), completedAt: '2026-11-14' }]),
        second,
        {
          id: 'voided',
          name: 'Anulada',
          voidedAt: '2026-11-19',
          tasks: [{ ...task('t3', 'Anulada', 1, 500), completedAt: '2026-11-18' }],
        },
      ],
      { mode: 'amount', totalAmount: 30.88, percent: 87 },
    );
    await openApp('/projects/p1', { projects: [detail] });
    expect(await screen.findByTestId('project-percent')).toHaveTextContent('87%');
    await fireEvent.press(await screen.findByTestId('project-history-button'));
    const first = await screen.findByTestId('project-history-2026-11-14');
    expect(within(first).getByText('87%')).toBeOnTheScreen();
    expect(within(first).getByText('1 de 2')).toBeOnTheScreen();

    await act(async () => {
      setNetworkOnline(false);
      offlineTasks.enqueue(
        { projectId: 'p1', workItemId: 'w2', taskId: 't2' },
        {
          completed: true,
          completionDate: '2026-11-16',
        },
      );
    });
    const last = await screen.findByTestId('project-history-2026-11-16');
    expect(within(last).getByText('100%')).toBeOnTheScreen();
    expect(within(last).getByText('2 de 2')).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('project-history-2026-11-14')).getByText('87%'),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('project-history-2026-11-18')).toBeNull();
  });
});

describe('convertir en proyecto', () => {
  it('convierte un presupuesto aceptado tras confirmar y abre el proyecto', async () => {
    const accepted = budgetRecord('b1', { acceptedAt: '2026-11-02T10:00:00.000Z' });
    const detail = twoTasks();
    mocked(repositories.project.convertBudgetToProject).mockResolvedValue({
      projectId: 'p1',
      budgetRevision: 2,
    });
    await openApp('/budgets/b1', { records: [accepted] });
    mocked(repositories.project.fetchProject).mockResolvedValue(detail);
    const alert = answerAlerts('Convertir en proyecto');
    await fireEvent.press(await screen.findByTestId('budget-convert'));

    expect(alert).toHaveBeenCalledWith(
      '¿Convertir en proyecto?',
      expect.any(String),
      expect.any(Array),
    );
    await waitFor(() =>
      expect(repositories.project.convertBudgetToProject).toHaveBeenCalledWith('ana', 'b1'),
    );
    await waitFor(() => expect(screen).toHavePathname('/projects/p1'));
    expect(await screen.findByTestId('project-summary')).toBeOnTheScreen();
    expect(useProjectStore.getState().projects.map((project) => project.id)).toEqual(['p1']);
  });

  it('sin conexión no convierte y muestra el aviso de BG-012', async () => {
    const accepted = budgetRecord('b1', { acceptedAt: '2026-11-02T10:00:00.000Z' });
    await openApp('/budgets/b1', { records: [accepted] });
    answerAlerts('Convertir en proyecto');
    const button = await screen.findByTestId('budget-convert');
    await act(async () => setNetworkOnline(false));
    await fireEvent.press(button);

    expect(await screen.findByTestId('offline-mutation-toast')).toBeOnTheScreen();
    expect(repositories.project.convertBudgetToProject).not.toHaveBeenCalled();
  });
});

describe('editar nombre y cliente', () => {
  it('guarda nombre y cliente recortados con updateProjectMetadata y actualiza el detalle', async () => {
    mocked(repositories.project.updateProjectMetadata).mockImplementation(
      async (_uid: string, _id: string, title: string, clientName: string) => ({
        title,
        address: title,
        clientName,
        budgetRevision: 2,
      }),
    );
    await openApp('/projects/p1', { projects: [twoTasks()] });
    await fireEvent.press(await screen.findByTestId('project-edit'));

    const title = await screen.findByTestId('project-edit-title');
    expect(title.props.value).toBe('Calle Mayor 1');
    await fireEvent.changeText(title, '  Reforma Calle Mayor  ');
    await fireEvent.changeText(screen.getByTestId('project-edit-client'), ' Clínica Sur ');
    await fireEvent.press(screen.getByTestId('project-edit-save'));

    await waitFor(() =>
      expect(repositories.project.updateProjectMetadata).toHaveBeenCalledWith(
        'ana',
        'p1',
        'Reforma Calle Mayor',
        'Clínica Sur',
      ),
    );
    await waitFor(() => expect(screen.queryByTestId('project-edit-sheet')).toBeNull());
    expect(await screen.findByText('Reforma Calle Mayor')).toBeOnTheScreen();
    expect(useProjectStore.getState().activeProject).toMatchObject({
      title: 'Reforma Calle Mayor',
      address: 'Reforma Calle Mayor',
      clientName: 'Clínica Sur',
    });
  });

  it('valida como la web: nombre obligatorio y cliente de 120 caracteres como máximo', async () => {
    await openApp('/projects/p1', { projects: [twoTasks()] });
    await fireEvent.press(await screen.findByTestId('project-edit'));

    await fireEvent.changeText(await screen.findByTestId('project-edit-title'), '   ');
    await fireEvent.press(screen.getByTestId('project-edit-save'));
    expect(await screen.findByTestId('project-edit-error')).toHaveTextContent(
      'El nombre del proyecto debe tener entre 1 y 120 caracteres.',
    );

    await fireEvent.changeText(screen.getByTestId('project-edit-title'), 'Obra');
    await fireEvent.changeText(screen.getByTestId('project-edit-client'), 'x'.repeat(121));
    await fireEvent.press(screen.getByTestId('project-edit-save'));
    expect(await screen.findByTestId('project-edit-error')).toHaveTextContent(
      'El nombre del cliente no puede superar los 120 caracteres.',
    );
    expect(repositories.project.updateProjectMetadata).not.toHaveBeenCalled();
  });

  it('sin conexión no abre la hoja ni guarda, con el aviso de BG-012', async () => {
    await openApp('/projects/p1', { projects: [twoTasks()] });
    await fireEvent.press(await screen.findByTestId('project-edit'));
    await fireEvent.changeText(await screen.findByTestId('project-edit-title'), 'Obra nueva');

    await act(async () => setNetworkOnline(false));
    await fireEvent.press(screen.getByTestId('project-edit-save'));
    expect(await screen.findByTestId('offline-mutation-toast')).toBeOnTheScreen();
    expect(repositories.project.updateProjectMetadata).not.toHaveBeenCalled();
    expect(useProjectStore.getState().activeProject?.title).toBe('Calle Mayor 1');

    await act(async () => router.back());
    await waitFor(() => expect(screen.queryByTestId('project-edit-sheet')).toBeNull());
    await fireEvent.press(screen.getByTestId('project-edit'));
    expect(screen.queryByTestId('project-edit-sheet')).toBeNull();
  });
});

describe('equipo asignado', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const member = (id: string, name: string): WorkforceMember => ({
    id,
    name,
    status: 'active',
    createdAt: at,
    updatedAt: at,
  });
  const crew = (id: string, label: string, memberIds: string[]): WorkCrew => ({
    id,
    label,
    color: 'green',
    memberIds,
    status: 'active',
    createdAt: at,
    updatedAt: at,
  });
  const ana = member('m1', 'Ana Pérez');
  const luis = member('m2', 'Luis Gil');
  const eva = member('m3', 'Eva Ruiz');
  const asignada = buildProjectAssignment({ resourceType: 'member', resource: ana }, at);

  function withWorkforce(members: WorkforceMember[], crews: WorkCrew[]) {
    mocked(repositories.workforce.fetchMembers).mockResolvedValue(members);
    mocked(repositories.workforce.fetchCrews).mockResolvedValue(crews);
  }

  it('la ruta directa no asigna recursos a un proyecto histórico', async () => {
    withWorkforce([luis], []);
    mocked(repositories.project.fetchProject).mockImplementationOnce(
      legacyProjectRepository().fetchProject,
    );
    await openApp('/projects/old/assign', { projects: [projectDetail([], legacyProject)] });
    await act(async () => useWorkforceStore.getState().loadWorkforce('ana'));
    const button = screen.queryByTestId('assign-member-m2-button');
    if (button) await fireEvent.press(button);
    expect(repositories.project.addAssignment).not.toHaveBeenCalled();
    expect(await screen.findByTestId('project-sheet-unavailable')).toBeOnTheScreen();
    expect(screen.queryByTestId('assign-member-m2-button')).toBeNull();
  });

  it('la ruta directa canónica verifica el detalle antes de mostrar la asignación', async () => {
    withWorkforce([luis], []);
    let finish!: (value: ProjectDetail) => void;
    mocked(repositories.project.fetchProject).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await openApp('/projects/p1/assign', { projects: [twoTasks()] });
    await waitFor(() =>
      expect(repositories.project.fetchProject).toHaveBeenCalledWith('ana', 'p1'),
    );
    expect(screen.queryByTestId('assign-member-m2-button')).toBeNull();
    await act(async () => finish(twoTasks()));
    const assign = await screen.findByTestId('assign-member-m2-button');
    await act(async () => {
      useProjectStore.setState({ activeProject: projectDetail([], { id: 'other' }) });
      await fireEvent.press(assign);
    });
    expect(repositories.project.addAssignment).not.toHaveBeenCalled();
  });

  it('la ruta directa canónica permite asignar una vez verificados el detalle y el equipo', async () => {
    withWorkforce([luis], []);
    mocked(repositories.project.addAssignment).mockResolvedValue(
      buildProjectAssignment({ resourceType: 'member', resource: luis }, at),
    );
    await openApp('/projects/p1/assign', { projects: [twoTasks()] });
    await fireEvent.press(await screen.findByTestId('assign-member-m2-button'));
    expect(repositories.project.addAssignment).toHaveBeenCalledWith('ana', 'p1', 'member', 'm2');
  });

  it('marca el conflicto de cuadrilla, asigna una persona libre y la quita', async () => {
    withWorkforce([ana, luis, eva], [crew('c1', 'Pintores', ['m1', 'm2'])]);
    mocked(repositories.project.addAssignment).mockImplementation(
      async (_uid: string, _projectId: string, _type: 'member', id: string) =>
        buildProjectAssignment({ resourceType: 'member', resource: id === 'm2' ? luis : eva }, at),
    );
    const detail = projectDetail(twoTasks().workItems, { assignments: [asignada] });
    await openApp('/projects/p1', { projects: [detail] });

    expect(await screen.findByTestId('assignment-member_m1')).toBeOnTheScreen();
    await fireEvent.press(await screen.findByTestId('project-team-assign'));

    expect(await screen.findByTestId('assign-crew-c1-conflict')).toHaveTextContent(
      'Incluye a Ana Pérez, ya asignada individualmente',
    );
    expect(screen.getByTestId('assign-crew-c1-button')).toBeDisabled();
    expect(screen.getByTestId('assign-member-m1-button')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('assign-member-m2-button'));

    await waitFor(() =>
      expect(repositories.project.addAssignment).toHaveBeenCalledWith('ana', 'p1', 'member', 'm2'),
    );
    expect(await screen.findByTestId('assignment-member_m2')).toBeOnTheScreen();
    expect(screen.queryByTestId('assign-sheet')).toBeNull();

    await fireEvent.press(screen.getByTestId('assignment-remove-member_m1'));
    await waitFor(() =>
      expect(repositories.project.removeAssignment).toHaveBeenCalledWith('ana', 'p1', 'member_m1'),
    );
    await waitFor(() => expect(screen.queryByTestId('assignment-member_m1')).toBeNull());
  });

  it('muestra el conflicto que devuelve la transacción con assignmentState.revision', async () => {
    withWorkforce([ana, luis], [crew('c2', 'Albañiles', ['m2'])]);
    mocked(repositories.project.addAssignment).mockRejectedValue(
      new Error('La cuadrilla comparte integrantes con otra cuadrilla asignada al proyecto.'),
    );
    await openApp('/projects/p1', { projects: [twoTasks()] });
    await fireEvent.press(await screen.findByTestId('project-team-assign'));
    await fireEvent.press(await screen.findByTestId('assign-crew-c2-button'));

    expect(await screen.findByTestId('assign-error')).toHaveTextContent(
      'La cuadrilla comparte integrantes con otra cuadrilla asignada al proyecto.',
    );
    expect(screen.getByTestId('assign-sheet')).toBeOnTheScreen();
    expect(useProjectStore.getState().activeProject?.assignments).toEqual([]);
  });

  it('sin conexión no asigna ni quita, con el aviso de BG-012', async () => {
    withWorkforce([ana, luis], []);
    const detail = projectDetail(twoTasks().workItems, { assignments: [asignada] });
    await openApp('/projects/p1', { projects: [detail] });
    await screen.findByTestId('assignment-member_m1');
    await fireEvent.press(await screen.findByTestId('project-team-assign'));
    await screen.findByTestId('assign-member-m2-button');

    await act(async () => setNetworkOnline(false));
    await fireEvent.press(screen.getByTestId('assign-member-m2-button'));
    expect(await screen.findByTestId('offline-mutation-toast')).toBeOnTheScreen();
    expect(repositories.project.addAssignment).not.toHaveBeenCalled();

    await act(async () => router.back());
    await waitFor(() => expect(screen.queryByTestId('assign-sheet')).toBeNull());
    await fireEvent.press(screen.getByTestId('project-team-assign'));
    expect(screen.queryByTestId('assign-sheet')).toBeNull();
    await fireEvent.press(screen.getByTestId('assignment-remove-member_m1'));
    expect(repositories.project.removeAssignment).not.toHaveBeenCalled();
    expect(screen.getByTestId('assignment-member_m1')).toBeOnTheScreen();
  });
});
