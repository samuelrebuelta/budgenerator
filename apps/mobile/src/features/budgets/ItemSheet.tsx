import { useMemo, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { KeyboardAwareScrollView, KeyboardToolbar } from 'react-native-keyboard-controller';
import { decimal, formatEuros, unitLabel, unitPrice } from '@bg/domain';
import { catalogView, type CatalogRecord } from '@bg/domain/catalog/record';
import { searchTariffs } from '@bg/domain/catalog/search';
import type { ItemInput } from '@bg/domain/construction-document';
import { t } from '@bg/domain/i18n';
import type { Budget } from '@bg/domain/types';
import { colors, spacing } from '@bg/ui-tokens';
import { HeaderIconButton } from '../../navigation/HeaderIconButton';
import { Button, Card, ListGroup, ListRow, Text, TextField } from '../../ui';
import { itemAmount, multiplierOf } from './model';
import type { BudgetSheetNavigation } from './sheetPorts';
import { UnitPicker } from './UnitPicker';

/** Text of a number field: what the user typed, or the stored value when it changed elsewhere. */
const numberText = (value: number) => (value ? String(value).replace('.', ',') : '');

function useNumberText(value: number) {
  const [text, setText] = useState(numberText(value));
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    if (decimal(text) !== value) setText(numberText(value));
  }
  return [text, setText] as const;
}

/**
 * Item sheet (one row of the web's `EditableRow`): description, quantity and price with the decimal
 * keyboard and the «anterior / siguiente / hecho» toolbar, unit, the amount from `@bg/domain` and
 * the chapter's catalog prices (web `CatalogSelector`). Measured quantities and composed prices are
 * read-only, as on the web; their lines are edited on the web for now.
 */
export function ItemSheet({
  chapterId,
  itemId,
  budget,
  readOnly,
  catalogRecord,
  captureConfirmation,
  close,
  updateTask,
  removeTask,
  applyCatalogConcept,
}: BudgetSheetNavigation & {
  chapterId: string;
  itemId: string;
  budget: Budget | undefined;
  readOnly: boolean;
  catalogRecord: CatalogRecord | null;
  updateTask(chapterId: string, itemId: string, patch: ItemInput): boolean | void;
  removeTask(chapterId: string, itemId: string): boolean;
  applyCatalogConcept(itemId: string, conceptId: string, partId?: string): void;
}) {
  const chapter = budget?.workItems.find((item) => item.id === chapterId);
  const task = chapter?.tasks.find((item) => item.id === itemId);
  const [quantity, setQuantity] = useNumberText(task?.quantity ?? 0);
  const [price, setPrice] = useNumberText(task?.price ?? 0);
  const [query, setQuery] = useState('');
  const catalog = useMemo(
    () => (catalogRecord ? catalogView(catalogRecord) : null),
    [catalogRecord],
  );
  const partId =
    chapter?.catalogPartId ?? catalog?.parts.find((part) => part.name === chapter?.name)?.id;
  const tariffs = useMemo(
    () => (catalog && partId ? catalog.tariffs.filter((tariff) => tariff.partId === partId) : []),
    [catalog, partId],
  );
  const results = useMemo(() => searchTariffs(tariffs, query).slice(0, 30), [tariffs, query]);

  if (!budget || !chapter || !task)
    return (
      <View style={styles.missing}>
        <Text tone="muted">Esta partida ya no existe.</Text>
        <Button label={t('common.close')} variant="secondary" onPress={close} />
      </View>
    );

  const update = (patch: ItemInput) => updateTask(chapter.id, task.id, patch);
  const multiplier = multiplierOf(budget);

  const remove = () => {
    const confirmation = captureConfirmation();
    Alert.alert('¿Eliminar partida?', 'Se quitará esta partida del presupuesto.', [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => {
          if (!confirmation.isCurrent()) return;
          if (removeTask(chapter.id, task.id)) close();
        },
      },
    ]);
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: readOnly ? 'Partida' : 'Editar partida',
          headerRight: () => (
            <HeaderIconButton icon="check" label="Hecho" onPress={close} testID="item-done" />
          ),
        }}
      />
      <KeyboardAwareScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={64}
        testID="item-sheet"
      >
        <Card style={styles.card}>
          <TextField
            label={t('common.description')}
            value={task.description}
            placeholder={t('common.description')}
            multiline
            autoCapitalize="sentences"
            autoCorrect
            editable={!readOnly}
            onChangeText={(description) => update({ description })}
            testID="item-description"
          />
          <View style={styles.row}>
            <View style={styles.half}>
              <TextField
                label="Cantidad"
                value={quantity}
                placeholder="0"
                keyboardType="decimal-pad"
                editable={!readOnly && !task.measured}
                hint={task.measured ? 'Calculada con las líneas de medición' : undefined}
                onChangeText={(text) => {
                  setQuantity(text);
                  if (update({ quantity: decimal(text) }) === false)
                    setQuantity(numberText(task.quantity));
                }}
                testID="item-quantity"
              />
            </View>
            <View style={styles.half}>
              <TextField
                label={multiplier > 1 ? 'Precio base (€)' : 'Precio (€)'}
                value={price}
                placeholder="0"
                keyboardType="decimal-pad"
                editable={!readOnly && !task.composed}
                hint={task.composed ? 'Calculado con la descomposición del precio' : undefined}
                onChangeText={(text) => {
                  setPrice(text);
                  if (update({ price: decimal(text) }) === false) setPrice(numberText(task.price));
                }}
                testID="item-price"
              />
            </View>
          </View>
          <UnitPicker value={task.unit} disabled={readOnly} onChange={(unit) => update({ unit })} />
          <View
            style={styles.amountRow}
            accessible
            accessibilityLabel={`${t('editor.amount')} ${formatEuros(itemAmount(budget, task))}`}
          >
            <Text variant="label" tone="muted">
              {t('editor.amount')}
              {multiplier > 1
                ? ` · ${formatEuros(unitPrice(task, multiplier))}/${unitLabel(task.unit)} con recargo`
                : ''}
            </Text>
            <Text variant="title" tone="strong" style={styles.tabular} testID="item-amount">
              {formatEuros(itemAmount(budget, task))}
            </Text>
          </View>
        </Card>

        {!readOnly && tariffs.length ? (
          <View style={styles.block}>
            <Text variant="label" weight="semibold" tone="muted">
              Aplicar tarifa del catálogo · {chapter.name}
            </Text>
            <TextField
              label="Buscar partidas del capítulo"
              hideLabel
              value={query}
              placeholder="Buscar partida"
              onChangeText={setQuery}
              returnKeyType="search"
            />
            {results.length ? (
              <ListGroup>
                {results.map((tariff) => (
                  <ListRow
                    key={tariff.id}
                    title={tariff.description}
                    subtitle={`${formatEuros(tariff.basePrice)}/${unitLabel(tariff.unit)}`}
                    onPress={() => applyCatalogConcept(task.id, tariff.id, tariff.partId)}
                  />
                ))}
              </ListGroup>
            ) : (
              <Text variant="label" tone="muted">
                No hay coincidencias en este capítulo. Prueba otra descripción.
              </Text>
            )}
          </View>
        ) : null}

        {!readOnly ? (
          <Button
            label="Eliminar partida"
            icon="trash-2"
            variant="danger"
            onPress={remove}
            testID="item-delete"
          />
        ) : null}
      </KeyboardAwareScrollView>
      <KeyboardToolbar>
        <KeyboardToolbar.Prev />
        <KeyboardToolbar.Next />
        <KeyboardToolbar.Done text="Hecho" />
      </KeyboardToolbar>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing[4], gap: spacing[4], paddingBottom: spacing[12] },
  card: { gap: spacing[3] },
  row: { flexDirection: 'row', gap: spacing[3] },
  half: { flex: 1 },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  tabular: { fontVariant: ['tabular-nums'] },
  block: { gap: spacing[2] },
  missing: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[3],
    padding: spacing[6],
  },
});
