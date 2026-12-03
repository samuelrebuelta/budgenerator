import { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { projectWorkItems, ROOT_CHAPTER_ID } from '@bg/domain/construction-document';
import { toUserMessage } from '@bg/domain/lib/errors';
import type { TemplateRecord } from '@bg/firebase-api/template';
import { colors, spacing } from '@bg/ui-tokens';
import { menuOnGlass } from '../../navigation/options';
import { isLocalBc3ImportEnabled } from '../../platform/firebase';
import { useSession } from '../../session';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import {
  useBudgetStore,
  useNetworkStore,
  useTemplateStore,
  useUserStore,
} from '../../state/stores';
import { Button, Card, Notice, Screen, Text } from '../../ui';
import { allowMenuMutation } from '../account/menuMutations';
import { BudgetLimitReached } from '../budgets/BudgetLimitReached';
import { confirmDraftReplacement, useBudgetFocus } from '../budgets/editing';
import { draftHasContent } from '../budgets/model';
import { countLabel } from '../catalog/model';
import { TemplateBc3Import } from './TemplateBc3Import';

export function TemplatesScreen() {
  const router = useRouter();
  const { uid } = useSession();
  const templates = useTemplateStore((state) => state.templates);
  const loaded = useTemplateStore((state) => state.loaded);
  const online = useNetworkStore((state) => state.online);
  const [limit, setLimit] = useState<number | null>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  const captureFocus = useBudgetFocus('templates:budget');

  const openTemplate = (templateId: string) =>
    router.push({ pathname: '/menu/template/[templateId]', params: { templateId } });

  const startFromTemplate = (record: TemplateRecord) => {
    if (!uid) return;
    const revision = sessionRevision();
    const user = useUserStore.getState();
    if (!user.canCreateBudget()) {
      setLimit(user.userData ? (user.userData.totalBudgetsCreated ?? 0) : null);
      return;
    }
    const focused = captureFocus();
    confirmDraftReplacement(
      (proof) => {
        useBudgetStore.getState().startDraftFromTemplate(record, proof);
        router.dismissTo({ pathname: '/budgets/[budgetId]', params: { budgetId: 'new' } });
      },
      setError,
      () => isSessionCurrent(uid, revision) && focused(),
      draftHasContent(useBudgetStore.getState().draft),
    );
  };

  const remove = (record: TemplateRecord) => {
    if (busy || !allowMenuMutation()) return;
    Alert.alert(
      '¿Eliminar plantilla?',
      `Se eliminará «${record.document.business.name}». Los presupuestos creados a partir de ella no se modificarán.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: () => {
            if (!allowMenuMutation()) return;
            setBusy(record.id);
            setError('');
            void useTemplateStore
              .getState()
              .removeTemplate(record.id)
              .catch((reason: unknown) =>
                setError(toUserMessage(reason, 'No se ha podido eliminar la plantilla.')),
              )
              .finally(() => setBusy(undefined));
          },
        },
      ],
    );
  };

  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      <Text tone="muted">Reutiliza capítulos y partidas en tus próximos presupuestos.</Text>
      {!loaded && !online ? (
        <Notice tone="warning" title="Sin conexión">
          Conéctate para cargar tus plantillas.
        </Notice>
      ) : null}
      {!loaded && online ? (
        <ActivityIndicator accessibilityLabel="Cargando plantillas" color={colors.primary} />
      ) : null}
      {loaded ? (
        <Button label="Crear plantilla" icon="plus" onPress={() => openTemplate('new')} />
      ) : null}
      {uid && isLocalBc3ImportEnabled() ? (
        <TemplateBc3Import key={`${uid}:${sessionRevision()}`} uid={uid} />
      ) : null}
      {limit !== undefined ? (
        <Card style={styles.group}>
          <BudgetLimitReached totalBudgetsCreated={limit} />
          <Button label="Cerrar aviso" variant="secondary" onPress={() => setLimit(undefined)} />
        </Card>
      ) : null}
      {error ? (
        <Notice tone="danger" plain>
          {error}
        </Notice>
      ) : null}
      {loaded && !templates.length ? (
        <Notice title="Aún no tienes plantillas">
          Crea una desde aquí o guarda la estructura de un presupuesto existente.
        </Notice>
      ) : null}
      {templates.map((record) => {
        const parts = projectWorkItems(record.document);
        const chapters = parts.filter((part) => part.id !== ROOT_CHAPTER_ID).length;
        const items = parts.reduce((total, part) => total + part.tasks.length, 0);
        const { name } = record.document.business;
        return (
          <Card key={record.id} style={styles.group}>
            <Text variant="title" tone="strong" accessibilityRole="header">
              {name}
            </Text>
            <Text
              tone="muted"
              variant="label"
              weight="regular"
            >{`${countLabel(chapters, 'capítulo', 'capítulos')} · ${countLabel(items, 'partida', 'partidas')}`}</Text>
            <Button
              label="Usar plantilla"
              accessibilityHint={name}
              variant="secondary"
              icon="copy"
              onPress={() => startFromTemplate(record)}
            />
            <View style={styles.actions}>
              <Button
                label="Editar plantilla"
                accessibilityHint={name}
                variant="link"
                onPress={() => openTemplate(record.id)}
              />
              <Button
                label="Eliminar plantilla"
                accessibilityHint={name}
                variant="ghost"
                loading={busy === record.id}
                disabled={busy !== undefined}
                onPress={() => remove(record)}
              />
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1] },
});
