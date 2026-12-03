import { useState } from 'react';
import { useAuthStore } from '@/entities/auth';
import {
  inspectPriceReview,
  type ConstructionDocument,
  type PriceReviewContext,
  type PriceReviewPlan,
  type PriceReviewScope,
} from '@/entities/construction-document';
import { isSessionCurrent, sessionRevision } from '@/shared/model/session';

export interface PriceReviewTarget {
  document: ConstructionDocument;
  scope: PriceReviewScope;
}

export function isPriceReviewCurrent(
  target: PriceReviewTarget,
  document: ConstructionDocument | null | undefined,
  documentId: string | undefined,
  documentRevision: number | undefined,
) {
  const { scope } = target;
  return (
    target.document === document &&
    scope.documentId === documentId &&
    scope.documentRevision === documentRevision &&
    isSessionCurrent(scope.uid, scope.sessionRevision)
  );
}

export function usePriceReview(
  document: ConstructionDocument | null | undefined,
  documentId: string | undefined,
  documentRevision: number | undefined,
  channel: PriceReviewContext['channel'],
) {
  const uid = useAuthStore((state) => state.user?.uid);
  const [pending, setPending] = useState<(PriceReviewTarget & { plan: PriceReviewPlan }) | null>(
    null,
  );
  const matches = (target: PriceReviewTarget) =>
    uid === target.scope.uid &&
    isPriceReviewCurrent(target, document, documentId, documentRevision);
  const request = pending && matches(pending) ? pending : null;
  if (pending && !request) setPending(null);

  const start = () => {
    const revision = sessionRevision();
    if (
      !document ||
      !documentId ||
      documentRevision === undefined ||
      !uid ||
      !isSessionCurrent(uid, revision)
    )
      throw new Error('El documento o la sesión ha cambiado. Vuelve a abrir la revisión.');
    const scope = { uid, sessionRevision: revision, documentId, documentRevision };
    const plan = inspectPriceReview(document, { channel, scope });
    if (plan.required.length || plan.blocked.length) {
      setPending({ document, scope, plan });
      return null;
    }
    return { document, scope };
  };

  return { request, start, close: () => setPending(null), matches };
}
