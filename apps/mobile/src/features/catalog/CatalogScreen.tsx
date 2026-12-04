import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useIsFocused, useRouter } from 'expo-router';
import { isBrowserDisconnected, markNetworkAvailable } from '@bg/app-core/network';
import { isSessionCurrent, sessionRevision, withTimeout } from '@bg/app-core/session';
import { getSetupBinding } from '@mobile/setup-binding';
import { catalogView } from '@bg/domain/catalog/record';
import { searchCatalogParts } from '@bg/domain/catalog/search';
import {
  findNode,
  isChapterNode,
  ROOT_CHAPTER_ID,
  walkNodes,
} from '@bg/domain/construction-document';
import { formatEuros } from '@bg/domain/lib/format';
import { toUserMessage } from '@bg/domain/lib/errors';
import { type CatalogConcept, type CatalogPart, unitLabel } from '@bg/domain/types';
import { colors, spacing } from '@bg/ui-tokens';
import { menuOnGlass } from '../../navigation/options';
import { isLocalBc3ImportEnabled } from '../../platform/firebase';
import { useSession } from '../../session';
import { useCatalogStore, useNetworkStore } from '../../state/stores';
import {
  Button,
  Icon,
  Notice,
  Screen,
  Text,
  TextField,
  controlHeight,
  shapes,
  systemColors,
} from '../../ui';
import { allowMenuMutation } from '../account/menuMutations';
import { CatalogBc3CopyAction } from '../bc3-export/SavedBc3CopyActions';
import { SetupEntryButton } from '../setup/SetupEntryButton';
import { CatalogBc3Import } from './CatalogBc3Import';
import { countLabel, marginLabel } from './model';

type Row = { key: string; part: CatalogPart; concept?: CatalogConcept; last?: boolean };

export function CatalogScreen() {
  const router = useRouter();
  const focused = useIsFocused();
  const { uid } = useSession();
  const revision = sessionRevision();
  const demo = Boolean(getSetupBinding());
  const record = useCatalogStore((state) => state.record);
  const conflict = useCatalogStore((state) => state.conflict);
  const online = useNetworkStore((state) => state.online);
  const browserOnline = useNetworkStore((state) => state.browserOnline);
  const [readStatus, setReadStatus] = useState<'loading' | 'absent' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'reload' | 'overwrite' | null>(null);
  const view = record ? catalogView(record) : null;
  const parts = useMemo(() => (view ? searchCatalogParts(view.parts, query) : []), [view, query]);
  // While searching, matches start open; the set then holds exceptions to that default.
  const searching = query.trim().length > 0;
  const isExpanded = (id: string) => expanded.has(id) !== searching;
  const rows: Row[] = parts.flatMap((part) => [
    { key: part.id, part },
    ...(isExpanded(part.id)
      ? part.concepts.map((concept, index) => ({
          key: `${part.id}/${concept.id}/${index}`,
          part,
          concept,
          last: index === part.concepts.length - 1,
        }))
      : []),
  ]);

  useEffect(() => {
    if (!demo || !focused || useCatalogStore.getState().record || !uid || !browserOnline) return;
    let active = true;
    const current = () => active && isSessionCurrent(uid, revision) && !isBrowserDisconnected();
    const assertCurrent = () => {
      if (!current()) throw new Error('La lectura del catálogo ya no está activa.');
    };
    void Promise.resolve()
      .then(() => {
        assertCurrent();
        setReadStatus('loading');
        return withTimeout(useCatalogStore.getState().readSetupCatalog(uid, assertCurrent), 5000);
      })
      .then((catalog) => {
        if (!current()) return;
        if (!catalog) setReadStatus('absent');
        // NetInfo only restored the link. A current, strict server read confirms the service.
        markNetworkAvailable();
      })
      .catch(() => {
        if (current()) setReadStatus('error');
      })
      .finally(() => {
        active = false;
      });
    return () => {
      active = false;
    };
  }, [demo, focused, uid, revision, browserOnline, retry]);

  const toggle = (id: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const resolveConflict = async (action: NonNullable<typeof busy>) => {
    if (busy || !allowMenuMutation()) return;
    setBusy(action);
    setError('');
    try {
      const store = useCatalogStore.getState();
      await (action === 'reload' ? store.reloadCatalog() : store.overwriteCatalog());
    } catch (reason) {
      setError(toUserMessage(reason, 'No se ha podido resolver el conflicto.'));
    } finally {
      setBusy(null);
    }
  };

  const confirmRemoval = (part: CatalogPart, item?: CatalogConcept) => {
    if (busy || !allowMenuMutation()) return;
    let containedItems = part.concepts.length;
    if (!item && record) {
      const { document } = record;
      const chapter = findNode(document.tree, part.id)?.node;
      if (chapter) {
        containedItems = 0;
        walkNodes(chapter.children, (node) => {
          if (!isChapterNode(node, document.concepts[node.conceptId])) containedItems++;
        });
      }
    }
    Alert.alert(
      item ? '¿Eliminar partida?' : '¿Eliminar capítulo?',
      item
        ? `Se eliminará «${item.description}» del catálogo. No se modificarán los presupuestos ya creados.`
        : `Se eliminará «${part.name}» con ${countLabel(containedItems, 'partida', 'partidas')}. No se modificarán los presupuestos ya creados.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: () => {
            if (!allowMenuMutation()) return;
            setError('');
            try {
              const store = useCatalogStore.getState();
              if (item) store.removeConcept(part.id, item.id);
              else store.removePart(part.id);
            } catch (reason) {
              setError(toUserMessage(reason, 'No se ha podido eliminar del catálogo.'));
            }
          },
        },
      ],
    );
  };

  if (!view && demo) {
    const disconnected = !online || !browserOnline;
    return (
      <Screen edges={['bottom']} transparent={menuOnGlass}>
        {disconnected ? (
          <Notice tone="warning" title="Sin conexión">
            Volveremos a intentar cargar el catálogo cuando se recupere la conexión.
          </Notice>
        ) : readStatus === 'loading' ? (
          <ActivityIndicator accessibilityLabel="Cargando catálogo" color={colors.primary} />
        ) : readStatus === 'absent' ? (
          <Notice title="Todavía no tienes catálogo">
            No hay un catálogo guardado para esta cuenta.
          </Notice>
        ) : (
          <Notice tone="warning" title="No se pudo cargar el catálogo">
            No hemos podido comprobar si hay un catálogo guardado. Vuelve a intentarlo.
          </Notice>
        )}
        {readStatus !== 'loading' || disconnected ? (
          <Button
            label="Reintentar"
            variant="secondary"
            disabled={!browserOnline || readStatus === 'loading'}
            onPress={() => setRetry((attempt) => attempt + 1)}
          />
        ) : null}
        <Button
          label="Salir"
          variant="ghost"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/budgets'))}
        />
      </Screen>
    );
  }

  if (!view)
    return (
      <Screen edges={['bottom']} transparent={menuOnGlass}>
        {online ? (
          <ActivityIndicator accessibilityLabel="Cargando catálogo" color={colors.primary} />
        ) : (
          <Notice tone="warning" title="Sin conexión">
            Conéctate para cargar el catálogo.
          </Notice>
        )}
      </Screen>
    );

  return (
    <FlashList
      style={[styles.canvas, menuOnGlass && styles.transparent]}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      data={rows}
      keyExtractor={(row) => row.key}
      getItemType={(row) => (row.concept ? 'item' : 'chapter')}
      ListHeaderComponent={
        <View style={styles.header}>
          <Text
            variant="label"
            weight="regular"
            tone="muted"
          >{`${countLabel(view.parts.length, 'capítulo', 'capítulos')} · ${countLabel(view.tariffs.length, 'partida', 'partidas')}`}</Text>
          {!online ? (
            <Notice tone="warning" title="Sin conexión">
              Puedes consultar la copia guardada del catálogo. Conéctate para editar.
            </Notice>
          ) : null}
          {conflict ? (
            <Notice tone="warning" title="Cambios en otro dispositivo">
              <Text tone="muted">Recarga la versión guardada o conserva tus cambios.</Text>
              <View style={styles.actions}>
                <Button
                  label="Recargar"
                  variant="secondary"
                  disabled={busy !== null}
                  loading={busy === 'reload'}
                  onPress={() => void resolveConflict('reload')}
                />
                <Button
                  label="Guardar mis cambios"
                  disabled={busy !== null}
                  loading={busy === 'overwrite'}
                  onPress={() => void resolveConflict('overwrite')}
                />
              </View>
            </Notice>
          ) : null}
          {error ? (
            <Notice plain tone="danger">
              {error}
            </Notice>
          ) : null}
          <TextField
            label="Buscar en catálogo"
            placeholder="Capítulo o partida"
            value={query}
            onChangeText={(text) => {
              setExpanded(new Set());
              setQuery(text);
            }}
            autoCapitalize="none"
            clearButtonMode="while-editing"
            returnKeyType="search"
          />
          <View style={styles.actions}>
            <Button
              label="Añadir capítulo"
              icon="plus"
              disabled={busy !== null}
              onPress={() => router.push('/menu/catalog/chapter')}
            />
            <Button
              label="Importar por categoría"
              variant="secondary"
              disabled={busy !== null}
              onPress={() => router.push('/menu/catalog-import')}
            />
            <SetupEntryButton />
          </View>
          <CatalogBc3CopyAction resolving={busy !== null} />
          {uid && isLocalBc3ImportEnabled() ? (
            <CatalogBc3Import
              key={`${uid}:${revision}`}
              uid={uid}
              disabled={busy !== null || conflict}
            />
          ) : null}
          {parts.length ? (
            <View style={styles.actions}>
              <Button
                label="Expandir todo"
                variant="link"
                onPress={() => setExpanded(new Set(searching ? [] : parts.map((part) => part.id)))}
              />
              <Button
                label="Contraer todo"
                variant="link"
                onPress={() => setExpanded(new Set(searching ? parts.map((part) => part.id) : []))}
              />
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <Notice title={searching ? 'Sin resultados' : 'Catálogo vacío'}>
          {searching
            ? 'Prueba con otro término.'
            : 'Añade un capítulo o importa partidas por categoría.'}
        </Notice>
      }
      renderItem={({ item: { part, concept, last } }) =>
        concept ? (
          <View style={[styles.item, last && styles.last]}>
            <Text weight="semibold">{concept.description}</Text>
            <Text variant="label" tone="muted" weight="regular">
              {unitLabel(concept.unit)}
            </Text>
            <View style={styles.metrics}>
              <Text variant="caption" tone="muted">{`Coste ${formatEuros(concept.cost)}`}</Text>
              <Text variant="caption" tone="muted">{`PVP ${formatEuros(concept.basePrice)}`}</Text>
              <Text
                variant="caption"
                tone={
                  concept.basePrice > 0 && concept.cost > concept.basePrice ? 'danger' : 'muted'
                }
              >{`Margen ${marginLabel(concept.basePrice, concept.cost)}`}</Text>
            </View>
            <View style={styles.actions}>
              <Button
                label="Editar partida"
                accessibilityHint={concept.description}
                variant="link"
                disabled={busy !== null}
                onPress={() =>
                  router.push({
                    pathname: '/menu/catalog/item',
                    params: { partId: part.id, conceptId: concept.id },
                  })
                }
              />
              <Button
                label="Eliminar partida"
                accessibilityHint={concept.description}
                variant="ghost"
                disabled={busy !== null}
                onPress={() => confirmRemoval(part, concept)}
              />
            </View>
          </View>
        ) : (
          <View style={[styles.chapter, !isExpanded(part.id) && styles.closed]}>
            <Pressable
              style={({ pressed }) => [
                styles.trigger,
                part.depth > 0 && styles.nested,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={part.name}
              accessibilityState={{ expanded: isExpanded(part.id) }}
              android_ripple={{ color: systemColors.ripple }}
              onPress={() => toggle(part.id)}
            >
              <View style={styles.grow}>
                <Text weight="semibold">{part.name}</Text>
                <Text variant="caption" tone="muted">
                  {countLabel(part.concepts.length, 'partida', 'partidas')}
                </Text>
              </View>
              <Icon
                name={isExpanded(part.id) ? 'chevron-up' : 'chevron-down'}
                color={colors.primary}
                size={18}
              />
            </Pressable>
            {isExpanded(part.id) ? (
              <View style={[styles.chapterActions, !part.concepts.length && styles.last]}>
                <Button
                  label="Añadir partida"
                  accessibilityHint={part.name}
                  variant="link"
                  icon="plus"
                  disabled={busy !== null}
                  onPress={() =>
                    router.push({ pathname: '/menu/catalog/item', params: { partId: part.id } })
                  }
                />
                {part.id !== ROOT_CHAPTER_ID ? (
                  <>
                    <Button
                      label="Renombrar"
                      accessibilityHint={part.name}
                      variant="ghost"
                      disabled={busy !== null}
                      onPress={() =>
                        router.push({
                          pathname: '/menu/catalog/chapter',
                          params: { partId: part.id },
                        })
                      }
                    />
                    <Button
                      label="Eliminar capítulo"
                      accessibilityHint={part.name}
                      variant="ghost"
                      disabled={busy !== null}
                      onPress={() =>
                        confirmRemoval(
                          view.parts.find((original) => original.id === part.id) ?? part,
                        )
                      }
                    />
                  </>
                ) : null}
              </View>
            ) : null}
          </View>
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  canvas: { backgroundColor: colors.canvas },
  transparent: { backgroundColor: 'transparent' },
  content: { padding: spacing[4], paddingBottom: spacing[8] },
  header: { gap: spacing[3], marginBottom: spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1] },
  chapter: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: shapes.group,
    borderTopRightRadius: shapes.group,
    overflow: 'hidden',
  },
  closed: {
    borderBottomLeftRadius: shapes.group,
    borderBottomRightRadius: shapes.group,
    marginBottom: spacing[2],
  },
  trigger: {
    minHeight: controlHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[3],
  },
  nested: { paddingLeft: spacing[6] },
  pressed: { backgroundColor: colors['surface-muted'] },
  grow: { flex: 1, gap: spacing[1] },
  chapterActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
    paddingHorizontal: spacing[2],
  },
  item: {
    backgroundColor: colors.surface,
    paddingHorizontal: spacing[3],
    paddingTop: spacing[3],
    gap: spacing[1],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  last: {
    borderBottomLeftRadius: shapes.group,
    borderBottomRightRadius: shapes.group,
    marginBottom: spacing[2],
  },
});
