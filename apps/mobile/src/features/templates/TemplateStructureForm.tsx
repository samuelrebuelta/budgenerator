import { useState } from 'react';
import {
  addChapter,
  addItem,
  renameChapter,
  updateItem,
  type ConstructionDocument,
} from '@bg/domain/construction-document';
import { toUserMessage } from '@bg/domain/lib/errors';
import type { BudgetTask, WorkItem } from '@bg/domain/types';
import { Button, Notice, TextField } from '../../ui';
import { UnitPicker } from '../budgets/UnitPicker';
import { parseNonNegative } from '../catalog/model';

export type StructureEdit =
  { kind: 'chapter'; chapter?: WorkItem } | { kind: 'item'; chapterId: string; item?: BudgetTask };

/** Local changes only. The template editor guards the remote save separately. */
export function TemplateStructureForm({
  edit,
  document,
  onApply,
  onCancel,
}: {
  edit: StructureEdit;
  document: ConstructionDocument;
  onApply: (value: ConstructionDocument) => void;
  onCancel: () => void;
}) {
  const item = edit.kind === 'item' ? edit.item : undefined;
  const [name, setName] = useState(
    (edit.kind === 'chapter' ? edit.chapter?.name : item?.description) ?? '',
  );
  const [unit, setUnit] = useState(item?.unit ?? 'ud');
  const [quantityInput, setQuantity] = useState(String(item?.quantity ?? 1));
  const [priceInput, setPrice] = useState(String(item?.price ?? 0));
  const [costInput, setCost] = useState(String(item?.cost ?? 0));
  const [error, setError] = useState('');
  const quantity = parseNonNegative(quantityInput);
  const price = parseNonNegative(priceInput);
  const cost = parseNonNegative(costInput);
  const validNumbers = quantity !== null && price !== null && cost !== null;
  const valid = name.trim() && (edit.kind === 'chapter' || validNumbers);

  const apply = () => {
    if (!valid) return;
    try {
      if (edit.kind === 'chapter') {
        onApply(
          edit.chapter
            ? renameChapter(document, edit.chapter.id, name.trim())
            : addChapter(document, name.trim()).document,
        );
      } else if (validNumbers) {
        const patch = {
          description: name.trim(),
          unit,
          cost,
          ...(item?.composed ? {} : { price }),
          ...(item?.measured ? {} : { quantity }),
        };
        onApply(
          item
            ? updateItem(document, item.id, patch)
            : addItem(document, edit.chapterId, patch).document,
        );
      }
    } catch (reason) {
      setError(toUserMessage(reason, 'No se ha podido actualizar la estructura.'));
    }
  };

  return (
    <>
      <TextField
        label={edit.kind === 'chapter' ? 'Nombre del capítulo' : 'Descripción'}
        value={name}
        onChangeText={setName}
        autoCapitalize="sentences"
      />
      {edit.kind === 'item' ? (
        <>
          <UnitPicker value={unit} onChange={setUnit} />
          <TextField
            label="Cantidad"
            keyboardType="decimal-pad"
            value={quantityInput}
            onChangeText={setQuantity}
            editable={!item?.measured}
            hint={
              item?.measured
                ? 'La cantidad se calcula con las mediciones de la partida.'
                : undefined
            }
          />
          <TextField
            label="Precio unitario"
            keyboardType="decimal-pad"
            value={priceInput}
            onChangeText={setPrice}
            editable={!item?.composed}
            hint={
              item?.composed
                ? 'El precio se calcula con la descomposición de la partida.'
                : undefined
            }
          />
          <TextField
            label="Coste"
            keyboardType="decimal-pad"
            value={costInput}
            onChangeText={setCost}
          />
          {!validNumbers ? (
            <Notice plain tone="danger">
              La cantidad, el precio y el coste deben ser iguales o mayores que cero.
            </Notice>
          ) : null}
        </>
      ) : null}
      {error ? (
        <Notice plain tone="danger">
          {error}
        </Notice>
      ) : null}
      <Button
        label={edit.kind === 'chapter' ? 'Aplicar capítulo' : 'Aplicar partida'}
        disabled={!valid}
        onPress={apply}
      />
      <Button label="Cancelar" variant="ghost" onPress={onCancel} />
    </>
  );
}
