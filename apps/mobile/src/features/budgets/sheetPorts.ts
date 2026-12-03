export const PROTECTED_BUDGET_ROUTE_ID = 'bc3-draft';

/** Target and lifetime are owned by the route, not by the shared sheet. */
export interface BudgetSheetNavigation {
  close(): void;
  captureConfirmation(): { isCurrent(): boolean };
}
