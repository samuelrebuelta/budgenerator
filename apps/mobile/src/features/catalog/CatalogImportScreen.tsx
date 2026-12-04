import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { TradeImportScope } from '@bg/app-core/stores/catalog';
import { TRADE_CATALOGS } from '@bg/domain/catalog/baseCatalogs';
import { baseCatalogDocument } from '@bg/domain/catalog/bases';
import { catalogView } from '@bg/domain/catalog/record';
import { normalizeText, projectCatalogParts } from '@bg/domain/construction-document';
import { toUserMessage } from '@bg/domain/lib/errors';
import { unitLabel } from '@bg/domain/types';
import { colors, spacing } from '@bg/ui-tokens';
import { menuOnGlass } from '../../navigation/options';
import { useCatalogStore, useNetworkStore } from '../../state/stores';
import { Button, Card, ListGroup, ListRow, Notice, Screen, Text } from '../../ui';
import { allowMenuMutation } from '../account/menuMutations';
import { SetupEntryButton } from '../setup/SetupEntryButton';
import { countLabel } from './model';

export function CatalogImportScreen() {
  const record = useCatalogStore((state) => state.record);
  const online = useNetworkStore((state) => state.online);
  const [selectedTrade, setSelectedTrade] = useState<string>();
  const [expandedPart, setExpandedPart] = useState<string>();
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const trade = TRADE_CATALOGS.find((item) => item.id === selectedTrade);
  const source = trade ? projectCatalogParts(baseCatalogDocument(trade)) : [];
  const existing = record ? catalogView(record).parts : [];
  const inCatalog = (partName: string, description: string, unit: string) =>
    existing
      .find((part) => normalizeText(part.name) === normalizeText(partName))
      ?.concepts.some(
        (concept) =>
          concept.unit === unit &&
          normalizeText(concept.description) === normalizeText(description),
      ) ?? false;
  const missing = (part: (typeof source)[number]) =>
    part.concepts.filter((concept) => !inCatalog(part.name, concept.description, concept.unit))
      .length;

  const importScope = (scope: TradeImportScope) => {
    if (!trade || !allowMenuMutation()) return;
    setError('');
    setResult('');
    try {
      const { addedConcepts } = useCatalogStore.getState().importTrade(trade.id, scope);
      setResult(
        addedConcepts === 0
          ? 'Estas partidas ya están en tu catálogo.'
          : `${countLabel(addedConcepts, 'partida añadida', 'partidas añadidas')} al catálogo.`,
      );
    } catch (reason) {
      setError(toUserMessage(reason, 'No se han podido importar las partidas.'));
    }
  };

  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      <Text tone="muted">
        Añade partidas por oficio. No se duplican las que ya tienes ni se cambian sus precios.
      </Text>
      <SetupEntryButton />
      {!online ? (
        <Notice tone="warning" title="Sin conexión">
          Puedes explorar las categorías. Conéctate para importarlas.
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="danger" plain>
          {error}
        </Notice>
      ) : null}
      {result ? <Notice tone="success">{result}</Notice> : null}
      {!trade ? (
        <ListGroup>
          {TRADE_CATALOGS.map((item) => (
            <ListRow
              key={item.id}
              title={item.name}
              subtitle={countLabel(item.tariffs.length, 'partida', 'partidas')}
              icon="layers"
              onPress={() => setSelectedTrade(item.id)}
            />
          ))}
        </ListGroup>
      ) : (
        <>
          <Button
            label="Ver categorías"
            variant="link"
            icon="chevron-left"
            onPress={() => {
              setSelectedTrade(undefined);
              setExpandedPart(undefined);
              setError('');
              setResult('');
            }}
          />
          <Text variant="title" tone="strong" accessibilityRole="header">
            {trade.name}
          </Text>
          <Text tone="muted">{trade.description}</Text>
          {source.some((part) => missing(part)) ? (
            <Button
              label="Importar categoría completa"
              icon="download"
              onPress={() => importScope({ type: 'category' })}
            />
          ) : (
            <Notice tone="success" title="Ya en tu catálogo" />
          )}
          {source.map((part) => {
            const expanded = expandedPart === part.id;
            return (
              <Card key={part.id} style={styles.group}>
                <Button
                  label={part.name}
                  variant="ghost"
                  icon={expanded ? 'chevron-up' : 'chevron-down'}
                  accessibilityState={{ expanded }}
                  onPress={() => setExpandedPart(expanded ? undefined : part.id)}
                />
                {expanded ? (
                  <>
                    {missing(part) ? (
                      <Button
                        label="Importar capítulo"
                        variant="secondary"
                        onPress={() => importScope({ type: 'part', partName: part.name })}
                      />
                    ) : (
                      <Text tone="muted" variant="label">
                        Ya en tu catálogo
                      </Text>
                    )}
                    {part.concepts.map((item) => (
                      <View key={item.id} style={styles.item}>
                        <Text weight="semibold">{item.description}</Text>
                        <Text variant="caption" tone="muted">
                          {unitLabel(item.unit)}
                        </Text>
                        {inCatalog(part.name, item.description, item.unit) ? (
                          <Text tone="muted" variant="label">
                            Ya en tu catálogo
                          </Text>
                        ) : (
                          <Button
                            label="Importar partida"
                            accessibilityLabel={`Importar partida: ${item.description}`}
                            variant="link"
                            icon="plus"
                            onPress={() =>
                              importScope({
                                type: 'concept',
                                partName: part.name,
                                description: item.description,
                                unit: item.unit,
                              })
                            }
                          />
                        )}
                      </View>
                    ))}
                  </>
                ) : (
                  <Text tone="muted" variant="caption" style={styles.center}>
                    {missing(part)
                      ? countLabel(missing(part), 'partida por añadir', 'partidas por añadir')
                      : 'Ya en tu catálogo'}
                  </Text>
                )}
              </Card>
            );
          })}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing[2] },
  item: {
    gap: spacing[1],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing[2],
  },
  center: { textAlign: 'center' },
});
