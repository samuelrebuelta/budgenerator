import type { ProjectPaymentMethod } from '@bg/domain/project/payments';
import type { PaymentVoidReason } from '@bg/firebase-api/projectPayments';

export const methods: Record<ProjectPaymentMethod, string> = {
  bizum: 'Bizum',
  transfer: 'Transferencia',
  cash: 'Efectivo',
  external_card: 'Tarjeta externa',
  other: 'Otro',
};
export const reasons: Record<PaymentVoidReason, string> = {
  duplicate: 'Anotación duplicada',
  wrong_amount: 'Importe incorrecto',
  wrong_date: 'Fecha incorrecta',
  wrong_method: 'Medio incorrecto',
  not_received: 'Cobro no recibido',
  other: 'Otro error en la anotación',
};
