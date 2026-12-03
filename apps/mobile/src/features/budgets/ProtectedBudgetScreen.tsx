import { use, useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useNavigation, useRoute, useRouter } from 'expo-router';
import { createStore } from 'zustand/vanilla';
import { randomUUID } from 'expo-crypto';
import { getAuth } from '@react-native-firebase/auth';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import {
  createProtectedBudgetDraft,
  PROTECTED_BUDGET_DRAFT_KEY,
} from '@bg/app-core/stores/protectedBudgetDraft';
import { hasBc3Items } from '@bg/domain/bc3/importPreview';
import type { BudgetRecord } from '@bg/domain/budget/record';
import { addItem, updateBusiness } from '@bg/domain/construction-document';
import { t } from '@bg/domain/i18n';
import { toUserMessage, UserFacingError } from '@bg/domain/lib/errors';
import type { BudgetAdjustment, BudgetInfo } from '@bg/domain/types';
import { createProtectedBudgetCreationRepository } from '@bg/firebase-api/protectedBudgetCreation';
import {
  useProtectedBudgetWriteAccess,
  type ProtectedBudgetDependencies,
} from '../../platform/protectedBudgetBinding';
import { captureDeviceWipeGuard } from '../../session/deviceSession';
import { repositories, useNetworkStore, useSessionStore, useUserStore } from '../../state/stores';
import { Button, LoadingScreen, Notice, Screen, Text } from '../../ui';
import { Bc3Import } from '../bc3-import/Bc3Import';
import { BudgetEditor } from './BudgetEditor';
import { isAppOffline } from './offline';
import {
  matchesSheet,
  ProtectedSheetScope,
  type ProtectedDocumentEdit,
  type ProtectedSheetGrant,
  type SheetLocation,
} from './protectedSheetScope';

type Draft = ReturnType<typeof createProtectedBudgetDraft>;
type Report = Awaited<ReturnType<Draft['load']>>;
type Ready = Extract<Report, { kind: 'ready' }>;
const sizeNotice =
  'El documento supera el límite de guardado de 7,2 MB o de ocho bloques. Es distinto del límite de 8 MB del archivo BC3.';
const offlineNotice =
  'La operación no se inició por falta de conexión o porque la conexión cambió. Vuelve a intentarlo de forma explícita.';

class PreviewBlockedError extends UserFacingError {
  constructor(readonly kind: 'offline' | 'too-large') {
    super(kind === 'offline' ? offlineNotice : sizeNotice);
  }
}
type RejectedInfo = Pick<Ready, 'id' | 'generation'> & {
  values: Partial<BudgetInfo>;
  reviewed: boolean;
};

const sameDraft = (pending: RejectedInfo, ready: Ready) =>
  pending.id === ready.id && pending.generation === ready.generation;
type Lifetime = {
  id: number;
  binding: ProtectedBudgetDependencies;
  draft: Draft;
  isCurrent(): boolean;
  first: Promise<Report>;
  focus(period: symbol): void;
  isBaseCurrent(period: symbol): boolean;
  blur(): void;
  dispose(): void;
  openSheet(
    location: SheetLocation,
    record: BudgetRecord,
    edit: (operation: ProtectedDocumentEdit) => BudgetRecord | undefined,
  ): void;
};

export function ProtectedBudgetScreen({
  uid,
  binding,
}: {
  uid: string;
  binding: ProtectedBudgetDependencies;
}) {
  const navigation = useNavigation();
  const router = useRouter();
  const { key: routeKey } = useRoute();
  const sheets = use(ProtectedSheetScope);
  const generation = useRef(0);
  const currentLifetime = useRef<Lifetime | null>(null);
  const [view, setView] = useState<{ lifetime: Lifetime; period: symbol } | null>(null);

  useEffect(() => () => currentLifetime.current?.dispose(), [binding, uid]);

  useFocusEffect(
    useCallback(() => {
      const period = Symbol();
      const previous = currentLifetime.current;
      if (previous?.binding === binding && previous.isCurrent()) {
        previous.focus(period);
        setView({ lifetime: previous, period });
        return previous.blur;
      }
      previous?.dispose();
      const scope = { uid, revision: sessionRevision() };
      const wipeIsCurrent = captureDeviceWipeGuard();
      let active = true;
      let basePeriod: symbol | undefined = period;
      let grant: ProtectedSheetGrant | undefined;
      let claimedRoute: string | undefined;
      let stop = () => {};
      const revokeSheet = () => {
        const revoked = grant;
        grant = undefined;
        claimedRoute = undefined;
        if (revoked && sheets?.getState() === revoked) sheets.setState(null, true);
      };
      const invalidate = () => {
        active = false;
        revokeSheet();
        stop();
        if (currentLifetime.current?.isCurrent === isCurrent) {
          currentLifetime.current = null;
          setView(null);
        }
      };
      const destinationIsCurrent = () => {
        const route = navigation.getState()?.routes.find(({ key }) => key === routeKey);
        return route && Object.keys(route.params ?? {}).length === 0;
      };
      const activeSheet = (state = navigation.getState()) => {
        if (!grant || !navigation.getParent()?.isFocused()) return;
        const route = state?.routes[state.index];
        if (
          route?.name === `bc3-draft/${grant.location.kind}` &&
          matchesSheet(grant, route.params ?? {})
        ) {
          claimedRoute ??= route.key;
          if (route.key === claimedRoute) return route.key;
        }
      };
      const isCurrent = () => {
        if (
          active &&
          ((!navigation.isFocused() && !activeSheet()) ||
            !destinationIsCurrent() ||
            !isSessionCurrent(uid, scope.revision) ||
            getAuth().currentUser?.uid !== uid ||
            !wipeIsCurrent() ||
            binding.readAccess().read !== true)
        )
          active = false;
        return active;
      };
      const stopAuth = repositories.auth.onAuthChange((user) => {
        if (user?.uid !== uid) invalidate();
      });
      const stopSession = useSessionStore.subscribe(() => {
        if (!isSessionCurrent(uid, scope.revision)) invalidate();
      });
      const stopAccess = binding.subscribeAccess(() => {
        if (binding.readAccess().read !== true) invalidate();
      });
      const stopRoute = navigation.addListener('state', ({ data: { state } }) => {
        const route = state.routes[state.index];
        const baseSelected =
          route?.key === routeKey && Object.keys(route.params ?? {}).length === 0;
        if (active && !baseSelected && !activeSheet(state)) invalidate();
      });
      stop = () => {
        stopRoute();
        stopAccess();
        stopSession();
        stopAuth();
      };
      const repository = createProtectedBudgetCreationRepository({
        binding: binding.transport,
        guardMutation: binding.guardMutation,
        readAccess: () => binding.readAccess(),
        readConnection: () => ({
          online: !isAppOffline(),
          revision: useNetworkStore.getState().recoveryVersion,
        }),
        readScope: () =>
          basePeriod && !grant && navigation.isFocused() && isCurrent() ? scope : null,
      });
      const draft = createProtectedBudgetDraft({
        scope,
        isCurrent,
        readAccess: () => binding.readAccess(),
        repository,
        storage: binding.storage,
        commandId: randomUUID,
        canDispatch: () => !isAppOffline(),
        canCreateBudget: () => useUserStore.getState().canCreateBudget(),
      });
      if (!isCurrent()) {
        invalidate();
        return;
      }
      const lifetime: Lifetime = {
        id: ++generation.current,
        binding,
        draft,
        isCurrent,
        first: draft.load(),
        focus(next) {
          revokeSheet();
          basePeriod = next;
        },
        isBaseCurrent(capture) {
          return basePeriod === capture && !grant && navigation.isFocused() && isCurrent();
        },
        blur() {
          // Retire remote callbacks now. The stack readback for a just-pushed sheet can lag blur.
          basePeriod = undefined;
          if (!grant) invalidate();
          else
            void Promise.resolve().then(() => {
              if (active && !basePeriod && !activeSheet()) invalidate();
            });
        },
        dispose: invalidate,
        openSheet(location, snapshot, edit) {
          if (!sheets || !basePeriod || !navigation.isFocused() || !isCurrent() || grant) return;
          const params = {
            sheetToken: randomUUID(),
            ...('chapterId' in location && location.chapterId
              ? { chapterId: location.chapterId }
              : {}),
            ...(location.kind === 'item' ? { itemId: location.itemId } : {}),
          };
          const record = createStore<BudgetRecord>()(() => snapshot);
          let retired = false;
          const lease: ProtectedSheetGrant = {
            location,
            params,
            record,
            isCurrent(key) {
              return !retired && grant === lease && isCurrent() && activeSheet() === key;
            },
            canWrite: () => binding.readAccess().write === true,
            subscribeAccess: (listener) => binding.subscribeAccess(listener),
            mutate(operation) {
              if (retired || grant !== lease || !activeSheet() || !isCurrent()) return false;
              const next = edit(operation);
              if (!next) return false;
              record.setState(next, true);
              return true;
            },
            leave() {
              retired = true;
              void Promise.resolve().then(() => {
                if (grant === lease && !navigation.isFocused()) invalidate();
              });
            },
          };
          grant = lease;
          sheets.setState(lease, true);
          router.push({ pathname: `/budgets/bc3-draft/${location.kind}`, params });
        },
      };
      currentLifetime.current = lifetime;
      setView({ lifetime, period });
      return lifetime.blur;
    }, [binding, navigation, routeKey, router, sheets, uid]),
  );

  if (!view || view.lifetime.binding !== binding)
    return (
      <Screen edges={[]}>
        <Notice tone="warning">Vuelve a entrar para consultar el borrador protegido BC3.</Notice>
      </Screen>
    );
  return <ProtectedBudgetEditor key={view.lifetime.id} uid={uid} {...view} />;
}

function describe(kind: Report['kind']) {
  switch (kind) {
    case 'empty':
      return 'No hay un borrador protegido BC3. Puedes revisar un archivo sin guardarlo como presupuesto.';
    case 'deleted':
      return 'El presupuesto se guardó y después se borró. No se volverá a crear con el mismo número.';
    case 'new-pending':
      return 'No se ha confirmado la preparación del borrador anterior. Comprueba ese intento antes de elegir otro archivo.';
    case 'ready-unowned':
      return 'Hay un borrador reservado, pero este dispositivo no tiene su copia. No se sustituirá con otro archivo.';
    case 'disabled':
      return 'La operación no está disponible. No se ha iniciado otro guardado.';
    case 'quota':
      return 'El borrador no se ha guardado como presupuesto. Revisa si quedan plazas en tu plan.';
    case 'invalid':
      return 'No se ha aceptado el borrador. Consulta su estado antes de volver a guardar.';
    case 'too-large':
      return sizeNotice;
    case 'offline':
      return offlineNotice;
    default:
      return 'No se ha podido confirmar el estado del borrador. Consulta el estado antes de volver a guardar.';
  }
}

function ProtectedBudgetEditor({
  uid,
  lifetime,
  period,
}: {
  uid: string;
  lifetime: Lifetime;
  period: symbol;
}) {
  const { draft, isCurrent, first, binding } = lifetime;
  const isBaseCurrent = () => lifetime.isBaseCurrent(period);
  const [report, setReport] = useState<Report>();
  const [record, setRecord] = useState<BudgetRecord>();
  const [opened, setOpened] = useState<BudgetRecord>();
  const [busy, setBusy] = useState(false);
  const [rejectedInfo, setRejectedInfo] = useState<RejectedInfo>();
  const [addItemError, setAddItemError] = useState<string>();
  const [moneyError, setMoneyError] = useState<string>();
  const [remotePaused, setRemotePaused] = useState(false);
  const [openError, setOpenError] = useState(false);
  const [importNext, setImportNext] = useState(false);
  const [checkedDeletion, setCheckedDeletion] = useState(false);
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const currentReport = useRef<Report | undefined>(undefined);
  const currentRecord = useRef<BudgetRecord | undefined>(undefined);
  const currentRejectedInfo = useRef<RejectedInfo | undefined>(undefined);
  const inFlight = useRef(false);
  const write = useProtectedBudgetWriteAccess(binding);
  const online = useNetworkStore((state) => state.online && state.browserOnline);

  const changeRejectedInfo = useCallback((info?: RejectedInfo) => {
    currentRejectedInfo.current = info;
    setRejectedInfo(info);
  }, []);

  const present = useCallback(
    (result: Report, canPrepareAfterDeletion = true) => {
      if (!isCurrent()) return;
      currentReport.current = result;
      // `ready` contains a validated, standalone envelope belonging to this lifetime only.
      const next =
        result.kind === 'ready' ? (JSON.parse(result.snapshot) as BudgetRecord) : undefined;
      currentRecord.current = next;
      setRecord(next);
      setAddItemError(undefined);
      setMoneyError(undefined);
      const rejected = currentRejectedInfo.current;
      if (rejected) changeRejectedInfo({ ...rejected, reviewed: true });
      setOpenError(false);
      setImportNext(false);
      setCheckedDeletion(result.kind === 'deleted' && canPrepareAfterDeletion);
      setPreviewEpoch((epoch) => epoch + 1);
      setReport(result);
    },
    [isCurrent, changeRejectedInfo],
  );

  useEffect(() => {
    void first.then(present);
  }, [first, present]);

  const run = async (
    operation: () => Promise<Report>,
    canPrepareAfterDeletion = true,
    preview = false,
  ) => {
    if (!isBaseCurrent() || inFlight.current || currentReport.current !== report) return;
    if (isAppOffline()) {
      setRemotePaused(true);
      return { kind: 'offline' } as const;
    }
    inFlight.current = true;
    setRemotePaused(false);
    setBusy(true);
    try {
      const result = await operation();
      if (isBaseCurrent()) {
        if (result.kind === 'offline') setRemotePaused(true);
        else if (!(preview && result.kind === 'too-large'))
          present(result, canPrepareAfterDeletion);
        return result;
      }
    } finally {
      inFlight.current = false;
      if (isBaseCurrent()) setBusy(false);
    }
  };

  const edit = (patch: Partial<BudgetInfo>, explicitReapply = false) => {
    const previous = currentRecord.current;
    const pending = currentRejectedInfo.current;
    if (
      !previous ||
      !isBaseCurrent() ||
      currentReport.current !== report ||
      report?.kind !== 'ready' ||
      (pending && !sameDraft(pending, report)) ||
      binding.readAccess().write !== true
    )
      return;
    if (explicitReapply && (!pending?.reviewed || inFlight.current)) return;
    const values = { ...pending?.values, ...patch };
    const attempted = {
      id: report.id,
      generation: report.generation,
      values,
      reviewed: pending?.reviewed ?? false,
    };
    if (pending?.reviewed && !explicitReapply) {
      changeRejectedInfo(attempted);
      return;
    }
    const next = {
      ...previous,
      document: { ...previous.document, business: { ...previous.document.business, ...values } },
    };
    const persisted = draft.edit(JSON.stringify(next));
    if (!isCurrent()) return;
    changeRejectedInfo(persisted ? undefined : attempted);
    if (!persisted) return;
    currentRecord.current = next;
    setRecord(next);
  };

  const canEditDocument = () =>
    isBaseCurrent() &&
    !inFlight.current &&
    !currentRejectedInfo.current &&
    currentReport.current === report &&
    binding.readAccess().write === true;
  const persistDocument = (operation: ProtectedDocumentEdit) => {
    const live = currentRecord.current;
    if (!live || !isCurrent() || currentReport.current !== report) return;
    const next = { ...live, document: operation(live.document) };
    const outcome = draft.editResult(JSON.stringify(next));
    if (outcome === 'too-large') throw new UserFacingError(sizeNotice);
    if (outcome !== 'applied' || !isCurrent()) return;
    currentRecord.current = next;
    setRecord(next);
    return next;
  };
  const editMoney = (patch: { ivaRate: number } | { adjustment: BudgetAdjustment | undefined }) => {
    if (!canEditDocument() || record !== currentRecord.current) return false;
    let updated = false;
    try {
      updated = !!persistDocument((document) => updateBusiness(document, patch));
    } catch (error) {
      // The form stays open if its candidate cannot be persisted.
      if (isBaseCurrent())
        setMoneyError(toUserMessage(error, 'No se han guardado los cambios en los importes.'));
      return false;
    }
    if (isBaseCurrent())
      setMoneyError(updated ? undefined : 'No se han guardado los cambios en los importes.');
    return updated;
  };
  const openSheet = (location: SheetLocation) => {
    const snapshot = currentRecord.current;
    if (snapshot && canEditDocument()) lifetime.openSheet(location, snapshot, persistDocument);
  };
  const addProtectedItem = (chapterId: string) => {
    if (!canEditDocument()) return;
    let itemId = '';
    try {
      const next = persistDocument((document) => {
        const added = addItem(document, chapterId);
        itemId = added.nodeId;
        return added.document;
      });
      if (next && itemId) {
        setAddItemError(undefined);
        openSheet({ kind: 'item', chapterId, itemId });
      } else if (isBaseCurrent()) setAddItemError('No se ha podido añadir la partida al borrador.');
    } catch (error) {
      if (isBaseCurrent())
        setAddItemError(toUserMessage(error, 'No se ha podido añadir la partida al borrador.'));
    }
  };

  const ready: Ready | undefined = report?.kind === 'ready' && record ? report : undefined;
  const rejectedForThisDraft = !!(rejectedInfo && ready && sameDraft(rejectedInfo, ready));
  const hasItems = record && hasBc3Items(record.document);
  const networkNotice =
    (!online || remotePaused) && report?.kind !== 'offline' ? (
      <Notice accessible tone="warning">
        {remotePaused
          ? offlineNotice
          : 'Sin conexión. Las operaciones de servidor están deshabilitadas.'}
      </Notice>
    ) : null;
  const consult = (
    <Button
      label="Consultar estado"
      variant="secondary"
      loading={busy}
      disabled={!online}
      onPress={() => void run(draft.load)}
    />
  );
  const rejectedNotice = rejectedInfo && (
    <>
      <Notice accessible tone="danger" title="Cambios sin guardar en este dispositivo">
        <Text>
          No se ha podido guardar:{' '}
          {Object.keys(rejectedInfo.values)
            .map((field) => t(`header.${field}`))
            .join(', ')}
          . Estos valores no forman parte del presupuesto guardado.
        </Text>
      </Notice>
      {!rejectedForThisDraft
        ? Object.entries(rejectedInfo.values).map(([field, value]) => (
            <Text key={field} selectable>{`${t(`header.${field}`)}: ${value || '—'}`}</Text>
          ))
        : null}
      {rejectedForThisDraft && rejectedInfo.reviewed && write ? (
        <>
          {Object.keys(rejectedInfo.values).map((field) => (
            <Text
              key={field}
              selectable
            >{`Copia actual · ${t(`header.${field}`)}: ${record?.document.business[field as keyof BudgetInfo] || '—'}`}</Text>
          ))}
          <Button
            label="Reaplicar cambios rechazados"
            variant="secondary"
            disabled={busy}
            onPress={() => {
              if (currentRejectedInfo.current === rejectedInfo) edit({}, true);
            }}
          />
        </>
      ) : null}
      <Button
        label="Descartar cambios rechazados"
        variant="secondary"
        onPress={() => {
          if (
            isBaseCurrent() &&
            currentReport.current === report &&
            currentRejectedInfo.current === rejectedInfo
          )
            changeRejectedInfo();
        }}
      />
    </>
  );

  if (opened)
    return (
      <BudgetEditor
        budgetId={opened.id}
        record={opened}
        isDraft={false}
        standalone={{}}
        notices={
          <>
            <Notice
              tone="success"
              title="Presupuesto guardado"
              testID={`protected-budget-root-${opened.id}`}
            >
              Estás viendo la versión guardada. No se han aplicado posibles cambios pendientes de
              este dispositivo.
            </Notice>
            {rejectedNotice}
            {networkNotice}
          </>
        }
      />
    );

  if (ready && record)
    return (
      <BudgetEditor
        budgetId={ready.id}
        record={record}
        isDraft
        standalone={{
          updateInfo:
            write && (!rejectedInfo || rejectedForThisDraft) ? (patch) => edit(patch) : undefined,
          pendingInfo: rejectedForThisDraft ? rejectedInfo?.values : undefined,
          summaryEdits:
            write && !busy && !rejectedInfo
              ? {
                  updateIvaRate: (ivaRate) => {
                    editMoney({ ivaRate });
                  },
                  captureAdjustment: () =>
                    canEditDocument() && record === currentRecord.current
                      ? (adjustment) => {
                          if (!canEditDocument()) return false;
                          if (record !== currentRecord.current) return 'stale';
                          return editMoney({ adjustment });
                        }
                      : undefined,
                }
              : undefined,
          openSheet: write && !busy && !rejectedInfo ? openSheet : undefined,
          addItem: write && !busy && !rejectedInfo ? addProtectedItem : undefined,
        }}
        notices={
          <>
            <Notice tone="warning" title="Borrador protegido BC3">
              Todavía no es un presupuesto guardado. Para proteger la copia, no se puede sustituir
              por otro archivo desde aquí.
            </Notice>
            {ready.hasPendingSave ? (
              <Notice>
                Si reintentas, se enviará la copia del intento anterior, no los cambios posteriores.
              </Notice>
            ) : null}
            {rejectedNotice}
            {networkNotice}
            {moneyError ? (
              <Notice accessible tone="danger">
                {moneyError}
              </Notice>
            ) : null}
            {addItemError ? (
              <Notice accessible tone="danger">
                {addItemError}
              </Notice>
            ) : null}
            {!hasItems ? (
              <Notice accessible tone="danger">
                El borrador debe tener al menos una partida.
              </Notice>
            ) : null}
            {write ? (
              <Button
                label={
                  ready.hasPendingSave ? 'Reintentar guardado anterior' : 'Guardar presupuesto'
                }
                loading={busy}
                disabled={!online || !!rejectedInfo || !hasItems}
                onPress={() => {
                  const live = currentRecord.current;
                  if (currentRejectedInfo.current || !live || !hasBc3Items(live.document)) return;
                  void run(draft.save, false);
                }}
              />
            ) : (
              <Notice>Ahora solo puedes consultar el borrador.</Notice>
            )}
            {consult}
          </>
        }
      />
    );

  if (!report) return <LoadingScreen message="Consultando el estado del borrador BC3…" />;

  const canPrepare =
    report.kind === 'empty' || checkedDeletion || (report.kind === 'saved' && importNext);
  return (
    <Screen edges={[]}>
      {report.kind === 'saved' ? (
        <>
          <Notice title="Hay un presupuesto guardado">
            Puedes abrir la versión guardada sin gastar otra plaza.
          </Notice>
          <Button
            label="Abrir presupuesto guardado"
            disabled={busy}
            onPress={() => {
              if (!isBaseCurrent() || inFlight.current || currentReport.current !== report) return;
              setOpenError(!report.open(setOpened));
            }}
          />
          {openError ? (
            <Notice tone="warning">No se ha podido abrir. Vuelve a consultar su estado.</Notice>
          ) : null}
          {write && !importNext && !rejectedInfo ? (
            <Button
              label="Preparar otro BC3"
              variant="secondary"
              onPress={() => setImportNext(true)}
            />
          ) : null}
        </>
      ) : (
        <Notice>{describe(report.kind)}</Notice>
      )}
      {rejectedNotice}
      {networkNotice}
      {report.kind === 'new-pending' && binding.transport.names.retryNew ? (
        <Button
          label="Comprobar preparación anterior"
          variant="secondary"
          loading={busy}
          disabled={!online}
          onPress={() => void run(draft.retryNew)}
        />
      ) : null}
      {canPrepare && write && !rejectedInfo ? (
        <Bc3Import
          key={`${PROTECTED_BUDGET_DRAFT_KEY}:${previewEpoch}`}
          uid={uid}
          target="budget"
          confirmLabel="Preparar borrador BC3"
          disabled={busy}
          confirmDisabled={!online}
          preservePreviewOn={(error) =>
            error instanceof PreviewBlockedError
              ? error.kind === 'too-large'
                ? 'blocked'
                : 'retry'
              : undefined
          }
          captureDestination={(account) => ({
            isCurrent: () =>
              account === uid &&
              isBaseCurrent() &&
              currentReport.current === report &&
              binding.readAccess().write === true,
            async confirm({ document }) {
              if (!document || !hasBc3Items(document))
                throw new UserFacingError('El archivo BC3 no contiene partidas que importar.');
              const snapshot: BudgetRecord = {
                id: '',
                number: 0,
                revision: 0,
                createdAt: '',
                updatedAt: '',
                document,
              };
              const result = await run(() => draft.startNew(JSON.stringify(snapshot)), true, true);
              if (result?.kind === 'too-large' || result?.kind === 'offline')
                throw new PreviewBlockedError(result.kind);
              if (result?.kind !== 'ready')
                throw new UserFacingError('No se ha confirmado la preparación del borrador BC3.');
              return 'Se preparó el borrador. Todavía no se ha guardado como presupuesto.';
            },
          })}
        />
      ) : null}
      {consult}
    </Screen>
  );
}
