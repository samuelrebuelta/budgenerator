import { createStore } from 'zustand/vanilla';
import { withTimeout } from '@bg/app-core/session';
import type { ProjectConfirmationVersion } from '@bg/app-core/stores/project';
import { progressAfterWorkItemChange } from '@bg/domain/project/progress';
import { latestActiveCompletionDate } from '@bg/domain/project/history';
import type { Project, ProjectDetail } from '@bg/domain/project/types';
import type {
  DesiredTaskCompletion,
  ProjectRepository,
  TaskCompletionReceipt,
} from '@bg/firebase-api/project';
import { existingUserStorage, userStorage } from '../../platform/userStorage';

export const OFFLINE_TASK_OPS_KEY = 'offline-task-ops:v1';
export const PENDING_TASK_LABEL = 'Pendiente de sincronizar';
export const PENDING_TASK_MUTATION_MESSAGE =
  'Se está sincronizando el avance de este proyecto. Espera antes de guardar más cambios.';

interface TaskTarget {
  projectId: string;
  workItemId: string;
  taskId: string;
}

export interface OfflineTaskOp extends TaskTarget, DesiredTaskCompletion {
  queuedAt: string;
  seq: number;
}

interface Queue {
  version: 1;
  nextSeq: number;
  ops: Record<string, OfflineTaskOp>;
  notices: Record<string, string>;
}

const emptyQueue: Queue = { version: 1, nextSeq: 1, ops: {}, notices: {} };
const readError =
  'No se han podido leer los cambios guardados de las partidas en este dispositivo.';
const writeError = 'No se han podido guardar los cambios de las partidas en este dispositivo.';
const verificationError =
  'No se ha podido verificar el avance del proyecto. Las partidas siguen pendientes.';
const delays = [500, 1500, 4000];

export function taskKey(projectId: string, workItemId: string, taskId: string) {
  return `${projectId}::${workItemId}::${taskId}`;
}

const keyOf = (op: TaskTarget) => taskKey(op.projectId, op.workItemId, op.taskId);
const ordered = (ops: OfflineTaskOp[]) => [...ops].sort((a, b) => a.seq - b.seq);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && !!value && !value.includes('/') && !value.includes('::');
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isDesired(completed: unknown, date: unknown) {
  return completed === true ? isDate(date) : completed === false && date === null;
}

function decodeQueue(raw: string | undefined): Queue {
  if (raw === undefined) return emptyQueue;
  const data: unknown = JSON.parse(raw);
  if (
    !isRecord(data) ||
    data.version !== 1 ||
    typeof data.nextSeq !== 'number' ||
    !Number.isSafeInteger(data.nextSeq) ||
    data.nextSeq < 1 ||
    !isRecord(data.ops) ||
    !isRecord(data.notices)
  )
    throw new Error(readError);
  const seqs = new Set<number>();
  for (const [key, op] of Object.entries(data.ops)) {
    if (
      !isRecord(op) ||
      !isId(op.projectId) ||
      !isId(op.workItemId) ||
      !isId(op.taskId) ||
      taskKey(op.projectId, op.workItemId, op.taskId) !== key ||
      !isDesired(op.completed, op.completionDate) ||
      !isDate(op.queuedAt) ||
      typeof op.seq !== 'number' ||
      !Number.isSafeInteger(op.seq) ||
      op.seq < 1 ||
      op.seq >= data.nextSeq ||
      seqs.has(op.seq)
    )
      throw new Error(readError);
    seqs.add(op.seq);
  }
  if (!Object.values(data.notices).every((notice) => typeof notice === 'string'))
    throw new Error(readError);
  return data as unknown as Queue;
}

interface TaskProjection<T extends Project> {
  project: T;
  pendingTaskKeys: Set<string>;
}

/** Overlay only valid active tasks; keep the server's weighting and unmodified chapters. */
export function projectWithPendingTasks(
  base: ProjectDetail,
  ops: OfflineTaskOp[],
): TaskProjection<ProjectDetail>;
export function projectWithPendingTasks(
  base: Project,
  ops: OfflineTaskOp[],
): TaskProjection<Project>;
export function projectWithPendingTasks(
  base: Project,
  ops: OfflineTaskOp[],
): TaskProjection<Project> {
  const pendingTaskKeys = new Set<string>();
  if (!('workItems' in base) || !Array.isArray(base.workItems))
    return { project: base, pendingTaskKeys };
  let project = base as ProjectDetail;
  for (const op of ordered(ops)) {
    if (op.projectId !== base.id) continue;
    const item = project.workItems.find((candidate) => candidate.id === op.workItemId);
    const task = item?.tasks.find((candidate) => candidate.id === op.taskId);
    if (!item || item.voidedAt || !task) continue;
    pendingTaskKeys.add(keyOf(op));
    if (!!task.completedAt === op.completed) continue;
    const updated = { ...task };
    if (op.completed && op.completionDate) updated.completedAt = op.completionDate;
    else delete updated.completedAt;
    const nextItem = {
      ...item,
      tasks: item.tasks.map((candidate) => (candidate === task ? updated : candidate)),
    };
    const progress = progressAfterWorkItemChange(
      project,
      item,
      nextItem,
      op.completionDate ?? op.queuedAt,
    );
    const workItems = project.workItems.map((candidate) =>
      candidate === item ? nextItem : candidate,
    );
    const completedAt =
      progress.status === 'completed' ? latestActiveCompletionDate(workItems) : undefined;
    project = { ...project, ...progress, workItems, completedAt };
    if (!completedAt) delete project.completedAt;
  }
  return { project, pendingTaskKeys };
}

interface ControllerOptions {
  isDisconnected(): boolean;
  isOffline(): boolean;
  currentUid(): string | null;
  send: ProjectRepository['setTaskCompletion'];
  captureConfirmation(projectId: string): ProjectConfirmationVersion;
  onSendFailure?(error: unknown, code: string): void;
  onRecovery?(uid: string, deferred: boolean): void;
  /** Verify and durably publish the base before acknowledging the operation. */
  confirm(
    uid: string,
    projectId: string,
    result: TaskCompletionReceipt,
    op: OfflineTaskOp,
    started: ProjectConfirmationVersion,
    canConfirm: () => boolean,
  ): void | Promise<void>;
  invalidate(uid: string, projectId: string): void;
}

interface QueueState extends Queue {
  error: string | null;
  syncFailed: boolean;
  refreshVersion: number;
}
interface TaskSession {
  uid: string;
  generation: number;
  queue: Queue | null;
  running: Promise<void> | null;
  wakeRequested: boolean;
  retry: ReturnType<typeof setTimeout> | null;
  attempts: number;
  recoveryPending: boolean;
  refreshPending: 'immediate' | 'deferred' | null;
  paused: boolean;
  authLost: boolean;
}

function conflictCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code.replace(/^firestore\//, '') : '';
}

function conflictNotice(code: string): string | undefined {
  switch (code) {
    case 'not-found':
      return 'No se ha sincronizado una partida porque ya no se encuentra en el proyecto.';
    case 'voided':
      return 'No se ha sincronizado una partida porque la ampliación está anulada.';
    case 'permission-denied':
      return 'No se ha sincronizado una partida porque no tienes permiso para modificarla.';
    default:
      return undefined;
  }
}

export function createOfflineTaskController(options: ControllerOptions) {
  const initial = { ...emptyQueue, error: null, syncFailed: false, refreshVersion: 0 };
  const store = createStore<QueueState>()(() => initial);
  let generation = 0;
  let session: TaskSession | null = null;
  const current = (value: TaskSession) =>
    value.generation === generation && options.currentUid() === value.uid;

  function stop(uid?: string) {
    if (!session || (uid && session.uid !== uid)) return;
    if (session.retry) clearTimeout(session.retry);
    generation += 1;
    session = null;
    store.setState(initial);
  }

  function persist(value: TaskSession, queue: Queue) {
    const storage = userStorage(value.uid);
    const raw = JSON.stringify(queue);
    storage.set(OFFLINE_TASK_OPS_KEY, raw);
    if (storage.getString(OFFLINE_TASK_OPS_KEY) !== raw) throw new Error(writeError);
    value.queue = queue;
    store.setState({ ...queue, error: null });
  }

  function publishRecovery(value: TaskSession) {
    if (!value.refreshPending || !current(value) || value.paused || value.authLost) return;
    if (options.isDisconnected()) {
      value.refreshPending = 'deferred';
      return;
    }
    const deferred = value.refreshPending === 'deferred';
    value.refreshPending = null;
    options.onRecovery?.(value.uid, deferred);
    if (current(value)) store.setState((state) => ({ refreshVersion: state.refreshVersion + 1 }));
  }

  async function drain(value: TaskSession) {
    while (
      current(value) &&
      value.queue &&
      !value.paused &&
      !value.authLost &&
      !options.isDisconnected()
    ) {
      const op = ordered(Object.values(value.queue.ops))[0];
      if (!op) return;
      const key = keyOf(op);
      let notice: string | undefined;
      let code = '';
      let result: TaskCompletionReceipt | undefined;
      const started = options.captureConfirmation(op.projectId);
      value.recoveryPending ||= options.isOffline();
      try {
        result = await options.send(value.uid, op.projectId, op.workItemId, op.taskId, {
          completed: op.completed,
          completionDate: op.completionDate,
        });
      } catch (error) {
        if (!current(value)) return;
        code = conflictCode(error);
        if (code === 'unauthenticated' || code === 'auth/no-current-user') {
          value.authLost = true;
          store.setState({
            error: 'Se ha perdido la sesión. Las partidas siguen pendientes en este dispositivo.',
          });
          return;
        }
        notice = conflictNotice(code);
        if (!notice) {
          if (code === 'structure-unverified') store.setState({ error: verificationError });
          options.onSendFailure?.(error, code);
          value.recoveryPending ||= options.isOffline();
          retry(value);
          return;
        }
      }
      if (!current(value)) return;
      try {
        if (!notice && !result) throw new Error('No se ha podido confirmar la partida.');
        if (result)
          await options.confirm(value.uid, op.projectId, result, op, started, () => current(value));
        if (code === 'not-found') options.invalidate(value.uid, op.projectId);
        if (!current(value)) return;
        const { ops, notices } = value.queue;
        const nextOps = { ...ops };
        if (ops[key]?.seq === op.seq) delete nextOps[key];
        let nextNotices = notices;
        if (notice) nextNotices = { ...notices, [op.projectId]: notice };
        else if (Object.hasOwn(notices, op.projectId)) {
          nextNotices = { ...notices };
          delete nextNotices[op.projectId];
        }
        persist(value, { ...value.queue, ops: nextOps, notices: nextNotices });
        value.attempts = 0;
      } catch (error) {
        if (!current(value)) return;
        store.setState({
          error: conflictCode(error) === 'structure-unverified' ? verificationError : writeError,
        });
        retry(value);
        return;
      }
      value.recoveryPending ||= options.isOffline();
      if (result && value.recoveryPending && current(value)) {
        value.recoveryPending = false;
        value.refreshPending ??= options.isDisconnected() ? 'deferred' : 'immediate';
        publishRecovery(value);
      }
    }
  }

  function retry(value: TaskSession) {
    if (!current(value) || value.paused || value.authLost) return;
    const delay = delays[value.attempts++];
    if (delay === undefined) {
      value.recoveryPending = true;
      store.setState({ syncFailed: true });
      return;
    }
    if (options.isDisconnected()) return;
    value.retry = setTimeout(() => {
      value.retry = null;
      void kick(false);
    }, delay);
  }

  function kick(resetBackoff = true): Promise<void> {
    const value = session;
    if (!value || !current(value) || value.paused || value.authLost) return Promise.resolve();
    if (!value.running) publishRecovery(value);
    if (!value.queue || Object.keys(value.queue.ops).length === 0) return Promise.resolve();
    value.recoveryPending ||= options.isOffline();
    if (options.isDisconnected()) return Promise.resolve();
    if (value.running) {
      if (resetBackoff) value.wakeRequested = true;
      return value.running;
    }
    if (resetBackoff) {
      if (value.retry) clearTimeout(value.retry);
      value.retry = null;
      value.attempts = 0;
      if (store.getState().syncFailed) store.setState({ syncFailed: false });
    }
    value.running = Promise.resolve()
      .then(() => drain(value))
      .finally(() => {
        value.running = null;
        if (value.wakeRequested && !value.retry && current(value)) {
          value.wakeRequested = false;
          void kick();
        }
      });
    return value.running;
  }

  function hydrate(uid: string, start = true) {
    stop();
    let queue: Queue | null = null;
    try {
      queue = decodeQueue(userStorage(uid).getString(OFFLINE_TASK_OPS_KEY));
    } catch {
      /* Leave the unreadable value on disk and block enqueue. */
    }
    session = {
      uid,
      generation,
      queue,
      running: null,
      wakeRequested: false,
      retry: null,
      attempts: 0,
      recoveryPending: false,
      refreshPending: null,
      paused: !start,
      authLost: false,
    };
    store.setState({ ...(queue ?? emptyQueue), error: queue ? null : readError });
    if (start) void kick();
  }

  function enqueue(target: TaskTarget, desired: DesiredTaskCompletion) {
    if (!session || !current(session) || session.paused || session.authLost)
      throw new Error('No se pueden cambiar partidas mientras se prepara la sesión.');
    if (!session.queue) throw new Error(readError);
    const { nextSeq, ops } = session.queue;
    if (
      !Number.isSafeInteger(nextSeq + 1) ||
      !isId(target.projectId) ||
      !isId(target.workItemId) ||
      !isId(target.taskId) ||
      !isDesired(desired.completed, desired.completionDate)
    )
      throw new Error(writeError);
    const op = { ...target, ...desired, queuedAt: new Date().toISOString(), seq: nextSeq };
    try {
      persist(session, {
        ...session.queue,
        ops: { ...ops, [keyOf(op)]: op },
        nextSeq: nextSeq + 1,
      });
    } catch {
      throw new Error(writeError);
    }
    void kick();
  }

  function dismissNotice(projectId: string) {
    const value = session;
    if (!value?.queue || !current(value) || !Object.hasOwn(value.queue.notices, projectId)) return;
    const notices = { ...value.queue.notices };
    delete notices[projectId];
    try {
      persist(value, { ...value.queue, notices });
    } catch {
      store.setState({ error: writeError });
    }
  }

  async function pauseForSignOut(uid: string) {
    const value = session;
    if (!value || value.uid !== uid || !current(value)) {
      try {
        const queue = decodeQueue(existingUserStorage(uid)?.getString(OFFLINE_TASK_OPS_KEY));
        return Object.keys(queue.ops).length > 0;
      } catch {
        return true;
      }
    }
    if (!options.isOffline()) {
      try {
        await withTimeout(value.running ?? kick(), 1200);
      } catch {
        /* Offer discard after the short wait. */
      }
    }
    if (!current(value)) return false;
    value.paused = true;
    value.wakeRequested = false;
    if (value.retry) clearTimeout(value.retry);
    value.retry = null;
    return !value.queue || Object.keys(value.queue.ops).length > 0;
  }

  function resume(uid: string) {
    if (session?.uid !== uid || !current(session)) return;
    session.paused = false;
    void kick();
  }

  return { store, hydrate, enqueue, dismissNotice, kick, stop, pauseForSignOut, resume };
}
