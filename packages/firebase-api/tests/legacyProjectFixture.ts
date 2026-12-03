import { legacyBudget } from './legacyBudgetFixture';

/** Synthetic values in the shape written by project conversion at 3ce0260. */
export const legacyProject = {
  id: 'old',
  sourceBudgetId: 'old',
  sourceBudgetNumber: '1',
  title: 'Presupuesto 1',
  clientName: 'Cliente anterior',
  address: '',
  budgetDate: '2025-03-04',
  acceptedAt: '2025-03-04T10:00:00.000Z',
  createdAt: '2025-03-05T10:00:00.000Z',
  subtotal: 10,
  iva: 1,
  total: 11,
  ivaRate: 0.1,
  workItemCount: 1,
  mode: 'amount',
  totalConcepts: 1,
  completedConcepts: 0,
  totalAmount: 10,
  completedAmount: 0,
  percent: 0,
  status: 'pending',
  supplementsSubtotal: 0,
  supplementsIva: 0,
  updatedTotal: 11,
} as const;

export const linkedLegacyBudget = {
  ...legacyBudget(legacyProject.sourceBudgetId),
  acceptedAt: legacyProject.acceptedAt,
  projectId: legacyProject.id,
};
