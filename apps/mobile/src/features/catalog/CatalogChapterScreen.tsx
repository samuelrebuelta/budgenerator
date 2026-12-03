import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { catalogView } from '@bg/domain/catalog/record';
import { normalizeText, ROOT_CHAPTER_ID } from '@bg/domain/construction-document';
import { toUserMessage } from '@bg/domain/lib/errors';
import { useCatalogStore } from '../../state/stores';
import { Button, Notice, Screen, TextField } from '../../ui';
import { allowMenuMutation } from '../account/menuMutations';

export function CatalogChapterScreen() {
  const router = useRouter();
  const { partId } = useLocalSearchParams<{ partId?: string }>();
  const record = useCatalogStore((state) => state.record);
  const parts = record ? catalogView(record).parts : [];
  const chapter = parts.find((part) => part.id === partId && part.id !== ROOT_CHAPTER_ID);
  const [name, setName] = useState(chapter?.name ?? '');
  const [error, setError] = useState('');
  const back = () => router.dismissTo('/menu/catalog');

  const save = () => {
    const title = name.trim();
    if (!title || !allowMenuMutation()) return;
    if (
      parts.some((part) => part.id !== partId && normalizeText(part.name) === normalizeText(title))
    ) {
      setError('Ya existe un capítulo con ese nombre.');
      return;
    }
    try {
      const store = useCatalogStore.getState();
      if (chapter) store.renamePart(chapter.id, title);
      else store.addPart(title);
      back();
    } catch (reason) {
      setError(toUserMessage(reason, 'No se ha podido guardar el capítulo.'));
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: partId ? 'Renombrar capítulo' : 'Añadir capítulo' }} />
      {!record || (partId && !chapter) ? (
        <Notice tone="warning" title="Capítulo no disponible" />
      ) : (
        <>
          <TextField
            label="Nombre del capítulo"
            value={name}
            onChangeText={setName}
            autoCapitalize="sentences"
            returnKeyType="done"
            onSubmitEditing={save}
          />
          {error ? (
            <Notice plain tone="danger">
              {error}
            </Notice>
          ) : null}
          <Button label="Guardar capítulo" disabled={!name.trim()} onPress={save} />
        </>
      )}
      <Button label="Cancelar" variant="ghost" onPress={back} />
    </Screen>
  );
}
