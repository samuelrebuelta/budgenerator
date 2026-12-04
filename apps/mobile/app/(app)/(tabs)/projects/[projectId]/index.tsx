import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { Stack, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { getMemoryResource, OfflineReadUnavailableError } from '@bg/app-core/memoryResourceCache';
import { isBrowserDisconnected } from '@bg/app-core/network';
import { isSessionCurrent, sessionRevision, sessionUid } from '@bg/app-core/session';
import type {
  Project,
  ProjectDetail,
  ProjectTask,
  ProjectWorkItem,
} from '@bg/domain/project/types';
import { firestoreErrorCode } from '@bg/firebase-api/firestorePort';
import { LegacyProjectReadError, ProjectReadError } from '@bg/firebase-api/project';
import { colors, spacing } from '@bg/ui-tokens';
import { LegacyProjectSummary } from '../../../../../src/features/projects/LegacyProjectSummary';
import { projectSubtitle, projectTitle } from '../../../../../src/features/projects/model';
import {
  haptic,
  projectErrorMessage,
  useProjectMutation,
} from '../../../../../src/features/projects/mutations';
import {
  projectWithPendingTasks,
  taskKey,
} from '../../../../../src/features/projects/offlineTasks';
import { ProjectSummaryCard } from '../../../../../src/features/projects/ProjectSummaryCard';
import { ProjectReceiptsEntry } from '../../../../../src/features/projects/ProjectReceipts';
import { SupplementsCard } from '../../../../../src/features/projects/SupplementsCard';
import { TaskSyncRetryNotice } from '../../../../../src/features/projects/TaskSyncRetryNotice';
import { TeamAssignmentsCard } from '../../../../../src/features/projects/TeamAssignmentsCard';
import { allowSavedMutation } from '../../../../../src/features/budgets/offline';
import { TaskRow, WorkItemHeader } from '../../../../../src/features/projects/WorkItemSection';
import { HeaderIconButton } from '../../../../../src/navigation/HeaderIconButton';
import { openAddressInMaps } from '../../../../../src/platform/maps';
import { useSession } from '../../../../../src/session';
import { qaDiagnosticsEnabled } from '../../../../../src/state/startupDiagnostics';
import {
  offlineTasks,
  useNetworkStore,
  useOfflineTasks,
  useProjectStore,
} from '../../../../../src/state/stores';
import { Button, LoadingScreen, Notice, Screen, Text, touchTarget } from '../../../../../src/ui';

interface Section {
  key: string;
  item: ProjectWorkItem;
  data: ProjectTask[];
}

type ProjectLoadResult = { key: string } & (
  { kind: 'loaded' | 'missing' } | { kind: 'failed'; error: unknown }
);

function projectLoadDiagnostic(result: ProjectLoadResult | null) {
  if (!result || !qaDiagnosticsEnabled()) return null;
  if (result.kind === 'missing') return 'project.detail · root/missing';
  if (result.kind !== 'failed') return null;
  const reason = result.error;
  const error = reason instanceof OfflineReadUnavailableError ? reason.cause : reason;
  const detail =
    error instanceof ProjectReadError
      ? `${error.stage}/${error.code}`
      : reason instanceof OfflineReadUnavailableError && error === undefined
        ? 'cache/offline'
        : `load/${firestoreErrorCode(error)}`;
  return `project.detail · ${detail}`;
}

/** «Editar nombre y cliente»: offline the sheet does not open (BG-012 toast, as every mutation). */
function openEdit(projectId: string, push: ReturnType<typeof useRouter>['push']) {
  if (!allowSavedMutation()) {
    haptic('warning');
    return;
  }
  push({ pathname: '/projects/[projectId]/edit', params: { projectId } });
}

/**
 * Project detail (web `ProjectDetailPage`): summary with progress and dates, one section per active
 * chapter with its items to mark (haptic after each transaction), supplements and their voids, and
 * the progress history sheet, the «Editar nombre y cliente» sheet and the team assigned to the
 * project. Only individual tasks can be changed without connection (D4).
 */
export default function ProjectScreen() {
  const router = useRouter();
  const focused = useIsFocused();
  const { projectId = '' } = useLocalSearchParams<{ projectId: string }>();
  const { uid } = useSession();
  const revision = sessionRevision();
  const activeProject = useProjectStore((state) => state.activeProject);
  const denial = useProjectStore((state) => state.projectReadDenials.get(projectId));
  const online = useNetworkStore((state) => state.online);
  const browserOnline = useNetworkStore((state) => state.browserOnline);
  const dataRefreshVersion = useNetworkStore((state) => state.dataRefreshVersion);
  const { busy, error: actionError, run, toggleTask, canMutate } = useProjectMutation(projectId);
  const ops = useOfflineTasks((state) => state.ops);
  const syncError = useOfflineTasks((state) => state.error);
  const syncFailed = useOfflineTasks((state) => state.syncFailed);
  const syncRefreshVersion = useOfflineTasks((state) => state.refreshVersion);
  const notice = useOfflineTasks((state) => state.notices[projectId]);
  const [loadResult, setLoadResult] = useState<ProjectLoadResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${uid ?? ''}:${revision}:${projectId}`;
  const lastSyncRefresh = useRef({ key: requestKey, version: syncRefreshVersion });
  const loadGeneration = useRef(0);
  const cached = uid
    ? getMemoryResource<ProjectDetail | null>(`private:${uid}:project:${projectId}`)
    : undefined;
  const base = denial ? null : activeProject?.id === projectId ? activeProject : (cached ?? null);
  const verifiedLegacy = uid
    ? getMemoryResource<Project>(`private:${uid}:project-legacy:${projectId}`)
    : undefined;
  const projection = useMemo(
    () => (base ? projectWithPendingTasks(base, Object.values(ops)) : null),
    [base, ops],
  );
  const project = projection?.project ?? null;
  const pending = Object.values(ops).some((op) => op.projectId === projectId);
  const localResult = loadResult?.key === requestKey ? loadResult : null;
  const result: ProjectLoadResult | null = denial
    ? { key: requestKey, kind: 'failed', error: denial }
    : !verifiedLegacy &&
        localResult?.kind === 'failed' &&
        localResult.error instanceof LegacyProjectReadError
      ? null
      : localResult;
  const loading = Boolean(online && uid && projectId && !result && !project);
  const failure = result?.kind === 'failed' ? result.error : null;
  const legacy = failure instanceof LegacyProjectReadError ? verifiedLegacy : null;
  const loadError =
    result?.kind === 'failed' && !legacy
      ? projectErrorMessage(
          failure instanceof ProjectReadError || failure instanceof OfflineReadUnavailableError
            ? failure
            : { code: firestoreErrorCode(failure) },
          'No se ha podido cargar el proyecto. Vuelve a intentarlo.',
        )
      : '';
  const diagnostic = projectLoadDiagnostic(result);
  const diagnosticLine = diagnostic ? (
    <Text tone="muted" variant="caption" selectable>
      {diagnostic}
    </Text>
  ) : null;
  const offlineMessage =
    'El contenido de este proyecto aún no está disponible en esta sesión. Conéctate a internet para abrirlo.';
  const retry = () => {
    setLoadResult(null);
    setAttempt((value) => value + 1);
  };

  const load = useCallback(() => {
    if (!uid || uid !== sessionUid() || !projectId) return;
    let active = true;
    const generation = ++loadGeneration.current;
    const current = () =>
      active && generation === loadGeneration.current && isSessionCurrent(uid, revision);
    void useProjectStore
      .getState()
      .loadProject(uid, projectId)
      .then((result) => {
        if (current()) setLoadResult({ key: requestKey, kind: result ? 'loaded' : 'missing' });
      })
      .catch((reason: unknown) => {
        if (current()) setLoadResult({ key: requestKey, kind: 'failed', error: reason });
      });
    return () => {
      active = false;
    };
  }, [uid, projectId, requestKey, revision]);

  useEffect(load, [load, attempt, dataRefreshVersion]);

  useEffect(() => {
    if (lastSyncRefresh.current.key !== requestKey) {
      lastSyncRefresh.current = { key: requestKey, version: syncRefreshVersion };
      return;
    }
    if (
      !focused ||
      !online ||
      !browserOnline ||
      isBrowserDisconnected() ||
      !uid ||
      uid !== sessionUid()
    )
      return;
    if (lastSyncRefresh.current.version >= syncRefreshVersion) return;
    lastSyncRefresh.current.version = syncRefreshVersion;
    return load();
  }, [online, browserOnline, focused, load, requestKey, syncRefreshVersion, uid]);

  const sections = useMemo<Section[]>(
    () =>
      (project?.workItems ?? [])
        .filter((item) => !item.voidedAt)
        .map((item) => ({ key: item.id, item, data: item.tasks })),
    [project?.workItems],
  );

  const conflictNotice = notice ? (
    <View>
      <Notice tone="warning" testID="project-task-sync-notice">
        {notice}
      </Notice>
      <Button
        label="Entendido"
        variant="ghost"
        style={styles.noticeAction}
        onPress={() => offlineTasks.dismissNotice(projectId)}
      />
    </View>
  ) : null;

  if (loading)
    return (
      <>
        <Stack.Screen options={{ title: 'Proyecto' }} />
        {syncFailed ? (
          <Screen edges={[]}>
            <Text tone="muted">Cargando proyecto…</Text>
            <TaskSyncRetryNotice />
          </Screen>
        ) : (
          <LoadingScreen message="Cargando proyecto…" />
        )}
      </>
    );

  if (legacy)
    return (
      <>
        <Stack.Screen options={{ title: 'Proyecto' }} />
        <Screen edges={[]}>
          <LegacyProjectSummary project={legacy} />
          {legacy.id === projectId ? <ProjectReceiptsEntry projectId={projectId} /> : null}
          {diagnosticLine}
        </Screen>
      </>
    );

  if (!online && !project && !denial)
    return (
      <>
        <Stack.Screen options={{ title: 'Proyecto' }} />
        {conflictNotice || syncFailed || diagnostic || (loadError && browserOnline) ? (
          <Screen edges={[]}>
            {syncError ? <Notice tone="warning">{syncError}</Notice> : null}
            {!syncFailed && !conflictNotice ? (
              <Notice tone="warning" title="Sin conexión">
                {browserOnline && loadError ? loadError : offlineMessage}
              </Notice>
            ) : null}
            <TaskSyncRetryNotice />
            {conflictNotice}
            {diagnosticLine}
            {loadError && browserOnline ? (
              <Button label="Reintentar" variant="secondary" onPress={retry} />
            ) : null}
          </Screen>
        ) : (
          <LoadingScreen message={syncError ?? offlineMessage} />
        )}
      </>
    );

  if (loadError && !project)
    return (
      <>
        <Stack.Screen options={{ title: 'Proyecto' }} />
        <Screen edges={[]}>
          <Text variant="title" tone="strong">
            No se ha podido cargar el proyecto
          </Text>
          <Notice tone="danger" plain testID="project-load-error">
            {loadError}
          </Notice>
          {diagnosticLine}
          <TaskSyncRetryNotice />
          {conflictNotice}
          <Button label="Reintentar" variant="secondary" onPress={retry} />
          {failure instanceof ProjectReadError && failure.stage.startsWith('source.') ? (
            <ProjectReceiptsEntry projectId={projectId} />
          ) : null}
        </Screen>
      </>
    );

  if (!project)
    return (
      <>
        <Stack.Screen options={{ title: 'Proyecto' }} />
        <Screen edges={[]}>
          <Text variant="title" tone="strong">
            Proyecto no disponible
          </Text>
          <Text tone="muted">No hemos encontrado este proyecto.</Text>
          {diagnosticLine}
          {syncError ? <Notice tone="warning">{syncError}</Notice> : null}
          <TaskSyncRetryNotice />
          {conflictNotice}
          <Button
            label="Volver a proyectos"
            variant="secondary"
            onPress={() => router.navigate('/projects')}
          />
        </Screen>
      </>
    );

  const store = useProjectStore.getState;
  const id = project.id;

  const header = (
    <View style={styles.header}>
      <View style={styles.titleBlock}>
        <Text variant="display" tone="strong">
          {projectTitle(project)}
        </Text>
        <Text tone="muted">{`${project.clientName || 'Cliente sin nombre'}${project.address && project.address !== project.title ? ` · ${project.address}` : ''}`}</Text>
        {project.address?.trim() ? (
          <View style={styles.mapAction}>
            <Button
              label="Abrir en Mapas"
              icon="map-pin"
              variant="ghost"
              onPress={() => void openAddressInMaps(project.address)}
              testID="project-open-maps"
            />
          </View>
        ) : null}
      </View>
      {!online ? (
        <Notice tone="warning" title="Sin conexión" icon="wifi-off" testID="project-offline-notice">
          {syncFailed
            ? 'Puedes seguir marcando partidas. El resto de acciones necesita conexión.'
            : 'Puedes seguir marcando partidas. Se sincronizarán al recuperar la conexión. El resto de acciones necesita conexión.'}
        </Notice>
      ) : null}
      {actionError || loadError ? (
        <Notice tone="danger" plain testID="project-action-error">
          {actionError || loadError}
        </Notice>
      ) : null}
      {diagnosticLine}
      {loadError && browserOnline ? (
        <Button label="Reintentar" variant="secondary" onPress={retry} />
      ) : null}
      {syncError ? (
        <Notice tone="warning" testID="project-task-sync-error">
          {syncError}
        </Notice>
      ) : null}
      <TaskSyncRetryNotice />
      {conflictNotice}
      <ProjectSummaryCard
        project={project}
        busy={busy}
        pending={pending}
        online={online}
        onEstimatedEndDate={(date) =>
          void run('date:estimated-end', () => store().setEstimatedEndDate(id, date), {
            progressProjectId: id,
          })
        }
      />
      {uid && id === projectId && isSessionCurrent(uid, revision) ? (
        <ProjectReceiptsEntry projectId={id} />
      ) : null}
      <View style={styles.sectionTitle}>
        <Text variant="title" tone="strong">
          Capítulos de trabajo
        </Text>
        <Text variant="label" tone="muted" weight="regular">
          {`${sections.length} capítulos · ${project.totalConcepts} partidas. Marca cada partida cuando esté terminada.`}
        </Text>
      </View>
    </View>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Proyecto',
          // Fixed size: a native header item does not measure a flexible row.
          headerRight: () => (
            <View style={styles.headerActions}>
              <HeaderIconButton
                icon="edit-3"
                label="Editar datos del proyecto"
                onPress={() => openEdit(id, router.push)}
                testID="project-edit"
              />
              <HeaderIconButton
                icon="trending-up"
                label="Ver progreso del proyecto"
                onPress={() =>
                  router.push({
                    pathname: '/projects/[projectId]/history',
                    params: { projectId: id },
                  })
                }
              />
            </View>
          ),
        }}
      />
      <SectionList
        sections={sections}
        keyExtractor={(task) => task.id}
        renderSectionHeader={({ section }) => (
          <WorkItemHeader
            online={online}
            item={section.item}
            mode={project.mode}
            busy={busy}
            onComplete={() =>
              void run(
                `work:${section.item.id}`,
                () => store().completeWorkItem(id, section.item.id),
                {
                  feedback: 'success',
                  progressProjectId: id,
                },
              )
            }
            onCompletionDate={(date) =>
              void run(
                `date:work:${section.item.id}`,
                () => store().setWorkItemCompletionDate(id, section.item.id, date),
                { progressProjectId: id },
              )
            }
          />
        )}
        renderItem={({ item: task, section, index }) => (
          <TaskRow
            online={online}
            item={section.item}
            task={task}
            last={index === section.data.length - 1}
            busy={busy}
            pending={
              projection?.pendingTaskKeys.has(taskKey(id, section.item.id, task.id)) ?? false
            }
            onToggle={() => toggleTask(id, section.item.id, task.id, !!task.completedAt)}
            onCompletionDate={(date) =>
              void run(
                `date:task:${section.item.id}:${task.id}`,
                () => store().setTaskCompletionDate(id, section.item.id, task.id, date),
                { progressProjectId: id },
              )
            }
          />
        )}
        ListHeaderComponent={header}
        ListFooterComponent={
          <View style={styles.footer}>
            <TeamAssignmentsCard
              project={project}
              busy={busy}
              onRemove={(assignmentId) =>
                void run(assignmentId, () => store().removeAssignment(id, assignmentId), {
                  feedback: 'selection',
                  fallback: 'No se ha podido actualizar la asignación.',
                })
              }
            />
            <SupplementsCard project={project} busy={busy} canMutate={() => canMutate(id)} />
          </View>
        }
        accessibilityLabel={projectSubtitle(project)}
        stickySectionHeadersEnabled={false}
        contentInsetAdjustmentBehavior="automatic"
        style={styles.list}
        contentContainerStyle={styles.content}
        testID="project-detail"
      />
    </>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingBottom: spacing[12] },
  header: { padding: spacing[4], paddingBottom: 0, gap: spacing[4] },
  titleBlock: { gap: spacing[1] },
  mapAction: { alignItems: 'flex-start' },
  noticeAction: { alignSelf: 'flex-start' },
  sectionTitle: { gap: spacing[1], marginTop: spacing[2] },
  footer: { padding: spacing[4], paddingTop: spacing[6], gap: spacing[4] },
  headerActions: { flexDirection: 'row', width: touchTarget * 2, height: touchTarget },
});
