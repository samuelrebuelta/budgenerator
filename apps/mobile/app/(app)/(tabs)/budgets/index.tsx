import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { FlashList } from '@shopify/flash-list';
import {
  isBrowserDisconnected,
  markNetworkAvailable,
  reportNetworkUnavailable,
} from '@bg/app-core/network';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import {
  INCOMPLETE_BUDGET_LIST,
  INCOMPLETE_BUDGET_LIST_MESSAGE,
} from '@bg/app-core/budgetConsultation';
import { formatEuros } from '@bg/domain';
import { t } from '@bg/domain/i18n';
import { toUserMessage } from '@bg/domain/lib/errors';
import { firestoreErrorCode } from '@bg/firebase-api/firestorePort';
import { colors, spacing } from '@bg/ui-tokens';
import { EmailVerificationNotice } from '../../../../src/features/account/EmailVerificationNotice';
import { BudgetBc3Import } from '../../../../src/features/budgets/BudgetBc3Import';
import { BudgetListRow, LegacyBudgetListRow } from '../../../../src/features/budgets/BudgetListRow';
import {
  useBudgetConfirmation,
  type BudgetConfirmation,
} from '../../../../src/features/budgets/editing';
import { isBudgetConsultationDemo } from '../../../../src/platform/legacyBudgetDemo';
import { isLocalBc3ImportEnabled } from '../../../../src/platform/firebase';
import { useProtectedBudgetBinding } from '../../../../src/platform/protectedBudgetBinding';
import {
  budgetYears,
  filterBudgets,
  type BudgetListEntry,
} from '../../../../src/features/budgets/model';
import { AccountMenuButton } from '../../../../src/navigation/AccountMenuButton';
import { HeaderIconButton } from '../../../../src/navigation/HeaderIconButton';
import { useSession } from '../../../../src/session';
import { useAuthStore, useBudgetStore, useNetworkStore } from '../../../../src/state/stores';
import { Button, Card, Icon, Notice, Text } from '../../../../src/ui';

function confirmDelete(entry: BudgetListEntry, { isCurrent, sameSession }: BudgetConfirmation) {
  Alert.alert(t('budget.deleteConfirmTitle'), t('budget.deleteConfirmMessage'), [
    { text: t('common.cancel'), style: 'cancel' },
    {
      text: t('common.delete'),
      style: 'destructive',
      onPress: () => {
        if (!isCurrent()) return;
        void useBudgetStore
          .getState()
          .deleteBudget(entry.record.id)
          .catch((error: unknown) => {
            // The offline guard already showed the BG-012 toast.
            if (sameSession() && (error as { code?: string }).code !== 'offline/no-connection')
              Alert.alert(
                'No se ha podido borrar',
                toUserMessage(error, 'Vuelve a intentarlo en unos segundos.'),
              );
          });
      },
    },
  ]);
}

function YearChips({
  years,
  year,
  onChange,
}: {
  years: string[];
  year: string;
  onChange: (year: string) => void;
}) {
  if (years.length < 2) return null;
  const options = [
    { value: '', label: 'Todos los años' },
    ...years.map((v) => ({ value: v, label: v })),
  ];
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chips}
    >
      {options.map((option) => {
        const selected = option.value === year;
        return (
          <Button
            key={option.value || 'all'}
            label={option.label}
            variant={selected ? 'secondary' : 'ghost'}
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
          />
        );
      })}
    </ScrollView>
  );
}

/**
 * Budgets tab (web `BudgetsPage`) with native patterns: FlashList, the system search field in the
 * header (UISearchController / M3 search), trailing swipe to delete, pull to refresh and the
 * BG-012 states (loading, offline without data, empty, no results).
 */
export default function BudgetsScreen() {
  const router = useRouter();
  const captureConfirmation = useBudgetConfirmation();
  const { uid, deviceReady } = useSession();
  const protectedBinding = useProtectedBudgetBinding();
  const records = useBudgetStore((state) => state.records);
  const legacyCount = useBudgetStore((state) => state.legacyCount);
  const legacyEntries = useBudgetStore((state) => state.legacyEntries);
  const loaded = useBudgetStore((state) => state.loaded);
  const online = useNetworkStore((state) => state.online);
  const incomplete = useBudgetStore((state) => state.listIssues.length > 0);
  const browserOnline = useNetworkStore((state) => state.browserOnline);
  const [search, setSearch] = useState('');
  const [year, setYear] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const entries = useMemo(() => filterBudgets(records, search, year), [records, search, year]);
  const years = useMemo(() => budgetYears(records), [records]);
  const filtered = !!search.trim() || !!year;
  const totalValue = entries.reduce((sum, entry) => sum + entry.total, 0);
  const countLabel = entries.length === 1 ? '1 presupuesto' : `${entries.length} presupuestos`;
  const scopeLabel = filtered
    ? entries.length === 1
      ? 'coincidente'
      : 'coincidentes'
    : legacyCount > 0
      ? 'en el formato actual'
      : entries.length === 1
        ? 'guardado'
        : 'guardados';

  const openBudget = useCallback(
    (id: string) => router.push({ pathname: '/budgets/[budgetId]', params: { budgetId: id } }),
    [router],
  );

  // «Nuevo presupuesto»: the draft screen checks the Free quota (and shows the limit) like the web.
  const createBudget = () => openBudget('new');

  const refresh = useCallback(async () => {
    if (!uid || isBrowserDisconnected() || refreshInFlight.current) return;
    const revision = sessionRevision();
    const current = () =>
      isSessionCurrent(uid, revision) && useAuthStore.getState().user?.uid === uid;
    if (!current()) return;
    refreshInFlight.current = true;
    setRefreshing(true);
    try {
      // The native repository only completes this read from the server, not from disk.
      const published = await useBudgetStore.getState().loadBudgets(uid);
      if (!published || !current() || isBrowserDisconnected()) return;
      markNetworkAvailable('request', { flushPendingWrites: false });
      setRefreshError(null);
    } catch (error) {
      if (!current() || isBrowserDisconnected()) return;
      reportNetworkUnavailable(error);
      setRefreshError(
        toUserMessage({ code: firestoreErrorCode(error) }, 'Vuelve a intentarlo en unos segundos.'),
      );
    } finally {
      refreshInFlight.current = false;
      setRefreshing(false);
    }
  }, [uid]);

  const header = (
    <View style={styles.header}>
      <EmailVerificationNotice />
      {uid && deviceReady && protectedBinding ? (
        <Button
          label="Borrador protegido BC3"
          variant="secondary"
          onPress={() => router.push('/budgets/bc3-draft')}
        />
      ) : null}
      {uid && isLocalBc3ImportEnabled() ? (
        <BudgetBc3Import key={`${uid}:${sessionRevision()}`} uid={uid} />
      ) : null}
      {!online ? (
        <Notice tone="warning" title="Sin conexión" icon="wifi-off" testID="budgets-offline-notice">
          {loaded
            ? 'Ves la última copia guardada en este dispositivo. Para guardar cambios, conéctate.'
            : 'No se ha podido contactar con el servicio.'}
        </Notice>
      ) : null}
      {!loaded && browserOnline ? (
        <Button
          label="Reintentar"
          accessibilityLabel="Reintentar carga de presupuestos"
          variant="secondary"
          loading={refreshing}
          onPress={() => void refresh()}
        />
      ) : null}
      {refreshError ? (
        <Notice tone="danger" title="No se han podido actualizar los presupuestos">
          <Text variant="label">{refreshError}</Text>
          {loaded ? <Text variant="label">Ves la última lista cargada.</Text> : null}
        </Notice>
      ) : null}
      {legacyCount > 0 ? (
        <Notice
          title={
            legacyCount === 1 ? '1 presupuesto anterior' : `${legacyCount} presupuestos anteriores`
          }
        >
          {isBudgetConsultationDemo()
            ? legacyEntries.length && online
              ? 'Solo lectura. Los filtros y el valor presupuestado se aplican al formato actual.'
              : 'Conéctate para cargar el listado de presupuestos anteriores.'
            : legacyCount === 1
              ? 'Sigue guardado y no se puede editar en la app.'
              : 'Siguen guardados y no se pueden editar en la app.'}
        </Notice>
      ) : null}
      {incomplete ? (
        <Notice tone="warning" title={INCOMPLETE_BUDGET_LIST}>
          {INCOMPLETE_BUDGET_LIST_MESSAGE}
        </Notice>
      ) : null}
      {records.length ? (
        <Card style={styles.overview} accessibilityRole="summary">
          <Text variant="label" tone="muted">
            Valor presupuestado
          </Text>
          <Text variant="title" tone="strong" style={styles.amount} testID="budgets-total-value">
            {formatEuros(totalValue)}
          </Text>
          <Text variant="caption" tone="muted">
            {incomplete
              ? 'Suma de los presupuestos disponibles, IVA incluido'
              : `${countLabel} ${scopeLabel}, IVA incluido`}
          </Text>
        </Card>
      ) : null}
      <YearChips years={years} year={year} onChange={setYear} />
    </View>
  );

  const empty = !loaded ? (
    refreshing ? (
      <View style={styles.state} testID="budgets-loading">
        <Text tone="muted">Cargando presupuestos…</Text>
      </View>
    ) : (
      <View style={styles.state} testID="budgets-offline-unavailable">
        <Icon name="wifi-off" size={32} color={colors['ink-muted']} />
        <Text variant="title" tone="strong" style={styles.center}>
          {browserOnline
            ? 'Presupuestos aún no disponibles'
            : 'Contenido no disponible sin conexión'}
        </Text>
        <Text tone="muted" style={styles.center}>
          {browserOnline
            ? 'Vuelve a intentar cargar tus presupuestos.'
            : 'Esta pantalla aún no tiene datos cargados en esta sesión. Conéctate a internet para abrirla.'}
        </Text>
      </View>
    )
  ) : (
    <View style={styles.state} testID="budgets-empty">
      <Icon name="file-text" size={32} color={colors['ink-muted']} />
      <Text variant="title" tone="strong" style={styles.center}>
        {filtered
          ? 'Sin resultados'
          : legacyCount > 0
            ? 'No hay presupuestos en el formato actual'
            : 'No hay presupuestos'}
      </Text>
      <Text tone="muted" style={styles.center}>
        {filtered
          ? 'No encontramos presupuestos con esos datos.'
          : 'Crea un presupuesto para empezar.'}
      </Text>
      {!filtered ? (
        <Button
          label={legacyCount > 0 ? 'Crear un presupuesto nuevo' : 'Crear mi primer presupuesto'}
          icon="plus"
          onPress={createBudget}
        />
      ) : null}
    </View>
  );

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={styles.headerActions}>
              <HeaderIconButton
                icon="plus"
                label="Crear presupuesto"
                onPress={createBudget}
                testID="budget-create-button"
              />
              <AccountMenuButton />
            </View>
          ),
          headerSearchBarOptions: {
            placeholder: 'Cliente, dirección, número o partida',
            hideWhenScrolling: false,
            autoCapitalize: 'none',
            onChangeText: (event) => setSearch(event.nativeEvent.text),
            onCancelButtonPress: () => setSearch(''),
          },
        }}
      />
      <FlashList
        data={[...entries, ...(online ? legacyEntries : [])]}
        keyExtractor={(entry) => ('record' in entry ? entry.record.id : entry.id)}
        getItemType={(entry) => ('record' in entry ? 'canonical' : 'legacy')}
        renderItem={({ item }) =>
          'record' in item ? (
            <BudgetListRow
              entry={item}
              onOpen={openBudget}
              onDelete={() => confirmDelete(item, captureConfirmation(item.record.id, false))}
            />
          ) : (
            <LegacyBudgetListRow entry={item} onOpen={openBudget} />
          )
        }
        ItemSeparatorComponent={Separator}
        ListHeaderComponent={header}
        ListEmptyComponent={
          incomplete || (legacyCount > 0 && isBudgetConsultationDemo()) || (refreshError && !loaded)
            ? null
            : empty
        }
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        style={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        testID="budgets-list"
      />
    </>
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.canvas },
  header: { padding: spacing[4], gap: spacing[3] },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  overview: { gap: spacing[1] },
  amount: { fontVariant: ['tabular-nums'] },
  chips: { gap: spacing[2] },
  state: { alignItems: 'center', gap: spacing[3], padding: spacing[8] },
  center: { textAlign: 'center' },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing[4],
    backgroundColor: colors.line,
  },
});
