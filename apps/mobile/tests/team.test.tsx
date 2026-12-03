import { Alert, StyleSheet, type AlertButton } from 'react-native';
import { userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import {
  clearMemoryResources,
  getMemoryResource,
  setMemoryResource,
} from '@bg/app-core/memoryResourceCache';
import { networkStore, reportNetworkUnavailable, setNetworkOnline } from '@bg/app-core/network';
import { toastStore } from '@bg/app-core/toast';
import { addDays, shiftWeeks, startOfWeek, toDateKey } from '@bg/domain';
import { getWeekDateKeys } from '@bg/domain/project/dailyAssignments';
import { calculateProjectProgress } from '@bg/domain/project/progress';
import type {
  Project,
  ProjectAssignment,
  ProjectDailyAssignmentOverride,
  ProjectTeamScheduleData,
} from '@bg/domain/project/types';
import type { TeamJob, WorkCrew, WorkforceMember } from '@bg/domain/workforce/types';
import { LegacyProjectReadError } from '@bg/firebase-api/project';
import { allowSavedMutation } from '../src/features/budgets/offline';
import { TEAM_COPY } from '../src/features/team/copy';
import { useTeamViewStore } from '../src/features/team/scheduleState';
import {
  lastScheduleKey,
  scheduleResourceKey,
  teamJobsResourceKey,
} from '../src/features/team/useTeamSchedule';
import {
  coordinator,
  repositories,
  useAuthStore,
  useProjectStore,
  useWorkforceStore,
} from '../src/state/stores';
import { touchTarget } from '../src/ui';
import { emitAuthUser, fakeUser, setMockUser } from './helpers';

const mocked = <T,>(fn: T) => fn as unknown as jest.Mock;

const NOW = '2026-11-23T09:00:00.000Z';

function makeMember(
  id: string,
  name: string,
  status: WorkforceMember['status'] = 'active',
): WorkforceMember {
  return { id, name, status, createdAt: NOW, updatedAt: NOW };
}

function makeCrew(
  id: string,
  label: string,
  memberIds: string[],
  patch: Partial<WorkCrew> = {},
): WorkCrew {
  return {
    id,
    label,
    color: 'blue',
    memberIds,
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...patch,
  };
}

function makeProject(id: string, title: string, patch: Partial<Project> = {}): Project {
  return {
    id,
    sourceBudgetId: `b-${id}`,
    sourceBudgetNumber: '1',
    title,
    clientName: 'Cliente Demo',
    address: title,
    budgetDate: '2026-11-01',
    acceptedAt: NOW,
    createdAt: NOW,
    subtotal: 1000,
    iva: 100,
    total: 1100,
    ivaRate: 0.1,
    workItemCount: 1,
    ...calculateProjectProgress([]),
    status: 'in_progress',
    supplementsSubtotal: 0,
    supplementsIva: 0,
    updatedTotal: 1100,
    ...patch,
  };
}

function memberAssign(member: WorkforceMember): ProjectAssignment {
  return {
    id: `member_${member.id}`,
    resourceType: 'member',
    resourceId: member.id,
    label: member.name,
    members: [{ id: member.id, name: member.name }],
    assignedAt: NOW,
  };
}

function crewAssign(crew: WorkCrew, members: WorkforceMember[]): ProjectAssignment {
  return {
    id: `crew_${crew.id}`,
    resourceType: 'crew',
    resourceId: crew.id,
    label: crew.label,
    color: crew.color,
    members: members.map(({ id, name }) => ({ id, name })),
    assignedAt: NOW,
  };
}

function makeJob(
  id: string,
  title: string,
  date: string,
  assignments: ProjectAssignment[],
  patch: Partial<TeamJob> = {},
): TeamJob {
  return {
    id,
    title,
    description: '',
    date,
    assignments,
    createdAt: NOW,
    updatedAt: NOW,
    ...patch,
  };
}

const monday = startOfWeek(new Date());
const weekKeys = getWeekDateKeys(monday);
const monKey = weekKeys[0]!;
const tueKey = weekKeys[1]!;
const wedKey = weekKeys[2]!;

function mockCanonicalProject(project: Project) {
  mocked(repositories.project.fetchProject).mockImplementation(async (_uid, id) =>
    id === project.id
      ? { ...project, workItems: [], supplements: [], supplementVoids: [], assignments: [] }
      : null,
  );
}

beforeEach(() => {
  coordinator.resetSession(null);
  useAuthStore.setState({ user: null, loading: true, error: null, emailVerified: false });
  jest.clearAllMocks();
  jest.restoreAllMocks();
  clearMemoryResources();
  setNetworkOnline(true);
  toastStore.setState({ toast: null, offlineNoticeShown: false });
  useTeamViewStore.getState().reset(monday);

  mocked(repositories.project.fetchProjects).mockResolvedValue([]);
  mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
    assignmentsByProjectId: {},
    overridesByProjectDate: {},
  });
  mocked(repositories.workforce.fetchMembers).mockResolvedValue([]);
  mocked(repositories.workforce.fetchCrews).mockResolvedValue([]);
  mocked(repositories.workforce.fetchTeamJobs).mockResolvedValue([]);
});

describe('Tab Equipo — planificación semanal', () => {
  it('carga la semana, muestra proyectos, trabajos puntuales, conflictos diarios y permite cambiar día y semana', async () => {
    const ana = makeMember('m1', 'Ana López');
    const luis = makeMember('m2', 'Luis Pérez');
    const crewA = makeCrew('c1', 'Alba', ['m1', 'm2'], { color: 'green' });
    const p1 = makeProject('p1', 'Reforma Calle Mayor', { estimatedEndDate: tueKey });
    const pDone = makeProject('p2', 'Obra Terminada', { status: 'completed' });
    const doneOverride: ProjectDailyAssignmentOverride = {
      date: monKey,
      projectId: 'p2',
      assignments: [memberAssign(luis)],
      updatedAt: NOW,
    };
    const job1 = makeJob('j1', 'Remate cocina', monKey, [memberAssign(ana)], {
      projectId: 'p1',
      projectTitle: 'Reforma Calle Mayor',
      description: 'Ajustar puerta del horno',
    });

    mocked(repositories.project.fetchProjects).mockResolvedValue([p1, pDone]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana, luis]);
    mocked(repositories.workforce.fetchCrews).mockResolvedValue([crewA]);
    mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
      assignmentsByProjectId: { p1: [crewAssign(crewA, [ana, luis])] },
      overridesByProjectDate: { [`p2:${monKey}`]: doneOverride },
    });
    mocked(repositories.workforce.fetchTeamJobs).mockResolvedValue([job1]);

    setMockUser({ uid: 'team-u1' });
    await renderRouter('./app', { initialUrl: '/team' });

    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));

    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();
    expect(screen.getByTestId('day-project-p2')).toBeOnTheScreen();
    expect(screen.getByTestId('day-project-override-p2')).toBeOnTheScreen();
    expect(screen.getByTestId('day-job-j1')).toBeOnTheScreen();
    expect(screen.getByText('Ajustar puerta del horno')).toBeOnTheScreen();

    expect(screen.getByTestId('team-conflicts-notice')).toBeOnTheScreen();
    expect(
      screen.getByText(/Ana López figura en Reforma Calle Mayor y Remate cocina/),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId(`team-day-${wedKey}`));
    expect(await screen.findByTestId('team-day-empty')).toBeOnTheScreen();
    expect(screen.getByText(TEAM_COPY.emptyDay)).toBeOnTheScreen();

    const nextWeekMonday = toDateKey(addDays(monday, 7));
    await fireEvent.press(screen.getByTestId('team-next-week'));
    await waitFor(() => {
      expect(screen.getByTestId(`team-day-${nextWeekMonday}`)).toBeOnTheScreen();
    });
    expect(repositories.workforce.fetchTeamJobs).toHaveBeenCalledWith(
      'team-u1',
      nextWeekMonday,
      expect.any(String),
    );
  });

  it('filtra por persona/cuadrilla y limpia el filtro', async () => {
    const ana = makeMember('m1', 'Ana López');
    const luis = makeMember('m2', 'Luis Pérez');
    const p1 = makeProject('p1', 'Obra Norte');
    const p2 = makeProject('p2', 'Obra Sur');

    mocked(repositories.project.fetchProjects).mockResolvedValue([p1, p2]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana, luis]);
    mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
      assignmentsByProjectId: {
        p1: [memberAssign(ana)],
        p2: [memberAssign(luis)],
      },
      overridesByProjectDate: {},
    });

    setMockUser({ uid: 'team-filter' });
    await renderRouter('./app', { initialUrl: '/team' });

    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();
    expect(screen.getByTestId('day-project-p2')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('team-filter-toggle'));
    expect(screen.getByTestId('team-filter-panel')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('team-filter-member-m1'));
    expect(screen.getByTestId('day-project-p1')).toBeOnTheScreen();
    expect(screen.queryByTestId('day-project-p2')).toBeNull();
    expect(screen.getByText('Filtrar (1)')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('team-filter-clear'));
    expect(screen.getByTestId('day-project-p1')).toBeOnTheScreen();
    expect(screen.getByTestId('day-project-p2')).toBeOnTheScreen();
  });

  it.each(['jobs', 'schedule'] as const)(
    'mantiene los datos disponibles y permite recuperar la fuente online que falló: %s',
    async (source) => {
      const ana = makeMember('m1', 'Ana López');
      const project = makeProject('p1', 'Obra con override', { status: 'completed' });
      const scheduleData: ProjectTeamScheduleData = {
        assignmentsByProjectId: {},
        overridesByProjectDate: {
          [`p1:${monKey}`]: {
            date: monKey,
            projectId: 'p1',
            assignments: [memberAssign(ana)],
            updatedAt: NOW,
          },
        },
      };
      const jobs = [makeJob('j1', 'Remate cocina', monKey, [memberAssign(ana)])];
      const error = new Error('Backend read failed');
      const fetchSchedule = mocked(repositories.project.fetchTeamSchedule);
      const fetchJobs = mocked(repositories.workforce.fetchTeamJobs);
      mocked(repositories.project.fetchProjects).mockResolvedValue([project]);
      fetchSchedule.mockImplementation(async (_uid, _ids, keys: string[]) => {
        if (source === 'schedule' && keys[0] === monKey) throw error;
        return scheduleData;
      });
      if (source === 'jobs') fetchJobs.mockRejectedValue(error);
      else fetchJobs.mockResolvedValue(jobs);

      setMockUser({ uid: 'team-partial-online' });
      await renderRouter('./app', { initialUrl: '/team' });
      await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));

      const notice = await screen.findByTestId('team-partial-online-notice');
      expect(notice).toHaveTextContent(
        source === 'jobs'
          ? /no se han podido cargar los trabajos puntuales/i
          : /no se ha podido cargar la planificación de proyectos/i,
      );
      expect(screen.queryByTestId('team-error')).toBeNull();
      const validCard = source === 'jobs' ? 'day-project-p1' : 'day-job-j1';
      expect(screen.getByTestId(validCard)).toBeOnTheScreen();

      const recovery = deferred<ProjectTeamScheduleData>();
      const jobsRecovery = deferred<TeamJob[]>();
      fetchSchedule.mockReturnValue(
        source === 'schedule' ? recovery.promise : Promise.resolve(scheduleData),
      );
      fetchJobs.mockReturnValue(source === 'jobs' ? jobsRecovery.promise : Promise.resolve(jobs));
      await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
      expect(screen.getByTestId(validCard)).toBeOnTheScreen();
      expect(screen.queryByTestId('team-loading')).toBeNull();
      expect(screen.queryByTestId('team-day-empty')).toBeNull();

      await act(async () => {
        recovery.resolve(scheduleData);
        jobsRecovery.resolve(jobs);
      });
      expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();
      expect(await screen.findByTestId('day-job-j1')).toBeOnTheScreen();
      expect(screen.queryByTestId('team-partial-online-notice')).toBeNull();
    },
  );

  it('solo muestra el día vacío cuando se confirman las dos fuentes', async () => {
    const fetchJobs = mocked(repositories.workforce.fetchTeamJobs);
    fetchJobs.mockRejectedValue(new Error('Backend read failed'));
    setMockUser({ uid: 'team-unknown-jobs' });
    await renderRouter('./app', { initialUrl: '/team' });

    expect(await screen.findByTestId('team-partial-online-notice')).toBeOnTheScreen();
    expect(screen.queryByTestId('team-day-empty')).toBeNull();

    fetchJobs.mockResolvedValue([]);
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByTestId('team-day-empty')).toHaveTextContent(TEAM_COPY.emptyDay);
  });

  it('avisa de un fallo al refrescar online sin borrar los trabajos ya cargados', async () => {
    const fetchJobs = mocked(repositories.workforce.fetchTeamJobs);
    const job = makeJob('j1', 'Remate cocina', monKey, [memberAssign(makeMember('m1', 'Ana'))]);
    fetchJobs.mockResolvedValue([job]);
    setMockUser({ uid: 'team-refresh-error' });
    await renderRouter('./app', { initialUrl: '/team' });
    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));
    expect(await screen.findByTestId('day-job-j1')).toBeOnTheScreen();

    fetchJobs.mockRejectedValue(new Error('Backend read failed'));
    await userEvent.setup().pullToRefresh(screen.getByTestId('team-screen'));

    expect(await screen.findByTestId('team-partial-online-notice')).toBeOnTheScreen();
    expect(screen.getByTestId('day-job-j1')).toBeOnTheScreen();
  });

  it('una caída parcial persistente no relanza lecturas hasta reintentar o reconectar la red física', async () => {
    const uid = 'team-persistent-partial-failure';
    const confirmedSchedule = { assignmentsByProjectId: {}, overridesByProjectDate: {} };
    const scheduleReads: ReturnType<typeof deferred<ProjectTeamScheduleData>>[] = [];
    const jobReads: ReturnType<typeof deferred<TeamJob[]>>[] = [];
    const unavailable = Object.assign(new Error('Firebase unavailable'), { code: 'unavailable' });
    const job = makeJob('j1', 'Remate disponible', monKey, [memberAssign(makeMember('m1', 'Ana'))]);
    mocked(repositories.project.fetchTeamSchedule).mockImplementation(() => {
      const read = deferred<ProjectTeamScheduleData>();
      scheduleReads.push(read);
      return read.promise;
    });
    mocked(repositories.workforce.fetchTeamJobs).mockImplementation(() => {
      const read = deferred<TeamJob[]>();
      jobReads.push(read);
      return read.promise;
    });
    setMockUser({ uid });
    await renderRouter('./app', { initialUrl: '/team' });
    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));
    await waitFor(() => {
      expect(scheduleReads).toHaveLength(1);
      expect(jobReads).toHaveLength(1);
    });

    // Alternate server health while the device remains physically connected.
    await act(async () => scheduleReads[0]!.reject(unavailable));
    await act(async () => jobReads[0]!.resolve([job]));
    expect(scheduleReads).toHaveLength(1);
    expect(jobReads).toHaveLength(1);
    expect(await screen.findByText(TEAM_COPY.scheduleLoadFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('day-job-j1')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(scheduleReads).toHaveLength(2);
    expect(jobReads).toHaveLength(2);
    await act(async () => jobReads[1]!.resolve([job]));
    await act(async () => scheduleReads[1]!.reject(unavailable));
    expect(await screen.findByText(TEAM_COPY.scheduleLoadFailed)).toBeOnTheScreen();
    expect(scheduleReads).toHaveLength(2);
    expect(jobReads).toHaveLength(2);

    await act(async () => setNetworkOnline(false));
    expect(screen.getByTestId('team-partial-offline-notice')).toBeOnTheScreen();
    await act(async () => setNetworkOnline(true));
    expect(scheduleReads).toHaveLength(3);
    expect(jobReads).toHaveLength(3);
    await act(async () => {
      scheduleReads[2]!.resolve(confirmedSchedule);
      jobReads[2]!.resolve([job]);
    });
    expect(screen.queryByText(TEAM_COPY.scheduleLoadFailed)).toBeNull();
    expect(screen.getByTestId('day-job-j1')).toBeOnTheScreen();

    await userEvent.setup().pullToRefresh(screen.getByTestId('team-screen'));
    expect(scheduleReads).toHaveLength(4);
    expect(jobReads).toHaveLength(4);
    await act(async () => jobReads[3]!.resolve([job]));
    await act(async () => scheduleReads[3]!.reject(unavailable));
    expect(await screen.findByText(TEAM_COPY.scheduleLoadFailed)).toBeOnTheScreen();
    expect(screen.getByTestId('day-job-j1')).toBeOnTheScreen();
    expect(getMemoryResource(scheduleResourceKey(uid, '', weekKeys))).toEqual(confirmedSchedule);
    expect(scheduleReads).toHaveLength(4);
    expect(jobReads).toHaveLength(4);
  });

  it.each([true, false])(
    'al volver a Equipo comprueba el servicio solo si hay enlace físico (%s)',
    async (connected) => {
      setMockUser({ uid: 'team-focus-recovery' });
      await renderRouter('./app', { initialUrl: '/team' });
      expect(await screen.findByTestId('team-day-empty')).toBeOnTheScreen();
      await fireEvent.press(screen.getByTestId('team-manage-button'));
      expect(await screen.findByTestId('team-manage-screen')).toBeOnTheScreen();

      const fetchSchedule = mocked(repositories.project.fetchTeamSchedule);
      const fetchJobs = mocked(repositories.workforce.fetchTeamJobs);
      const fetchMembers = mocked(repositories.workforce.fetchMembers);
      const fetchProjects = mocked(repositories.project.fetchProjects);
      const reads = [fetchSchedule, fetchJobs, fetchMembers, fetchProjects];
      const before = reads.map((read) => read.mock.calls.length);
      const schedule = deferred<ProjectTeamScheduleData>();
      const jobs = deferred<TeamJob[]>();
      const members = deferred<WorkforceMember[]>();
      fetchSchedule.mockReturnValue(schedule.promise);
      fetchJobs.mockReturnValue(jobs.promise);
      fetchMembers.mockReturnValue(members.promise);

      await act(async () => {
        if (connected) reportNetworkUnavailable({ code: 'unavailable' });
        else setNetworkOnline(false);
      });
      expect(networkStore.getState()).toMatchObject({ online: false, browserOnline: connected });
      expect(reads.map((read) => read.mock.calls.length)).toEqual(before);

      await act(async () => router.back());
      expect(await screen.findByTestId('team-screen')).toBeOnTheScreen();
      if (!connected) {
        expect(reads.map((read) => read.mock.calls.length)).toEqual(before);
        expect(networkStore.getState().online).toBe(false);
        return;
      }

      expect(reads.map((read) => read.mock.calls.length)).toEqual(before.map((count) => count + 1));
      expect(networkStore.getState().online).toBe(false);
      await act(async () => {
        expect(allowSavedMutation()).toBe(false);
      });

      await act(async () => {
        schedule.resolve({ assignmentsByProjectId: {}, overridesByProjectDate: {} });
        jobs.resolve([]);
        members.resolve([]);
      });
      expect(networkStore.getState().online).toBe(true);
      expect(screen.queryByTestId('team-offline-notice')).toBeNull();
      expect(reads.map((read) => read.mock.calls.length)).toEqual(before.map((count) => count + 1));
    },
  );

  it('un refresco tardío de otra semana actualiza su caché sin borrar el aviso de la semana visible', async () => {
    const uid = 'team-late-refresh';
    const nextWeekKeys = getWeekDateKeys(shiftWeeks(monday, 1));
    const refreshJobs = deferred<TeamJob[]>();
    const nextJobs = deferred<TeamJob[]>();
    const lateJob = makeJob('j1', 'Remate anterior', monKey, [
      memberAssign(makeMember('m1', 'Ana')),
    ]);
    const fetchJobs = mocked(repositories.workforce.fetchTeamJobs);
    setMockUser({ uid });
    await renderRouter('./app', { initialUrl: '/team' });
    expect(await screen.findByTestId('team-day-empty')).toBeOnTheScreen();

    fetchJobs.mockImplementation((_uid, start) =>
      start === monKey ? refreshJobs.promise : nextJobs.promise,
    );
    await userEvent.setup().pullToRefresh(screen.getByTestId('team-screen'));
    await fireEvent.press(screen.getByTestId('team-next-week'));
    expect(await screen.findByTestId(`team-day-${nextWeekKeys[0]}`)).toBeOnTheScreen();
    await act(async () => nextJobs.reject(new Error('Backend read failed')));
    expect(await screen.findByText(TEAM_COPY.jobsLoadFailed)).toBeOnTheScreen();

    await act(async () => refreshJobs.resolve([lateJob]));
    expect(getMemoryResource(teamJobsResourceKey(uid, monKey, weekKeys[6]!))).toEqual([lateJob]);
    expect(screen.getByText(TEAM_COPY.jobsLoadFailed)).toBeOnTheScreen();
    expect(screen.queryByTestId('day-job-j1')).toBeNull();
  });

  it('al reconectar sin proyectos en caché carga los trabajos y permite reintentar la lista de proyectos', async () => {
    const ana = makeMember('m1', 'Ana');
    const job = makeJob('j1', 'Remate pendiente', monKey, [memberAssign(ana)]);
    const firstProjects = deferred<Project[]>();
    const fetchProjects = mocked(repositories.project.fetchProjects);
    fetchProjects.mockReturnValue(firstProjects.promise);
    mocked(repositories.workforce.fetchTeamJobs).mockResolvedValue([job]);
    setNetworkOnline(false);
    setMockUser({ uid: 'team-reconnect-projects' });
    await renderRouter('./app', { initialUrl: '/team' });
    expect(await screen.findByTestId('team-error')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId(`team-day-${monKey}`));

    await act(async () => setNetworkOnline(true));
    expect(await screen.findByTestId('day-job-j1')).toBeOnTheScreen();
    await act(async () => firstProjects.reject(new Error('Backend read failed')));
    expect(await screen.findByText(/no se han podido cargar los proyectos/i)).toBeOnTheScreen();
    expect(screen.queryByTestId('team-loading')).toBeNull();
    expect(screen.getByTestId('day-job-j1')).toBeOnTheScreen();

    fetchProjects.mockResolvedValue([makeProject('p1', 'Obra recuperada')]);
    mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
      assignmentsByProjectId: { p1: [memberAssign(ana)] },
      overridesByProjectDate: {},
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();
    await waitFor(() =>
      expect(screen.queryByText(/no se han podido cargar los proyectos/i)).toBeNull(),
    );
    expect(screen.getByTestId('day-job-j1')).toBeOnTheScreen();
  });

  it('solo indica «Sin equipo asignado» en un proyecto activo cuando la planificación lo confirma', async () => {
    const request = deferred<ProjectTeamScheduleData>();
    const emptySchedule = { assignmentsByProjectId: {}, overridesByProjectDate: {} };
    mocked(repositories.project.fetchProjects).mockResolvedValue([
      makeProject('p1', 'Obra activa'),
    ]);
    const fetchSchedule = mocked(repositories.project.fetchTeamSchedule);
    fetchSchedule.mockImplementation((_uid, _ids, keys: string[]) =>
      keys[0] === monKey ? request.promise : Promise.resolve(emptySchedule),
    );
    setMockUser({ uid: 'team-unknown-assignments' });
    await renderRouter('./app', { initialUrl: '/team' });
    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();
    expect(screen.queryByText('Sin equipo asignado')).toBeNull();
    expect(screen.getByText('Cargando asignaciones…')).toBeOnTheScreen();

    await act(async () => request.reject(new Error('Backend read failed')));
    expect(await screen.findByText('Asignaciones no disponibles')).toBeOnTheScreen();
    expect(screen.queryByText('Sin equipo asignado')).toBeNull();

    fetchSchedule.mockResolvedValue(emptySchedule);
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Sin equipo asignado')).toBeOnTheScreen();
  });

  it('identifica la edición del equipo como una acción del día seleccionado, también para el lector de pantalla', async () => {
    const today = toDateKey(new Date());
    const otherDay = weekKeys[5] === today ? weekKeys[6] : weekKeys[5];
    mocked(repositories.project.fetchProjects).mockResolvedValue([
      makeProject('p1', 'Obra activa'),
    ]);
    setMockUser({ uid: 'team-edit-selected-day' });
    await renderRouter('./app', { initialUrl: '/team' });
    const day = await screen.findByTestId(`team-day-${otherDay}`);
    await fireEvent.press(day);
    expect(screen.getByTestId(`team-day-${otherDay}`)).toBeSelected();

    expect(await screen.findByText('Cambiar equipo del día')).toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: 'Cambiar equipo del día: Obra activa' }),
    ).toBeOnTheScreen();
  });

  it('muestra aviso offline con datos cacheados y estado sin datos en una semana no cargada', async () => {
    const p1 = makeProject('p1', 'Obra Centro');
    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);

    setMockUser({ uid: 'team-offline' });
    await renderRouter('./app', { initialUrl: '/team' });
    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();

    // Go offline on the cached week -> shows offline notice while keeping cached data
    await act(async () => setNetworkOnline(false));
    expect(await screen.findByTestId('team-offline-notice')).toBeOnTheScreen();

    // Jump to a week far away that was not prefetched -> shows offline unavailable copy + retry
    await act(async () => {
      useTeamViewStore.getState().setWeek(shiftWeeks(monday, 4));
    });
    expect(await screen.findByTestId('team-error')).toBeOnTheScreen();
    expect(screen.getByText(TEAM_COPY.weekScheduleUnavailable)).toBeOnTheScreen();
    expect(screen.getByTestId('team-retry-button')).toBeOnTheScreen();
  });

  it.each([false, true])(
    'offline, «Esta semana» solo vuelve a hoy si su semana está en caché (%s)',
    async (cached) => {
      const uid = 'team-offline-today';
      const today = toDateKey(new Date());
      const differentDayIndex = weekKeys.findIndex((key) => key !== today);
      const nextWeek = shiftWeeks(monday, 1);
      const nextWeekKeys = getWeekDateKeys(nextWeek);
      const nextSelected = nextWeekKeys[differentDayIndex];
      setMockUser({ uid });
      await renderRouter('./app', { initialUrl: '/team' });
      expect(await screen.findByTestId('team-day-empty')).toBeOnTheScreen();

      await act(async () => {
        setNetworkOnline(false);
        if (!cached) clearMemoryResources();
        await setMemoryResource(scheduleResourceKey(uid, '', nextWeekKeys), {
          assignmentsByProjectId: {},
          overridesByProjectDate: {},
        });
        useTeamViewStore.getState().setWeek(nextWeek, differentDayIndex);
      });

      const thisWeek = await screen.findByRole('button', { name: 'Ir a esta semana' });
      if (cached) expect(thisWeek).toBeEnabled();
      else expect(thisWeek).toBeDisabled();
      await fireEvent.press(thisWeek);

      const expectedDay = cached ? today : nextSelected;
      expect(await screen.findByTestId(`team-day-${expectedDay}`)).toBeSelected();
      const todayButton = screen.queryByRole('button', { name: 'Ir a esta semana' });
      if (cached) expect(todayButton).toBeNull();
      else expect(todayButton).toBeDisabled();
    },
  );

  it('offline, «Hoy» sigue seleccionando el día de hoy dentro de su propia semana', async () => {
    const today = toDateKey(new Date());
    const otherDay = weekKeys.find((key) => key !== today);
    setMockUser({ uid: 'team-offline-current-week' });
    await renderRouter('./app', { initialUrl: '/team' });
    expect(await screen.findByTestId('team-day-empty')).toBeOnTheScreen();
    await act(async () => setNetworkOnline(false));

    await fireEvent.press(screen.getByTestId(`team-day-${otherDay}`));
    const todayButton = screen.getByRole('button', { name: 'Ir a hoy' });
    expect(todayButton).toBeEnabled();
    await fireEvent.press(todayButton);

    expect(screen.getByTestId(`team-day-${today}`)).toBeSelected();
  });
});

describe('Override diario de proyecto (/team/daily)', () => {
  it('no permite guardar ni restablecer la planificación de un proyecto histórico', async () => {
    const project = makeProject('old', 'Obra anterior');
    mocked(repositories.project.fetchProjects).mockResolvedValue([project]);
    mocked(repositories.project.fetchProject).mockRejectedValueOnce(
      new LegacyProjectReadError(project),
    );
    mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
      assignmentsByProjectId: { old: [] },
      overridesByProjectDate: {
        [`old:${monKey}`]: { projectId: 'old', date: monKey, assignments: [], updatedAt: NOW },
      },
    });
    setMockUser({ uid: 'team-daily-legacy' });
    await renderRouter('./app', { initialUrl: `/team/daily?projectId=old&date=${monKey}` });
    expect(await screen.findByTestId('daily-override-project-unavailable')).toBeOnTheScreen();
    expect(screen.queryByTestId('daily-override-save')).toBeNull();
    expect(screen.queryByTestId('daily-override-reset')).toBeNull();
    expect(repositories.project.saveDailyAssignments).not.toHaveBeenCalled();
    expect(repositories.project.removeDailyAssignmentOverride).not.toHaveBeenCalled();
  });

  it('guarda un override diario, restablece predeterminados y bloquea offline', async () => {
    const ana = makeMember('m1', 'Ana López');
    const luis = makeMember('m2', 'Luis Pérez');
    const p1 = makeProject('p1', 'Reforma Baño');
    mockCanonicalProject(p1);

    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana, luis]);
    let serverOverride: ProjectDailyAssignmentOverride | undefined;
    mocked(repositories.project.fetchTeamSchedule).mockImplementation(async () => ({
      assignmentsByProjectId: { p1: [memberAssign(ana)] },
      overridesByProjectDate: serverOverride ? { [`p1:${monKey}`]: serverOverride } : {},
    }));
    mocked(repositories.project.saveDailyAssignments).mockImplementation(
      async (_uid: string, projectId: string, date: string, assignments: ProjectAssignment[]) => {
        serverOverride = { projectId, date, assignments, updatedAt: NOW };
        return serverOverride;
      },
    );
    mocked(repositories.project.removeDailyAssignmentOverride).mockImplementation(async () => {
      serverOverride = undefined;
    });

    setMockUser({ uid: 'team-daily' });
    await renderRouter('./app', { initialUrl: '/team' });

    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));
    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('day-project-edit-p1'));

    expect(await screen.findByTestId('daily-override-sheet')).toBeOnTheScreen();
    expect(screen.getByTestId('daily-assigned-member_m1')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('daily-member-toggle-m2'));
    expect(screen.getByTestId('daily-assigned-member_m2')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('daily-override-save'));
    await waitFor(() => {
      expect(repositories.project.saveDailyAssignments).toHaveBeenCalledWith(
        'team-daily',
        'p1',
        monKey,
        expect.arrayContaining([
          expect.objectContaining({ id: 'member_m1' }),
          expect.objectContaining({ id: 'member_m2' }),
        ]),
      );
    });

    expect(await screen.findByTestId('day-project-override-p1')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('day-project-edit-p1'));
    expect(await screen.findByTestId('daily-override-reset')).toBeOnTheScreen();

    await act(async () => setNetworkOnline(false));
    await fireEvent.press(screen.getByTestId('daily-override-reset'));
    expect(repositories.project.removeDailyAssignmentOverride).not.toHaveBeenCalled();
    expect(toastStore.getState().toast).not.toBeNull();

    await act(async () => setNetworkOnline(true));
    await fireEvent.press(screen.getByTestId('daily-override-reset'));
    await waitFor(() => {
      expect(repositories.project.removeDailyAssignmentOverride).toHaveBeenCalledWith(
        'team-daily',
        'p1',
        monKey,
      );
    });
    await waitFor(() => {
      expect(screen.queryByTestId('day-project-override-p1')).toBeNull();
    });
  });
});

describe('Nuevo trabajo puntual (/team/jobs/new)', () => {
  it('valida campos, respeta anti-solape, crea trabajo y bloquea offline', async () => {
    const ana = makeMember('m1', 'Ana López');
    const luis = makeMember('m2', 'Luis Pérez');
    const crew1 = makeCrew('c1', 'Alba', ['m1']);
    const crew2 = makeCrew('c2', 'Mixta', ['m1', 'm2'], { color: 'amber' });
    const p1 = makeProject('p1', 'Local Comercial');

    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana, luis]);
    mocked(repositories.workforce.fetchCrews).mockResolvedValue([crew1, crew2]);

    setMockUser({ uid: 'team-job' });
    await renderRouter('./app', { initialUrl: '/team' });

    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));
    expect(await screen.findByTestId('team-new-job-button')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('team-new-job-button'));
    expect(await screen.findByTestId('new-team-job-screen')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('new-job-save'));
    expect(await screen.findByTestId('new-job-error')).toBeOnTheScreen();
    expect(repositories.workforce.createTeamJob).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('new-job-project-selector'));
    await fireEvent.press(screen.getByTestId('new-job-project-option-p1'));
    await fireEvent.changeText(screen.getByTestId('new-job-title'), 'Repaso pintura');
    await fireEvent.changeText(screen.getByTestId('new-job-description'), 'Entrada principal');

    await fireEvent.press(screen.getByRole('checkbox', { name: 'Asignar cuadrilla Alba' }));
    expect(screen.getByText('En cuadrilla')).toBeOnTheScreen();
    expect(screen.getByText('Recurso repetido')).toBeOnTheScreen();

    await act(async () => setNetworkOnline(false));
    await fireEvent.press(screen.getByTestId('new-job-save'));
    expect(repositories.workforce.createTeamJob).not.toHaveBeenCalled();
    expect(toastStore.getState().toast).not.toBeNull();

    await act(async () => setNetworkOnline(true));
    await fireEvent.press(screen.getByTestId('new-job-save'));
    await waitFor(() => {
      expect(repositories.workforce.createTeamJob).toHaveBeenCalledWith(
        'team-job',
        expect.objectContaining({
          title: 'Repaso pintura',
          description: 'Entrada principal',
          date: monKey,
          projectId: 'p1',
          projectTitle: 'Local Comercial',
          assignments: [expect.objectContaining({ id: 'crew_c1' })],
        }),
      );
    });
  });
});

describe('Gestionar equipo (/team/manage, /team/member, /team/crew)', () => {
  it('muestra estados vacíos, crea/edita/desactiva/reactiva personas y cuadrillas y bloquea offline', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      const destructive = (buttons as AlertButton[] | undefined)?.find(
        (button) => button.style === 'destructive',
      );
      destructive?.onPress?.();
    });

    setMockUser({ uid: 'team-manage' });
    await renderRouter('./app', { initialUrl: '/team' });

    expect(await screen.findByTestId('team-manage-button')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('team-manage-button'));
    expect(await screen.findByTestId('manage-members-empty')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('manage-tab-crews'));
    expect(screen.getByTestId('manage-crews-empty')).toBeOnTheScreen();
    expect(screen.getByTestId('manage-crews-need-member')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('manage-tab-members'));
    await fireEvent.press(screen.getByTestId('manage-add-first-member'));
    expect(await screen.findByTestId('member-editor-sheet')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('member-save-button'));
    expect(await screen.findByTestId('member-editor-error')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByTestId('member-name-input'), 'Carlos Ruiz');
    await act(async () => setNetworkOnline(false));
    await fireEvent.press(screen.getByTestId('member-save-button'));
    expect(repositories.workforce.saveMember).not.toHaveBeenCalled();

    await act(async () => setNetworkOnline(true));
    await fireEvent.press(screen.getByTestId('member-save-button'));
    await waitFor(() => {
      expect(repositories.workforce.saveMember).toHaveBeenCalledWith(
        'team-manage',
        expect.objectContaining({ name: 'Carlos Ruiz', status: 'active' }),
      );
    });

    const savedMember = useWorkforceStore.getState().members[0]!;
    expect(await screen.findByTestId(`manage-member-${savedMember.id}`)).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('manage-tab-crews'));
    await fireEvent.press(screen.getByTestId('manage-create-first-crew'));
    expect(await screen.findByTestId('crew-editor-sheet')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByTestId('crew-label-input'), 'Cuadrilla Norte');
    await fireEvent.press(screen.getByTestId('crew-color-rose'));
    await fireEvent.press(screen.getByTestId('crew-save-button'));
    expect(await screen.findByTestId('crew-editor-error')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('checkbox', { name: 'Incluir a Carlos Ruiz' }));
    await fireEvent.press(screen.getByTestId('crew-save-button'));
    await waitFor(() => {
      expect(repositories.workforce.saveCrew).toHaveBeenCalledWith(
        'team-manage',
        expect.objectContaining({
          label: 'Cuadrilla Norte',
          color: 'rose',
          memberIds: [savedMember.id],
        }),
      );
    });

    const savedCrew = useWorkforceStore.getState().crews[0]!;
    expect(await screen.findByTestId(`manage-crew-${savedCrew.id}`)).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId(`manage-crew-status-${savedCrew.id}`));
    await waitFor(() => {
      expect(repositories.workforce.setCrewStatus).toHaveBeenCalledWith(
        'team-manage',
        savedCrew.id,
        'inactive',
      );
    });

    await fireEvent.press(screen.getByTestId(`manage-crew-status-${savedCrew.id}`));
    await waitFor(() => {
      expect(repositories.workforce.setCrewStatus).toHaveBeenCalledWith(
        'team-manage',
        savedCrew.id,
        'active',
      );
    });

    await fireEvent.press(screen.getByTestId('manage-tab-members'));
    await fireEvent.press(screen.getByTestId(`manage-member-status-${savedMember.id}`));
    await waitFor(() => {
      expect(repositories.workforce.setMemberStatus).toHaveBeenCalledWith(
        'team-manage',
        savedMember.id,
        'inactive',
      );
    });

    await fireEvent.press(screen.getByTestId('manage-tab-crews'));
    expect(await screen.findByTestId(`manage-crew-no-active-${savedCrew.id}`)).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('manage-tab-members'));
    await fireEvent.press(screen.getByTestId(`manage-member-status-${savedMember.id}`));
    await waitFor(() => {
      expect(repositories.workforce.setMemberStatus).toHaveBeenCalledWith(
        'team-manage',
        savedMember.id,
        'active',
      );
    });
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Fase 2A — correcciones de revisión (hallazgos 1–10)', () => {
  it('1. D3: resetea useTeamViewStore al cambiar de cuenta A → B sin reset manual', async () => {
    const ana = makeMember('m1', 'Ana López');
    const p1 = makeProject('p1', 'Obra A');
    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana]);
    mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
      assignmentsByProjectId: { p1: [memberAssign(ana)] },
      overridesByProjectDate: {},
    });

    setMockUser({ uid: 'team-account-a' });
    await renderRouter('./app', { initialUrl: '/team' });

    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();

    // Account A applies a filter and moves to next week
    await fireEvent.press(screen.getByTestId('team-filter-toggle'));
    await fireEvent.press(screen.getByTestId('team-filter-member-m1'));
    await fireEvent.press(screen.getByTestId('team-next-week'));

    const nextWeekMonday = toDateKey(addDays(monday, 7));
    expect(await screen.findByTestId(`team-day-${nextWeekMonday}`)).toBeOnTheScreen();
    expect(useTeamViewStore.getState().selectedResources).toHaveLength(1);

    // Switch to account B WITHOUT manually calling useTeamViewStore.getState().reset()
    await act(async () => {
      emitAuthUser(fakeUser('team-account-b'));
    });

    await waitFor(() => {
      expect(screen.getByTestId(`team-day-${monKey}`)).toBeOnTheScreen();
    });
    expect(useTeamViewStore.getState().selectedResources).toEqual([]);
    expect(useTeamViewStore.getState().ownerUid).toBe('team-account-b');
  });

  it('2. D3: ignora escrituras tardías de caché tras cerrar o cambiar de sesión', async () => {
    const p1 = makeProject('p1', 'Obra Tardía');
    const pendingSchedule = deferred<ProjectTeamScheduleData>();

    mocked(repositories.project.fetchProjects).mockImplementation(async (uid: string) =>
      uid === 'team-late-a' ? [p1] : [],
    );
    mocked(repositories.project.fetchTeamSchedule).mockImplementation((uid: string) =>
      uid === 'team-late-a'
        ? pendingSchedule.promise
        : Promise.resolve({ assignmentsByProjectId: {}, overridesByProjectDate: {} }),
    );

    setMockUser({ uid: 'team-late-a' });
    await renderRouter('./app', { initialUrl: '/team' });

    await waitFor(() => {
      expect(repositories.project.fetchTeamSchedule).toHaveBeenCalledWith(
        'team-late-a',
        ['p1'],
        expect.any(Array),
      );
    });

    // Switch to account B before account A's schedule request resolves
    await act(async () => {
      emitAuthUser(fakeUser('team-late-b'));
    });

    // Account A's request resolves late
    await act(async () => {
      pendingSchedule.resolve({
        assignmentsByProjectId: { p1: [] },
        overridesByProjectDate: {},
      });
      await pendingSchedule.promise;
    });

    // Must not recreate account A's lastSchedule cache entry
    expect(getMemoryResource(lastScheduleKey('team-late-a'))).toBeUndefined();
  });

  it('3. daily.tsx exige datos reales de la semana exacta, bloquea guardar si faltan offline y /team revalida al reenfocar', async () => {
    const ana = makeMember('m1', 'Ana López');
    const p1 = makeProject('p1', 'Obra Exacta');
    mockCanonicalProject(p1);
    const farWeekDate = toDateKey(addDays(monday, 28));

    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana]);
    mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
      assignmentsByProjectId: { p1: [memberAssign(ana)] },
      overridesByProjectDate: {},
    });

    setMockUser({ uid: 'team-exact' });
    await renderRouter('./app', { initialUrl: '/team' });
    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();

    const callsBeforeManage = mocked(repositories.project.fetchTeamSchedule).mock.calls.length;
    await fireEvent.press(screen.getByTestId('team-manage-button'));
    expect(await screen.findByTestId('team-manage-screen')).toBeOnTheScreen();

    // Return to /team -> useFocusEffect revalidates in background
    await act(async () => {
      router.back();
    });
    await waitFor(() => {
      expect(mocked(repositories.project.fetchTeamSchedule).mock.calls.length).toBeGreaterThan(
        callsBeforeManage,
      );
    });

    // Go offline and open daily.tsx for a week without exact cached data -> disabled save + offline notice
    await act(async () => setNetworkOnline(false));
    await act(async () => {
      router.push({ pathname: '/team/daily', params: { projectId: 'p1', date: farWeekDate } });
    });

    expect(await screen.findByTestId('daily-override-offline-missing')).toBeOnTheScreen();
    const saveBtn = screen.getByTestId('daily-override-save');
    expect(saveBtn.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(saveBtn);
    expect(repositories.project.saveDailyAssignments).not.toHaveBeenCalled();

    // Come back online -> daily.tsx loads the exact week and hydrates defaults
    await act(async () => setNetworkOnline(true));
    expect(await screen.findByTestId('daily-assigned-member_m1')).toBeOnTheScreen();
    expect(screen.getByTestId('daily-override-save').props.accessibilityState?.disabled).toBe(
      false,
    );
  });

  it('4. D4: bloquea mutaciones tanto con red desconectada como cuando Firebase está caído (online: false)', async () => {
    // (a) Network disconnected
    await act(async () => setNetworkOnline(false));
    toastStore.setState({ toast: null, offlineNoticeShown: false });
    expect(allowSavedMutation()).toBe(false);
    expect(toastStore.getState().toast).not.toBeNull();

    // (b) Network connected (browserOnline: true) but Firebase unavailable (online: false)
    await act(async () => setNetworkOnline(true));
    toastStore.setState({ toast: null, offlineNoticeShown: false });
    await act(async () => {
      reportNetworkUnavailable({ code: 'unavailable', message: 'Service unavailable' });
    });
    expect(networkStore.getState().browserOnline).toBe(true);
    expect(networkStore.getState().online).toBe(false);
    expect(allowSavedMutation()).toBe(false);
    expect(toastStore.getState().toast).not.toBeNull();
  });

  it('5. Offline: recupera la última semana guardada y muestra tarjetas cacheadas con aviso parcial si faltan trabajos', async () => {
    const ana = makeMember('m1', 'Ana López');
    const p1 = makeProject('p1', 'Obra Semana Siguiente');
    const nextMonday = shiftWeeks(monday, 1);
    const nextWeekKeys = getWeekDateKeys(nextMonday);

    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana]);

    // Pre-populate session and cache for next week projects, WITHOUT team jobs for next week
    const uid = 'team-offline-recover';
    const nextWeekData: ProjectTeamScheduleData = {
      assignmentsByProjectId: { p1: [memberAssign(ana)] },
      overridesByProjectDate: {},
    };
    setMockUser({ uid });
    await renderRouter('./app', { initialUrl: '/team' });
    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();

    // Simulate closing and reopening offline with only next week's project schedule cached
    await act(async () => {
      setNetworkOnline(false);
      clearMemoryResources();
      useTeamViewStore.getState().reset(monday);
      await setMemoryResource(scheduleResourceKey(uid, 'p1', nextWeekKeys), nextWeekData);
      await setMemoryResource(lastScheduleKey(uid), {
        dateKeys: nextWeekKeys,
        data: nextWeekData,
      });
    });

    // Automatically recovers next week, shows cached project card AND partial jobs warning
    expect(await screen.findByTestId(`team-day-${nextWeekKeys[0]}`)).toBeOnTheScreen();
    expect(await screen.findByTestId('day-project-p1')).toBeOnTheScreen();
    expect(screen.getByTestId('team-partial-offline-notice')).toBeOnTheScreen();
    expect(screen.getByText(TEAM_COPY.offlineJobsUnavailable)).toBeOnTheScreen();
    expect(screen.queryByTestId('team-error')).toBeNull();
  });

  it('6. Race condition al cambiar rápido de semana: semana A resolviendo tarde no pisa los trabajos de semana B', async () => {
    const ana = makeMember('m1', 'Ana López');
    const nextMonday = shiftWeeks(monday, 1);
    const nextWeekKeys = getWeekDateKeys(nextMonday);
    const nextMonKey = nextWeekKeys[0]!;

    const jobA = makeJob('jA', 'Trabajo Semana A', monKey, [memberAssign(ana)]);
    const jobB = makeJob('jB', 'Trabajo Semana B', nextMonKey, [memberAssign(ana)]);

    const deferredA = deferred<TeamJob[]>();
    const deferredB = deferred<TeamJob[]>();

    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana]);
    mocked(repositories.workforce.fetchTeamJobs).mockImplementation(
      (_uid: string, startDate: string) =>
        startDate === monKey ? deferredA.promise : deferredB.promise,
    );

    setMockUser({ uid: 'team-race' });
    await renderRouter('./app', { initialUrl: '/team' });

    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));

    // Quickly switch to next week (B) while week A's jobs request is still pending
    await fireEvent.press(screen.getByTestId('team-next-week'));
    expect(await screen.findByTestId(`team-day-${nextMonKey}`)).toBeOnTheScreen();

    // Week B resolves first
    await act(async () => {
      deferredB.resolve([jobB]);
      await deferredB.promise;
    });
    expect(await screen.findByTestId('day-job-jB')).toBeOnTheScreen();

    // Week A resolves AFTER week B -> must NOT overwrite week B's jobs
    await act(async () => {
      deferredA.resolve([jobA]);
      await deferredA.promise;
    });

    expect(screen.getByTestId('day-job-jB')).toBeOnTheScreen();
    expect(screen.queryByTestId('day-job-jA')).toBeNull();
  });

  it('7. daily.tsx impide reincorporar a Ana en una cuadrilla si ya está asignada individualmente', async () => {
    const ana = makeMember('m1', 'Ana López');
    const luis = makeMember('m2', 'Luis Pérez');
    const crewAlba = makeCrew('c1', 'Alba', ['m1', 'm2']);
    const p1 = makeProject('p1', 'Reforma Salón');
    mockCanonicalProject(p1);

    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana, luis]);
    mocked(repositories.workforce.fetchCrews).mockResolvedValue([crewAlba]);
    mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
      assignmentsByProjectId: { p1: [crewAssign(crewAlba, [ana, luis])] },
      overridesByProjectDate: {},
    });

    setMockUser({ uid: 'team-overlap' });
    await renderRouter('./app', { initialUrl: '/team' });

    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));
    await fireEvent.press(await screen.findByTestId('day-project-edit-p1'));
    expect(await screen.findByTestId('daily-override-sheet')).toBeOnTheScreen();

    // Uncheck Ana from crew Alba
    const anaInAlba = screen.getByRole('checkbox', { name: 'Incluir Ana López en Alba' });
    await fireEvent.press(anaInAlba);

    // Add Ana individually
    await fireEvent.press(screen.getByTestId('daily-member-toggle-m1'));
    expect(screen.getByTestId('daily-assigned-member_m1')).toBeOnTheScreen();

    // Ana's checkbox inside crew Alba is disabled and explains the conflict
    expect(screen.getByTestId('daily-crew-member-conflict-c1-m1')).toBeOnTheScreen();
    expect(screen.getByText('Ya asignada individualmente')).toBeOnTheScreen();
    const disabledCheckbox = screen.getByRole('checkbox', { name: 'Incluir Ana López en Alba' });
    expect(disabledCheckbox.props.accessibilityState?.disabled).toBe(true);

    // Pressing it does not re-check Ana inside the crew
    await fireEvent.press(disabledCheckbox);
    expect(
      screen.getByRole('checkbox', { name: 'Incluir Ana López en Alba' }).props.accessibilityState
        ?.checked,
    ).toBe(false);
  });

  it('8. jobs/new.tsx no crashea si una cuadrilla seleccionada pierde sus integrantes activos y permite quitarla', async () => {
    const ana = makeMember('m1', 'Ana López');
    const crewAlba = makeCrew('c1', 'Alba', ['m1']);

    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana]);
    mocked(repositories.workforce.fetchCrews).mockResolvedValue([crewAlba]);

    setMockUser({ uid: 'team-empty-crew' });
    await renderRouter('./app', { initialUrl: '/team' });

    await fireEvent.press(await screen.findByTestId('team-new-job-button'));
    expect(await screen.findByTestId('new-team-job-screen')).toBeOnTheScreen();

    // Select crew Alba while Ana is active
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Asignar cuadrilla Alba' }));

    // Ana becomes inactive -> crew Alba now has 0 active members
    await act(async () => {
      useWorkforceStore.setState({
        members: [{ ...ana, status: 'inactive' }],
      });
    });

    // Screen does not crash, shows clear warning, disables save, and lets user uncheck the crew
    expect(await screen.findByTestId('new-job-crew-invalid-c1')).toBeOnTheScreen();
    expect(screen.getByText('Sin integrantes activos — quítala para guardar')).toBeOnTheScreen();
    expect(screen.getByTestId('new-job-save').props.accessibilityState?.disabled).toBe(true);

    await fireEvent.press(
      screen.getByRole('checkbox', { name: 'Quitar cuadrilla Alba sin integrantes activos' }),
    );
    expect(screen.queryByTestId('new-job-crew-invalid-c1')).toBeNull();
    expect(screen.getByTestId('new-job-save').props.accessibilityState?.disabled).toBe(false);
  });

  it('9. Conflictos diarios se calculan sobre la agenda completa del día aunque haya filtro de cuadrilla activo', async () => {
    const ana = makeMember('m1', 'Ana López');
    const luis = makeMember('m2', 'Luis Pérez');
    const crewAlba = makeCrew('c1', 'Alba', ['m1', 'm2']);
    const p1 = makeProject('p1', 'Obra 1');
    const job1 = makeJob('j1', 'Remate urgente', monKey, [memberAssign(ana)]);

    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana, luis]);
    mocked(repositories.workforce.fetchCrews).mockResolvedValue([crewAlba]);
    mocked(repositories.project.fetchTeamSchedule).mockResolvedValue({
      assignmentsByProjectId: { p1: [crewAssign(crewAlba, [ana, luis])] },
      overridesByProjectDate: {},
    });
    mocked(repositories.workforce.fetchTeamJobs).mockResolvedValue([job1]);

    setMockUser({ uid: 'team-conflict-filter' });
    await renderRouter('./app', { initialUrl: '/team' });

    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));
    expect(await screen.findByTestId('team-conflicts-notice')).toBeOnTheScreen();

    // Filter by crew Alba: the individual job j1 is filtered out from cards,
    // but Ana's conflict banner MUST still appear
    await fireEvent.press(screen.getByTestId('team-filter-toggle'));
    await fireEvent.press(screen.getByTestId('team-filter-crew-c1'));

    expect(screen.queryByTestId('day-job-j1')).toBeNull();
    expect(screen.getByTestId('team-conflicts-notice')).toBeOnTheScreen();
    expect(screen.getByText(/Ana López figura en Obra 1 y Remate urgente/)).toBeOnTheScreen();
  });

  it('10. Objetivos táctiles cumplen touchTarget mínimo en WeekStrip, DayCards, manage y crew', async () => {
    const ana = makeMember('m1', 'Ana López');
    const p1 = makeProject('p1', 'Obra Táctil');
    mocked(repositories.project.fetchProjects).mockResolvedValue([p1]);
    mocked(repositories.workforce.fetchMembers).mockResolvedValue([ana]);

    setMockUser({ uid: 'team-touch' });
    await renderRouter('./app', { initialUrl: '/team' });

    await fireEvent.press(await screen.findByTestId(`team-day-${monKey}`));
    expect(await screen.findByTestId('day-project-edit-p1')).toBeOnTheScreen();

    const dayStyle = StyleSheet.flatten(screen.getByTestId(`team-day-${monKey}`).props.style);
    expect(dayStyle.minHeight).toBeGreaterThanOrEqual(touchTarget);

    const editBtnStyle = StyleSheet.flatten(screen.getByTestId('day-project-edit-p1').props.style);
    expect(editBtnStyle.minHeight).toBeGreaterThanOrEqual(touchTarget);

    await fireEvent.press(screen.getByTestId('team-manage-button'));
    expect(await screen.findByTestId('manage-tab-members')).toBeOnTheScreen();
    const segmentStyle = StyleSheet.flatten(screen.getByTestId('manage-tab-members').props.style);
    expect(segmentStyle.minHeight).toBeGreaterThanOrEqual(touchTarget);

    await fireEvent.press(screen.getByTestId('manage-tab-crews'));
    await fireEvent.press(screen.getByTestId('manage-add-crew'));
    expect(await screen.findByTestId('crew-color-blue')).toBeOnTheScreen();
    const colorStyle = StyleSheet.flatten(screen.getByTestId('crew-color-blue').props.style);
    expect(colorStyle.minHeight).toBeGreaterThanOrEqual(touchTarget);
    expect(colorStyle.minWidth).toBeGreaterThanOrEqual(touchTarget);

    // Keep useProjectStore referenced cleanly if needed
    expect(useProjectStore.getState().projects).toHaveLength(1);
  });
});
