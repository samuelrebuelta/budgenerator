import type { Project, ProjectDetail, ProjectTask } from '@bg/domain/project/types';
import type { ProjectRepository, TaskCompletionReceipt } from '@bg/firebase-api/project';
import { createProjectStore } from '../src/stores/project';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBudgetStore } from '../src/stores/budget';
import { createProfileStore } from '../src/stores/profile';
import { configureOfflineStorage, readOfflineValue } from '../src/offlineStateCache';
import { clearMemoryResources, getMemoryResource } from '../src/memoryResourceCache';
import { setSessionUid } from '../src/session';
import { setConnectivityPort } from '../src/network';
import { user } from '../../domain/tests/fixtures';
import { memoryDraftStorage, memoryKeyValueStore } from './memoryPorts';

describe('stores con repositorios y puertos inyectados', () => {
  beforeEach(() => {
    configureOfflineStorage(null);
    setConnectivityPort({ isOnline: () => true });
    setSessionUid('alice');
  });

  it('el borrador del presupuesto se guarda en DraftStorage con la clave de la cuenta', async () => {
    const { drafts, items } = memoryDraftStorage();
    const setUserData = vi.fn();
    const budget = createBudgetStore({
      repository: {
        fetchBudgets: vi.fn(async () => []),
        fetchBudget: vi.fn(),
        saveBudget: vi.fn(),
        deleteBudgetDoc: vi.fn(),
        createBudget: vi.fn(async (_uid, record) => ({
          userData: user(),
          record: {
            ...record,
            revision: 1,
            number: 1,
            document: {
              ...record.document,
              business: { ...record.document.business, budgetNumber: '1' },
            },
          },
        })),
      },
      acceptance: vi.fn(),
      user: { canCreateBudget: () => true, setUserData },
      drafts,
    });

    budget.store.getState().startDraft();
    budget.store.getState().updateInfo({ clientName: 'Cliente del borrador' });
    expect(JSON.parse(items.get('cimbra-draft:alice:budget')!).document.business.clientName).toBe(
      'Cliente del borrador',
    );

    const id = await budget.store.getState().saveDraft();
    expect(id).toBeTruthy();
    expect(items.size).toBe(0);
    expect(setUserData).toHaveBeenCalledWith(user());
    expect(budget.store.getState().records.map((record) => record.id)).toEqual([id]);
    budget.reset();
    expect(budget.store.getState().records).toEqual([]);
  });

  it('el logo pasa por el ImageNormalizer de la plataforma antes de guardarse', async () => {
    const saveProfile = vi.fn(async () => undefined);
    const normalizeLogo = vi.fn(async (uri: string) => `data:image/webp;base64,${uri}`);
    const profile = createProfileStore<string>({
      repository: { fetchProfile: vi.fn(async () => null), saveProfile },
      normalizeLogo,
    });

    await profile.store.getState().uploadLogo('file:///logo.png');

    expect(normalizeLogo).toHaveBeenCalledWith('file:///logo.png');
    expect(saveProfile).toHaveBeenCalledWith(
      'alice',
      { logo: 'data:image/webp;base64,file:///logo.png' },
      expect.objectContaining({ assertCurrent: expect.any(Function) }),
    );
    expect(profile.store.getState().dirty).toBe(false);
  });
});

it('no permite que una lectura iniciada antes de una confirmación sobrescriba el avance', async () => {
  setSessionUid('confirm-test');
  setConnectivityPort({ isOnline: () => true });
  const workItem = { id: 'w', name: 'Capítulo', tasks: [{ id: 't' } as ProjectTask] };
  const detail = {
    id: 'p',
    completedConcepts: 0,
    percent: 0,
    workItems: [workItem],
    assignments: [],
    supplements: [],
    supplementVoids: [],
  } as ProjectDetail;
  let finishDetail!: (value: ProjectDetail) => void;
  let finishList!: (value: Project[]) => void;
  const repository = {
    fetchProject: vi
      .fn()
      .mockResolvedValueOnce(detail)
      .mockImplementationOnce(
        () =>
          new Promise<ProjectDetail>((resolve) => {
            finishDetail = resolve;
          }),
      ),
    fetchProjects: vi.fn(
      () =>
        new Promise<Project[]>((resolve) => {
          finishList = resolve;
        }),
    ),
  } as unknown as ProjectRepository;
  const project = createProjectStore({
    repository,
    budget: { linkProject: vi.fn(), syncLinkedProjectMetadata: vi.fn() },
  }).store;
  await project.getState().loadProject('confirm-test', 'p');
  const staleDetail = project.getState().loadProject('confirm-test', 'p');
  const staleList = project.getState().loadProjects('confirm-test');
  const confirmedItem = {
    ...workItem,
    tasks: [{ ...workItem.tasks[0]!, completedAt: '2026-11-14' }],
  };
  const { applyConfirmedTaskProgress } = project.getState();
  await applyConfirmedTaskProgress(
    'p',
    {
      project: { ...detail, completedConcepts: 1, percent: 100 },
      workItem: confirmedItem,
      structure: detail,
      completed: { t: '2026-11-14' },
    },
    { workItemId: 'w', taskId: 't', completed: true },
    project.getState().captureTaskConfirmation('p'),
    () => true,
    vi.fn(),
  );
  finishDetail(detail);
  finishList([detail]);
  expect(await staleDetail).toMatchObject({ percent: 100, workItems: [confirmedItem] });
  await staleList;
  expect(project.getState().activeProject?.percent).toBe(100);
  expect(project.getState().projects[0]?.percent).toBe(100);
});

it.each(['confirmación', 'invalidación', 'cambio de UID'] as const)(
  'no publica el fetch antiguo si hay %s entre el loader y la caché',
  async (event) => {
    vi.resetModules();
    const { createProjectStore } = await import('../src/stores/project');
    const { configureOfflineStorage, flushOfflineSnapshots } =
      await import('../src/offlineStateCache');
    const { clearMemoryResources, getMemoryResource } = await import('../src/memoryResourceCache');
    const { setSessionUid } = await import('../src/session');
    const { networkStore, reportNetworkUnavailable, setConnectivityPort } =
      await import('../src/network');
    setSessionUid('race-a');
    clearMemoryResources();
    setConnectivityPort({ isOnline: () => true });
    const { store, entries } = memoryKeyValueStore();
    const put = vi.spyOn(store, 'put');
    configureOfflineStorage(store);
    const key = 'private:race-a:project:p';
    const workItem = { id: 'w', name: 'Capítulo', tasks: [{ id: 't' } as ProjectTask] };
    const detail = {
      id: 'p',
      completedConcepts: 0,
      percent: 0,
      workItems: [workItem],
      assignments: [],
      supplements: [],
      supplementVoids: [],
    } as ProjectDetail;
    const freshItem = {
      ...workItem,
      tasks: [{ ...workItem.tasks[0]!, completedAt: '2026-11-14' }],
    };
    const fresh = { ...detail, completedConcepts: 1, percent: 100, workItems: [freshItem] };
    const otherAccount = { ...detail, id: 'b' };
    let finish!: (value: ProjectDetail) => void;
    const project = createProjectStore({
      repository: {
        fetchProject: vi
          .fn()
          .mockResolvedValueOnce(detail)
          .mockImplementationOnce(
            () =>
              new Promise<ProjectDetail>((resolve) => {
                finish = resolve;
              }),
          ),
      } as unknown as ProjectRepository,
      budget: { linkProject: vi.fn(), syncLinkedProjectMetadata: vi.fn() },
    });
    await project.store.getState().loadProject('race-a', 'p');
    flushOfflineSnapshots();
    put.mockClear();
    const visible = vi.fn();
    project.store.subscribe(({ activeProject }) => visible(activeProject));
    reportNetworkUnavailable({ code: 'unavailable' });
    const pending = project.store.getState().loadProject('race-a', 'p');
    finish(detail);
    queueMicrotask(() => {
      if (event === 'confirmación')
        void project.store.getState().applyConfirmedTaskProgress(
          'p',
          {
            project: fresh,
            workItem: freshItem,
            structure: detail,
            completed: { t: '2026-11-14' },
          },
          { workItemId: 'w', taskId: 't', completed: true },
          project.store.getState().captureTaskConfirmation('p'),
          () => true,
          vi.fn(),
        );
      else if (event === 'invalidación') project.store.getState().invalidateConfirmedProject('p');
      else {
        setSessionUid('race-b');
        project.reset();
        clearMemoryResources();
        project.store.setState({ activeProject: otherAccount });
      }
    });
    try {
      const expected = event === 'confirmación' ? fresh : null;
      expect.soft(await pending).toEqual(expected);
      flushOfflineSnapshots();
      expect
        .soft(project.store.getState().activeProject)
        .toEqual(event === 'cambio de UID' ? otherAccount : expected);
      expect.soft(getMemoryResource(key)).toEqual(event === 'cambio de UID' ? undefined : expected);
      expect.soft(visible.mock.calls.flat()).not.toContainEqual(detail);
      const writes = put.mock.calls.map(([entry]) => entry);
      if (event === 'cambio de UID')
        expect.soft(writes.every(({ key: entryKey }) => entryKey.includes('race-b:'))).toBe(true);
      else {
        expect.soft(entries.get(`resource:${key}`)?.value).toEqual(expected);
        expect
          .soft(
            writes
              .filter(({ key: entryKey }) => entryKey === `resource:${key}`)
              .map(({ value }) => value),
          )
          .not.toContainEqual(detail);
        expect
          .soft(
            writes
              .filter(({ key: entryKey }) => entryKey === 'session:race-a:projects')
              .map(({ value }) => value),
          )
          .not.toContainEqual(expect.objectContaining({ activeProject: detail }));
      }
      expect.soft(networkStore.getState().online).toBe(false);
    } finally {
      configureOfflineStorage(null);
    }
  },
);

it('no repone el detalle invalidado desde una lectura pendiente de disco', async () => {
  setSessionUid('disk-race');
  setConnectivityPort({ isOnline: () => false });
  const { store } = memoryKeyValueStore();
  let release!: () => void;
  const key = 'private:disk-race:project:p';
  store.get = () =>
    new Promise((resolve) => {
      release = () => resolve({ key: `resource:${key}`, value: { id: 'p' }, savedAt: 1 });
    });
  configureOfflineStorage(store);
  const { store: project } = createProjectStore({
    repository: {} as ProjectRepository,
    budget: { linkProject: vi.fn(), syncLinkedProjectMetadata: vi.fn() },
  });
  const load = project.getState().loadProject('disk-race', 'p');
  project.getState().invalidateConfirmedProject('p');
  release();
  try {
    expect(await load).toBeNull();
    expect(project.getState().activeProject).toBeNull();
    expect(getMemoryResource(key)).toBeNull();
  } finally {
    configureOfflineStorage(null);
  }
  expect(await readOfflineValue(`resource:${key}`)).toBeNull();
});

function progressConfirmation() {
  setSessionUid('two-chapters');
  setConnectivityPort({ isOnline: () => true });
  const key = 'private:two-chapters:project:p';
  const first = { id: 'a', name: 'A', tasks: [{ id: 'a1' } as ProjectTask] };
  const second = {
    id: 'b',
    name: 'B',
    tasks: [{ id: 'b1', completedAt: '2026-11-12' } as ProjectTask],
  };
  const voided = {
    id: 'voided',
    name: 'Anulada',
    voidedAt: '2026-11-16',
    tasks: [{ id: 'v1', completedAt: '2026-11-10' } as ProjectTask],
  };
  const base = {
    id: 'p',
    sourceBudgetId: 'original',
    lastSupplementId: 'old',
    lastSupplementAction: 'voided',
    workItemCount: 2,
    totalConcepts: 2,
    completedConcepts: 1,
    percent: 50,
    assignments: [],
    supplements: [],
    supplementVoids: [],
    workItems: [first, second, voided],
  } as ProjectDetail;
  const { assignments: _a, supplements: _s, supplementVoids: _v, workItems: _w, ...summary } = base;
  void [_a, _s, _v, _w];
  const receipt: TaskCompletionReceipt = {
    project: { ...summary, completedConcepts: 2, percent: 100 },
    workItem: { ...first, tasks: [{ ...first.tasks[0]!, completedAt: '2026-11-14' }] },
    completed: { a1: '2026-11-14', b1: '2026-11-15', v1: '2026-11-10' },
    structure: base,
  };
  const fetchProjectForTaskConfirmation = vi.fn<() => Promise<ProjectDetail>>();
  const fetchProject = vi.fn(async () => base);
  const { store } = createProjectStore({
    repository: {
      fetchProject,
      fetchProjectForTaskConfirmation,
      setEstimatedEndDate: vi.fn(async () => undefined),
    } as unknown as ProjectRepository,
    budget: { linkProject: vi.fn(), syncLinkedProjectMetadata: vi.fn() },
  });
  const persist = vi.fn();
  const apply = (canConfirm = () => true) =>
    store
      .getState()
      .applyConfirmedTaskProgress(
        'p',
        receipt,
        { workItemId: 'a', taskId: 'a1', completed: true },
        store.getState().captureTaskConfirmation('p'),
        canConfirm,
        persist,
      );
  return {
    apply,
    base,
    fetchProject,
    fetchProjectForTaskConfirmation,
    key,
    persist,
    receipt,
    store,
  };
}

it.each(['lectura', 'caché antes de Zustand', 'mutación', 'cambio de UID'] as const)(
  'no escribe una revalidación demorada tras otra publicación: %s',
  async (event) => {
    const {
      apply,
      base,
      fetchProject,
      fetchProjectForTaskConfirmation,
      key,
      persist,
      receipt,
      store,
    } = progressConfirmation();
    const { store: disk } = memoryKeyValueStore();
    const put = vi.spyOn(disk, 'put');
    configureOfflineStorage(disk);
    try {
      await store.getState().loadProject('two-chapters', 'p');
      put.mockClear();
      receipt.project.lastSupplementId = 'new';
      const delayed = {
        ...base,
        ...receipt.project,
        title: 'Nombre previo',
        workItems: [receipt.workItem, ...base.workItems.slice(1)],
      };
      let release!: () => void;
      fetchProjectForTaskConfirmation.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve(delayed);
          }),
      );
      const pending = apply(
        () => event !== 'cambio de UID' || store.getState().activeProject?.id !== 'other',
      );
      let newest: ProjectDetail;
      let finishRead: (() => Promise<ProjectDetail | null>) | undefined;
      if (event === 'cambio de UID') {
        setSessionUid('other-user');
        clearMemoryResources();
        newest = { ...base, id: 'other', title: 'Proyecto B' };
        store.setState({ activeProject: newest });
      } else if (event === 'mutación') {
        await store.getState().setEstimatedEndDate('p', '2026-12-01');
        newest = store.getState().activeProject!;
      } else {
        newest = {
          ...delayed,
          title: 'Nombre nuevo',
          workItems: [
            receipt.workItem,
            {
              ...base.workItems[1]!,
              tasks: [{ id: 'b1', completedAt: '2026-11-16' } as ProjectTask],
            },
            base.workItems[2]!,
          ],
        };
        fetchProject.mockResolvedValueOnce(newest);
        if (event === 'caché antes de Zustand') {
          let releaseDisk!: () => void;
          const published = new Promise<void>((atDisk) => {
            put.mockImplementationOnce(
              () =>
                new Promise((resolve) => {
                  releaseDisk = resolve;
                  atDisk();
                }),
            );
          });
          const read = store.getState().loadProject('two-chapters', 'p');
          await published;
          expect.soft(store.getState().activeProject).toBe(base);
          expect.soft(getMemoryResource(key)).toBe(newest);
          finishRead = () => {
            releaseDisk();
            return read;
          };
        } else await store.getState().loadProject('two-chapters', 'p');
      }
      release();
      if (event === 'cambio de UID') await pending;
      else await expect.soft(pending).rejects.toMatchObject({ code: 'structure-unverified' });
      await finishRead?.();
      expect.soft(persist).not.toHaveBeenCalled();
      expect.soft(store.getState().activeProject).toBe(newest);
      expect.soft(getMemoryResource(key)).toBe(event === 'cambio de UID' ? undefined : newest);
      const writes = put.mock.calls.map(([entry]) => ({ key: entry.key, value: entry.value }));
      if (event === 'cambio de UID')
        expect
          .soft(writes)
          .toEqual([{ key: 'resource:private:other-user:project:other', value: newest }]);
      else
        expect
          .soft(writes.every((entry) => entry.key === `resource:${key}` && entry.value === newest))
          .toBe(true);
    } finally {
      configureOfflineStorage(null);
    }
  },
);

it.each(['fecha cambiada', 'desmarcada'] as const)(
  'guarda A y la partida remota de B %s sin perder el histórico',
  async (change) => {
    const { apply, persist, store, key, fetchProjectForTaskConfirmation, receipt } =
      progressConfirmation();
    await store.getState().loadProject('two-chapters', 'p');
    if (change === 'desmarcada') {
      receipt.completed = { a1: '2026-11-14', v1: '2026-11-10' };
      receipt.project = { ...receipt.project, completedConcepts: 1, percent: 50 };
    }
    await apply();
    const active = store.getState().activeProject!;
    const dates = [
      '2026-11-14',
      change === 'fecha cambiada' ? '2026-11-15' : undefined,
      '2026-11-10',
    ];
    expect(active.workItems.map((item) => item.tasks[0]?.completedAt)).toEqual(dates);
    expect(active.workItems[2]?.voidedAt).toBe('2026-11-16');
    expect(getMemoryResource(key)).toEqual(active);
    expect(persist).toHaveBeenCalledWith(
      active,
      expect.objectContaining({ activeProject: active, projects: [receipt.project] }),
    );
    expect(fetchProjectForTaskConfirmation).not.toHaveBeenCalled();
  },
);

it.each(['marcador', 'datos activos'] as const)(
  'revalida ante un cambio de %s con los mismos contadores y nunca reaplica el recibo',
  async (change) => {
    const { apply, base, persist, store, fetchProjectForTaskConfirmation, receipt } =
      progressConfirmation();
    await store.getState().loadProject('two-chapters', 'p');
    if (change === 'marcador') receipt.project.lastSupplementId = 'different';
    else
      receipt.structure = {
        ...base,
        workItems: [{ ...base.workItems[0]!, name: 'A corregido' }, ...base.workItems.slice(1)],
      };
    const fresh = {
      ...base,
      ...receipt.project,
      workItems: [
        { ...receipt.workItem, tasks: [{ id: 'a1', completedAt: '2026-11-18' } as ProjectTask] },
        { ...base.workItems[1]!, tasks: [{ id: 'b1', completedAt: '2026-11-19' } as ProjectTask] },
        base.workItems[2]!,
      ],
    };
    fetchProjectForTaskConfirmation.mockResolvedValue(fresh);
    await apply();
    expect(store.getState().activeProject).toBe(fresh);
    expect(persist).toHaveBeenCalledWith(fresh, expect.objectContaining({ activeProject: fresh }));
  },
);

it.each(['no disponible', 'intención ya no satisfecha', 'fallo de disco'] as const)(
  'no publica una confirmación si la copia durable queda %s',
  async (failure) => {
    const { apply, base, persist, store, key, fetchProjectForTaskConfirmation, receipt } =
      progressConfirmation();
    await store.getState().loadProject('two-chapters', 'p');
    if (failure === 'fallo de disco')
      persist.mockImplementation(() => {
        throw new Error('disco');
      });
    else {
      receipt.project.lastSupplementId = 'different';
      if (failure === 'no disponible')
        fetchProjectForTaskConfirmation.mockRejectedValue(new Error('offline'));
      else fetchProjectForTaskConfirmation.mockResolvedValue(base);
    }
    await expect(apply()).rejects.toThrow(failure === 'fallo de disco' ? 'disco' : 'verificar');
    if (failure !== 'fallo de disco') expect(persist).not.toHaveBeenCalled();
    expect(store.getState().activeProject).toBe(base);
    expect(store.getState().projects).toEqual([]);
    expect(getMemoryResource(key)).toBe(base);
  },
);
