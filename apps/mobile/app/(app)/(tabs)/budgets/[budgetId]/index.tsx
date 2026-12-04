import { useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { flushWrites } from '@bg/app-core/sync';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { ConfirmedDraftStorageError } from '@bg/app-core/stores/budget';
import { budgetJournalQa } from '@mobile/budget-journal-qa';
import { t } from '@bg/domain/i18n';
import { toUserMessage } from '@bg/domain/lib/errors';
import { colors, spacing } from '@bg/ui-tokens';
import { BudgetEditor } from '../../../../../src/features/budgets/BudgetEditor';
import { BudgetLimitReached } from '../../../../../src/features/budgets/BudgetLimitReached';
import { LegacyBudgetConsultation } from '../../../../../src/features/budgets/LegacyBudgetConsultation';
import {
  DRAFT_ID,
  useBudgetConfirmation,
  useEditorRecord,
} from '../../../../../src/features/budgets/editing';
import { draftHasContent } from '../../../../../src/features/budgets/model';
import { useSaveStatus } from '../../../../../src/features/budgets/offline';
import { useSession } from '../../../../../src/session';
import { isBudgetConsultationDemo } from '../../../../../src/platform/legacyBudgetDemo';
import { JOURNAL_QA_CONSENT } from '../../../../../src/platform/budgetJournalQa';
import {
  useBudgetStore,
  useNetworkStore,
  useSessionStore,
  useUserStore,
} from '../../../../../src/state/stores';
import { Button, Icon, LoadingScreen, Notice, Screen, Text } from '../../../../../src/ui';

function SaveStatusLabel({ budgetId }: { budgetId: string }) {
  const { uid } = useSession();
  const status = useSaveStatus(uid, budgetId);
  if (status === 'idle') return null;
  const label =
    status === 'saving' ? 'Guardando…' : status === 'saved' ? 'Guardado' : 'Sin guardar';
  return (
    <View
      style={styles.status}
      accessible
      accessibilityLiveRegion="polite"
      accessibilityLabel={label}
      testID="budget-save-status"
    >
      <Icon
        name={status === 'error' ? 'cloud-off' : 'cloud'}
        size={16}
        color={status === 'error' ? colors['danger-ink'] : colors['ink-muted']}
      />
      <Text variant="caption" tone={status === 'error' ? 'danger' : 'muted'}>
        {label}
      </Text>
    </View>
  );
}

function SaveErrorNotice({ budgetId }: { budgetId: string }) {
  const { uid } = useSession();
  const status = useSaveStatus(uid, budgetId);
  if (status !== 'error') return null;
  return (
    <Notice tone="danger" title="No se han podido guardar los cambios" icon="cloud-off">
      <Text variant="label" weight="regular" tone="danger">
        Comprueba la conexión y reintenta.
      </Text>
      <Button
        label="Reintentar"
        variant="secondary"
        onPress={() => void flushWrites().catch(() => {})}
      />
    </Notice>
  );
}

function ConflictNotice({ budgetId }: { budgetId: string }) {
  const conflict = useBudgetStore((state) => state.conflicts.includes(budgetId));
  const [error, setError] = useState('');
  if (!conflict) return null;
  const run = (action: () => Promise<void>, fallback: string) => {
    setError('');
    void action().catch((e: unknown) => setError(toUserMessage(e, fallback)));
  };
  return (
    <Notice tone="warning" title="Este presupuesto se ha guardado desde otro dispositivo.">
      <Text variant="label" weight="regular">
        Tus últimos cambios no se han guardado para no sobrescribir la otra versión. Elige qué
        versión conservar.
      </Text>
      <View style={styles.actions}>
        <Button
          label="Cargar la versión guardada"
          variant="secondary"
          onPress={() =>
            run(() => useBudgetStore.getState().reloadBudget(budgetId), 'No se ha podido recargar.')
          }
        />
        <Button
          label="Guardar mis cambios"
          onPress={() =>
            run(
              () => useBudgetStore.getState().overwriteBudget(budgetId),
              'No se ha podido guardar.',
            )
          }
        />
      </View>
      {error ? (
        <Text variant="label" tone="danger">
          {error}
        </Text>
      ) : null}
    </Notice>
  );
}

/**
 * Budget detail and editor (web `BudgetDetailPage`). `new` is the unsaved draft: it checks the Free
 * quota first (D7: the limit without a purchase call), saves with «Guardar» and asks before
 * leaving with changes. Saved budgets save themselves through the `WriteQueue` with the session
 * revision, showing «Guardando… / Guardado» in the header.
 */
export default function BudgetScreen() {
  const { budgetId = DRAFT_ID } = useLocalSearchParams<{ budgetId: string }>();
  const { uid } = useSession();
  const ready = useSessionStore((state) => state.status === 'ready');
  const record = useEditorRecord(budgetId);
  const key = `${uid}:${sessionRevision()}:${budgetId}`;
  if (isBudgetConsultationDemo() && budgetId !== DRAFT_ID && (!ready || !record))
    return uid ? <LegacyBudgetConsultation key={key} uid={uid} id={budgetId} /> : null;
  return <BudgetEditorScreen key={key} budgetId={budgetId} />;
}

function BudgetEditorScreen({ budgetId }: { budgetId: string }) {
  const router = useRouter();
  const captureConfirmation = useBudgetConfirmation(budgetId);
  const isDraft = budgetId === DRAFT_ID;
  const record = useEditorRecord(budgetId);
  const loaded = useBudgetStore((state) => state.loaded);
  const savingDraft = useBudgetStore((state) => state.savingDraft);
  const pendingOrdinary = useBudgetStore(
    (state) => state.ordinaryAttemptPending && state.draftKey === 'budget',
  );
  const online = useNetworkStore((state) => state.online);
  const userData = useUserStore((state) => state.userData);
  const canCreate = useUserStore((state) => state.canCreateBudget)();
  const hasContent = useBudgetStore(
    (state) => isDraft && (state.draftDirty || draftHasContent(state.draft)),
  );
  const [saveError, setSaveError] = useState('');
  const [resolutionNotice, setResolutionNotice] = useState('');
  const [draftOpenError, setDraftOpenError] = useState('');
  const [openingDraft, setOpeningDraft] = useState(!!budgetJournalQa);
  const [draftOpenRevision, reopenDraft] = useState(0);
  const [storageNotice, setStorageNotice] = useState<{
    message: string;
    open: () => void;
    draft: typeof record;
  } | null>(null);
  const [saved, setSaved] = useState<{ id: string; isCurrent(): boolean } | null>(null);
  const { uid } = useSession();
  const saveStatus = useSaveStatus(uid, budgetId);

  useEffect(() => {
    const revision = sessionRevision();
    if (!uid || !isSessionCurrent(uid, revision)) return;
    const store = useBudgetStore.getState();
    if (isDraft) {
      if (!budgetJournalQa) {
        setDraftOpenError('');
        try {
          if (store.draft === null) store.startDraft(!useUserStore.getState().canCreateBudget());
        } catch (error) {
          setDraftOpenError(toUserMessage(error, 'No se ha podido abrir el borrador local.'));
        }
        return;
      }
      let active = true;
      setDraftOpenError('');
      setOpeningDraft(true);
      Promise.resolve(
        store.draft === null
          ? store.startDraft(!useUserStore.getState().canCreateBudget(), () => active)
          : undefined,
      ).then(
        () => {
          if (active && isSessionCurrent(uid, revision)) setOpeningDraft(false);
        },
        (error: unknown) => {
          if (!active || !isSessionCurrent(uid, revision)) return;
          setDraftOpenError(toUserMessage(error, 'No se ha podido abrir el borrador local.'));
          setOpeningDraft(false);
        },
      );
      return () => {
        active = false;
      };
    }
    store.setActiveBudget(budgetId);
    return () => {
      const current = useBudgetStore.getState();
      if (isSessionCurrent(uid, revision) && current.activeBudgetId === budgetId)
        current.setActiveBudget(null);
    };
  }, [budgetId, isDraft, uid, draftOpenRevision]);

  // Leaving an empty draft drops it, so the store edits the saved budget opened next.
  useEffect(() => {
    const revision = sessionRevision();
    return () => {
      if (!isDraft || !uid || !isSessionCurrent(uid, revision)) return;
      const { draft, draftDirty, discardDraft } = useBudgetStore.getState();
      if (draft && !draftDirty && !draftHasContent(draft)) discardDraft();
    };
  }, [isDraft, uid]);

  useEffect(() => {
    if (saved?.isCurrent())
      router.replace({ pathname: '/budgets/[budgetId]', params: { budgetId: saved.id } });
  }, [saved, router]);

  usePreventRemove(isDraft && hasContent && !saved && !savingDraft, ({ repeat }) => {
    const confirmation = captureConfirmation(budgetId, true);
    Alert.alert(t('budget.discard'), t('budget.unsavedChanges'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('budget.discard'),
        style: 'destructive',
        onPress: () => {
          if (!confirmation.isCurrent()) return;
          useBudgetStore.getState().discardDraft();
          repeat();
        },
      },
    ]);
  });

  const save = async () => {
    const confirmation = captureConfirmation(budgetId, true);
    if (!confirmation.isCurrent()) return;
    const openConfirmed = (id: string) => {
      const isCurrent = () => {
        const { draft, activeBudgetId } = useBudgetStore.getState();
        return confirmation.sameSession() && !draft && activeBudgetId === id;
      };
      if (id && isCurrent()) setSaved({ id, isCurrent });
    };
    setSaveError('');
    setResolutionNotice('');
    setStorageNotice(null);
    try {
      openConfirmed(await useBudgetStore.getState().saveDraft());
    } catch (error) {
      if (!confirmation.isCurrent()) return;
      if (error instanceof ConfirmedDraftStorageError) {
        setStorageNotice({
          message: error.message,
          draft: record,
          open: () => {
            if (confirmation.isCurrent() && error.openBudget()) openConfirmed(error.budgetId);
          },
        });
      } else if ((error as { code?: string }).code !== 'offline/no-connection') {
        setSaveError(toUserMessage(error, 'No se ha podido guardar. Vuelve a intentarlo.'));
      }
    }
  };

  const resolveOrdinaryAttempt = () => {
    const confirmation = captureConfirmation(budgetId, true);
    if (!confirmation.isCurrent()) return;
    Alert.alert(
      'Resolver alta anterior',
      'Comprobaremos el intento anterior sin enviar otro presupuesto. Tus cambios seguirán en el borrador.',
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: 'Revisar y cerrar',
          onPress: () => {
            if (!confirmation.isCurrent()) return;
            setSaveError('');
            setResolutionNotice('');
            void useBudgetStore
              .getState()
              .resolveOrdinaryAttempt()
              .then((outcome) => {
                if (!confirmation.isCurrent()) return;
                if (outcome === 'unknown') {
                  setSaveError(
                    'No hay prueba definitiva del alta anterior. Conservamos ambos estados sin enviar otro presupuesto.',
                  );
                  return;
                }
                if (outcome === 'exact' && useBudgetStore.getState().ordinaryAttemptPending) {
                  setResolutionNotice(
                    'El presupuesto ya está guardado. Pulsa Guardar para abrirlo sin consumir otra plaza.',
                  );
                  return;
                }
                const evidence = {
                  exact: 'El presupuesto anterior se guardó.',
                  deleted: 'El presupuesto anterior se guardó y después se eliminó.',
                  changed: 'El presupuesto anterior se guardó y cambió desde entonces.',
                  'no-write': 'El intento anterior no escribió un presupuesto.',
                };
                setResolutionNotice(
                  `${evidence[outcome]} Los cambios siguen en el borrador. Pulsa Guardar solo si quieres dar de alta otro presupuesto.`,
                );
              })
              .catch((error: unknown) => {
                if (confirmation.isCurrent())
                  setSaveError(toUserMessage(error, 'No se ha podido resolver el alta anterior.'));
              });
          },
        },
      ],
    );
  };

  const title = isDraft ? 'Nuevo presupuesto' : 'Presupuesto';

  if (isDraft && (openingDraft || draftOpenError))
    return (
      <>
        <Stack.Screen options={{ title }} />
        {openingDraft ? (
          <LoadingScreen />
        ) : (
          <Screen edges={[]}>
            <Notice tone="danger" title="No se ha podido abrir el borrador local">
              <Text>{draftOpenError}</Text>
            </Notice>
            {uid && budgetJournalQa?.canProvision(uid) ? (
              <Button
                label="Preparar journal QA sintético"
                onPress={() => {
                  const confirmation = captureConfirmation(budgetId, true);
                  Alert.alert(
                    'Crear journal QA',
                    'Solo para esta instalación de prueba y sus cuentas sintéticas.',
                    [
                      { text: 'Cancelar', style: 'cancel' },
                      {
                        text: 'Crear journal QA',
                        onPress: () => {
                          if (!confirmation.sameSession()) return;
                          try {
                            budgetJournalQa?.provision(uid, JOURNAL_QA_CONSENT);
                            reopenDraft((value) => value + 1);
                          } catch (error) {
                            setDraftOpenError(
                              toUserMessage(error, 'No se ha podido preparar el journal QA.'),
                            );
                          }
                        },
                      },
                    ],
                  );
                }}
              />
            ) : null}
            <Button
              label="Volver a presupuestos"
              variant="secondary"
              onPress={() => router.back()}
            />
          </Screen>
        )}
      </>
    );

  if (isDraft && !canCreate && !record)
    return (
      <>
        <Stack.Screen options={{ title }} />
        <Screen edges={[]}>
          <BudgetLimitReached
            totalBudgetsCreated={userData ? (userData.totalBudgetsCreated ?? 0) : null}
          />
          <Button label="Volver a presupuestos" variant="secondary" onPress={() => router.back()} />
        </Screen>
      </>
    );

  if (!isDraft && !loaded)
    return (
      <>
        <Stack.Screen options={{ title }} />
        {online ? (
          <LoadingScreen />
        ) : (
          <LoadingScreen message="El contenido de este presupuesto aún no está disponible en esta sesión. Conéctate a internet para abrirlo." />
        )}
      </>
    );

  if (!record)
    return (
      <>
        <Stack.Screen options={{ title }} />
        {isDraft ? (
          <LoadingScreen />
        ) : (
          <Screen edges={[]}>
            <Text tone="muted">No se ha encontrado el presupuesto. Puede que se haya borrado.</Text>
            <Button
              label="Volver a presupuestos"
              variant="secondary"
              onPress={() => router.back()}
            />
          </Screen>
        )}
      </>
    );

  const notices = (
    <>
      {isDraft ? (
        <Notice tone="warning" plain>
          {`${t('budget.draftBanner')} ${t('budget.draftBannerBold')}.`}
        </Notice>
      ) : null}
      {saveError ? (
        <Notice tone="danger" plain testID="budget-save-error">
          {saveError}
        </Notice>
      ) : null}
      {isDraft && resolutionNotice ? (
        <Notice tone="info" plain>
          {resolutionNotice}
        </Notice>
      ) : null}
      {isDraft && pendingOrdinary ? (
        <Button
          label="Resolver alta anterior"
          variant="secondary"
          disabled={savingDraft}
          onPress={resolveOrdinaryAttempt}
        />
      ) : null}
      {storageNotice && storageNotice.draft === record ? (
        <Notice tone="warning" title={storageNotice.message}>
          <Button
            label="Abrir presupuesto guardado"
            variant="secondary"
            onPress={storageNotice.open}
          />
        </Notice>
      ) : null}
      {!isDraft ? <SaveErrorNotice budgetId={budgetId} /> : null}
      {!isDraft ? <ConflictNotice budgetId={budgetId} /> : null}
      {record.projectId ? (
        <Notice tone="success" title="Presupuesto convertido en proyecto">
          <Text variant="label" weight="regular">
            La oferta aceptada permanece aquí como documento de referencia.
          </Text>
          <Button
            label="Ver proyecto"
            icon="briefcase"
            variant="secondary"
            onPress={() =>
              router.push({
                pathname: '/projects/[projectId]',
                params: { projectId: record.projectId ?? '' },
              })
            }
            testID="budget-open-project"
          />
        </Notice>
      ) : record.acceptedAt ? (
        <Notice
          tone="info"
          title={`Presupuesto aceptado el ${new Date(record.acceptedAt).toLocaleDateString('es-ES')}.`}
        >
          Puedes retirar la aceptación para volver a editar o convertirlo en proyecto para seguir el
          avance.
        </Notice>
      ) : null}
    </>
  );

  return (
    <>
      <Stack.Screen
        options={{
          title,
          // No header item while idle: iOS 26 would draw an empty glass bubble.
          headerRight: isDraft
            ? () => (
                <Button
                  label={savingDraft ? 'Guardando…' : t('common.save')}
                  variant="link"
                  loading={savingDraft}
                  onPress={() => void save()}
                  testID="budget-save"
                />
              )
            : saveStatus === 'idle'
              ? undefined
              : () => <SaveStatusLabel budgetId={budgetId} />,
        }}
      />
      <BudgetEditor budgetId={budgetId} record={record} isDraft={isDraft} notices={notices} />
    </>
  );
}

const styles = StyleSheet.create({
  // Fixed size: a native header item does not measure a flexible row (iOS 26 drew it empty).
  status: {
    width: 112,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
