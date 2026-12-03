import { useRef, useState } from 'react';
import { Share, Link as LinkIcon, X } from 'lucide-react';
import { publishBudgetLink } from '@bg/app-core/publishBudgetLink';
import type { BudgetShareScope, BudgetShareTarget } from '@bg/firebase-api/budget';
import { useAuthStore } from '@/entities/auth';
import {
  beginBudgetShare,
  getActiveBudgetRecord,
  readBudgetForShare,
  revokeSharedBudget,
  shareBudget,
  useActiveBudgetRecord,
} from '@/entities/budget';
import type { PriceReviewReceipt } from '@/entities/construction-document';
import { useProfileStore } from '@/entities/profile';
import { EmailVerificationNotice } from '@/features/account';
import { PriceReviewDialog, usePriceReview, type PriceReviewTarget } from '@/features/bc3-exchange';
import { toUserMessage } from '@/shared/lib';
import { Button, ConfirmModal } from '@/shared/ui';
import { isSessionCurrent, sessionRevision, sessionUid, withTimeout } from '@/shared/model/session';
export function ShareButton() {
  const budget = useActiveBudgetRecord();
  const company = useProfileStore((s) => s.profile);
  const uid = useAuthStore((s) => s.user?.uid);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [storedLink, setLink] = useState<{
    token: string;
    url: string;
    scope: BudgetShareScope;
  } | null>(null);
  const link =
    storedLink &&
    uid === storedLink.scope.uid &&
    isSessionCurrent(storedLink.scope.uid, storedLink.scope.sessionRevision)
      ? storedLink
      : null;
  const [revoke, setRevoke] = useState(false);
  const refreshVerification = useAuthStore((s) => s.refreshVerification);
  const [needsVerification, setNeedsVerification] = useState(false);
  const review = usePriceReview(budget?.document, budget?.id, budget?.revision, 'public-link');
  const pendingScope = useRef<BudgetShareScope | null>(null);
  const publish = async (
    target: PriceReviewTarget,
    scope: BudgetShareScope,
    receipt?: PriceReviewReceipt,
  ) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const expected: BudgetShareTarget = {
        scope,
        document: target.document,
        currentRecord: getActiveBudgetRecord,
      };
      // Rules read `email_verified` from the ID token, which can lag behind `user.emailVerified`
      // after verifying in another tab. Sharing is rare and online-only, so always refresh.
      const result = await publishBudgetLink(
        expected,
        company,
        {
          refreshVerification,
          readBudgetForShare,
          shareBudget: (...args) => withTimeout(shareBudget(...args)),
        },
        receipt,
      );
      readBudgetForShare(expected);
      if (result.status === 'unverified') {
        setNeedsVerification(true);
        return;
      }
      const { token } = result;
      const url = `${location.origin}/shared/${token}`;
      setLink({ token, url, scope });
      if (navigator.share)
        await navigator.share({ title: company.name || 'Presupuesto · budgenerator', url });
      else await navigator.clipboard.writeText(url);
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError'))
        setError(
          toUserMessage(e, {
            fallback: 'No se ha podido compartir el presupuesto.',
            permissionDenied:
              'No se ha podido crear el enlace. Comprueba que tu email está verificado y vuelve a intentarlo.',
          }),
        );
    } finally {
      setBusy(false);
    }
  };
  const start = () => {
    if (busy) return;
    setError('');
    try {
      const owner = sessionUid();
      if (!owner || !budget)
        throw new Error(
          'La sesión o el presupuesto ha cambiado. Vuelve a preparar el enlace público.',
        );
      const scope = beginBudgetShare({
        uid: owner,
        sessionRevision: sessionRevision(),
        documentId: budget.id,
        documentRevision: budget.revision,
      });
      const target = review.start();
      pendingScope.current = scope;
      if (target) void publish(target, scope);
    } catch (cause) {
      setError(toUserMessage(cause, 'No se ha podido preparar el enlace público.'));
    }
  };
  return (
    <div>
      {needsVerification && (
        <EmailVerificationNotice reason="Hasta entonces no podrás crear enlaces públicos." />
      )}
      <Button variant="secondary" onClick={start} loading={busy}>
        <Share size={16} />
        {busy ? 'Preparando…' : 'Crear enlace público'}
      </Button>
      {link && (
        <div className="mt-3 text-xs text-gray-500 space-y-2 max-w-sm">
          <p>Enlace de esta versión · válido durante 30 días.</p>
          <div className="flex gap-3 items-center">
            <a
              href={link.url}
              target="_blank"
              rel="noreferrer"
              className="text-blue-700 underline inline-flex items-center gap-1"
            >
              <LinkIcon size={13} />
              Abrir enlace
            </a>
            <Button
              variant="link"
              size="sm"
              onClick={() => setRevoke(true)}
              className="gap-1 text-xs text-danger-ink"
            >
              <X size={13} />
              Revocar
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {review.request && (
        <PriceReviewDialog
          document={review.request.document}
          plan={review.request.plan}
          destination="public-link"
          onClose={review.close}
          onConfirm={(receipt) => {
            if (!review.request || !pendingScope.current) return;
            void publish(review.request, pendingScope.current, receipt);
            review.close();
          }}
        />
      )}
      <ConfirmModal
        open={revoke}
        onClose={() => setRevoke(false)}
        title="¿Revocar este enlace?"
        message="Dejará de estar disponible para cualquier persona que lo tenga."
        confirmLabel="Revocar enlace"
        onConfirm={async () => {
          if (link) await revokeSharedBudget(link.token);
          setLink(null);
          setRevoke(false);
        }}
      />
    </div>
  );
}
