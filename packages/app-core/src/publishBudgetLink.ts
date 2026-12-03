import type { BudgetRepository, BudgetShareTarget } from '@bg/firebase-api/budget';
import type { PriceReviewReceipt } from '@bg/domain/construction-document';
import type { CompanyProfile } from '@bg/domain/types';

export interface PublishBudgetLinkDeps extends Pick<
  BudgetRepository,
  'readBudgetForShare' | 'shareBudget'
> {
  refreshVerification(): Promise<boolean>;
}

/** Re-read the scoped editor after both asynchronous operations; never present a stale link. */
export async function publishBudgetLink(
  target: BudgetShareTarget,
  company: CompanyProfile,
  deps: PublishBudgetLinkDeps,
  review?: PriceReviewReceipt,
) {
  deps.readBudgetForShare(target);
  const verified = await deps.refreshVerification();
  deps.readBudgetForShare(target);
  if (!verified) return { status: 'unverified' as const };
  const token = await deps.shareBudget(target, company, review);
  deps.readBudgetForShare(target);
  return { status: 'shared' as const, token };
}
