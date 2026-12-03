import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { ProjectPaymentAmounts, ProjectPaymentMethod } from '@bg/domain/project/payments';
import {
  appendPaymentsPage,
  type createProjectPaymentsRepository,
  type PaymentMovement,
  type PaymentsPage,
  type PaymentVoidReason,
  type VerifiedPayments,
} from '@bg/firebase-api/projectPayments';
import { spacing } from '@bg/ui-tokens';
import { useLocalPaymentsEnabled } from '../../platform/localPayments';
import { Button, Card, Notice, Screen, Text } from '../../ui';
import { formatProjectDate, formatProjectPaymentCents } from './model';
import { PaymentAttemptDetails, PaymentDraftForm, PaymentVoidForm } from './ProjectPaymentForms';
import { ProgressBar } from './ProjectStatusBadge';
import type { createProjectPaymentAttempt } from './useProjectPaymentAttempt';

const methods: Record<ProjectPaymentMethod, string> = {
  bizum: 'Bizum',
  transfer: 'Transferencia',
  cash: 'Efectivo',
  external_card: 'Tarjeta externa',
  other: 'Otro',
};
const reasons: Record<PaymentVoidReason, string> = {
  duplicate: 'Duplicado',
  wrong_amount: 'Importe incorrecto',
  wrong_date: 'Fecha incorrecta',
  wrong_method: 'Medio incorrecto',
  not_received: 'No recibido',
  other: 'Otro',
};
function amountLine(
  label: string,
  { baseCents, vatCents }: Pick<ProjectPaymentAmounts, 'baseCents' | 'vatCents'>,
) {
  return `${label} · Base ${formatProjectPaymentCents(baseCents)} · IVA ${formatProjectPaymentCents(vatCents)}`;
}

export function ProjectPaymentsEntry({ projectId }: { projectId: string }) {
  const enabled = useLocalPaymentsEnabled();
  const router = useRouter();
  if (!enabled) return null;
  return (
    <Card style={styles.card}>
      <Text variant="title" tone="strong">
        Pagos
      </Text>
      <Text tone="muted">Saldo verificado e historial privado. Solo con conexión.</Text>
      <Button
        label="Consultar pagos"
        variant="secondary"
        onPress={() =>
          router.push({ pathname: '/projects/[projectId]/payments', params: { projectId } })
        }
      />
    </Card>
  );
}

function VerifiedSummary({ summary }: { summary: VerifiedPayments }) {
  const { project } = summary;
  const percent = project.displayPaidPercent;
  return (
    <Card style={styles.card}>
      <Text variant="title" tone="strong">
        Saldo verificado
      </Text>
      {percent !== null ? (
        <>
          <Text weight="semibold">{`${percent} % cobrado`}</Text>
          <ProgressBar percent={percent} label={`Cobrado: ${percent} %`} />
        </>
      ) : null}
      {project.isSettled ? <Text weight="semibold">Saldado</Text> : null}
      <Text>{amountLine('Presupuesto aceptado', summary.accepted)}</Text>
      <Text>{amountLine('Ampliaciones activas', summary.activeSupplements)}</Text>
      <Text>{amountLine('Cobrado neto', project.netReceived)}</Text>
      <Text weight="semibold">{amountLine('Pendiente', project.pending)}</Text>
      {project.excess.totalCents > 0 ? (
        <Notice tone="warning">{amountLine('Exceso', project.excess)}</Notice>
      ) : null}
    </Card>
  );
}

export type PaymentsReadPort = {
  getHead(): PaymentsPage | undefined;
  invalidate(): void;
  refreshHead(): Promise<PaymentsPage | undefined>;
  loadMore(): Promise<PaymentsPage | undefined>;
};

export function ProjectPaymentsOnline({
  projectId,
  repo,
  readPortRef,
  attempt,
  canRead,
}: {
  projectId: string;
  repo: Pick<ReturnType<typeof createProjectPaymentsRepository>, 'get'>;
  readPortRef: { current: PaymentsReadPort | null };
  attempt: ReturnType<typeof createProjectPaymentAttempt>;
  canRead: () => boolean;
}) {
  const [loaded, setPage] = useState<PaymentsPage>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [panel, setPanel] = useState<'draft' | 'review' | { paymentId: string } | null>(null);
  const [confirmed, setConfirmed] = useState<PaymentMovement['kind']>();
  const state = useSyncExternalStore(attempt.subscribe, attempt.getSnapshot);

  useLayoutEffect(() => {
    let request = 0;
    let pending = false;
    let head: PaymentsPage | undefined;
    const active = () => readPortRef.current === port && canRead();

    async function load(more: boolean) {
      const previous = head;
      const cursor = more ? previous?.nextCursor : undefined;
      if (!active() || pending || (more && !cursor)) return;
      const id = ++request;
      const current = () => id === request && active();
      pending = true;
      setLoading(true);
      setError(false);
      try {
        const next = await repo.get(projectId, cursor ?? undefined);
        if (!current()) return;
        if (more && previous && next.ledgerRevision !== previous.ledgerRevision) {
          // Neither page represents a complete prefix any more. Restart once, without the cursor.
          head = undefined;
          setPage(undefined);
          const currentHead = await repo.get(projectId);
          if (!current()) return;
          head = currentHead;
        } else {
          head = more && previous ? (appendPaymentsPage(previous, next) ?? undefined) : next;
        }
        setPage(head);
        return head;
      } catch {
        if (current()) {
          // A failed read could be access revoked or an invalid ledger. Do not retain private rows.
          head = undefined;
          setPage(undefined);
          setError(true);
        }
      } finally {
        if (current()) {
          pending = false;
          setLoading(false);
        }
      }
    }

    const port: PaymentsReadPort = {
      getHead: () => (active() && !pending ? head : undefined),
      invalidate: () => {
        request += 1;
        pending = false;
        head = undefined;
        setPage(undefined);
        setLoading(false);
        setError(false);
      },
      refreshHead: () => load(false),
      loadMore: () => load(true),
    };
    readPortRef.current = port;
    const unsubscribe = attempt.subscribe(() => {
      const next = attempt.getSnapshot();
      if (next.status === 'saved') {
        setConfirmed(next.kind);
        setPanel(null);
      } else if (next.status === 'uncertain' || next.status === 'confirmation-required') {
        setPanel((current) => (current === null ? null : 'review'));
      } else if (next.status === 'rejected' && next.reason === 'payment_already_voided') {
        setPanel(null);
      }
    });
    void Promise.resolve().then(() => {
      if (!active()) return;
      const current = attempt.getSnapshot();
      if (current.status === 'saved' && current.history === 'stale') void attempt.retryHead();
      else void port.refreshHead();
    });
    return () => {
      unsubscribe();
      if (readPortRef.current === port) {
        readPortRef.current = null;
        attempt.invalidateView();
      }
    };
  }, [attempt, canRead, projectId, readPortRef, repo]);

  const page =
    state.status === 'saved' && loaded && loaded.ledgerRevision < state.movementRevision
      ? undefined
      : loaded;
  const summary = page?.summary;
  const ready = !loading && summary?.status === 'verified';
  const review = state.status === 'uncertain' || state.status === 'confirmation-required';
  const canEdit = state.status === 'idle' || state.status === 'rejected';
  const sending = state.status === 'sending';
  const savedLabel =
    (state.status === 'saved' ? state.kind : confirmed) === 'void'
      ? 'Anulación guardada.'
      : 'Cobro guardado.';
  const isPendingVoid = review && 'paymentId' in state.input;
  const voidedIds = new Set(
    page?.movements.flatMap((row) => (row.kind === 'void' ? [row.paymentId] : [])),
  );
  const selectedId = panel && typeof panel === 'object' ? panel.paymentId : undefined;
  const selectedReceipt =
    selectedId && !voidedIds.has(selectedId)
      ? page?.movements.find((row) => row.id === selectedId)
      : undefined;
  return (
    <Screen edges={[]}>
      <Text tone="muted">Demo local · Solo con conexión</Text>
      {loading && !page ? <Text accessibilityLiveRegion="polite">Consultando pagos…</Text> : null}
      {state.status === 'saved' ? (
        <>
          <Notice tone={state.history === 'stale' ? 'warning' : 'success'}>
            {state.history === 'stale'
              ? `${savedLabel} El historial está pendiente de actualizar.`
              : `${savedLabel} Consultando el historial…`}
          </Notice>
          {state.history === 'stale' ? (
            <Button
              label="Volver a consultar"
              variant="secondary"
              onPress={() => void attempt.retryHead()}
            />
          ) : null}
        </>
      ) : confirmed ? (
        <Notice tone="success">{savedLabel}</Notice>
      ) : null}
      {error && state.status !== 'saved' ? (
        <Notice tone="danger">No se han podido consultar los pagos.</Notice>
      ) : null}
      {state.status === 'rejected' && state.reason === 'payment_already_voided' ? (
        <Notice tone="warning">Esta anotación ya se había anulado.</Notice>
      ) : null}
      {review ? (
        panel === 'review' ? (
          <PaymentAttemptDetails
            input={state.input}
            methods={methods}
            reasons={reasons}
            ready={ready}
            close={() => setPanel(null)}
            challenge={state.status === 'confirmation-required' ? state.challenge : undefined}
            submit={() => {
              const current = attempt.getSnapshot();
              if (state.status !== 'confirmation-required') {
                if (
                  current.status === 'uncertain' &&
                  current.input.operationId === state.input.operationId
                )
                  void attempt.retry();
                return;
              }
              const { operationId } = state.input;
              const { confirmationToken } = state.challenge;
              if (
                current.status === 'confirmation-required' &&
                current.input.operationId === operationId &&
                current.challenge.confirmationToken === confirmationToken
              )
                void attempt.confirmExcess(operationId, confirmationToken);
            }}
          />
        ) : (
          <>
            <Notice tone="warning">
              {state.status === 'uncertain'
                ? isPendingVoid
                  ? 'Hay una anulación pendiente de confirmar. Revísala antes de anotar otro movimiento.'
                  : 'Hay un cobro pendiente de confirmar. Revísalo antes de registrar otro.'
                : 'Hay un exceso pendiente de confirmar.'}
            </Notice>
            <Button
              label={
                state.status === 'uncertain'
                  ? isPendingVoid
                    ? 'Revisar anulación pendiente'
                    : 'Revisar cobro pendiente'
                  : 'Revisar exceso'
              }
              variant="secondary"
              onPress={() => setPanel('review')}
            />
          </>
        )
      ) : null}
      {panel === 'draft' && (canEdit || sending) ? (
        <PaymentDraftForm
          methods={methods}
          pending={summary?.status === 'verified' ? summary.project.pending : undefined}
          sending={sending}
          ready={ready}
          rejection={state.status === 'rejected' ? state.reason : undefined}
          close={() => setPanel(null)}
          submit={(draft) => void attempt.start(draft)}
        />
      ) : null}
      {selectedReceipt?.kind === 'receipt' && (canEdit || sending) ? (
        <PaymentVoidForm
          key={selectedReceipt.id}
          receipt={selectedReceipt}
          methods={methods}
          reasons={reasons}
          sending={sending}
          ready={ready}
          rejected={state.status === 'rejected'}
          close={() => setPanel(null)}
          submit={(reason) => void attempt.startVoid(selectedReceipt.id, reason)}
        />
      ) : selectedId && !loading && canEdit ? (
        <>
          <Notice tone="warning">Esta anotación no está disponible para anular.</Notice>
          <Button label="Cerrar" variant="ghost" onPress={() => setPanel(null)} />
        </>
      ) : null}
      {sending && panel !== 'draft' && !selectedReceipt ? (
        <Notice tone="info">
          {'paymentId' in state.input ? 'Enviando la anulación…' : 'Enviando el cobro…'}
        </Notice>
      ) : null}
      {ready && canEdit && panel === null ? (
        <Button
          label="Registrar cobro"
          onPress={() => {
            setConfirmed(undefined);
            setPanel('draft');
          }}
        />
      ) : null}
      {summary?.status === 'verified' ? <VerifiedSummary summary={summary} /> : null}
      {summary?.status === 'unavailable' ? (
        <Notice tone="warning">
          {summary.reason === 'payments_ledger_limit'
            ? 'El libro supera el límite de verificación. El historial no está verificado.'
            : 'No se ha podido verificar el saldo de este proyecto.'}
        </Notice>
      ) : null}
      {page ? (
        <Card style={styles.card}>
          <Text variant="title" tone="strong">
            Historial de pagos
          </Text>
          {page.movements.length === 0 ? <Text tone="muted">No hay movimientos.</Text> : null}
          {page.movements.map((item) => (
            <View key={item.id} style={styles.movement}>
              <Text>
                {amountLine(
                  item.kind === 'receipt'
                    ? `Cobro · ${methods[item.method]} · ${formatProjectDate(item.effectiveDate)}`
                    : `Anulación · ${reasons[item.reason]} · ${formatProjectDate(item.recordedAt)}`,
                  item,
                )}
              </Text>
              {item.kind === 'receipt' && voidedIds.has(item.id) ? (
                <Text tone="muted">Anotación anulada</Text>
              ) : item.kind === 'receipt' && ready && canEdit && panel === null ? (
                <Button
                  label="Anular anotación"
                  variant="ghost"
                  style={styles.voidButton}
                  onPress={() => {
                    setConfirmed(undefined);
                    setPanel({ paymentId: item.id });
                  }}
                />
              ) : null}
            </View>
          ))}
          {page.nextCursor ? (
            <Button
              label="Ver más movimientos"
              variant="secondary"
              loading={loading}
              disabled={sending || state.status === 'saved'}
              onPress={() => void readPortRef.current?.loadMore()}
            />
          ) : null}
        </Card>
      ) : null}
      {!loading && !sending && state.status !== 'saved' ? (
        <Button
          label={error || !page ? 'Reintentar consulta' : 'Actualizar saldo e historial'}
          variant="ghost"
          onPress={() => void readPortRef.current?.refreshHead()}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[2] },
  movement: { gap: spacing[1] },
  voidButton: { alignSelf: 'flex-start' },
});
