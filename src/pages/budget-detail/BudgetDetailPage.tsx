import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  useParams,
  useBlocker,
  useLocation,
  useNavigate,
  useNavigation,
  useOutletContext,
} from 'react-router-dom';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { ConfirmedDraftStorageError } from '@bg/app-core/stores/budget';
import { BudgetStructureButton } from '@/features/budget-structure/BudgetStructureButton';
import { BudgetHeader } from './components/BudgetHeader';
import { BudgetEditor } from '@/features/budget-editor/ui/BudgetEditor';
import { BudgetSummary } from '@/features/budget-editor/ui/BudgetSummary';
import { AddWorkItemButton } from '@/features/budget-editor/ui/AddWorkItemButton';
import { Alert, buttonClassName, ExportPdfButton, PageLink } from '@/shared/ui';
import { ShareButton } from './components/ShareButton';
import { SaveTemplateButton } from './components/SaveTemplateButton';
import { useBudgetStore, useActiveBudget, useActiveBudgetRecord } from '@/entities/budget';
import { ExportBc3Button } from '@/features/bc3-exchange';
import { useProfileStore } from '@/entities/profile';
import { useUserStore } from '@/entities/user';
import { useAuthStore } from '@/entities/auth';
import {
  fetchLead,
  ESTIMATOR_QUALITIES,
  LEGACY_ESTIMATOR_QUALITIES,
  ESTIMATOR_ROOMS,
  ESTIMATOR_SCOPES,
  LEAD_START_TIMINGS,
  type QuoteLead,
} from '@/entities/quote-estimator';
import {
  Button,
  Card,
  ConfirmModal,
  BudgetLimitReached,
  OfflineUnavailable,
  PageHeader,
} from '@/shared/ui';
import { BudgetSkeleton } from './components/BudgetSkeleton';
import { LegacyBudgetConsultation } from './components/LegacyBudgetConsultation';
import { budgetConsultationEnabled } from '@/shared/firebase/legacyBudgetDemo';
import {
  Trash2,
  Save,
  X,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Copy,
  FolderKanban,
} from 'lucide-react';
import { t } from '@/shared/i18n';
import { getBudgetSlotsUsed } from '@/shared/lib/utils';
import { useProjectStore } from '@/entities/project';
import { preservePageReturnTab, usePageNavigation } from '@/shared/ui/page-view-transition';
import {
  getMemoryResource,
  loadMemoryResource,
  OfflineReadUnavailableError,
} from '@/shared/lib/memoryResourceCache';
import { reportNetworkUnavailable, useNetworkStore } from '@/shared/model/network';

export function BudgetDetailPage() {
  const { budgetId = 'new' } = useParams<{ budgetId: string }>();
  const uid = useAuthStore((s) => s.user?.uid);
  const ready = useOutletContext<boolean>();
  const canonical = useBudgetStore((state) => state.records.some(({ id }) => id === budgetId));
  const key = `${uid}:${sessionRevision()}:${budgetId}`;
  if (budgetConsultationEnabled && budgetId !== 'new' && (!ready || !canonical))
    return uid ? <LegacyBudgetConsultation key={key} uid={uid} id={budgetId} /> : null;
  return <BudgetDetailContent key={key} budgetId={budgetId} />;
}
function BudgetDetailContent({ budgetId }: { budgetId: string }) {
  const { navigate, navigateBack } = usePageNavigation();
  const replaceRoute = useNavigate();
  const location = useLocation();
  const { state: navigationState } = useNavigation();
  const isDraft = budgetId === 'new';
  const leadId = new URLSearchParams(location.search).get('leadId');
  const draftKey = leadId ? `budget:lead:${leadId}` : 'budget';
  const uid = useAuthStore((s) => s.user?.uid);
  const online = useNetworkStore((s) => s.online);
  const allowDraftNavigation = useRef(false);
  const saveRoute = useRef<symbol | null>(null);

  const setActiveBudget = useBudgetStore((s) => s.setActiveBudget);
  const startDraft = useBudgetStore((s) => s.startDraft);
  const startDraftFromLead = useBudgetStore((s) => s.startDraftFromLead);
  const savingDraft = useBudgetStore((s) => s.savingDraft);
  const [saveError, setSaveError] = useState('');
  const [storageNotice, setStorageNotice] = useState<{
    message: string;
    open: () => void;
    draft: ReturnType<typeof useBudgetStore.getState>['draft'];
  } | null>(null);
  const cachedLead =
    uid && leadId
      ? (getMemoryResource<QuoteLead>(`private:${uid}:lead:${leadId}`) ??
        getMemoryResource<QuoteLead[]>(`private:${uid}:leads`)?.find((lead) => lead.id === leadId))
      : undefined;
  const [leadContext, setLeadContext] = useState<QuoteLead | null | undefined>(
    leadId ? cachedLead : null,
  );
  const saveDraft = useBudgetStore((s) => s.saveDraft);
  const discardDraft = useBudgetStore((s) => s.discardDraft);
  const deleteBudget = useBudgetStore((s) => s.deleteBudget);
  const startDraftFromBudget = useBudgetStore((s) => s.startDraftFromBudget);
  const acceptBudget = useBudgetStore((s) => s.acceptBudget);
  const withdrawBudgetAcceptance = useBudgetStore((s) => s.withdrawBudgetAcceptance);
  const linkProject = useBudgetStore((s) => s.linkProject);
  const convertBudgetToProject = useProjectStore((s) => s.convertBudgetToProject);
  const draftBudget = useBudgetStore((s) => (s.draftKey === draftKey ? s.draft : null));
  const conflict = useBudgetStore((s) => s.conflicts.includes(budgetId));
  const reloadBudget = useBudgetStore((s) => s.reloadBudget);
  const overwriteBudget = useBudgetStore((s) => s.overwriteBudget);
  const [conflictError, setConflictError] = useState('');
  const canCreateBudget = useUserStore((s) => s.canCreateBudget);
  const userData = useUserStore((s) => s.userData);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showAcceptConfirm, setShowAcceptConfirm] = useState(false);
  const [showWithdrawConfirm, setShowWithdrawConfirm] = useState(false);
  const [showConvertConfirm, setShowConvertConfirm] = useState(false);
  const partidasKey = `collapsed-partidas-${budgetId ?? 'new'}`;
  const [showPartidas, setShowPartidas] = useState(() => {
    try {
      const stored = localStorage.getItem(partidasKey);
      return stored !== null ? stored === 'true' : true;
    } catch {
      return true;
    }
  });
  const togglePartidas = () =>
    setShowPartidas((prev) => {
      localStorage.setItem(partidasKey, String(!prev));
      return !prev;
    });
  const activeBudget = useActiveBudget();
  const activeRecord = useActiveBudgetRecord();
  const profile = useProfileStore((s) => s.profile);
  const budgetExists = useBudgetStore((s) => s.records.some((b) => b.id === budgetId));
  const budgetsLoaded = useBudgetStore((s) => s.loaded);
  const dataRefreshVersion = useNetworkStore((s) => s.dataRefreshVersion);
  const readOnlySource = !!activeBudget?.acceptedAt || !!activeBudget?.projectId;

  useLayoutEffect(() => {
    if (navigationState !== 'idle') return;
    saveRoute.current = Symbol();
    return () => {
      saveRoute.current = null;
    };
  }, [location, navigationState]);

  // Initialize draft or set active budget
  useEffect(() => {
    if (isDraft) {
      if (leadId) {
        if (!uid) return;
        let active = true;
        loadMemoryResource(`private:${uid}:lead:${leadId}`, () => fetchLead(uid, leadId))
          .then((lead) => {
            if (!active) return;
            setLeadContext(lead);
            if (lead) startDraftFromLead(lead, !useUserStore.getState().canCreateBudget());
          })
          .catch((error) => {
            if (
              active &&
              !(error instanceof OfflineReadUnavailableError) &&
              !reportNetworkUnavailable(error)
            )
              setLeadContext(null);
          });
        return () => {
          active = false;
        };
      }
      startDraft(!useUserStore.getState().canCreateBudget());
    } else if (budgetId) {
      setActiveBudget(budgetId);
    }
    return () => {
      if (!isDraft) setActiveBudget(null);
    };
  }, [budgetId, isDraft, setActiveBudget, startDraft, startDraftFromLead, leadId, uid]);

  useEffect(() => {
    if (dataRefreshVersion === 0 || !isDraft || !leadId || !uid) return;
    let active = true;
    void loadMemoryResource(`private:${uid}:lead:${leadId}`, () => fetchLead(uid, leadId))
      .then((lead) => {
        if (active) setLeadContext(lead);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [dataRefreshVersion, isDraft, leadId, uid]);

  // Block in-app navigation when draft has content
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (currentLocation.pathname === nextLocation.pathname) return false;
    if (allowDraftNavigation.current) {
      allowDraftNavigation.current = false;
      return false;
    }
    const draft = useBudgetStore.getState().draft;
    if (!draft) return false;
    const { business, tree } = draft.document;
    return business.clientName !== '' || business.address !== '' || tree.length > 0;
  });

  useEffect(() => {
    if (blocker.state === 'blocked') {
      const confirmed = window.confirm(t('budget.unsavedChanges'));
      if (confirmed) {
        discardDraft();
        blocker.proceed();
      } else {
        blocker.reset();
      }
    }
  }, [blocker, discardDraft]);

  // Block browser close / refresh when draft has content
  useEffect(() => {
    if (!isDraft) return;
    const handler = (e: BeforeUnloadEvent) => {
      const draft = useBudgetStore.getState().draft;
      const content = draft?.document;
      if (
        content &&
        (content.business.clientName !== '' ||
          content.business.address !== '' ||
          content.tree.length > 0)
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDraft]);

  const handleSave = async () => {
    const route = saveRoute.current;
    const revision = sessionRevision();
    const target = useBudgetStore.getState();
    if (!isDraft || !uid || !route || !target.draft || target.draftKey !== draftKey) return;
    const isCurrent = () =>
      saveRoute.current === route &&
      isSessionCurrent(uid, revision) &&
      useAuthStore.getState().user?.uid === uid;
    const replaceConfirmed = (id: string) => {
      const current = useBudgetStore.getState();
      if (id && isCurrent() && !current.draft && current.activeBudgetId === id) {
        const destination = `/budget/${id}`;
        // Do not defer the replace past the session and route checks above.
        void replaceRoute(destination, {
          replace: true,
          state: preservePageReturnTab(location.state, undefined, destination),
          viewTransition: false,
        });
      }
    };
    setSaveError('');
    setStorageNotice(null);
    try {
      replaceConfirmed(await saveDraft());
    } catch (e) {
      if (!isCurrent() || useBudgetStore.getState().draft !== target.draft) return;
      if (e instanceof ConfirmedDraftStorageError) {
        setStorageNotice({
          message: e.message,
          draft: target.draft,
          open: () => {
            if (isCurrent() && e.openBudget()) replaceConfirmed(e.budgetId);
          },
        });
      } else {
        setSaveError(
          e instanceof Error ? e.message : 'No se ha podido guardar. Vuelve a intentarlo.',
        );
      }
    }
  };

  const handleDiscard = () => {
    discardDraft();
    navigateBack('/');
  };

  // Redirect if budget doesn't exist (only after data loaded)
  useEffect(() => {
    if (!isDraft && budgetId && budgetsLoaded && !budgetExists) {
      navigate('/', { replace: true });
    }
  }, [isDraft, budgetId, budgetExists, budgetsLoaded, navigate]);

  if (!isDraft && !budgetsLoaded) {
    return online ? (
      <BudgetSkeleton />
    ) : (
      <div className="page-container">
        <PageHeader
          title="Presupuesto"
          description="El contenido de este presupuesto aún no está disponible en esta sesión."
          backTo="/budgets"
          backLabel="Volver a presupuestos"
        />
        <OfflineUnavailable />
      </div>
    );
  }
  if (!isDraft && !budgetExists) return null;

  if (isDraft && !canCreateBudget() && !draftBudget) {
    return (
      <div className="page-container">
        <PageHeader
          title="Nuevo presupuesto"
          description="Consulta las condiciones de tu plan antes de crear otro presupuesto."
          backTo="/budgets"
          backLabel="Volver a presupuestos"
        />
        <div className="w-full max-w-sm">
          <BudgetLimitReached
            budgetSlotsUsed={getBudgetSlotsUsed(userData?.totalBudgetsCreated ?? 0)}
          />
        </div>
      </div>
    );
  }

  if (isDraft && leadId && leadContext === undefined) {
    return online ? (
      <BudgetSkeleton />
    ) : (
      <div className="page-container">
        <PageHeader
          title="Nuevo presupuesto"
          description="El contenido de la solicitud aún no está disponible en esta sesión."
          backTo="/profile/solicitudes"
          backLabel="Volver a solicitudes"
        />
        <OfflineUnavailable />
      </div>
    );
  }

  if (isDraft && leadId && leadContext === null) {
    return (
      <div className="page-container">
        <PageHeader
          title="Solicitud no disponible"
          description="No se ha podido abrir el contexto de origen de este borrador."
          backTo="/profile/solicitudes"
          backLabel="Volver a solicitudes"
        />
        <p className="mt-4 text-sm text-gray-600">
          No se ha encontrado la solicitud. Puede que se haya borrado o que ya no tengas acceso.
        </p>
      </div>
    );
  }

  if (isDraft && !draftBudget) return null;

  return (
    <div className="page-container budget-document">
      <div className="budget-document-content print:p-[10mm]">
        <PageHeader
          title={isDraft ? 'Nuevo presupuesto' : 'Presupuesto'}
          description={
            readOnlySource
              ? 'Este presupuesto se conserva como referencia de la oferta aceptada.'
              : 'Define los capítulos y sus partidas, revisa los importes y completa los datos del cliente.'
          }
          backTo="/budgets"
          backLabel="Volver a presupuestos"
        />

        {isDraft && (
          <Alert tone="warning" plain role="none" className="draft-banner no-print mb-4 w-full">
            {t('budget.draftBanner')} <strong>{t('budget.draftBannerBold')}</strong>.
          </Alert>
        )}

        {/* Page Card */}
        {saveError && (
          <p className="field-error" role="alert">
            {saveError}
          </p>
        )}
        {storageNotice && storageNotice.draft === draftBudget && (
          <Alert tone="warning" className="mb-4 no-print">
            <p>{storageNotice.message}</p>
            <Button className="mt-2" variant="secondary" onClick={storageNotice.open}>
              Abrir presupuesto guardado
            </Button>
          </Alert>
        )}
        {conflict && (
          <Alert
            tone="warning"
            plain
            className="mb-4"
            title="Este presupuesto se ha guardado desde otro dispositivo."
            action={
              <>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setConflictError('');
                    void reloadBudget(budgetId).catch((e: unknown) =>
                      setConflictError(
                        e instanceof Error ? e.message : 'No se ha podido recargar.',
                      ),
                    );
                  }}
                >
                  Cargar la versión guardada
                </Button>
                <Button
                  onClick={() => {
                    setConflictError('');
                    void overwriteBudget(budgetId).catch((e: unknown) =>
                      setConflictError(e instanceof Error ? e.message : 'No se ha podido guardar.'),
                    );
                  }}
                >
                  Guardar mis cambios
                </Button>
                {conflictError && <p className="w-full text-danger-ink">{conflictError}</p>}
              </>
            }
          >
            Tus últimos cambios no se han guardado para no sobrescribir la otra versión. Elige qué
            versión conservar.
          </Alert>
        )}
        {activeBudget?.projectId && (
          <Alert
            tone="success"
            plain
            className="mb-4"
            title="Presupuesto convertido en proyecto"
            action={
              <PageLink
                className={buttonClassName({ variant: 'outline' })}
                to={`/projects/${activeBudget.projectId}`}
              >
                <FolderKanban size={16} />
                Abrir proyecto
              </PageLink>
            }
          >
            La oferta aceptada permanece aquí como documento de referencia.
          </Alert>
        )}
        {activeBudget?.acceptedAt && !activeBudget.projectId && (
          <div className="mb-4 rounded-xl bg-canvas px-4 py-4 text-sm text-ink-soft" role="status">
            <p className="font-semibold">
              Presupuesto aceptado el{' '}
              {new Date(activeBudget.acceptedAt).toLocaleDateString('es-ES')}.
            </p>
            <p className="mt-1">Puedes retirarlo para volver a editar o convertirlo en proyecto.</p>
          </div>
        )}
        <Card className="p-4 sm:p-8 print:shadow-none print:border-none print:rounded-none">
          <fieldset disabled={savingDraft || readOnlySource} className="min-w-0">
            {isDraft && (
              <div className="mb-5 no-print">
                <BudgetStructureButton />
              </div>
            )}
            <BudgetHeader key={activeBudget?.id || 'new'} />

            {isDraft && leadContext && draftBudget?.sourceLeadId === leadContext.id && (
              <section aria-label="Contexto de la solicitud" className="mt-5">
                <Card className="border-line-strong bg-surface-muted p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-semibold text-gray-900">
                        Solicitud de {leadContext.contact.name}
                      </h2>
                      <p className="mt-1 text-sm text-gray-600">
                        <a className="underline" href={`mailto:${leadContext.contact.email}`}>
                          {leadContext.contact.email}
                        </a>{' '}
                        ·{' '}
                        <a
                          className="underline"
                          href={`tel:${leadContext.contact.phone.replace(/[^+\d]/g, '')}`}
                        >
                          {leadContext.contact.phone}
                        </a>
                      </p>
                    </div>
                    <PageLink
                      back
                      to="/profile/solicitudes"
                      className="text-sm font-medium text-primary underline underline-offset-2"
                    >
                      Volver a solicitudes
                    </PageLink>
                  </div>
                  <ul className="mt-3 space-y-1 text-sm text-gray-700">
                    {leadContext.selections.map((selection, index) => {
                      const room = ESTIMATOR_ROOMS.find((item) => item.id === selection.room);
                      const quantity = selection.quantity ?? 1;
                      const ordinal = leadContext.selections
                        .slice(0, index + 1)
                        .filter(
                          (item) => item.room === selection.room && Boolean(item.instanceId),
                        ).length;
                      const roomLabel = selection.instanceId
                        ? `${room?.label ?? selection.room} ${ordinal}`
                        : quantity > 1
                          ? `${room?.pluralLabel ?? selection.room} (${quantity})`
                          : room?.label;
                      const areaLabel =
                        quantity > 1 && !selection.instanceId
                          ? `${selection.areaM2} m² c/u (${selection.areaM2 * quantity} m² total)`
                          : `${selection.areaM2} m²`;
                      return (
                        <li key={selection.instanceId ?? `${selection.room}-${index}`}>
                          {roomLabel} ·{' '}
                          {ESTIMATOR_SCOPES.find((item) => item.id === selection.scope)?.label} ·
                          Calidad{' '}
                          {(leadContext.schemaVersion === 2
                            ? ESTIMATOR_QUALITIES
                            : LEGACY_ESTIMATOR_QUALITIES
                          )
                            .find((item) => item.id === selection.quality)
                            ?.label?.toLowerCase()}{' '}
                          · {areaLabel}
                        </li>
                      );
                    })}
                  </ul>
                  {leadContext.startTiming && (
                    <p className="mt-3 text-sm text-gray-700">
                      Inicio previsto:{' '}
                      {LEAD_START_TIMINGS.find((option) => option.id === leadContext.startTiming)
                        ?.label ?? leadContext.startTiming}
                    </p>
                  )}
                  <p className="mt-3 text-sm font-medium text-primary">
                    Horquilla orientativa:{' '}
                    {(leadContext.estimate.minimumCents / 100).toLocaleString('es-ES', {
                      style: 'currency',
                      currency: 'EUR',
                    })}
                    {' – '}
                    {(leadContext.estimate.maximumCents / 100).toLocaleString('es-ES', {
                      style: 'currency',
                      currency: 'EUR',
                    })}
                    <span className="ml-2 font-normal text-gray-500">
                      sin IVA · no se copia como precio
                    </span>
                  </p>
                </Card>
              </section>
            )}

            <div
              role="button"
              tabIndex={0}
              onClick={togglePartidas}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  togglePartidas();
                }
              }}
              className="flex items-center gap-1 text-sm font-medium text-gray-500 hover:text-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus cursor-pointer mt-4 mb-3 no-print px-2 py-1.5 -ml-2 rounded hover:bg-gray-50 uppercase"
              aria-expanded={showPartidas}
            >
              {showPartidas ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              {t('budget.workItems')}
            </div>

            <div className={`collapsible ${showPartidas ? 'open' : ''} print:grid-rows-[1fr]!`}>
              <div>
                <BudgetEditor key={activeBudget?.id || 'new'} />

                <div className="mt-4 flex items-center gap-3 no-print">
                  <AddWorkItemButton />
                </div>
              </div>
            </div>

            <BudgetSummary />
          </fieldset>

          {/* Actions Bar */}
          <div className="mt-8 border-t border-gray-200 pt-6 no-print">
            {isDraft ? (
              <div className="draft-actions flex items-center justify-end gap-2">
                <Button className="draft-action-button" variant="danger" onClick={handleDiscard}>
                  <X size={16} />
                  {t('budget.discard')}
                </Button>
                <Button
                  className="draft-action-button"
                  onClick={() => void handleSave()}
                  loading={savingDraft}
                >
                  <Save size={16} />
                  {savingDraft ? 'Guardando…' : 'Guardar'}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <ShareButton />
                  {activeBudget && <ExportPdfButton budget={activeBudget} company={profile} />}
                  <ExportBc3Button
                    document={activeRecord?.document}
                    documentId={activeRecord && `budget/${activeRecord.id}`}
                    documentRevision={activeRecord?.revision}
                    name={`presupuesto-${activeBudget?.info.budgetNumber || activeBudget?.info.address || 'budgenerator'}`}
                  />
                </div>
                <div className="flex justify-end">
                  <SaveTemplateButton />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  {activeBudget?.projectId ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        allowDraftNavigation.current = true;
                        startDraftFromBudget(budgetId);
                        navigate('/budget/new');
                      }}
                    >
                      <Copy size={16} />
                      Crear copia para editar
                    </Button>
                  ) : activeBudget?.acceptedAt ? (
                    <>
                      <Button variant="secondary" onClick={() => setShowWithdrawConfirm(true)}>
                        Retirar aceptación
                      </Button>
                      <Button onClick={() => setShowConvertConfirm(true)}>
                        <FolderKanban size={16} />
                        Convertir en proyecto
                      </Button>
                    </>
                  ) : (
                    <Button onClick={() => setShowAcceptConfirm(true)}>
                      <CheckCircle2 size={16} />
                      Marcar como aceptado
                    </Button>
                  )}
                  {!readOnlySource && (
                    <Button variant="danger" onClick={() => setShowDeleteConfirm(true)}>
                      <Trash2 size={16} />
                      {t('budget.deleteBudget')}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>

      <ConfirmModal
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        title={t('budget.deleteConfirmTitle')}
        message={t('budget.deleteConfirmMessage')}
        confirmLabel={t('common.delete')}
        onConfirm={async () => {
          if (budgetId && budgetId !== 'new') {
            await deleteBudget(budgetId);
          }
          setShowDeleteConfirm(false);
          navigate('/', { replace: true });
        }}
      />
      <ConfirmModal
        open={showAcceptConfirm}
        onClose={() => setShowAcceptConfirm(false)}
        title="¿Marcar como aceptado?"
        message="El presupuesto quedará bloqueado para edición. Podrás retirar la aceptación mientras no se haya convertido en proyecto."
        confirmLabel="Marcar como aceptado"
        variant="primary"
        onConfirm={async () => {
          await acceptBudget(budgetId);
          setShowAcceptConfirm(false);
        }}
      />
      <ConfirmModal
        open={showWithdrawConfirm}
        onClose={() => setShowWithdrawConfirm(false)}
        title="¿Retirar la aceptación?"
        message="El presupuesto volverá a ser editable y podrás modificar la oferta."
        confirmLabel="Retirar aceptación"
        variant="primary"
        onConfirm={async () => {
          await withdrawBudgetAcceptance(budgetId);
          setShowWithdrawConfirm(false);
        }}
      />
      <ConfirmModal
        open={showConvertConfirm}
        onClose={() => setShowConvertConfirm(false)}
        title="¿Convertir en proyecto?"
        message="Se guardará una copia independiente de esta oferta para seguir el avance. El presupuesto quedará como referencia de solo lectura y el proyecto conservará su plaza en tu plan."
        confirmLabel="Convertir en proyecto"
        variant="primary"
        onConfirm={async () => {
          const projectId = await convertBudgetToProject(budgetId);
          linkProject(budgetId, projectId);
          setShowConvertConfirm(false);
          navigate(`/projects/${projectId}`);
        }}
      />
    </div>
  );
}
