import type { ReactNode } from 'react';
import { useRouter } from 'expo-router';
import type { ProjectDetail } from '@bg/domain/project/types';
import { Button, LoadingScreen, Notice, Screen } from '../../ui';
import { useCanonicalProjectAccess } from './useCanonicalProjectAccess';

export function CanonicalProjectSheet({
  projectId,
  children,
}: {
  projectId: string;
  children: (project: ProjectDetail) => ReactNode;
}) {
  const router = useRouter();
  const { project, loading, error, retry } = useCanonicalProjectAccess(projectId);
  if (project) return children(project);
  if (loading) return <LoadingScreen message="Verificando proyecto…" />;
  return (
    <Screen edges={[]}>
      <Notice tone="warning" testID="project-sheet-unavailable">
        {error}
      </Notice>
      <Button label="Reintentar" variant="secondary" onPress={retry} />
      <Button label="Cerrar" variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
