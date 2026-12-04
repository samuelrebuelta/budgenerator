import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import type { StarterProposal } from '@bg/domain/catalog/starter/buildStarterCatalog';
import { markAfterSetupTourPending } from '@/features/app-tour/model';
import {
  CatalogReview,
  TradePicker,
  deferAutomaticSetup,
  priceNotice,
  resolveSetupStep,
  setupCount,
  setupDataset,
  setupEntry,
  setupLabels,
  setupProposal,
  useSetupStore,
  webSetup,
  type SetupStep,
} from '@/features/company-setup';
import { isBrowserDisconnected, useNetworkStore } from '@/shared/model/network';
import { sessionUid } from '@/shared/model/session';
import { Brand } from '@/shared/ui/Brand';
import { LoadingScreen } from '@/shared/ui/LoadingScreen';
import {
  Alert,
  Badge,
  Button,
  CollapsibleSection,
  ConfirmModal,
  Input,
  buttonClassName,
} from '@/shared/ui';
import { cn } from '@/shared/lib/utils';
import welcomeIllustration from '@/shared/assets/trades/reformas-integrales.svg';
import { SetupOfflineNotice } from './SetupOfflineNotice';

const steps = ['welcome', 'trades', 'review', 'summary'] as const;
const titles = {
  welcome: 'Vamos a preparar tu catálogo',
  trades: '¿Qué trabajos haces?',
  review: 'Tu catálogo base',
};

function CatalogTally({
  proposal,
  trades,
  existingPrices,
  mobile = false,
}: {
  proposal: StarterProposal | null;
  trades: number;
  existingPrices?: ReadonlyMap<string, number>;
  mobile?: boolean;
}) {
  const chapterRows =
    proposal?.chapters.flatMap((chapter) => {
      const count = proposal.document.tree
        .find((node) => proposal.document.concepts[node.conceptId]?.summary === chapter.name)
        ?.children.filter(
          ({ conceptId }) =>
            !existingPrices?.has(proposal.document.concepts[conceptId]?.code ?? ''),
        ).length;
      return count ? [{ name: chapter.name, count }] : [];
    }) ?? [];
  const max = Math.max(1, ...chapterRows.map(({ count }) => count));
  const selectedItems = chapterRows.reduce((total, { count }) => total + count, 0);
  const existingCount = existingPrices?.size ?? 0;
  const count = `${setupCount(trades, 'oficio', 'oficios')} · ${setupCount(selectedItems, 'partida', 'partidas')}`;
  const rows = chapterRows.length ? (
    <ul className="space-y-3">
      {chapterRows.map(({ name, count }) => (
        <li key={name}>
          <div className="mb-1 flex justify-between gap-2 text-xs text-ink-muted">
            <span>{name}</span>
            <span className="tabular-nums">{count}</span>
          </div>
          <div aria-hidden="true" className="h-1 rounded-pill bg-tint-strong">
            <div
              className="h-full rounded-pill bg-primary"
              style={{ width: `${(count / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-sm text-ink-muted">
      {existingCount > 0
        ? `Ya tienes ${setupCount(existingCount, 'partida', 'partidas')} en Mi catálogo`
        : 'Aquí verás las partidas que selecciones.'}
    </p>
  );
  return mobile ? (
    <aside className="rounded-card border border-line bg-surface px-3 shell:hidden">
      <CollapsibleSection
        title={
          <>
            Tu selección{' '}
            <span className="block text-xs font-medium text-ink-muted" role="status">
              {count}
            </span>
          </>
        }
        headerClassName="min-h-11"
      >
        <div className="pb-4">{rows}</div>
      </CollapsibleSection>
    </aside>
  ) : (
    <aside className="hidden rounded-card border border-line bg-surface p-4 shell:sticky shell:top-8 shell:col-start-3 shell:row-start-1 shell:block">
      <h2 className="font-extrabold text-ink">Tu selección</h2>
      <p role="status" className="mt-1 mb-4 text-sm text-ink-muted tabular-nums">
        {count}
      </p>
      {rows}
    </aside>
  );
}

type LocalCompletion =
  { kind: 'imported'; addedParts: number; addedConcepts: number } | { kind: 'skipped' };

export function SetupPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const entry = setupEntry(location.search);
  const { mode, returnTo } = entry;
  const state = useSetupStore();
  const online = useNetworkStore((network) => network.online);
  const [confirmExit, setConfirmExit] = useState(false);
  const [completion, setCompletion] = useState<LocalCompletion | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const actionBar = useRef<HTMLElement>(null);
  const reviewedMode = useRef<typeof mode | null>(null);
  const draft = state?.draft?.mode === mode ? state.draft : null;
  const history = location.state as { setupStep?: unknown; setupPrevious?: SetupStep } | null;
  const step =
    draft &&
    resolveSetupStep(mode, draft.step, draft.selection.tradeIds.length > 0, history?.setupStep);
  const displayedStep = state?.phase === 'done' && draft ? 'summary' : step;
  const proposal = useMemo(() => (draft ? setupProposal(draft.selection) : null), [draft]);

  useEffect(() => {
    webSetup?.store.getState().start(mode);
  }, [mode]);

  useEffect(() => {
    if (!step || displayedStep === 'summary' || history?.setupStep !== undefined) return;
    // The entry exists already. Pin the restored step so Back never derives it from a newer draft.
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace: true,
      state: { ...history, setupStep: step },
    });
  }, [displayedStep, history, location.hash, location.pathname, location.search, navigate, step]);

  useEffect(() => {
    if (!displayedStep) return;
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [displayedStep]);

  useEffect(() => {
    if (displayedStep !== 'review') {
      reviewedMode.current = null;
      return;
    }
    if (!online) return;
    // Re-entering manual review fetches current rates. Reconnecting with a preview keeps focus;
    // the import still checks that preview's revision before writing.
    const enteringManualReview = mode === 'manual' && reviewedMode.current !== mode;
    reviewedMode.current = mode;
    const active = webSetup?.store.getState();
    if (
      active &&
      (enteringManualReview || active.previewRevision === null) &&
      active.phase !== 'submitting' &&
      active.phase !== 'conflict'
    )
      void active.refreshPreview().catch(() => {});
  }, [displayedStep, mode, online]);

  if (!setupDataset || !state || !draft || !displayedStep || !step) return <LoadingScreen />;
  const position = steps.indexOf(displayedStep);
  const submitting = state.phase === 'submitting';
  const conflict = state.phase === 'conflict';
  const counts = state.preview ?? proposal;
  const existingPrices = state.preview?.existingPrices;
  const existingCount = existingPrices?.size ?? 0;
  const selection = draft.selection;
  const itemCount = counts?.itemCount ?? 0;
  const addedConcepts = state.preview?.addedConcepts;
  const needsRefresh = displayedStep === 'review' && (conflict || state.previewRevision === null);
  const canImportPreview = !needsRefresh && (addedConcepts ?? 0) > 0;
  const importBlockedOffline = displayedStep === 'review' && canImportPreview && !online;
  const alreadySettled =
    displayedStep === 'summary' && completion === null && Boolean(state.notice);
  const title =
    displayedStep !== 'summary'
      ? titles[displayedStep]
      : alreadySettled
        ? 'Tu configuración ya está resuelta'
        : completion?.kind === 'skipped'
          ? 'Puedes empezar sin precios'
          : 'Tu catálogo está listo';
  const leave = () => {
    deferAutomaticSetup();
    navigate(returnTo, { replace: true });
  };

  function leaveSummary(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      mode !== 'onboarding' ||
      !completion
    )
      return;
    const uid = sessionUid();
    if (uid) markAfterSetupTourPending(uid);
  }

  function move(next: SetupStep, backwards = false) {
    if (submitting) return;
    if (backwards && history?.setupPrevious === next) {
      navigate(-1);
      return;
    }
    state!.setStep(next);
    navigate(`${location.pathname}${location.search}`, {
      replace: backwards,
      state: { setupStep: next, setupPrevious: backwards ? undefined : step },
    });
  }

  async function skip() {
    const result = await state!.skipSetup();
    if (result === 'skipped') setCompletion({ kind: 'skipped' });
    setConfirmExit(false);
  }

  async function proceed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (step === 'welcome') move('trades');
    else if (step === 'trades' && selection.tradeIds.length) move('review');
    else if (
      displayedStep === 'review' &&
      canImportPreview &&
      online &&
      useNetworkStore.getState().online &&
      !isBrowserDisconnected()
    ) {
      try {
        const result = await state!.completeSetup();
        if (result.kind === 'imported') setCompletion(result);
      } catch {
        // The shared model preserves the selection and exposes the actionable error.
      }
    }
  }

  function revealSetupInput(input: HTMLInputElement, bounds: HTMLElement = input) {
    requestAnimationFrame(() => {
      const footer = actionBar.current;
      if (
        document.activeElement !== input ||
        !footer ||
        getComputedStyle(footer).position !== 'sticky'
      )
        return;
      // The browser's focus scroll only considers the viewport, not the sticky footer.
      const overlap =
        bounds.getBoundingClientRect().bottom + 12 - footer.getBoundingClientRect().top;
      if (overlap > 0) window.scrollBy({ top: overlap, behavior: 'instant' });
    });
  }

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <SetupOfflineNotice active={!online && displayedStep !== 'summary'} />
      <header className="border-b border-line bg-surface pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center justify-between gap-x-3 px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <Brand />
            {setupDataset.kind === 'demo' && <Badge tone="warning">Demo</Badge>}
          </div>
          {displayedStep !== 'summary' && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              className="px-2"
              onClick={() => setConfirmExit(true)}
            >
              Salir del asistente
            </Button>
          )}
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 pt-5 sm:px-8 shell:pt-10">
        <form
          onSubmit={(event) => void proceed(event)}
          className="flex flex-1 flex-col shell:grid shell:items-start shell:self-stretch shell:content-start shell:grid-cols-[minmax(7rem,1fr)_minmax(0,4fr)_minmax(9rem,1.3fr)] shell:gap-7"
        >
          <div className="pb-5 shell:contents">
            <nav aria-label="Pasos del asistente" className="shell:col-start-1 shell:row-start-1">
              <ol className="hidden space-y-3 shell:block">
                {steps.map((key, index) => (
                  <li
                    key={key}
                    aria-current={key === displayedStep ? 'step' : undefined}
                    className={cn(
                      'flex items-center gap-2 py-1 text-xs',
                      key === displayedStep ? 'font-extrabold text-ink' : 'text-ink-muted',
                    )}
                  >
                    <span
                      className={cn(
                        'grid size-7 shrink-0 place-items-center rounded-pill border tabular-nums',
                        key === displayedStep
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-line-strong bg-surface',
                      )}
                    >
                      {index < position ? <Check size={14} aria-hidden="true" /> : index + 1}
                    </span>
                    {setupLabels[key]}
                  </li>
                ))}
              </ol>
              <div className="mb-6 shell:hidden">
                <p className="text-xs font-semibold text-ink-muted">
                  Paso {position + 1} de 4 · {setupLabels[displayedStep]}
                </p>
                <ol aria-hidden="true" className="mt-2 grid grid-cols-4 gap-1.5">
                  {steps.map((key, index) => (
                    <li
                      key={key}
                      className={cn(
                        'h-1 rounded-pill',
                        index <= position ? 'bg-primary' : 'bg-line-strong',
                      )}
                    />
                  ))}
                </ol>
              </div>
            </nav>
            <section
              aria-labelledby="setup-title"
              className="min-w-0 space-y-5 shell:col-start-2 shell:row-start-1"
            >
              <div>
                <h1
                  id="setup-title"
                  ref={heading}
                  tabIndex={-1}
                  className="text-display mb-2 text-3xl leading-tight text-ink-strong focus:outline-none sm:text-4xl"
                >
                  {title}
                </h1>
                {displayedStep === 'welcome' && (
                  <p className="max-w-prose text-sm leading-relaxed text-ink-muted sm:text-base">
                    Elige tus oficios y añade una lista de precios de partida. Podrás decidir qué
                    guardar y cambiar las tarifas después.
                  </p>
                )}
                {displayedStep === 'trades' && (
                  <p className="text-sm leading-relaxed text-ink-muted sm:text-base">
                    Marca todos los que hagas. Si varios comparten partidas, solo se añadirán una
                    vez.
                  </p>
                )}
                {displayedStep === 'review' && (
                  <p className="text-sm leading-relaxed text-ink-muted sm:text-base">
                    Añade la lista de una vez o desmarca los capítulos y partidas que no necesites.
                  </p>
                )}
              </div>
              {(displayedStep === 'trades' || displayedStep === 'review') && (
                <CatalogTally
                  mobile
                  proposal={counts}
                  trades={selection.tradeIds.length}
                  existingPrices={existingPrices}
                />
              )}
              {state.error && <Alert tone="danger">{state.error}</Alert>}
              {state.notice && displayedStep !== 'summary' && <Alert>{state.notice}</Alert>}
              {displayedStep === 'welcome' && (
                <div className="flex flex-wrap items-center gap-5 rounded-card border border-line bg-surface p-4 sm:p-5">
                  <img
                    src={welcomeIllustration}
                    width={72}
                    height={72}
                    className="size-16 sm:size-18"
                    alt=""
                  />
                  <div className="min-w-0 flex-1 basis-44">
                    <Input
                      label="Nombre comercial (opcional)"
                      name="organization"
                      autoComplete="organization"
                      value={draft.companyName}
                      maxLength={200}
                      disabled={submitting}
                      placeholder="Ej. Reformas García"
                      onFocus={(event) => revealSetupInput(event.currentTarget)}
                      onChange={(event) => state.setCompanyName(event.currentTarget.value)}
                    />
                  </div>
                </div>
              )}
              {displayedStep === 'trades' && (
                <TradePicker
                  trades={setupDataset.trades}
                  selected={selection.tradeIds}
                  disabled={submitting}
                  onTradeFocus={(input) => revealSetupInput(input, input.labels?.[0] ?? input)}
                  onToggle={(id) =>
                    state.setTradeIds(
                      selection.tradeIds.includes(id)
                        ? selection.tradeIds.filter((value) => value !== id)
                        : [...selection.tradeIds, id],
                    )
                  }
                />
              )}
              {(displayedStep === 'review' || displayedStep === 'summary') && (
                <Alert tone="warning" role="status" className="setup-price-notice">
                  {priceNotice(setupDataset)}
                </Alert>
              )}
              {displayedStep === 'review' && (
                <>
                  {counts && (
                    <CatalogReview
                      chapters={counts.chapters}
                      selection={selection}
                      existingPrices={existingPrices}
                      disabled={submitting}
                      onChapterExcluded={state.setChapterExcluded}
                      onItemExcluded={state.setItemExcluded}
                      onAdjustment={state.setPriceAdjustment}
                    />
                  )}
                  {online && needsRefresh && !submitting && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void state.refreshPreview().catch(() => {})}
                    >
                      Revisar el catálogo actualizado
                    </Button>
                  )}
                  {addedConcepts === 0 && !needsRefresh && (
                    <p role="status" className="text-sm font-semibold text-ink-muted">
                      {itemCount
                        ? 'Estas partidas ya están en tu catálogo. Incluye al menos una partida nueva para continuar.'
                        : 'Incluye al menos una partida antes de añadir la lista.'}
                    </p>
                  )}
                  {existingCount > 0 && (
                    <div className="space-y-2">
                      <p role="status" className="text-sm text-ink-muted">
                        Ya tienes {setupCount(existingCount, 'partida', 'partidas')} en Mi catálogo.
                        Sus precios se conservan.
                      </p>
                      <Link to="/catalog" className={buttonClassName({ variant: 'secondary' })}>
                        Editar precios en Catálogo
                      </Link>
                    </div>
                  )}
                </>
              )}
              {displayedStep === 'summary' && (
                <>
                  <div className="space-y-2 border-y border-line py-4 text-sm text-ink-muted sm:text-base">
                    {state.notice && <p>{state.notice}</p>}
                    {completion?.kind === 'imported' && completion.addedConcepts > 0 && (
                      <p className="font-extrabold text-ink">
                        {setupCount(completion.addedParts, 'capítulo', 'capítulos')} y{' '}
                        {setupCount(
                          completion.addedConcepts,
                          'partida añadida',
                          'partidas añadidas',
                        )}{' '}
                        a Mi catálogo.
                      </p>
                    )}
                    {completion?.kind === 'skipped' && (
                      <p>
                        Tu catálogo queda vacío. Puedes añadir precios más tarde, sin volver a
                        registrarte.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
                    {mode === 'onboarding' && !alreadySettled && (
                      <Link
                        replace
                        to="/budget/new"
                        className={buttonClassName()}
                        onClick={leaveSummary}
                      >
                        Crear mi primer presupuesto <ArrowRight size={17} aria-hidden="true" />
                      </Link>
                    )}
                    <Link
                      replace
                      to="/catalog"
                      onClick={leaveSummary}
                      className={buttonClassName({
                        variant: mode === 'manual' || alreadySettled ? 'primary' : 'secondary',
                      })}
                    >
                      Ver mi catálogo
                    </Link>
                    {returnTo === '/help' && (
                      <Link
                        replace
                        to={returnTo}
                        className={buttonClassName({ variant: 'secondary' })}
                      >
                        Volver a Ayuda
                      </Link>
                    )}
                  </div>
                </>
              )}
            </section>
            {(displayedStep === 'trades' || displayedStep === 'review') && (
              <CatalogTally
                proposal={counts}
                trades={selection.tradeIds.length}
                existingPrices={existingPrices}
              />
            )}
          </div>
          {displayedStep !== 'summary' && (
            <footer
              ref={actionBar}
              className="sticky bottom-0 z-(--z-sticky) mx-[-1rem] mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] sm:mx-[-2rem] sm:px-8 shell:static shell:col-start-2 shell:row-start-2 shell:mx-0 shell:mt-0 shell:px-0"
            >
              {step !== 'welcome' && (mode === 'onboarding' || step === 'review') && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={submitting}
                  onClick={() => move(step === 'review' ? 'trades' : 'welcome', true)}
                >
                  <ArrowLeft size={16} aria-hidden="true" /> Atrás
                </Button>
              )}
              <Button
                type="submit"
                className="ml-auto aria-disabled:cursor-not-allowed aria-disabled:bg-line aria-disabled:text-ink-muted aria-disabled:transition-none aria-disabled:hover:bg-line aria-disabled:active:transform-none"
                loading={submitting}
                aria-disabled={importBlockedOffline || undefined}
                aria-describedby={!online && step === 'review' ? 'setup-offline-status' : undefined}
                disabled={
                  (step === 'trades' && !selection.tradeIds.length) ||
                  (step === 'review' && !canImportPreview)
                }
                onClick={(event) => {
                  if (importBlockedOffline) event.preventDefault();
                }}
              >
                {step === 'welcome' ? (
                  'Empezar'
                ) : step === 'trades' ? (
                  <>
                    Continuar{' '}
                    <span className="shell:hidden">
                      · {setupCount(itemCount, 'partida', 'partidas')}
                    </span>
                  </>
                ) : (
                  'Añadir a mi catálogo'
                )}
              </Button>
              {mode === 'onboarding' && (
                <Button
                  type="button"
                  variant="link"
                  className="w-full max-shell:justify-center shell:w-auto"
                  disabled={!online || submitting || conflict}
                  aria-describedby={!online ? 'setup-offline-status' : undefined}
                  onClick={() => void skip().catch(() => {})}
                >
                  Empezar sin precios
                </Button>
              )}
            </footer>
          )}
        </form>
      </main>
      <ConfirmModal
        open={confirmExit}
        onClose={() => setConfirmExit(false)}
        title="Salir del asistente"
        message={
          online && mode === 'onboarding' && !conflict
            ? 'Puedes empezar sin precios y preparar el catálogo más tarde.'
            : 'Tu selección se conserva. Puedes salir sin guardar cambios y retomar tu catálogo más adelante.'
        }
        confirmLabel={
          online && mode === 'onboarding' && !conflict ? 'Empezar sin precios' : 'Salir sin guardar'
        }
        cancelLabel="Seguir aquí"
        variant="primary"
        onConfirm={online && mode === 'onboarding' && !conflict ? skip : leave}
      />
    </div>
  );
}
