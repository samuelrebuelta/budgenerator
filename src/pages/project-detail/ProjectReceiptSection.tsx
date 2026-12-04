import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { networkStore } from '@bg/app-core/network';
import { openProjectReceipts, type ProjectReceiptScope } from '@bg/app-core/projectReceiptBinding';
import {
  createProjectReceiptFlow,
  formatReceiptCents,
  formatReceiptDay,
  projectReceiptsOnline,
} from '@bg/app-core/projectReceiptFlow';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { projectReceiptDate } from '@bg/domain/project/receipts';
import {
  firebaseApp,
  useFirebaseEmulators,
  webFirebaseEmulatorEndpoints,
} from '@/shared/firebase/app';
import { auth } from '@/shared/firebase/auth';
import { invalidDemoEmulatorEndpoint } from '@/shared/firebase/emulatorEndpoints';
import { db } from '@/shared/firebase/firestore';
import { webFirestoreSdk } from '@/shared/firebase/firestoreSdk';
import { Alert, Button, Card, Field, Input } from '@/shared/ui';

type Flow = ReturnType<typeof createProjectReceiptFlow>;

function receiptsEnabled() {
  return (
    import.meta.env.VITE_BG019_RECEIPTS === 'true' &&
    useFirebaseEmulators &&
    firebaseApp.options.projectId === 'demo-bg019-receipt-deletion' &&
    !invalidDemoEmulatorEndpoint(webFirebaseEmulatorEndpoints)
  );
}

export function ProjectReceiptSection({
  uid,
  projectId,
  agreementKey,
}: {
  uid: string;
  projectId: string;
  agreementKey: string;
}) {
  const location = useLocation();
  const revision = sessionRevision();
  if (
    !import.meta.env.DEV ||
    !receiptsEnabled() ||
    !uid ||
    !projectId ||
    auth.currentUser?.uid !== uid ||
    !isSessionCurrent(uid, revision)
  )
    return null;
  return (
    <BoundReceiptSection
      key={JSON.stringify([uid, revision, projectId, location.key, location.pathname])}
      scope={{ uid, revision, projectId }}
      agreementKey={agreementKey}
    />
  );
}

function BoundReceiptSection({
  scope,
  agreementKey,
}: {
  scope: ProjectReceiptScope;
  agreementKey: string;
}) {
  const titleId = useId();
  const [flow] = useState(() => {
    const url = window.location.href;
    const locationKey: unknown = window.history.state?.key;
    return createProjectReceiptFlow({
      open: (guard) => openProjectReceipts(webFirestoreSdk, db, scope, guard),
      isCurrent: () =>
        receiptsEnabled() &&
        isSessionCurrent(scope.uid, scope.revision) &&
        auth.currentUser?.uid === scope.uid &&
        window.location.href === url &&
        window.history.state?.key === locationKey,
      isAvailable: () => document.visibilityState !== 'hidden' && projectReceiptsOnline(),
      createId: () => crypto.randomUUID(),
    });
  });
  const previousAgreement = useRef(agreementKey);
  useLayoutEffect(() => {
    const dispose = flow.mount();
    const net = networkStore.subscribe(flow.sync);
    document.addEventListener('visibilitychange', flow.sync);
    window.addEventListener('popstate', flow.sync);
    return () => {
      dispose();
      net();
      document.removeEventListener('visibilitychange', flow.sync);
      window.removeEventListener('popstate', flow.sync);
    };
  }, [flow]);
  useLayoutEffect(() => {
    if (previousAgreement.current === agreementKey) return;
    previousAgreement.current = agreementKey;
    void flow.refresh();
  }, [agreementKey, flow]);

  const { history, view, sending, saved, error, attempt, revision } = useSyncExternalStore(
    flow.subscribe,
    flow.getSnapshot,
  );
  return (
    <section className="mb-8" aria-labelledby={titleId}>
      <Card variant="plain" className="space-y-4">
        <h2 id={titleId} className="text-lg font-semibold text-ink-strong">
          Cobros
        </h2>
        {view === 'paused' && (
          <Alert tone="info">Conéctate para consultar el historial de cobros.</Alert>
        )}
        {view === 'loading' && (
          <p role="status" className="text-sm text-ink-muted">
            Consultando historial…
          </p>
        )}
        {(view === 'unavailable' || view === 'denied') && (
          <Alert
            tone="warning"
            action={
              <Button variant="secondary" onClick={() => void flow.refresh(revision)}>
                Consultar historial
              </Button>
            }
          >
            {view === 'denied'
              ? 'No tienes acceso al historial de cobros.'
              : 'No se ha podido consultar el historial. Vuelve a consultarlo antes de registrar otro cobro.'}
          </Alert>
        )}
        {error === 'conflict' && (
          <Alert tone="warning">
            No se pudo confirmar este registro. Revisa el historial antes de anotar otro cobro.
          </Alert>
        )}
        {error === 'start' && (
          <Alert tone="warning">No se pudo iniciar el registro. Vuelve a intentarlo.</Alert>
        )}
        {saved && <Alert tone="success">Cobro registrado.</Alert>}
        {attempt && (
          <Alert
            tone={sending ? 'info' : 'warning'}
            title={sending ? 'Registrando cobro…' : 'No se pudo confirmar el cobro'}
            action={
              !sending && (
                <Button
                  variant="secondary"
                  disabled={view !== 'ready'}
                  onClick={() => void flow.retry(revision)}
                >
                  Reintentar registro
                </Button>
              )
            }
          >
            {formatReceiptCents(attempt.amountCents)} · {formatReceiptDay(attempt.receivedDay)}
          </Alert>
        )}
        {history && (
          <div className="space-y-2">
            <p className="font-semibold tabular-nums text-ink-strong">
              {history.pending.status === 'verified'
                ? `Pendiente: ${formatReceiptCents(history.pending.pendingCents)}`
                : 'Pendiente no disponible'}
            </p>
            <h3 className="text-sm font-semibold text-ink-strong">Historial</h3>
            {history.receipts.length === 0 ? (
              <p className="text-sm text-ink-muted">Todavía no hay cobros registrados.</p>
            ) : (
              <ul className="divide-y divide-line border-y border-line">
                {history.receipts.map(({ operationId, amountCents, receivedDay }) => (
                  <li
                    key={operationId}
                    className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-sm tabular-nums"
                  >
                    <time dateTime={projectReceiptDate(receivedDay)}>
                      {formatReceiptDay(receivedDay)}
                    </time>
                    <span className="font-medium text-ink-strong">
                      {formatReceiptCents(amountCents)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {view === 'ready' && !attempt && (
          <ReceiptForm flow={flow} error={error} revision={revision} />
        )}
      </Card>
    </section>
  );
}

function ReceiptForm({
  flow,
  error,
  revision,
}: {
  flow: Flow;
  error: ReturnType<Flow['getSnapshot']>['error'];
  revision: number;
}) {
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void flow.submit(amount, date, revision);
      }}
    >
      <p className="text-sm text-ink-muted">
        Si un cobro quedó sin confirmar, comprueba el historial antes de registrarlo de nuevo.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Importe (€)"
          required
          error={
            error === 'amount'
              ? 'Introduce un importe mayor que cero, con hasta dos decimales.'
              : undefined
          }
        >
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Fecha del cobro"
          required
          error={error === 'date' ? 'Selecciona la fecha del cobro.' : undefined}
        >
          {(control) => (
            <Input
              {...control}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          )}
        </Field>
      </div>
      <Button type="submit">Registrar cobro</Button>
    </form>
  );
}
