import type { LegacyBudgetView } from '@bg/domain/budget/legacy';
import { formatNumber } from '@bg/domain/lib/format';
import { isDateKey } from '@bg/domain/lib/dateKey';
import { firestoreErrorCode } from '@bg/firebase-api/firestorePort';
import type { LegacyBudgetDetail } from '@bg/firebase-api/legacyBudget';

export const LEGACY_BUDGET_LABEL = 'Presupuesto anterior a BC3';
export const LEGACY_BUDGET_DEMO_PROJECT = 'demo-bg020-overlay';
export const INCOMPLETE_BUDGET_LIST = 'Lista de presupuestos incompleta';
export const INCOMPLETE_BUDGET_LIST_MESSAGE =
  'Algunos presupuestos del formato actual no se han podido leer. Solo se muestran los disponibles.';

/** An invalid historical date does not invalidate independently verified amounts. */
export function formatLegacyBudgetDate(date: string) {
  if (!isDateKey(date)) return date ? 'Fecha no disponible' : 'Sin fecha';
  return new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

export function isEmptyBudgetHistory(state: {
  historyConfirmed: boolean;
  legacyCount: number;
  records: readonly unknown[];
  listIssues: readonly unknown[];
}) {
  return (
    state.historyConfirmed &&
    !state.legacyCount &&
    !state.records.length &&
    !state.listIssues.length
  );
}

export type BudgetConsultationState = LegacyBudgetDetail | { status: 'failed'; message: string };

export function budgetConsultationFailure(error: unknown): BudgetConsultationState {
  const code = firestoreErrorCode(error);
  const message =
    code === 'permission-denied' || code === 'unauthenticated'
      ? 'No tienes permiso para consultar este presupuesto. Comprueba tu sesión.'
      : code === 'unavailable' || code === 'deadline-exceeded'
        ? 'No se ha podido consultar el presupuesto. Comprueba la conexión y reintenta.'
        : 'No se ha podido consultar el presupuesto. Vuelve a intentarlo.';
  return { status: 'failed', message };
}

export function budgetConsultationNotice(
  state: Exclude<BudgetConsultationState, { status: 'legacy-readable' }>,
) {
  switch (state.status) {
    case 'missing':
      return 'No se ha encontrado el presupuesto.';
    case 'legacy-unreadable':
      return 'Los datos históricos no se pueden leer con fiabilidad. No se muestra ningún importe.';
    case 'canonical':
      return 'Este presupuesto usa el formato actual. Actualiza la lista de presupuestos para abrirlo.';
    case 'failed':
      return state.message;
  }
}

/** Labels only: amounts come directly from the historical projection in both clients. */
export function legacyBudgetAmounts({ adjustment, totals, effectiveIvaRate }: LegacyBudgetView) {
  const percent = (ratio: number) =>
    formatNumber(ratio, { style: 'percent', maximumFractionDigits: 10 });
  return [
    { label: 'Base', amount: totals.raw },
    ...(adjustment
      ? [
          {
            label: `Ajuste (${percent(adjustment.multiplier - 1)})${adjustment.reason ? ` · ${adjustment.reason}` : ''}`,
            amount: totals.discount,
          },
        ]
      : []),
    { label: 'Subtotal', amount: totals.subtotal },
    { label: `IVA (${percent(effectiveIvaRate)})`, amount: totals.iva },
    { label: 'Total histórico', amount: totals.total },
  ];
}
