import type {
  PaymentChallenge,
  PaymentSaved,
  PaymentsPage,
  VoidPaymentInput,
} from '@bg/firebase-api/projectPayments';
import { calculateProjectPayments } from '@bg/domain/project/payments';
import {
  createProjectPaymentAttempt,
  resolvePaymentCalendar,
  type PaymentAttemptOptions,
} from '../src/features/projects/useProjectPaymentAttempt';

const operationId = '742a4d10-d6f5-4e8a-b989-93786893ce22';
const secondOperationId = '8bfe6c43-fb08-4faf-a475-6a0807dd0d84';
const scope = { uid: 'a', revision: 1, routeKey: 'route-a', projectId: 'project' };
const calendar = { today: '2024-02-29', timeZone: 'Europe/Madrid' };
const draft = {
  amount: '1,15',
  effectiveDate: calendar.today,
  method: 'cash',
  allocation: { kind: 'proportional' },
} as const;
const payload = {
  projectId: scope.projectId,
  operationId,
  effectiveDate: calendar.today,
  timeZone: calendar.timeZone,
  method: 'cash',
  baseCents: 58,
  vatCents: 57,
};
const amounts = { baseCents: 100, vatCents: 100, totalCents: 200 };
const movement = {
  id: '00000000000000000001',
  revision: 1,
  kind: 'receipt',
  recordedAt: '2024-02-29T10:00:00.000Z',
  effectiveDate: payload.effectiveDate,
  timeZone: payload.timeZone,
  baseCents: 58,
  vatCents: 57,
  method: 'cash',
} as const;

function verified(withReceipt = false) {
  const result = calculateProjectPayments({
    snapshot: amounts,
    canonicalAccepted: amounts,
    supplements: [],
    supplementVoids: [],
    payments: withReceipt ? [{ ...movement, receivedOn: movement.effectiveDate }] : [],
    paymentVoids: [],
    today: calendar.today,
  });
  if (result.status !== 'verified') throw new Error('Invalid verified fixture');
  return result;
}

const initial: PaymentsPage = {
  ledgerRevision: 0,
  summary: verified(),
  movements: [],
  nextCursor: null,
};
const saved: PaymentSaved = { status: 'saved', movement, summary: verified(true) };
const updated: PaymentsPage = {
  ledgerRevision: 1,
  summary: saved.summary,
  movements: [movement],
  nextCursor: null,
};
const unavailable: PaymentsPage = {
  ...updated,
  summary: { status: 'unavailable', reason: 'unverifiable_amount' },
};
const voidPayload = {
  projectId: scope.projectId,
  operationId,
  paymentId: movement.id,
  reason: 'duplicate',
} as const;
const reversal = {
  kind: 'void',
  id: '00000000000000000002',
  revision: 2,
  recordedAt: movement.recordedAt,
  baseCents: movement.baseCents,
  vatCents: movement.vatCents,
  paymentId: movement.id,
  reason: 'duplicate',
} as const;
const voidSaved: PaymentSaved = { status: 'saved', movement: reversal, summary: verified() };
const voidedHead: PaymentsPage = {
  ...updated,
  ledgerRevision: 2,
  movements: [reversal, movement],
  summary: voidSaved.summary,
};
const challenge: PaymentChallenge = {
  status: 'confirmation-required',
  confirmationToken: 'a'.repeat(64),
  pending: { baseCents: 0, vatCents: 43, totalCents: 43 },
  excess: { baseCents: 8, vatCents: 0, totalCents: 8 },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function setup(owner = scope) {
  let head: PaymentsPage | undefined = initial;
  const setHead = (page?: PaymentsPage) => {
    head = page;
  };
  const context = { current: true, available: true };
  const record = jest
    .fn<ReturnType<PaymentAttemptOptions['record']>, Parameters<PaymentAttemptOptions['record']>>()
    .mockResolvedValue(saved);
  const getHead = jest.fn<Promise<PaymentsPage | undefined>, []>().mockResolvedValue(updated);
  const uuid = jest.fn((): string => operationId);
  const getCalendar = jest.fn((): typeof calendar | null => calendar);
  const voidPayment = jest
    .fn<Promise<PaymentSaved>, [VoidPaymentInput]>()
    .mockResolvedValue(voidSaved);
  const controller = createProjectPaymentAttempt({
    owner,
    isOwnerCurrent: () => context.current,
    canInteract: () => context.available,
    getHead: () => head,
    invalidateHead: () => setHead(),
    refreshHead: async () => {
      const result = await getHead();
      setHead(result);
      return result;
    },
    record,
    void: voidPayment,
    createOperationId: uuid,
    getCalendar,
  });
  return { controller, record, voidPayment, getHead, uuid, context, setHead, getCalendar };
}

it('solo anula un recibo vigente de la página verificada y comparte el bloqueo con el alta', async () => {
  const { controller, setHead, voidPayment, record, getHead, getCalendar, uuid } = setup();
  await controller.startVoid(movement.id, 'duplicate');
  setHead(voidedHead);
  await controller.startVoid(movement.id, 'duplicate');
  setHead(unavailable);
  await controller.startVoid(movement.id, 'duplicate');
  expect(uuid).not.toHaveBeenCalled();
  expect(voidPayment).not.toHaveBeenCalled();

  setHead(updated);
  getCalendar.mockReturnValue(null); // Void does not depend on device time zone.
  const reply = deferred<PaymentSaved>();
  voidPayment.mockReturnValueOnce(reply.promise);
  getHead.mockResolvedValueOnce(voidedHead);
  const pending = controller.startVoid(movement.id, 'duplicate');
  await controller.startVoid(movement.id, 'duplicate');
  await controller.start(draft);
  expect(voidPayment.mock.calls).toEqual([[voidPayload]]);
  expect(record).not.toHaveBeenCalled();
  expect(uuid).toHaveBeenCalledTimes(1);
  expect(getHead).not.toHaveBeenCalled();
  reply.resolve(voidSaved);
  await pending;
  expect(getHead).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot().status).toBe('idle');
});

it('relee si el servidor rechaza la primera anulación porque otra sesión ya la hizo', async () => {
  const { controller, setHead, voidPayment, getHead } = setup();
  setHead(updated);
  voidPayment.mockRejectedValueOnce({ details: { reason: 'payment_already_voided' } });
  getHead.mockResolvedValueOnce(voidedHead);
  await controller.startVoid(movement.id, 'duplicate');
  expect(controller.getSnapshot()).toEqual({
    status: 'rejected',
    reason: 'payment_already_voided',
  });
  expect(getHead).toHaveBeenCalledTimes(1);
  await controller.startVoid(movement.id, 'duplicate');
  expect(voidPayment.mock.calls).toEqual([[voidPayload]]);
});

it('tras una interrupción conserva la anulación exacta aunque el reintento diga que ya está anulada', async () => {
  const { controller, setHead, voidPayment, record, uuid, getHead, context } = setup();
  setHead(updated);
  const reply = deferred<PaymentSaved>();
  voidPayment
    .mockReturnValueOnce(reply.promise)
    .mockRejectedValueOnce({ details: { reason: 'payment_already_voided' } });
  const pending = controller.startVoid(movement.id, 'duplicate');
  context.available = false;
  controller.invalidateView();
  reply.resolve(voidSaved);
  await pending;
  context.available = true;
  setHead(voidedHead);
  expect(controller.getSnapshot()).toEqual({ status: 'uncertain', input: voidPayload });
  await controller.start(draft);
  await controller.startVoid(movement.id, 'other');
  await controller.retry();
  expect(voidPayment.mock.calls).toEqual([[voidPayload], [voidPayload]]);
  expect(controller.getSnapshot()).toEqual({ status: 'uncertain', input: voidPayload });
  expect(uuid).toHaveBeenCalledTimes(1);
  expect(record).not.toHaveBeenCalled();
  expect(getHead).not.toHaveBeenCalled();
});

it('bloquea un doble toque sin esperar a React y relee una sola cabecera tras guardar', async () => {
  const { controller, record, getHead, uuid } = setup();
  const write = deferred<PaymentSaved>();
  record.mockReturnValueOnce(write.promise);
  const first = controller.start(draft);
  const second = controller.start(draft);
  expect(controller.getSnapshot().status).toBe('sending');
  expect(record.mock.calls).toEqual([[payload]]);
  expect(uuid).toHaveBeenCalledTimes(1);
  expect(getHead).not.toHaveBeenCalled();
  write.resolve(saved);
  await Promise.all([first, second]);
  expect(getHead.mock.calls).toEqual([[]]);
  expect(controller.getSnapshot().status).toBe('idle');
});

it('confirma cada desafío solo expresamente, con el mismo UUID y únicamente el token nuevo', async () => {
  const { controller, record, getHead, getCalendar } = setup();
  const next = { ...challenge, confirmationToken: 'b'.repeat(64) };
  record.mockResolvedValueOnce(challenge).mockResolvedValueOnce(next);
  await controller.start(draft);
  expect(controller.getSnapshot()).toMatchObject({ status: 'confirmation-required', challenge });
  expect(record.mock.calls).toEqual([[payload]]);
  getCalendar.mockReturnValue(null); // Subsequent actions must not resolve or recalculate the date.
  const confirmFirst = () => controller.confirmExcess(operationId, challenge.confirmationToken);
  await confirmFirst();
  expect(controller.getSnapshot()).toMatchObject({
    status: 'confirmation-required',
    challenge: next,
  });
  expect(record.mock.calls).toEqual([
    [payload],
    [{ ...payload, confirmationToken: challenge.confirmationToken }],
  ]);
  expect(getHead).not.toHaveBeenCalled();
  await confirmFirst();
  await controller.confirmExcess(secondOperationId, next.confirmationToken);
  expect(record).toHaveBeenCalledTimes(2);
  expect(controller.getSnapshot()).toMatchObject({
    status: 'confirmation-required',
    challenge: next,
  });
  await controller.confirmExcess(operationId, next.confirmationToken);
  expect(record.mock.lastCall).toEqual([{ ...payload, confirmationToken: next.confirmationToken }]);
  expect(getHead).toHaveBeenCalledTimes(1);
});

it.each(['blur', 'pérdida de red', 'segundo plano'] as const)(
  'conserva el envío exacto durante %s y solo recupera bajo acción explícita',
  async () => {
    const { controller, record, getHead, uuid, context, setHead } = setup();
    const write = deferred<PaymentSaved>();
    record.mockResolvedValueOnce(challenge).mockReturnValueOnce(write.promise);
    await controller.start(draft);
    const pending = controller.confirmExcess(operationId, challenge.confirmationToken);
    context.available = false;
    controller.invalidateView();
    const confirmedInput = { ...payload, confirmationToken: challenge.confirmationToken };
    expect(controller.getSnapshot()).toEqual({ status: 'uncertain', input: confirmedInput });
    await controller.retry();
    expect(record).toHaveBeenCalledTimes(2);
    context.available = true;
    setHead(updated); // Seeing a row in the new view does not resolve an uncertain write.
    write.resolve(saved);
    await pending;
    expect(controller.getSnapshot().status).toBe('uncertain');
    expect(getHead).not.toHaveBeenCalled();
    await controller.start(draft);
    expect(record).toHaveBeenCalledTimes(2);
    await controller.retry();
    expect(record.mock.calls).toEqual([[payload], [confirmedInput], [confirmedInput]]);
    expect(uuid).toHaveBeenCalledTimes(1);
    expect(getHead).toHaveBeenCalledTimes(1);
  },
);

it('ignora la respuesta tardía de A tras A → B → A y no conserva su intento', async () => {
  const first = setup();
  const write = deferred<PaymentSaved>();
  first.record.mockReturnValueOnce(write.promise);
  const pending = first.controller.start(draft);
  first.context.current = false;
  first.controller.dispose();
  const second = setup({ ...scope, uid: 'b', revision: 2, routeKey: 'route-b' });
  expect(second.controller.getSnapshot().status).toBe('idle');
  second.controller.dispose();
  const third = setup({ ...scope, revision: 3 });
  write.resolve(saved);
  await pending;
  expect(first.getHead).not.toHaveBeenCalled();
  expect(third.controller.getSnapshot().status).toBe('idle');
  expect(third.record).not.toHaveBeenCalled();
  await first.controller.start(draft);
  expect(first.record).toHaveBeenCalledTimes(1);
});

it('un rechazo preescritura inicial libera el intento; uno posterior no resuelve el envío incierto', async () => {
  const { controller, record, getHead, uuid } = setup();
  uuid.mockReturnValueOnce(operationId).mockReturnValueOnce(secondOperationId);
  const secondPayload = { ...payload, operationId: secondOperationId };
  const denied = { details: { reason: 'invalid_payment_date' } };
  record
    .mockRejectedValueOnce(denied)
    .mockRejectedValueOnce(new Error('timeout'))
    .mockRejectedValueOnce(denied);
  await controller.start(draft);
  expect(controller.getSnapshot()).toEqual({ status: 'rejected', reason: 'invalid_payment_date' });
  await controller.start(draft);
  expect(controller.getSnapshot()).toEqual({ status: 'uncertain', input: secondPayload });
  await controller.retry();
  expect(controller.getSnapshot()).toEqual({ status: 'uncertain', input: secondPayload });
  expect(record.mock.calls).toEqual([[payload], [secondPayload], [secondPayload]]);
  expect(getHead).not.toHaveBeenCalled();
});

it('un resultado inválido conserva el payload, pero exige verificar de nuevo antes de reenviarlo', async () => {
  const { controller, record, setHead } = setup();
  record.mockRejectedValueOnce({ code: 'payments/invalid-response' });
  await controller.start(draft);
  expect(controller.getSnapshot()).toEqual({ status: 'uncertain', input: payload });
  await controller.retry();
  expect(record.mock.calls).toEqual([[payload]]);
  setHead(initial);
  await controller.retry();
  expect(record.mock.calls).toEqual([[payload], [payload]]);
});

it('bloquea una nueva escritura tras fallo, cabecera atrasada o saldo no verificable y permite solo releer', async () => {
  const { controller, record, getHead } = setup();
  getHead
    .mockRejectedValueOnce(new Error('read failed'))
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(unavailable);
  await controller.start(draft);
  expect(controller.getSnapshot()).toMatchObject({
    status: 'saved',
    history: 'stale',
    movementRevision: 1,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    await controller.start(draft);
    await controller.retry();
    await controller.retryHead();
    expect(controller.getSnapshot()).toMatchObject({ status: 'saved', history: 'stale' });
  }
  expect(record.mock.calls).toEqual([[payload]]);
  expect(getHead).toHaveBeenCalledTimes(3);
  await controller.retryHead();
  expect(controller.getSnapshot().status).toBe('idle');
  expect(getHead).toHaveBeenCalledTimes(4);
  expect(record).toHaveBeenCalledTimes(1);
});

it('no genera ID ni toca el transporte sin cabecera, con fecha inválida o si no se puede resolver la zona', async () => {
  const { controller, record, uuid, setHead, getCalendar } = setup();
  setHead(unavailable);
  await controller.start(draft);
  setHead(initial);
  for (const effectiveDate of ['2024-02-30', '2024-03-01']) {
    await controller.start({ ...draft, effectiveDate });
    expect(controller.getSnapshot()).toMatchObject({
      status: 'rejected',
      reason: 'invalid_payment_date',
    });
  }
  getCalendar.mockReturnValue(null);
  await controller.start(draft);
  expect(controller.getSnapshot()).toMatchObject({
    status: 'rejected',
    reason: 'invalid_payment_date',
  });
  expect(uuid).not.toHaveBeenCalled();
  expect(record).not.toHaveBeenCalled();
});

it('calcula el día gregoriano de la zona IANA, no el día UTC en el cruce de medianoche', () => {
  const instant = new Date('2024-03-01T01:00:00.000Z');
  expect(resolvePaymentCalendar(instant, () => 'America/New_York')).toEqual({
    today: '2024-02-29',
    timeZone: 'America/New_York',
  });
  for (const zone of ['', 'Etc/Inventada', '+02:00'])
    expect(resolvePaymentCalendar(instant, () => zone)).toBeNull();
  expect(
    resolvePaymentCalendar(instant, () => {
      throw new Error('No Intl support');
    }),
  ).toBeNull();
});

it('no toma el día UTC como sustituto si Intl no puede producir las partes del día civil', () => {
  const spy = jest
    .spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    .mockImplementation(() => []);
  try {
    expect(
      resolvePaymentCalendar(new Date('2024-03-01T01:00Z'), () => 'America/New_York'),
    ).toBeNull();
  } finally {
    spy.mockRestore();
  }
});

it('rechaza un fallback silencioso a UTC que daría un día futuro en Nueva York', () => {
  const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  const formatToParts = Intl.DateTimeFormat.prototype.formatToParts;
  const utc = new Intl.DateTimeFormat('en', {
    timeZone: 'UTC',
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const resolved = jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(() => resolvedOptions.call(utc));
  const parts = jest
    .spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    .mockImplementation((date) => formatToParts.call(utc, date));
  try {
    expect(
      resolvePaymentCalendar(new Date('2024-03-01T01:00Z'), () => 'America/New_York'),
    ).toBeNull();
  } finally {
    resolved.mockRestore();
    parts.mockRestore();
  }
});

it('acepta un alias IANA conocido cuando Intl devuelve su zona canónica', () => {
  const original = Intl.DateTimeFormat.prototype.resolvedOptions;
  const resolved = jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...original.call(this), timeZone: 'America/New_York' };
    });
  try {
    expect(resolvePaymentCalendar(new Date('2024-03-01T01:00Z'), () => 'US/Eastern')).toEqual({
      today: '2024-02-29',
      timeZone: 'US/Eastern',
    });
  } finally {
    resolved.mockRestore();
  }
});
