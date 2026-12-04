import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { catalogView } from '@bg/domain/catalog/record';
import { toUserMessage } from '@bg/domain/lib/errors';
import { useCatalogStore } from '../../state/stores';
import { Button, Notice, Screen, Text, TextField } from '../../ui';
import { allowMenuMutation } from '../account/menuMutations';
import { UnitPicker } from '../budgets/UnitPicker';
import { marginLabel, parseNonNegative } from './model';

export function CatalogItemScreen() {
  const router = useRouter();
  const { partId, conceptId } = useLocalSearchParams<{ partId?: string; conceptId?: string }>();
  const record = useCatalogStore((state) => state.record);
  const part = record
    ? catalogView(record).parts.find((chapter) => chapter.id === partId)
    : undefined;
  const concept = part?.concepts.find((item) => item.id === conceptId);
  const [description, setDescription] = useState(concept?.description ?? '');
  const [unit, setUnit] = useState(concept?.unit ?? 'ud');
  const [costInput, setCost] = useState(String(concept?.cost ?? 0));
  const [priceInput, setPrice] = useState(String(concept?.basePrice ?? 0));
  const [error, setError] = useState('');
  const cost = parseNonNegative(costInput);
  const pvp = parseNonNegative(priceInput);
  const valid = description.trim() && cost !== null && pvp !== null;
  const back = () => router.dismissTo('/menu/catalog');

  const save = () => {
    if (!part || !valid || cost === null || pvp === null || !allowMenuMutation()) return;
    const input = { description: description.trim(), unit, cost };
    try {
      const store = useCatalogStore.getState();
      if (concept)
        store.updateConcept(part.id, concept.id, {
          ...input,
          ...(concept.composed ? {} : { basePrice: pvp }),
        });
      else store.addConcept(part.id, { ...input, basePrice: pvp });
      back();
    } catch (reason) {
      setError(toUserMessage(reason, 'No se ha podido guardar la partida.'));
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: conceptId ? 'Editar partida' : 'Añadir partida' }} />
      {!part || (conceptId && !concept) ? (
        <Notice tone="warning" title="Partida no disponible" />
      ) : (
        <>
          <Text tone="muted">{part.name}</Text>
          <TextField
            label="Descripción"
            value={description}
            onChangeText={setDescription}
            autoCapitalize="sentences"
          />
          <UnitPicker value={unit} onChange={setUnit} />
          <TextField
            label="Coste"
            keyboardType="decimal-pad"
            value={costInput}
            onChangeText={setCost}
          />
          <TextField
            label="PVP"
            keyboardType="decimal-pad"
            value={priceInput}
            onChangeText={setPrice}
            editable={!concept?.composed}
            hint={
              concept?.composed
                ? 'El PVP se calcula con la descomposición de la partida.'
                : undefined
            }
          />
          {cost === null || pvp === null ? (
            <Notice plain tone="danger">
              Introduce un coste y un PVP iguales o mayores que cero.
            </Notice>
          ) : (
            <Text tone="muted">{`Margen comercial: ${marginLabel(pvp, cost)}`}</Text>
          )}
          {error ? (
            <Notice plain tone="danger">
              {error}
            </Notice>
          ) : null}
          <Button label="Guardar partida" disabled={!valid} onPress={save} />
        </>
      )}
      <Button label="Cancelar" variant="ghost" onPress={back} />
    </Screen>
  );
}
