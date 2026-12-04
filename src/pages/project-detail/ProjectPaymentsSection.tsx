import { useId, useRef, useState } from 'react';
import type { ProjectPaymentBalance } from '@bg/domain/project/payments';
import type {
  PaymentMovement,
  PaymentSaved,
  RecordPaymentInput,
} from '@bg/firebase-api/projectPayments';
import { ProjectProgressBar } from '@/entities/project';
import { formatDateTime } from '@/shared/lib/format';
import { dateFromKey } from '@/shared/lib/dateKey';
import { Alert, Badge, Button, Skeleton } from '@/shared/ui';
import {
  RecordPaymentDialog,
  RecoverPaymentDialog,
  VoidPaymentDialog,
} from './ProjectPaymentDialogs';
import { methods, reasons } from './projectPaymentCopy';
import { formatPaymentCents as formatCents } from './projectPaymentForm';
import { paymentErrorReason, useProjectPayments } from './useProjectPayments';

const balanceRows = [
  ['Acordado', 'agreed'],
  ['Cobrado neto', 'netReceived'],
  ['Pendiente', 'pending'],
] as const;

/** Only explicit no-send guards or known pre-write server rejections rule out a first commit. */
function couldHaveSaved(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  return (
    !['payments/offline', 'offline/no-connection', 'payments/session-changed'].includes(
      code ?? '',
    ) &&
    ![
      'invalid_payment_input',
      'invalid_payment_date',
      'project_not_found',
      'account_deletion_pending',
      'unverifiable_amount',
      'invalid_payments_ledger',
      'payments_disabled',
      'payments_ledger_limit',
      'payment_amount_overflow',
    ].includes(String(paymentErrorReason(error)))
  );
}

function PaymentBalance({ balance }: { balance: ProjectPaymentBalance }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-ink-muted">
          <strong className="text-lg font-semibold tabular-nums text-ink">
            {formatCents(balance.netReceived.totalCents)}
          </strong>{' '}
          de {formatCents(balance.agreed.totalCents)} acordados
        </p>
        {balance.isSettled && <Badge tone="success">Saldado</Badge>}
        {balance.excess.totalCents > 0 && (
          <Badge tone="warning">
            {balance.pending.totalCents > 0 ? 'Pendiente y exceso' : 'Exceso'}
          </Badge>
        )}
      </div>
      {balance.displayPaidPercent === null ? (
        <p className="text-sm text-ink-muted">Sin importe a cobrar</p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <ProjectProgressBar
            label="Cobrado del total acordado"
            percent={balance.displayPaidPercent}
          />
          <span className="text-sm font-semibold tabular-nums text-ink" aria-hidden="true">
            {balance.displayPaidPercent} %
          </span>
        </div>
      )}
      <table className="w-full table-fixed text-sm tabular-nums">
        <caption className="sr-only">Desglose de pagos del proyecto</caption>
        <thead className="text-xs text-ink-muted">
          <tr>
            <th scope="col" className="text-left">
              <span className="sr-only">Importe</span>
            </th>
            <th scope="col" className="text-right">
              Base
            </th>
            <th scope="col" className="text-right">
              IVA
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {balanceRows.map(([label, key]) => (
            <tr key={key}>
              <th scope="row" className="py-2 pr-2 text-left font-medium text-ink-muted">
                {label}
              </th>
              <td className="py-2 text-right wrap-anywhere">
                {formatCents(balance[key].baseCents)}
              </td>
              <td className="py-2 text-right wrap-anywhere">
                {formatCents(balance[key].vatCents)}
              </td>
            </tr>
          ))}
          {balance.excess.totalCents > 0 && (
            <tr>
              <th scope="row" className="py-2 pr-2 text-left font-medium text-ink-muted">
                Exceso
              </th>
              <td className="py-2 text-right wrap-anywhere">
                {formatCents(balance.excess.baseCents)}
              </td>
              <td className="py-2 text-right wrap-anywhere">
                {formatCents(balance.excess.vatCents)}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function PaymentHistory({
  movements,
  canChange,
  onVoid,
}: {
  movements: PaymentMovement[];
  canChange: boolean;
  onVoid: (id: string) => void;
}) {
  if (!movements.length)
    return (
      <p className="text-sm text-ink-muted">
        {canChange
          ? 'No hay cobros registrados.'
          : 'No hay anotaciones visibles para esta consulta.'}
      </p>
    );
  const voided = new Set(movements.flatMap((row) => (row.kind === 'void' ? [row.paymentId] : [])));
  return (
    <ul className="divide-y divide-line">
      {movements.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 flex-1 basis-44 text-sm">
            <p className="font-semibold text-ink">
              {row.kind === 'receipt' ? methods[row.method] : 'Anulación registrada'}{' '}
              <span className="tabular-nums">· {formatCents(row.baseCents + row.vatCents)}</span>
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {row.kind === 'receipt' ? (
                <>Cobrado el {dateFromKey(row.effectiveDate).toLocaleDateString('es-ES')} · </>
              ) : (
                <>{reasons[row.reason]} · </>
              )}
              Registro: {formatDateTime(row.recordedAt)}
            </p>
            <p className="text-xs text-ink-muted">
              Base {formatCents(row.baseCents)} · IVA {formatCents(row.vatCents)}
            </p>
          </div>
          {row.kind === 'receipt' &&
            (voided.has(row.id) ? (
              <Badge tone="neutral">Anotación anulada</Badge>
            ) : (
              canChange && (
                <Button variant="ghost" onClick={() => onVoid(row.id)}>
                  Anular anotación
                </Button>
              )
            ))}
        </li>
      ))}
    </ul>
  );
}

export default function ProjectPaymentsSection({
  uid,
  projectId,
  agreementKey,
}: {
  uid: string;
  projectId: string;
  agreementKey: string;
}) {
  const heading = useId();
  const {
    repo,
    online,
    refreshing,
    availability,
    staleHistoryReason,
    currentPage,
    historicalSummary,
    isActiveSession,
    error,
    loadMore,
    loadingMore,
    applySaved,
    applyFailure,
    retry,
  } = useProjectPayments(uid, projectId, agreementKey);
  const [dialog, setDialog] = useState<
    | { kind: 'record'; balance: ProjectPaymentBalance }
    | { kind: 'recover' }
    | { kind: 'void'; paymentId: string }
    | null
  >(null);
  const [unconfirmed, setUnconfirmed] = useState<RecordPaymentInput | null>(null);
  const operationIds = useRef(new Map<string, string>());
  const [notice, setNotice] = useState('');
  const summary = currentPage?.summary;
  const balance = summary?.status === 'verified' ? summary.project : historicalSummary?.project;

  function operationId(content: object) {
    const key = JSON.stringify(content);
    const id = operationIds.current.get(key) ?? crypto.randomUUID();
    operationIds.current.set(key, id);
    return id;
  }
  function onSaved(saved: PaymentSaved, id: string) {
    if (!isActiveSession()) return;
    for (const [key, pendingId] of operationIds.current)
      if (pendingId === id) operationIds.current.delete(key);
    setUnconfirmed((attempt) => (attempt?.operationId === id ? null : attempt));
    applySaved(saved);
    setNotice(saved.movement.kind === 'receipt' ? 'Cobro registrado.' : 'Anulación guardada.');
    setDialog(null);
  }
  async function record(input: RecordPaymentInput) {
    try {
      return await repo.record(input);
    } catch (failure) {
      if (isActiveSession() && (unconfirmed || couldHaveSaved(failure))) {
        setUnconfirmed(input);
        setDialog({ kind: 'recover' });
      }
      throw failure;
    }
  }
  const dialogProps = {
    projectId,
    availability,
    close: () => setDialog(null),
    onSaved,
    onFailure: applyFailure,
    operationId,
  };

  return (
    <section
      aria-labelledby={heading}
      className="mb-8 space-y-5 rounded-card border border-line-strong bg-surface p-5 text-ink sm:p-6 print:hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id={heading} className="text-lg font-semibold text-ink-strong">
            Pagos
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Cobros recibidos y saldo vigente del proyecto.
          </p>
        </div>
        <Button
          disabled={!unconfirmed && (availability !== 'ready' || loadingMore)}
          onClick={() => {
            setNotice('');
            if (unconfirmed) setDialog({ kind: 'recover' });
            else if (availability === 'ready' && balance) setDialog({ kind: 'record', balance });
          }}
        >
          {unconfirmed ? 'Revisar cobro pendiente' : 'Registrar cobro'}
        </Button>
      </div>
      {unconfirmed && (
        <Alert tone="warning" title="Hay un cobro pendiente de confirmar">
          Resuelve el envío original antes de registrar otro. Volver a consultar el historial no
          descarta el intento.
        </Alert>
      )}
      {!online && (
        <Alert tone="info">
          {historicalSummary
            ? 'Último saldo verificado · Sin conexión'
            : 'El saldo no está disponible sin conexión.'}{' '}
          El historial solo se consulta en línea.
        </Alert>
      )}
      {refreshing && (
        <div role="status" aria-label="Consultando Pagos">
          <Skeleton className="h-12 w-full" />
        </div>
      )}
      {staleHistoryReason && (
        <Alert tone="warning" title="Historial desactualizado">
          {staleHistoryReason === 'mutation-saved'
            ? 'El cambio está confirmado. Vuelve a consultar para actualizar los movimientos. No se volverá a guardar el cambio.'
            : 'No se ha podido actualizar el historial. Vuelve a consultar para cargar los movimientos vigentes.'}
          {online && (
            <>
              {' '}
              <Button variant="link" onClick={retry}>
                Volver a consultar
              </Button>
            </>
          )}
        </Alert>
      )}
      {online && !refreshing && !staleHistoryReason && error && (
        <Alert tone="danger">
          {error}{' '}
          <Button variant="link" onClick={retry}>
            Volver a consultar
          </Button>
        </Alert>
      )}
      {summary?.status === 'unavailable' && (
        <Alert tone="warning">
          {summary.reason === 'payments_ledger_limit'
            ? 'Sin saldo verificado: el libro supera el límite DEMO.'
            : 'No se puede verificar el importe vigente del proyecto.'}
        </Alert>
      )}
      {balance && <PaymentBalance balance={balance} />}
      {currentPage && (
        <div className="border-t border-line pt-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Historial de cobros</h3>
          <PaymentHistory
            movements={currentPage.movements}
            canChange={summary?.status === 'verified' && !loadingMore && !unconfirmed}
            onVoid={(paymentId) => {
              setNotice('');
              setDialog({ kind: 'void', paymentId });
            }}
          />
          {currentPage.nextCursor && (
            <Button
              variant="outline"
              loading={loadingMore}
              className="mt-3"
              onClick={() => void loadMore()}
            >
              Cargar más movimientos
            </Button>
          )}
        </div>
      )}
      {online && notice && (
        <p role="status" className="text-sm text-ink-muted">
          {notice}
        </p>
      )}
      {dialog?.kind === 'record' && (
        <RecordPaymentDialog project={dialog.balance} record={record} {...dialogProps} />
      )}
      {dialog?.kind === 'recover' && unconfirmed && (
        <RecoverPaymentDialog attempt={unconfirmed} record={record} {...dialogProps} />
      )}
      {dialog?.kind === 'void' && (
        <VoidPaymentDialog paymentId={dialog.paymentId} reverse={repo.void} {...dialogProps} />
      )}
    </section>
  );
}
