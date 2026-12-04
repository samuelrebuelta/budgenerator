import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { allocatePaymentCents, parsePaymentEuros } from '@bg/domain/project/paymentForm';
import {
  PROJECT_PAYMENT_METHODS,
  type ProjectPaymentBalance,
  type ProjectPaymentMethod,
} from '@bg/domain/project/payments';
import {
  PAYMENT_VOID_REASONS,
  type PaymentChallenge,
  type PaymentSaved,
  type PaymentVoidReason,
  type RecordPaymentInput,
  type VoidPaymentInput,
} from '@bg/firebase-api/projectPayments';
import { todayKey } from '@/shared/lib/dateKey';
import {
  Alert,
  Button,
  Input,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Select,
} from '@/shared/ui';
import { formatPaymentCents as formatCents } from './projectPaymentForm';
import { paymentErrorMessage, type PaymentAvailability } from './useProjectPayments';
import { methods, reasons } from './projectPaymentCopy';

interface DialogProps {
  availability: PaymentAvailability;
  projectId: string;
  close: () => void;
  onSaved: (saved: PaymentSaved, operationId: string) => void;
  onFailure: (failure: unknown) => void;
  operationId: (content: object) => string;
}

function useSubmission(availability: PaymentAvailability) {
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(
    action: () => Promise<void>,
    onFailure: (failure: unknown) => void,
    fallback: string,
  ) {
    if (inFlight.current || availability !== 'ready') return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      onFailure(failure);
      setError(paymentErrorMessage(failure, fallback));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }
  return { saving, error, setError, submit };
}

function PaymentWriteStatus({
  availability,
  error,
}: {
  availability: PaymentAvailability;
  error: string;
}) {
  if (availability === 'offline')
    return <Alert tone="info">Sin conexión. No puedes guardar cambios.</Alert>;
  if (availability === 'checking')
    return <Alert tone="info">Comprobando el saldo del proyecto…</Alert>;
  if (availability === 'unverified')
    return <Alert tone="warning">El saldo del proyecto no está verificado.</Alert>;
  return error ? <Alert tone="danger">{error}</Alert> : null;
}

function ExcessChallenge({ challenge }: { challenge: PaymentChallenge }) {
  return (
    <Alert tone="warning" title="Confirma el exceso">
      <p>
        Exceso tras el cobro: base {formatCents(challenge.excess.baseCents)} · IVA{' '}
        {formatCents(challenge.excess.vatCents)}.
      </p>
      <p>
        Pendiente tras el cobro: base {formatCents(challenge.pending.baseCents)} · IVA{' '}
        {formatCents(challenge.pending.vatCents)}.
      </p>
    </Alert>
  );
}

export function RecordPaymentDialog({
  project,
  record,
  projectId,
  availability,
  close,
  onSaved,
  onFailure,
  operationId,
}: DialogProps & {
  project: ProjectPaymentBalance;
  record: (input: RecordPaymentInput) => Promise<PaymentSaved | PaymentChallenge>;
}) {
  const id = useId();
  const { saving, error, setError, submit } = useSubmission(availability);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayKey);
  const [method, setMethod] = useState<ProjectPaymentMethod>('transfer');
  const [allocation, setAllocation] = useState('proportional');
  const [manualVat, setManualVat] = useState('');
  const [challenge, setChallenge] = useState<{
    response: PaymentChallenge;
    input: RecordPaymentInput;
  } | null>(null);
  const total = parsePaymentEuros(amount);
  const split =
    total === null
      ? null
      : allocatePaymentCents(
          total,
          project.pending,
          allocation === 'manual'
            ? { kind: 'manual', vatCents: parsePaymentEuros(manualVat) }
            : { kind: allocation === 'base' ? 'base-only' : 'proportional' },
        );
  const dismiss = () => {
    if (!saving) close();
  };

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!split) {
      setError('Introduce un importe mayor que cero y un reparto válido con hasta dos decimales.');
      return;
    }
    const data = {
      projectId,
      method,
      effectiveDate: date,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...split,
    };
    const input = challenge
      ? { ...challenge.input, confirmationToken: challenge.response.confirmationToken }
      : { ...data, operationId: operationId(data) };
    void submit(
      async () => {
        const saved = await record(input);
        if (saved.status === 'confirmation-required') setChallenge({ response: saved, input });
        else onSaved(saved, input.operationId);
      },
      onFailure,
      'No se ha podido confirmar el cobro. Reintenta con los mismos datos para no duplicarlo.',
    );
  }

  return (
    <Modal open onClose={dismiss} size="md">
      <ModalHeader
        title="Registrar cobro"
        description="Anota dinero ya recibido. El medio no cambia el IVA acordado."
        onClose={saving ? undefined : dismiss}
      />
      <ModalBody>
        <form id={id} onSubmit={onSubmit} className="space-y-4">
          <PaymentWriteStatus availability={availability} error={error} />
          <fieldset disabled={saving || !!challenge} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Input
              label="Importe recibido (€)"
              inputMode="decimal"
              maxLength={17}
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <Input
              label="Fecha del cobro"
              type="date"
              max={todayKey()}
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <Select
              label="Medio de cobro"
              value={method}
              options={PROJECT_PAYMENT_METHODS.map((value) => ({ value, label: methods[value] }))}
              onChange={(e) => setMethod(e.target.value as ProjectPaymentMethod)}
            />
            <Select
              label="Reparto"
              value={allocation}
              options={[
                { value: 'proportional', label: 'Según base e IVA pendientes' },
                { value: 'base', label: 'Solo base' },
                { value: 'manual', label: 'Indicar el IVA recibido' },
              ]}
              onChange={(e) => setAllocation(e.target.value)}
            />
            {allocation === 'manual' && (
              <Input
                label="IVA recibido (€)"
                required
                inputMode="decimal"
                maxLength={17}
                value={manualVat}
                onChange={(e) => setManualVat(e.target.value)}
              />
            )}
          </fieldset>
          {split && (
            <p className="text-sm text-ink-muted" aria-live="polite">
              Base: {formatCents(split.baseCents)} · IVA: {formatCents(split.vatCents)}
            </p>
          )}
          {challenge && <ExcessChallenge challenge={challenge.response} />}
        </form>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="secondary"
          disabled={saving}
          onClick={
            challenge
              ? () => {
                  setChallenge(null);
                  setError('');
                }
              : dismiss
          }
        >
          {challenge ? 'Revisar datos' : 'Cancelar'}
        </Button>
        <Button type="submit" form={id} loading={saving} disabled={availability !== 'ready'}>
          {challenge ? 'Confirmar y registrar' : 'Guardar cobro'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export function RecoverPaymentDialog({
  attempt,
  record,
  availability,
  close,
  onSaved,
  onFailure,
}: Pick<DialogProps, 'availability' | 'close' | 'onSaved' | 'onFailure'> & {
  attempt: RecordPaymentInput;
  record: (input: RecordPaymentInput) => Promise<PaymentSaved | PaymentChallenge>;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  const { saving, error, submit } = useSubmission(availability);
  const [challenge, setChallenge] = useState<PaymentChallenge | null>(null);
  const dismiss = () => {
    if (!saving) close();
  };

  useEffect(() => {
    primary.current?.focus();
  }, []);

  function retry() {
    const input = challenge
      ? { ...attempt, confirmationToken: challenge.confirmationToken }
      : attempt;
    void submit(
      async () => {
        const saved = await record(input);
        if (saved.status === 'confirmation-required') setChallenge(saved);
        else onSaved(saved, input.operationId);
      },
      onFailure,
      'El cobro sigue pendiente de confirmar. Vuelve a reintentar el mismo envío.',
    );
  }

  return (
    <Modal open onClose={dismiss}>
      <ModalHeader
        title="Cobro pendiente de confirmar"
        description="No se ha podido confirmar el cobro. Reintenta el envío original para que el servidor compruebe si ya lo guardó."
        onClose={saving ? undefined : dismiss}
      />
      <ModalBody>
        <div className="space-y-4">
          <div className="space-y-1 text-sm text-ink">
            <p className="font-semibold tabular-nums">
              {formatCents(attempt.baseCents + attempt.vatCents)} · {methods[attempt.method]}
            </p>
            <p>
              Base: {formatCents(attempt.baseCents)} · IVA: {formatCents(attempt.vatCents)}
            </p>
            <p className="text-ink-muted">
              Fecha del cobro: {attempt.effectiveDate.split('-').reverse().join('/')}
            </p>
          </div>
          <PaymentWriteStatus availability={availability} error={error} />
          {challenge && <ExcessChallenge challenge={challenge} />}
          <p className="text-sm text-ink-muted">
            Cerrar no descarta el intento. Si sales del detalle o recargas la página, revisa el
            historial en línea antes de volver a registrar este cobro.
          </p>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" disabled={saving} onClick={dismiss}>
          Cerrar
        </Button>
        <Button ref={primary} loading={saving} disabled={availability !== 'ready'} onClick={retry}>
          {challenge ? 'Confirmar y reenviar' : 'Reintentar el mismo envío'}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export function VoidPaymentDialog({
  paymentId,
  projectId,
  reverse,
  availability,
  close,
  onSaved,
  onFailure,
  operationId,
}: DialogProps & {
  paymentId: string;
  reverse: (input: VoidPaymentInput) => Promise<PaymentSaved>;
}) {
  const id = useId();
  const [reason, setReason] = useState<PaymentVoidReason | ''>('');
  const { saving, error, submit } = useSubmission(availability);
  const dismiss = () => {
    if (!saving) close();
  };
  function save(event: FormEvent) {
    event.preventDefault();
    if (!reason) return;
    const data = { projectId, paymentId, reason };
    const id = operationId(data);
    void submit(
      async () => onSaved(await reverse({ ...data, operationId: id }), id),
      onFailure,
      'No se ha podido confirmar la anulación. Reintenta con el mismo motivo.',
    );
  }
  return (
    <Modal open onClose={dismiss}>
      <ModalHeader
        title="Anular anotación"
        description="El cobro dejará de contar en el saldo. No devuelve dinero."
        onClose={saving ? undefined : dismiss}
      />
      <ModalBody>
        <form id={id} onSubmit={save} className="space-y-4">
          <Select
            label="Motivo de la anulación"
            placeholder="Elige un motivo"
            options={PAYMENT_VOID_REASONS.map((value) => ({ value, label: reasons[value] }))}
            required
            disabled={saving}
            value={reason}
            onChange={(e) => setReason(e.target.value as PaymentVoidReason)}
          />
          <PaymentWriteStatus availability={availability} error={error} />
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" disabled={saving} onClick={dismiss}>
          Cancelar
        </Button>
        <Button
          type="submit"
          form={id}
          variant="danger"
          disabled={availability !== 'ready' || !reason}
          loading={saving}
        >
          Confirmar anulación
        </Button>
      </ModalFooter>
    </Modal>
  );
}
