import { useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import {
  allocatePaymentCents,
  parsePaymentEuros,
  type PaymentAllocation,
} from '@bg/domain/project/paymentForm';
import {
  PROJECT_PAYMENT_METHODS,
  type ProjectPaymentAmounts,
  type ProjectPaymentMethod,
} from '@bg/domain/project/payments';
import type {
  PaymentChallenge,
  PaymentMovement,
  PaymentVoidReason,
  RecordPaymentInput,
  VoidPaymentInput,
} from '@bg/firebase-api/projectPayments';
import { spacing } from '@bg/ui-tokens';
import { Button, Card, DateField, Notice, Text, TextField, formatLongDate } from '../../ui';
import { formatProjectPaymentCents } from './model';
import { resolvePaymentCalendar } from './useProjectPaymentAttempt';

type Methods = Readonly<Record<ProjectPaymentMethod, string>>;
type Reasons = Readonly<Record<PaymentVoidReason, string>>;
type Allocation = PaymentAllocation['kind'];
const allocations: Readonly<Record<Allocation, string>> = {
  proportional: 'Según base e IVA pendientes',
  'base-only': 'Solo base',
  manual: 'Indicar el IVA recibido',
};

function amountLine(
  label: string,
  { baseCents, vatCents }: Pick<ProjectPaymentAmounts, 'baseCents' | 'vatCents'>,
) {
  return `${label} · Base ${formatProjectPaymentCents(baseCents)} · IVA ${formatProjectPaymentCents(vatCents)}`;
}

function rejectionText(reason: string) {
  if (reason === 'invalid_payment_date')
    return 'La fecha o la zona horaria del cobro no son válidas.';
  if (reason === 'invalid_payment_input')
    return 'Comprueba el importe, el medio y el reparto del cobro.';
  if (reason === 'payments_ledger_limit')
    return 'El libro ha alcanzado el límite de movimientos del entorno de prueba.';
  if (reason === 'unverifiable_amount' || reason === 'invalid_payments_ledger')
    return 'No se ha podido verificar el saldo. Vuelve a consultarlo antes de guardar.';
  return 'No se ha podido registrar el cobro.';
}

function Choices<T extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: Readonly<Record<T, string>>;
  value: T | undefined;
  disabled: boolean;
  onChange: (choice: T) => void;
}) {
  return (
    <View style={styles.group}>
      <Text variant="label" weight="medium">
        {label}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.choices}>
        {(Object.keys(options) as T[]).map((choice) => (
          <Button
            key={choice}
            label={options[choice]}
            variant={value === choice ? 'primary' : 'secondary'}
            accessibilityRole="radio"
            accessibilityState={{ checked: value === choice, disabled }}
            disabled={disabled}
            onPress={() => onChange(choice)}
          />
        ))}
      </View>
    </View>
  );
}

export function PaymentDraftForm({
  methods,
  pending,
  sending,
  ready,
  rejection,
  close,
  submit,
}: {
  methods: Methods;
  pending: ProjectPaymentAmounts | undefined;
  sending: boolean;
  ready: boolean;
  rejection?: string;
  close: () => void;
  submit: (draft: {
    amount: string;
    effectiveDate: string;
    method: ProjectPaymentMethod;
    allocation: PaymentAllocation;
  }) => void;
}) {
  const [submitted, setSubmitted] = useState(false);
  const [amount, setAmount] = useState('');
  const [effectiveDate, setDate] = useState(() => resolvePaymentCalendar()?.today ?? '');
  const [method, setMethod] = useState<ProjectPaymentMethod>('transfer');
  const [kind, setKind] = useState<Allocation>('proportional');
  const [vat, setVat] = useState('');
  const calendar = resolvePaymentCalendar();
  const allocation = kind === 'manual' ? { kind, vatCents: parsePaymentEuros(vat) } : { kind };
  const total = parsePaymentEuros(amount);
  const split =
    total === null || !pending ? null : allocatePaymentCents(total, pending, allocation);
  const disabled = !ready || !calendar || sending;

  return (
    <Card style={styles.card}>
      <Text variant="title" tone="strong">
        Registrar cobro
      </Text>
      <Text tone="muted">Anota dinero ya recibido. El medio no cambia el IVA acordado.</Text>
      {!calendar ? (
        <Notice tone="warning">No se ha podido verificar la zona horaria del dispositivo.</Notice>
      ) : null}
      {!ready && !sending ? (
        <Notice tone="warning">Necesitas un saldo verificado para guardar el cobro.</Notice>
      ) : null}
      {submitted && rejection ? <Notice tone="danger">{rejectionText(rejection)}</Notice> : null}
      <TextField
        label="Importe recibido (€)"
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        maxLength={17}
        editable={!disabled}
      />
      <View style={styles.group}>
        <Text variant="label" weight="medium">
          Fecha del cobro
        </Text>
        <DateField
          label="Fecha del cobro"
          value={effectiveDate}
          maximumDate={calendar?.today}
          onChange={setDate}
          disabled={disabled}
          testID="payment-date"
        />
      </View>
      <Choices
        label="Medio de cobro"
        options={methods}
        value={method}
        disabled={disabled}
        onChange={(value) => {
          if (PROJECT_PAYMENT_METHODS.includes(value)) setMethod(value);
        }}
      />
      <Choices
        label="Reparto"
        options={allocations}
        value={kind}
        disabled={disabled}
        onChange={setKind}
      />
      {kind === 'manual' ? (
        <TextField
          label="IVA recibido (€)"
          value={vat}
          onChangeText={setVat}
          keyboardType="decimal-pad"
          maxLength={17}
          editable={!disabled}
        />
      ) : null}
      {split ? (
        <Text accessibilityLiveRegion="polite">{amountLine('Reparto del cobro', split)}</Text>
      ) : null}
      <Button
        label="Guardar cobro"
        loading={sending}
        disabled={disabled || !split || !effectiveDate}
        onPress={() => {
          Keyboard.dismiss();
          setSubmitted(true);
          submit({ amount, effectiveDate, method, allocation });
        }}
      />
      <Button label="Cancelar" variant="ghost" disabled={sending} onPress={close} />
    </Card>
  );
}

export function PaymentAttemptDetails({
  input,
  methods,
  reasons,
  ready,
  challenge,
  close,
  submit,
}: {
  input: Readonly<RecordPaymentInput | VoidPaymentInput>;
  methods: Methods;
  reasons: Reasons;
  ready: boolean;
  challenge?: PaymentChallenge;
  close: () => void;
  submit: () => void;
}) {
  const isVoid = 'paymentId' in input;
  return (
    <Card style={styles.card}>
      <Text variant="title" tone="strong">
        {isVoid
          ? 'Anulación pendiente de confirmar'
          : challenge
            ? 'Confirma el exceso del cobro'
            : 'Cobro pendiente de confirmar'}
      </Text>
      {isVoid ? (
        <Text>{`Motivo: ${reasons[input.reason]}`}</Text>
      ) : (
        <>
          <Text>{`${methods[input.method]} · ${formatLongDate(input.effectiveDate)}`}</Text>
          <Text>{amountLine('Cobro', input)}</Text>
        </>
      )}
      {challenge ? (
        <Notice tone="warning">
          <Text>{amountLine('Exceso', challenge.excess)}</Text>
          <Text>{amountLine('Pendiente', challenge.pending)}</Text>
        </Notice>
      ) : (
        <Text tone="muted">
          {isVoid
            ? 'El reintento envía exactamente la misma anulación. Cerrar la revisión no descarta el intento.'
            : 'El reintento envía exactamente el mismo cobro. Cerrar la revisión no descarta el intento.'}
        </Text>
      )}
      {!ready ? <Notice tone="warning">Consulta primero un saldo verificado.</Notice> : null}
      <Button
        label={challenge ? 'Confirmar y registrar' : 'Reintentar el mismo envío'}
        disabled={!ready}
        onPress={submit}
      />
      <Button variant="ghost" label="Cerrar revisión" onPress={close} />
    </Card>
  );
}

export function PaymentVoidForm({
  receipt,
  methods,
  reasons,
  sending,
  ready,
  rejected,
  close,
  submit,
}: {
  receipt: Extract<PaymentMovement, { kind: 'receipt' }>;
  methods: Methods;
  reasons: Reasons;
  sending: boolean;
  ready: boolean;
  rejected: boolean;
  close: () => void;
  submit: (reason: PaymentVoidReason) => void;
}) {
  const [reason, setReason] = useState<PaymentVoidReason>();
  const [submitted, setSubmitted] = useState(false);
  const disabled = !ready || sending;
  return (
    <Card style={styles.card}>
      <Text variant="title" tone="strong">
        Anular anotación
      </Text>
      <Text>{`${methods[receipt.method]} · ${formatLongDate(receipt.effectiveDate)}`}</Text>
      <Text>{amountLine('Cobro', receipt)}</Text>
      <Notice tone="warning">Anular la anotación no devuelve dinero.</Notice>
      {submitted && rejected ? (
        <Notice tone="danger">No se ha podido anular la anotación.</Notice>
      ) : null}
      <Choices
        label="Motivo de la anulación"
        options={reasons}
        value={reason}
        disabled={disabled}
        onChange={setReason}
      />
      <Button
        label="Confirmar anulación"
        variant="danger"
        disabled={disabled || !reason}
        loading={sending}
        onPress={() => {
          if (reason) {
            setSubmitted(true);
            submit(reason);
          }
        }}
      />
      <Button label="Cancelar" variant="ghost" disabled={sending} onPress={close} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[3] },
  group: { gap: spacing[1] },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
