import { StyleSheet } from 'react-native';
import { formatEuros } from '@bg/domain';
import type { Project } from '@bg/domain/project/types';
import { spacing } from '@bg/ui-tokens';
import { Card, Notice, Text } from '../../ui';
import { formatProjectDate, projectTitle } from './model';
import { ProjectStatusBadge } from './ProjectStatusBadge';

export function LegacyProjectSummary({ project }: { project: Project }) {
  return (
    <Card style={styles.card} testID="project-legacy-summary">
      <Notice tone="info" title="Proyecto anterior · solo resumen">
        Las partidas de este proyecto no se pueden consultar ni editar desde la app.
      </Notice>
      <Text variant="title" tone="strong">
        {projectTitle(project)}
      </Text>
      {project.clientName ? <Text tone="muted">{project.clientName}</Text> : null}
      {project.address && project.address !== project.title ? (
        <Text tone="muted">{project.address}</Text>
      ) : null}
      <Text tone="muted">{`Aceptado el ${formatProjectDate(project.acceptedAt)}`}</Text>
      <ProjectStatusBadge status={project.status} />
      <Text tone="muted">{`Avance registrado: ${project.percent}%`}</Text>
      <Text tone="muted">Total actualizado · IVA incluido</Text>
      <Text weight="semibold">{formatEuros(project.updatedTotal ?? project.total)}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[2] },
});
