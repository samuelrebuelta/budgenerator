import { useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { isSessionCurrent, sessionRevision, sessionUid } from '@bg/app-core/session';
import type { BudgetShareScope, BudgetShareTarget } from '@bg/firebase-api/budget';
import { budgetView, type BudgetRecord } from '@bg/domain/budget/record';
import { t } from '@bg/domain/i18n';
import { toUserMessage } from '@bg/domain/lib/errors';
import { spacing } from '@bg/ui-tokens';
import {
  repositories,
  useAuthStore,
  useBudgetStore,
  useProfileStore,
  useProjectStore,
  useTemplateStore,
} from '../../state/stores';
import { Button, Card, Notice, Text, TextField } from '../../ui';
import { EmailVerificationNotice } from '../account/EmailVerificationNotice';
import { allowMenuMutation } from '../account/menuMutations';
import { BudgetBc3CopyAction } from '../bc3-export/SavedBc3CopyActions';
import { allowSavedMutation } from './offline';
import { shareBudgetPdf } from './pdf';
import { createPublicLink } from './publicLink';
import { confirmDraftReplacement, useBudgetConfirmation, type BudgetConfirmation } from './editing';

const isOffline = (error: unknown) =>
  (error as { code?: string } | null)?.code === 'offline/no-connection';

/** Runs an action and turns its error into the inline message; the offline toast is enough. */
async function attempt(action: () => Promise<unknown>, onError: (message: string) => void) {
  try {
    await action();
  } catch (error) {
    if (!isOffline(error)) onError(toUserMessage(error, 'No se ha podido completar la acción.'));
  }
}

function confirm(
  confirmation: BudgetConfirmation,
  title: string,
  message: string,
  label: string,
  onConfirm: (sameSession: () => boolean) => void,
  destructive = false,
) {
  Alert.alert(title, message, [
    { text: t('common.cancel'), style: 'cancel' },
    {
      text: label,
      style: destructive ? 'destructive' : 'default',
      onPress: () => {
        if (confirmation.isCurrent()) onConfirm(confirmation.sameSession);
      },
    },
  ]);
}

/**
 * Actions of a saved budget (web `BudgetDetailPage` footer): PDF through the native share sheet,
 * public link (verified email), acceptance and its withdrawal, a copy of a converted budget and
 * deletion. An accepted budget converts into a project with the shared transaction (blocked
 * offline with the BG-012 toast) and opens it in the Projects tab (registro BG-014, paso 9).
 */
export function BudgetActions({ record }: { record: BudgetRecord }) {
  const router = useRouter();
  const navigation = useNavigation();
  const captureConfirmation = useBudgetConfirmation(record.id);
  const company = useProfileStore((state) => state.profile);
  const refreshVerification = useAuthStore((state) => state.refreshVerification);
  const authUid = useAuthStore((state) => state.user?.uid);
  const [busy, setBusy] = useState<'pdf' | 'link' | 'accept' | 'convert' | null>(null);
  const [error, setError] = useState('');
  const [needsVerification, setNeedsVerification] = useState(false);
  const [storedLink, setLink] = useState<{
    token: string;
    url: string;
    scope: BudgetShareScope;
  } | null>(null);
  const link =
    storedLink &&
    authUid === storedLink.scope.uid &&
    isSessionCurrent(storedLink.scope.uid, storedLink.scope.sessionRevision)
      ? storedLink
      : null;
  const store = useBudgetStore.getState;

  const run = (kind: 'pdf' | 'link' | 'accept' | 'convert', action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(kind);
    setError('');
    void attempt(action, setError).finally(() => setBusy(null));
  };

  const exportPdf = () => run('pdf', () => shareBudgetPdf(budgetView(record), company));

  const share = () =>
    run('link', async () => {
      const uid = sessionUid();
      if (!uid) throw new Error('La sesión ha cambiado. Vuelve a preparar el enlace público.');
      const scope = repositories.budget.beginBudgetShare({
        uid,
        sessionRevision: sessionRevision(),
        documentId: record.id,
        documentRevision: record.revision,
      });
      const target: BudgetShareTarget = {
        scope,
        document: record.document,
        currentRecord: () =>
          navigation.isFocused()
            ? store().records.find(({ id }) => id === scope.documentId)
            : undefined,
      };
      const result = await createPublicLink(target, company, {
        refreshVerification,
        readBudgetForShare: repositories.budget.readBudgetForShare,
        shareBudget: repositories.budget.shareBudget,
      });
      repositories.budget.readBudgetForShare(target);
      if (result.status === 'unverified') setNeedsVerification(true);
      else {
        setNeedsVerification(false);
        setLink({ token: result.token, url: result.url, scope });
      }
    });

  const revoke = () =>
    confirm(
      captureConfirmation(record.id, true),
      '¿Revocar este enlace?',
      'Dejará de estar disponible para cualquier persona que lo tenga.',
      'Revocar enlace',
      (sameSession) =>
        void attempt(async () => {
          if (link) await repositories.budget.revokeSharedBudget(link.token);
          if (sameSession()) setLink(null);
        }, setError),
    );

  const accept = () =>
    confirm(
      captureConfirmation(record.id, true),
      '¿Marcar como aceptado?',
      'El presupuesto quedará bloqueado para edición. Podrás retirar la aceptación mientras no se haya convertido en proyecto.',
      'Marcar como aceptado',
      () => run('accept', () => store().acceptBudget(record.id)),
    );

  const withdraw = () =>
    confirm(
      captureConfirmation(record.id, true),
      '¿Retirar la aceptación?',
      'El presupuesto volverá a ser editable y podrás modificar la oferta.',
      'Retirar aceptación',
      () => run('accept', () => store().withdrawBudgetAcceptance(record.id)),
    );

  const convert = () =>
    confirm(
      captureConfirmation(record.id, true),
      '¿Convertir en proyecto?',
      'Se guardará una copia independiente de esta oferta para seguir el avance. El presupuesto quedará como referencia de solo lectura.',
      'Convertir en proyecto',
      (sameSession) => {
        if (!allowSavedMutation()) return;
        run('convert', async () => {
          const projectId = await useProjectStore.getState().convertBudgetToProject(record.id);
          if (sameSession())
            router.push({ pathname: '/projects/[projectId]', params: { projectId } });
        });
      },
    );

  const remove = () =>
    confirm(
      captureConfirmation(record.id, true),
      t('budget.deleteConfirmTitle'),
      t('budget.deleteConfirmMessage'),
      t('common.delete'),
      (sameSession) =>
        void attempt(async () => {
          await store().deleteBudget(record.id);
          if (sameSession()) router.back();
        }, setError),
      true,
    );

  const copy = () => {
    if (!allowSavedMutation()) return;
    const confirmation = captureConfirmation(record.id, true);
    confirmDraftReplacement(
      (proof) => {
        store().startDraftFromBudget(record.id, proof);
        router.push({ pathname: '/budgets/[budgetId]', params: { budgetId: 'new' } });
      },
      setError,
      confirmation.isCurrent,
    );
  };

  return (
    <View style={styles.box}>
      {needsVerification ? (
        <EmailVerificationNotice reason="Hasta entonces no podrás crear enlaces públicos." />
      ) : null}
      {error ? (
        <Notice tone="danger" plain testID="budget-action-error">
          {error}
        </Notice>
      ) : null}
      <Card style={styles.group}>
        <Button
          label={t('export.button')}
          icon="share"
          variant="secondary"
          fullWidth
          loading={busy === 'pdf'}
          onPress={exportPdf}
          testID="budget-export-pdf"
        />
        <Button
          label={busy === 'link' ? 'Preparando…' : 'Crear enlace público'}
          icon="link"
          variant="secondary"
          fullWidth
          loading={busy === 'link'}
          onPress={share}
          testID="budget-share-link"
        />
        <BudgetBc3CopyAction record={record} />
        {link ? (
          <View style={styles.link}>
            <Text variant="caption" tone="muted">
              Enlace de esta versión · válido durante 30 días.
            </Text>
            <View style={styles.inline}>
              <Button
                label="Abrir enlace"
                variant="link"
                onPress={() => void Linking.openURL(link.url)}
              />
              <Button label="Revocar" variant="link" onPress={revoke} />
            </View>
          </View>
        ) : null}
      </Card>
      <SaveTemplateAction record={record} />
      <View style={styles.group}>
        {record.projectId ? (
          <Button
            label="Crear copia para editar"
            icon="copy"
            variant="secondary"
            fullWidth
            onPress={copy}
          />
        ) : record.acceptedAt ? (
          <>
            <Button
              label="Convertir en proyecto"
              icon="briefcase"
              fullWidth
              loading={busy === 'convert'}
              onPress={convert}
              testID="budget-convert"
            />
            <Button
              label="Retirar aceptación"
              variant="secondary"
              fullWidth
              loading={busy === 'accept'}
              onPress={withdraw}
              testID="budget-withdraw"
            />
          </>
        ) : (
          <Button
            label="Marcar como aceptado"
            icon="check-circle"
            fullWidth
            loading={busy === 'accept'}
            onPress={accept}
            testID="budget-accept"
          />
        )}
        {!record.projectId && !record.acceptedAt ? (
          <Button
            label={t('budget.deleteBudget')}
            icon="trash-2"
            variant="danger"
            fullWidth
            onPress={remove}
            testID="budget-delete"
          />
        ) : null}
      </View>
    </View>
  );
}

function SaveTemplateAction({ record }: { record: BudgetRecord }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (saving || !name.trim() || !allowMenuMutation()) return;
    setSaving(true);
    setError('');
    try {
      await useTemplateStore.getState().createTemplateFrom(record.document, name.trim());
      setName('');
      setOpen(false);
      setSaved(true);
    } catch (reason) {
      if (!isOffline(reason))
        setError(toUserMessage(reason, 'No se ha podido guardar la plantilla.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.group}>
      {open ? (
        <>
          <TextField
            label="Nombre de la plantilla"
            value={name}
            onChangeText={setName}
            autoCapitalize="sentences"
            editable={!saving}
            returnKeyType="done"
            onSubmitEditing={() => void save()}
          />
          {error ? (
            <Notice plain tone="danger">
              {error}
            </Notice>
          ) : null}
          <Button
            label="Guardar plantilla"
            disabled={!name.trim()}
            loading={saving}
            onPress={() => void save()}
          />
          <Button
            label="Cancelar"
            variant="ghost"
            disabled={saving}
            onPress={() => {
              setOpen(false);
              setError('');
            }}
          />
        </>
      ) : (
        <Button
          label="Guardar como plantilla"
          icon="layout"
          variant="secondary"
          fullWidth
          onPress={() => {
            if (!allowMenuMutation()) return;
            setSaved(false);
            setOpen(true);
          }}
        />
      )}
      {saved ? (
        <Notice tone="success" title="Plantilla guardada">
          La encontrarás en Plantillas de presupuestos.
        </Notice>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing[3] },
  group: { gap: spacing[2] },
  link: { gap: spacing[1] },
  inline: { flexDirection: 'row', gap: spacing[2] },
});
