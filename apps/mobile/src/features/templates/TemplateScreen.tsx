import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import {
  createEmptyDocument,
  documentTotals,
  projectWorkItems,
  removeNode,
  ROOT_CHAPTER_ID,
  updateBusiness,
  type ConstructionDocument,
} from '@bg/domain/construction-document';
import { formatQuantity, unitLabel } from '@bg/domain';
import { toUserMessage } from '@bg/domain/lib/errors';
import type { TemplateRecord } from '@bg/firebase-api/template';
import { colors, spacing } from '@bg/ui-tokens';
import { menuOnGlass } from '../../navigation/options';
import { useNetworkStore, useTemplateStore } from '../../state/stores';
import { Button, Card, Notice, Screen, Text, TextField } from '../../ui';
import { allowMenuMutation } from '../account/menuMutations';
import { TemplateBc3CopyAction } from '../bc3-export/SavedBc3CopyActions';
import { TemplateStructureForm, type StructureEdit } from './TemplateStructureForm';

export function TemplateScreen() {
  const router = useRouter();
  const { templateId } = useLocalSearchParams<{ templateId: string }>();
  const loaded = useTemplateStore((state) => state.loaded);
  const record = useTemplateStore((state) =>
    state.templates.find((item) => item.id === templateId),
  );
  const online = useNetworkStore((state) => state.online);

  if (record || templateId === 'new') return <TemplateEditor key={templateId} record={record} />;
  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      {!loaded && online ? (
        <ActivityIndicator color={colors.primary} accessibilityLabel="Cargando plantilla" />
      ) : (
        <Notice tone="warning" title={!loaded ? 'Sin conexión' : 'Plantilla no disponible'}>
          {!loaded ? 'Conéctate para cargar esta plantilla.' : 'Puede que se haya eliminado.'}
        </Notice>
      )}
      <Button
        label="Volver a plantillas"
        variant="secondary"
        onPress={() => router.dismissTo('/menu/templates')}
      />
    </Screen>
  );
}

function TemplateEditor({ record }: { record?: TemplateRecord }) {
  const router = useRouter();
  // loadTemplateForEditing uses the shared budget draft slot. A local BC3 document keeps that
  // slot intact while editing, including when a budget already has unsaved changes.
  const [original] = useState(() => record?.document ?? createEmptyDocument('template'));
  const [revision] = useState(record?.revision);
  const [document, setDocument] = useState(original);
  const [name, setName] = useState(original.business.name);
  const [edit, setEdit] = useState<StructureEdit>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [discarded, setDiscarded] = useState(false);
  const [error, setError] = useState('');
  const dirty = document !== original || name !== original.business.name || !!edit;

  usePreventRemove(!saved && !discarded && dirty, ({ repeat }) => {
    Alert.alert('¿Salir sin guardar?', 'Perderás los cambios de esta plantilla.', [
      { text: 'Seguir editando', style: 'cancel' },
      {
        text: 'Salir sin guardar',
        style: 'destructive',
        onPress: () => {
          setDiscarded(true);
          repeat();
        },
      },
    ]);
  });

  useEffect(() => {
    if (saved) router.dismissTo('/menu/templates');
  }, [saved, router]);

  const save = async () => {
    if (saving || !name.trim() || !allowMenuMutation()) return;
    setSaving(true);
    setError('');
    try {
      const next = updateBusiness(document, { name: name.trim() });
      if (!documentTotals(next).valid)
        throw new Error('Revisa las cantidades y los precios de las partidas.');
      const store = useTemplateStore.getState();
      if (record) {
        if (store.templates.find((item) => item.id === record.id)?.revision !== revision) {
          throw new Error(
            'Esta plantilla ha cambiado en otro dispositivo. Vuelve a abrirla para editar la versión actual.',
          );
        }
        await store.updateTemplate(record.id, next);
      } else await store.createTemplateFrom(next, name.trim());
      setSaved(true);
    } catch (reason) {
      setError(toUserMessage(reason, 'No se ha podido guardar la plantilla.'));
    } finally {
      setSaving(false);
    }
  };

  const remove = (id: string, label: string, chapter: boolean) =>
    Alert.alert(
      chapter ? '¿Quitar capítulo de la plantilla?' : '¿Quitar partida de la plantilla?',
      chapter
        ? `Se quitará «${label}» y toda su estructura al guardar.`
        : `Se quitará «${label}» al guardar.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Quitar',
          style: 'destructive',
          onPress: () => setDocument((previous) => removeNode(previous, id)),
        },
      ],
    );

  const apply = (next: ConstructionDocument) => {
    setDocument(next);
    setEdit(undefined);
    setError('');
  };

  const chapters = projectWorkItems(document);
  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      <Stack.Screen
        options={{
          title: edit
            ? edit.kind === 'chapter'
              ? 'Capítulo'
              : 'Partida'
            : record
              ? 'Editar plantilla'
              : 'Crear plantilla',
        }}
      />
      {edit ? (
        <TemplateStructureForm
          edit={edit}
          document={document}
          onApply={apply}
          onCancel={() => setEdit(undefined)}
        />
      ) : (
        <>
          <Text tone="muted">
            Define la estructura que copiarás a los presupuestos. No incluye datos del cliente.
          </Text>
          <TextField
            label="Nombre de la plantilla"
            value={name}
            onChangeText={setName}
            autoCapitalize="sentences"
            editable={!saving}
          />
          <View style={styles.actions}>
            <Button
              label="Añadir capítulo"
              variant="secondary"
              icon="plus"
              disabled={saving}
              onPress={() => setEdit({ kind: 'chapter' })}
            />
          </View>
          {chapters.map((chapter) => (
            <Card key={chapter.id} style={styles.group}>
              <Text variant="title" tone="strong" accessibilityRole="header">
                {chapter.name}
              </Text>
              <View style={styles.actions}>
                <Button
                  label="Añadir partida"
                  accessibilityHint={chapter.name}
                  variant="link"
                  icon="plus"
                  disabled={saving}
                  onPress={() => setEdit({ kind: 'item', chapterId: chapter.id })}
                />
                {chapter.id !== ROOT_CHAPTER_ID ? (
                  <>
                    <Button
                      label="Renombrar"
                      accessibilityHint={chapter.name}
                      variant="ghost"
                      disabled={saving}
                      onPress={() => setEdit({ kind: 'chapter', chapter })}
                    />
                    <Button
                      label="Quitar capítulo"
                      accessibilityHint={chapter.name}
                      variant="ghost"
                      disabled={saving}
                      onPress={() => remove(chapter.id, chapter.name, true)}
                    />
                  </>
                ) : null}
              </View>
              {chapter.tasks.map((item) => (
                <View key={item.id} style={styles.item}>
                  <Text weight="semibold">{item.description || 'Partida sin descripción'}</Text>
                  <Text
                    variant="caption"
                    tone="muted"
                  >{`${formatQuantity(item.quantity)} ${unitLabel(item.unit)}`}</Text>
                  <View style={styles.actions}>
                    <Button
                      label="Editar partida"
                      accessibilityHint={item.description}
                      variant="link"
                      disabled={saving}
                      onPress={() => setEdit({ kind: 'item', chapterId: chapter.id, item })}
                    />
                    <Button
                      label="Quitar partida"
                      accessibilityHint={item.description}
                      variant="ghost"
                      disabled={saving}
                      onPress={() => remove(item.id, item.description, false)}
                    />
                  </View>
                </View>
              ))}
            </Card>
          ))}
          {error ? (
            <Notice tone="danger" plain>
              {error}
            </Notice>
          ) : null}
          <Button
            label="Guardar plantilla"
            disabled={!name.trim()}
            loading={saving}
            onPress={() => void save()}
          />
          {record &&
          record.id !== 'new' &&
          record.revision === revision &&
          record.document === original &&
          !dirty &&
          !saving &&
          !saved &&
          !discarded ? (
            <TemplateBc3CopyAction record={record} />
          ) : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1] },
  item: {
    gap: spacing[1],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing[2],
  },
});
