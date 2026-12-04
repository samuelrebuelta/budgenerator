import { useLocalSearchParams, useRoute } from 'expo-router';
import { ProjectReceiptsRoute } from '../../../../../src/features/projects/ProjectReceipts';

export default function ProjectReceiptsScreen() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const { key } = useRoute();
  return (
    <ProjectReceiptsRoute
      projectId={typeof projectId === 'string' ? projectId : ''}
      routeKey={key}
    />
  );
}
