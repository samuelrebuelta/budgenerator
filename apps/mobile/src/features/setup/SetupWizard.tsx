import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Modal, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useStore } from 'zustand';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { buildStarterCatalog } from '@bg/domain/catalog/starter/buildStarterCatalog';
import {
  DEMO_STARTER_CATALOG_NOTICE,
  type StarterDataset,
} from '@bg/domain/catalog/starter/version';
import { formatEuros } from '@bg/domain/lib/format';
import { unitLabel } from '@bg/domain/types';
import { getSetupStore, useAuthStore, useBudgetStore, useNetworkStore } from '../../state/stores';
import { LoadingScreen, Notice, Text, TextField } from '../../ui';
import { isAppOffline } from '../budgets/offline';
import { CatalogChapterDetails, CatalogReview } from './CatalogReview';
import { SetupFrame } from './SetupFrame';
import { TradePicker } from './TradePicker';
import type { SetupWizardProps } from './binding';

type WizardProps = SetupWizardProps & { dataset: StarterDataset };

export function SetupWizard(props: WizardProps) {
  const setup = getSetupStore();
  return setup ? <ActiveSetupWizard {...props} setup={setup} /> : null;
}

function ActiveSetupWizard({
  uid,
  mode,
  onExit,
  dataset,
  setup,
}: WizardProps & { setup: NonNullable<ReturnType<typeof getSetupStore>> }) {
  const { store, restoreDraft } = setup;
  const { draft, phase, preview, error, notice } = useStore(store);
  const [revision] = useState(sessionRevision);
  const mounted = useRef(false);
  const left = useRef(false);
  const writing = useRef(false);
  const [submittingWrite, setSubmittingWrite] = useState(false);
  const [chapterId, setChapterId] = useState<string | null>(null);
  const [refreshingConflict, setRefreshingConflict] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const offline = useNetworkStore((state) => !state.online || !state.browserOnline);
  const hasBudgetDraft = useBudgetStore((state) => state.draft !== null);
  const activeDraft = draft?.mode === mode ? draft : null;
  const step = activeDraft?.step;
  const selection = activeDraft?.selection;
  const pending = phase === 'submitting';
  const conflict = phase === 'conflict' || refreshingConflict;
  const proposal = useMemo(
    () => (selection?.tradeIds.length ? buildStarterCatalog(selection, dataset) : null),
    [selection, dataset],
  );
  const trades = useMemo(
    () => dataset.trades.map(({ id, name, description }) => ({ id, label: name, description })),
    [dataset],
  );

  const isCurrent = useCallback(
    () => mounted.current && !left.current && isSessionCurrent(uid, revision),
    [uid, revision],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isCurrent() || useAuthStore.getState().user?.uid !== uid) return;
    restoreDraft(uid);
    store.getState().start(mode);
    const state = store.getState();
    if (mode === 'manual' && state.draft?.mode === 'manual' && state.draft.step === 'welcome')
      state.setStep('trades');
  }, [uid, mode, store, restoreDraft, isCurrent]);

  useEffect(() => {
    if (step === 'review' && isCurrent() && !isAppOffline()) {
      const state = store.getState();
      // The store publishes user-facing errors. Only this first load is automatic; conflicts
      // and failed loads require a separate explicit review, never a repeated mutation.
      if (state.phase === 'editing' && !state.preview)
        void state.refreshPreview().catch(() => undefined);
    }
  }, [step, store, isCurrent]);

  const exit = useCallback<SetupWizardProps['onExit']>(
    (destination) => {
      if (!isCurrent() || writing.current) return;
      left.current = true;
      // Only a preview read can still be pending. Invalidate its result but keep the UID draft.
      if (store.getState().phase === 'submitting') setup.reset();
      onExit(destination);
    },
    [isCurrent, onExit, setup, store],
  );

  const back = useCallback(() => {
    if (!isCurrent() || writing.current) return;
    if (store.getState().phase === 'submitting') {
      if (mode === 'onboarding' && isAppOffline()) exit();
      return;
    }
    if (phase === 'done') exit();
    else if (chapterId) setChapterId(null);
    else if (step === 'review') store.getState().setStep('trades');
    else if (step === 'trades' && mode === 'onboarding') store.getState().setStep('welcome');
    else if (mode === 'manual' || isAppOffline()) exit();
  }, [chapterId, exit, isCurrent, mode, phase, step, store]);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        back();
        return true;
      });
      return () => subscription.remove();
    }, [back]),
  );

  async function refresh() {
    if (!isCurrent() || isAppOffline() || store.getState().phase === 'submitting') return;
    setRefreshingConflict(store.getState().phase === 'conflict');
    try {
      await store.getState().refreshPreview();
    } catch {
      // `error` and `phase` stay visible; the same draft is kept for another review.
    } finally {
      if (isCurrent()) setRefreshingConflict(false);
    }
  }

  async function complete() {
    const state = store.getState();
    if (
      !isCurrent() ||
      writing.current ||
      isAppOffline() ||
      state.phase === 'submitting' ||
      !preview ||
      state.preview !== preview ||
      state.draft !== activeDraft
    )
      return;
    writing.current = true;
    setSubmittingWrite(true);
    try {
      const receipt = await store.getState().completeSetup();
      if (isCurrent() && receipt.kind === 'imported' && receipt.addedConcepts > 0) {
        const { addedConcepts } = receipt;
        setResult(
          `${addedConcepts} ${addedConcepts === 1 ? 'partida añadida' : 'partidas añadidas'} a tu catálogo.`,
        );
      }
    } catch {
      // The conflict CTA and the error come from the store; don't navigate on failure.
    } finally {
      writing.current = false;
      if (isCurrent()) setSubmittingWrite(false);
    }
  }

  async function skip() {
    const state = store.getState();
    if (
      !isCurrent() ||
      writing.current ||
      isAppOffline() ||
      state.phase === 'submitting' ||
      state.draft !== activeDraft
    )
      return;
    writing.current = true;
    setSubmittingWrite(true);
    let skipped = false;
    try {
      const receipt = await store.getState().skipSetup();
      skipped = receipt === 'skipped';
    } catch {
      // The store preserves the draft and exposes the error.
    } finally {
      writing.current = false;
      if (isCurrent()) setSubmittingWrite(false);
    }
    if (skipped) exit();
  }

  const manual = mode === 'manual';
  const canLeave = manual || offline;
  const exitAction = canLeave
    ? {
        label: manual ? 'Salir del asistente' : 'Salir por ahora',
        disabled: manual ? pending : submittingWrite,
        onPress: () => exit(),
      }
    : undefined;

  if (!activeDraft || !selection) return <LoadingScreen />;
  if (phase === 'done')
    return (
      <SetupFrame
        demo
        title="Configuración lista"
        primaryAction={{
          label: 'Ver mi catálogo',
          onPress: () => exit('/menu/catalog'),
        }}
        secondaryAction={
          mode === 'onboarding'
            ? {
                label: hasBudgetDraft ? 'Continuar mi borrador' : 'Crear mi primer presupuesto',
                onPress: () =>
                  exit({ pathname: '/budgets/[budgetId]', params: { budgetId: 'new' } }),
              }
            : exitAction
        }
      >
        {result ? <Notice tone="success">{result}</Notice> : null}
        {notice ? <Notice>{notice}</Notice> : null}
        <Text tone="muted">{DEMO_STARTER_CATALOG_NOTICE}.</Text>
      </SetupFrame>
    );

  const skipAction =
    mode === 'onboarding' && !conflict
      ? {
          label: 'Ahora no, empezar en blanco',
          onPress: () => void skip(),
          disabled: pending,
          requiresConnection: true,
        }
      : undefined;
  const visibleConflict = conflict
    ? { onReview: () => void refresh(), loading: pending }
    : undefined;
  const secondaryAction = canLeave
    ? exitAction
    : conflict && mode === 'onboarding'
      ? {
          label: 'Continuar sin importar',
          onPress: () => exit(),
          disabled: pending,
        }
      : skipAction;
  if (step === 'welcome')
    return (
      <SetupFrame
        title="Configura tu empresa"
        stepLabel="Paso 1 de 3"
        demo
        offline={offline}
        error={error ?? undefined}
        conflict={visibleConflict}
        primaryAction={{
          label: 'Continuar',
          onPress: () => store.getState().setStep('trades'),
          disabled: pending,
        }}
        secondaryAction={secondaryAction}
      >
        <Text>Elige tus oficios y revisa una propuesta de partidas para tu catálogo.</Text>
        <Notice>{`${DEMO_STARTER_CATALOG_NOTICE}.`}</Notice>
        <TextField
          label="Nombre de la empresa (opcional)"
          value={activeDraft.companyName}
          editable={!pending}
          returnKeyType="done"
          maxLength={200}
          onChangeText={store.getState().setCompanyName}
        />
      </SetupFrame>
    );

  if (step === 'trades')
    return (
      <SetupFrame
        title="Elige tus oficios"
        stepLabel={mode === 'onboarding' ? 'Paso 2 de 3' : 'Paso 1 de 2'}
        demo
        offline={offline}
        error={error ?? undefined}
        conflict={visibleConflict}
        onBack={pending ? undefined : back}
        primaryAction={{
          label: 'Revisar propuesta',
          onPress: () => store.getState().setStep('review'),
          disabled: !selection.tradeIds.length || pending,
        }}
        secondaryAction={conflict ? secondaryAction : exitAction}
      >
        {notice ? <Notice>{notice}</Notice> : null}
        <TradePicker
          trades={trades}
          selectedIds={selection.tradeIds}
          itemCount={proposal?.itemCount ?? 0}
          onToggle={(id) => {
            const state = store.getState();
            const ids = state.draft?.selection.tradeIds ?? [];
            state.setTradeIds(
              ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id],
            );
          }}
        />
      </SetupFrame>
    );

  const chapter = proposal?.chapters.find(({ id }) => id === chapterId);
  const onItemIncludedChange = (id: string, included: boolean) =>
    store.getState().setItemExcluded(id, !included);
  const noAdditions = preview && preview.itemCount > 0 && !preview.addedConcepts;
  const existingPrices = preview?.existingPrices;
  const example = proposal?.chapters[0]?.items[0];
  return (
    <SetupFrame
      title="Revisa tu catálogo"
      stepLabel={mode === 'onboarding' ? 'Paso 3 de 3' : 'Paso 2 de 2'}
      demo
      offline={offline}
      scroll={false}
      error={error ?? undefined}
      conflict={visibleConflict}
      onBack={pending ? undefined : back}
      primaryAction={
        preview
          ? {
              label: 'Añadir al catálogo',
              onPress: () => void complete(),
              disabled: !preview.itemCount || !preview.addedConcepts,
              loading: pending,
              requiresConnection: true,
            }
          : {
              label: 'Cargar vista previa',
              onPress: () => void refresh(),
              disabled: !selection.tradeIds.length,
              loading: pending,
              requiresConnection: true,
            }
      }
      secondaryAction={secondaryAction}
    >
      {noAdditions ? (
        <Notice>Estas partidas ya están en tu catálogo. Conservamos sus precios.</Notice>
      ) : null}
      <CatalogReview
        chapters={(proposal?.chapters ?? []).map(({ id, name, items, priceRange }) => ({
          id,
          label: name,
          included: !selection.excludedChapterIds.includes(id),
          itemCount: items.filter(({ code }) => !selection.excludedItemCodes.includes(code)).length,
          ...(priceRange
            ? { priceRange: `${formatEuros(priceRange[0])} – ${formatEuros(priceRange[1])}` }
            : {}),
        }))}
        referenceDate={dataset.reference}
        demo
        pending={pending}
        adjustmentPercent={selection.priceAdjustment}
        adjustmentExample={
          example
            ? `Ejemplo: ${example.summary}, ${formatEuros(example.price)} / ${unitLabel(example.unit)}`
            : undefined
        }
        onAdjustmentChange={store.getState().setPriceAdjustment}
        onChapterIncludedChange={(id, included) =>
          store.getState().setChapterExcluded(id, !included)
        }
        onOpenChapter={setChapterId}
      />
      {chapter ? (
        <Modal
          animationType="none"
          presentationStyle={Platform.OS === 'ios' ? 'formSheet' : 'fullScreen'}
          onRequestClose={() => setChapterId(null)}
        >
          <SetupFrame
            title={chapter.name}
            demo
            scroll={false}
            onBack={() => setChapterId(null)}
            secondaryAction={exitAction}
          >
            <CatalogChapterDetails
              pending={pending}
              onItemIncludedChange={onItemIncludedChange}
              items={chapter.items.map(({ code, summary, price, unit }) => ({
                id: code,
                label: existingPrices?.has(code) ? `${summary} · Ya en tu catálogo` : summary,
                price: formatEuros(existingPrices?.get(code) ?? price),
                unit: unitLabel(unit),
                included: !selection.excludedItemCodes.includes(code),
              }))}
            />
          </SetupFrame>
        </Modal>
      ) : null}
    </SetupFrame>
  );
}
