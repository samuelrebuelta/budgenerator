import { useState } from 'react';
import * as Haptics from 'expo-haptics';
import { sessionRevision } from '@bg/app-core/session';
import { toUserMessage } from '@bg/domain/lib/errors';
import { useSession } from '../../session';
import { isActiveProjectCurrent, offlineTasks } from '../../state/stores';
import { allowSavedMutation } from '../budgets/offline';
import { PENDING_TASK_MUTATION_MESSAGE, taskKey } from './offlineTasks';

export type Feedback = 'selection' | 'success' | 'none';

/** Haptic feedback; the simulator and devices without a Taptic Engine just ignore it. */
export function haptic(kind: Feedback | 'warning') {
  const run =
    kind === 'selection'
      ? Haptics.selectionAsync()
      : kind === 'success'
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : kind === 'warning'
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
          : null;
  void run?.catch(() => undefined);
}

const isOffline = (error: unknown) =>
  (error as { code?: string } | null)?.code === 'offline/no-connection';

/** Messages of the web's project detail (`userFacingError`), without raw library text. */
export function projectErrorMessage(error: unknown, fallback: string) {
  return toUserMessage(error, {
    fallback,
    offline: 'No hay conexión con el servicio.',
    permissionDenied: 'No tienes acceso a este proyecto.',
  });
}

/**
 * Only individual task toggles are local. Other mutations keep the BG-012 guard, and those
 * that edit progress must not race the queued changes of the same project.
 */
export function useProjectMutation(projectId: string) {
  const { uid } = useSession();
  const revision = sessionRevision();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const canMutate = (progressProjectId?: string) => {
    if (!allowSavedMutation()) {
      haptic('warning');
      return false;
    }
    if (!isActiveProjectCurrent(uid, revision, projectId)) return false;
    if (
      progressProjectId &&
      Object.values(offlineTasks.store.getState().ops).some(
        (op) => op.projectId === progressProjectId,
      )
    ) {
      setError(PENDING_TASK_MUTATION_MESSAGE);
      return false;
    }
    return true;
  };

  const toggleTask = (targetId: string, workItemId: string, taskId: string, completed: boolean) => {
    if (busy || !isActiveProjectCurrent(uid, revision, projectId) || projectId !== targetId) return;
    setError('');
    const queued = offlineTasks.store.getState().ops[taskKey(projectId, workItemId, taskId)];
    const desired = !(queued?.completed ?? completed);
    try {
      offlineTasks.enqueue(
        { projectId, workItemId, taskId },
        {
          completed: desired,
          completionDate: desired ? new Date().toISOString() : null,
        },
      );
      haptic('selection');
      return desired;
    } catch (reason) {
      setError(projectErrorMessage(reason, 'No se ha podido guardar el cambio de la partida.'));
    }
  };

  const run = async (
    key: string,
    action: () => Promise<unknown>,
    {
      feedback = 'none',
      fallback = 'No se ha podido actualizar el avance.',
      progressProjectId,
    } = {} as {
      feedback?: Feedback;
      fallback?: string;
      progressProjectId?: string;
    },
  ) => {
    if (busy || !canMutate(progressProjectId)) return false;
    setBusy(key);
    setError('');
    try {
      await action();
      haptic(feedback);
      return true;
    } catch (reason) {
      if (!isOffline(reason)) setError(projectErrorMessage(reason, fallback));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return { busy, error, setError, run, toggleTask, canMutate };
}
