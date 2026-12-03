import { useEffect, useState } from 'react';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { firestoreErrorCode } from '@bg/firebase-api/firestorePort';
import { ProjectReadError } from '@bg/firebase-api/project';
import { useSession } from '../../session';
import { isActiveProjectCurrent, useNetworkStore, useProjectStore } from '../../state/stores';
import { projectErrorMessage } from './mutations';

const unavailable = 'No se ha podido verificar este proyecto.';

export function useCanonicalProjectAccess(projectId: string) {
  const { uid } = useSession();
  const revision = sessionRevision();
  const dataRefresh = useNetworkStore((state) => state.dataRefreshVersion);
  const browserOnline = useNetworkStore((state) => state.browserOnline);
  const denial = useProjectStore((state) => state.projectReadDenials.get(projectId));
  const detail = useProjectStore((state) =>
    state.activeProject?.id === projectId ? state.activeProject : null,
  );
  const key = `${uid ?? ''}:${revision}:${projectId}`;
  const [result, setResult] = useState<{ key: string; error: string }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!uid || !projectId || !isSessionCurrent(uid, revision)) return;
    let active = true;
    const current = () => active && isSessionCurrent(uid, revision);
    void useProjectStore
      .getState()
      .loadProject(uid, projectId)
      .then(
        (project) => {
          if (current()) setResult({ key, error: project?.id === projectId ? '' : unavailable });
        },
        (error: unknown) => {
          if (current())
            setResult({
              key,
              error: projectErrorMessage(
                error instanceof ProjectReadError ? error : { code: firestoreErrorCode(error) },
                unavailable,
              ),
            });
        },
      );
    return () => {
      active = false;
    };
  }, [uid, revision, projectId, key, dataRefresh, browserOnline, attempt]);

  const loading = Boolean(!denial && uid && projectId && result?.key !== key);
  const verified = !denial && result?.key === key && !result.error;
  const project = verified ? detail : null;
  return {
    project,
    loading,
    error: denial?.message ?? (result?.key === key && result.error ? result.error : unavailable),
    canUse: () => verified && isActiveProjectCurrent(uid, revision, projectId),
    retry: () => {
      setResult(undefined);
      setAttempt((value) => value + 1);
    },
  };
}
