import { useEffect, useMemo, useRef, useState } from 'react';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { reportNetworkUnavailable } from '@bg/app-core/network';
import {
  appendPaymentsPage,
  createProjectPaymentsRepository,
  type PaymentSaved,
  type PaymentsPage,
  type VerifiedPayments,
} from '@bg/firebase-api/projectPayments';
import { auth } from '@/shared/firebase/auth';
import { webFunctions } from '@/shared/firebase/functions';
import { guardNetworkMutation } from '@/shared/lib/networkMutation';
import { useNetworkStore } from '@/shared/model/network';

export function paymentErrorReason(error: unknown) {
  return (error as { details?: { reason?: unknown } } | null)?.details?.reason;
}

function invalidatesSummary(error: unknown) {
  return (
    [
      'invalid_payments_ledger',
      'unverifiable_amount',
      'payments_disabled',
      'account_deletion_pending',
      'project_not_found',
    ].includes(String(paymentErrorReason(error))) ||
    [
      'payments/invalid-response',
      'functions/unauthenticated',
      'functions/permission-denied',
    ].includes(String((error as { code?: unknown } | null)?.code))
  );
}

export function paymentErrorMessage(error: unknown, fallback: string) {
  const reason = paymentErrorReason(error);
  if (reason === 'payments_ledger_limit')
    return 'El libro ha alcanzado el límite de movimientos del entorno de prueba.';
  if (reason === 'unverifiable_amount')
    return 'No se puede verificar el importe vigente del proyecto.';
  if (reason === 'invalid_payments_ledger') return 'No se ha podido verificar el libro de Pagos.';
  if (reason === 'payment_already_voided') return 'La anotación ya se ha anulado.';
  if (reason === 'payments_disabled') return 'Pagos no está habilitado en el servidor de prueba.';
  return fallback;
}

export type PaymentAvailability = 'ready' | 'offline' | 'checking' | 'unverified';
type HeadRefreshReason = 'revision-changed' | 'mutation-saved';

/** Local store for the opened detail. No payment state is written to browser storage. */
export function useProjectPayments(uid: string, projectId: string, agreementKey: string) {
  const version = sessionRevision();
  const online = useNetworkStore((state) => state.online);
  const recovery = useNetworkStore((state) => state.recoveryVersion);
  const session = useMemo(() => {
    const isCurrent = () => isSessionCurrent(uid, version) && auth.currentUser?.uid === uid;
    const repo = createProjectPaymentsRepository({
      functions: webFunctions,
      isCurrent,
      isOnline: () => useNetworkStore.getState().online,
      guardMutation: guardNetworkMutation,
    });
    return { repo, isCurrent };
  }, [uid, version]);
  const [lastVerified, setLastVerified] = useState<VerifiedPayments>();
  const [page, setPage] = useState<PaymentsPage | null>(null);
  const [headRefreshReason, setHeadRefreshReason] = useState<HeadRefreshReason | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const pendingMore = useRef(false);
  const requestGeneration = useRef(0);
  const mounted = useRef(false);
  const pendingGet = useRef<{ key: string; promise: Promise<PaymentsPage> } | null>(null);
  const requestKey = `${version}:${projectId}:${agreementKey}:${attempt}:${recovery}`;
  const [finishedKey, setFinishedKey] = useState('');
  const { repo, isCurrent } = session;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    requestGeneration.current += 1;
    if (!online || !isCurrent()) return;
    let active = true;
    if (pendingGet.current?.key !== requestKey) {
      const promise = repo.get(projectId);
      pendingGet.current = { key: requestKey, promise };
    }
    const { promise } = pendingGet.current;
    void promise
      .then((result) => {
        if (!active || !isCurrent()) return;
        setPage(result);
        setError('');
        setLastVerified(result.summary.status === 'verified' ? result.summary : undefined);
        setHeadRefreshReason(null);
      })
      .catch((failure: unknown) => {
        if (!active || !isCurrent()) return;
        setPage(null);
        if (invalidatesSummary(failure)) setLastVerified(undefined);
        if (!reportNetworkUnavailable(failure))
          setError(paymentErrorMessage(failure, 'No se ha podido consultar Pagos.'));
      })
      .finally(() => {
        if (pendingGet.current?.promise === promise) pendingGet.current = null;
        if (active && isCurrent()) setFinishedKey(requestKey);
      });
    return () => {
      active = false;
    };
  }, [isCurrent, online, projectId, repo, requestKey]);

  const refreshing = online && isCurrent() && finishedKey !== requestKey;
  const currentPage = online && !refreshing && isCurrent() ? page : null;
  const availability: PaymentAvailability = !online
    ? 'offline'
    : refreshing
      ? 'checking'
      : currentPage?.summary.status === 'verified'
        ? 'ready'
        : 'unverified';
  const staleHistoryReason = !refreshing && isCurrent() ? headRefreshReason : null;

  async function loadMore() {
    if (!currentPage?.nextCursor || pendingMore.current) return;
    const generation = requestGeneration.current;
    const stillCurrent = () =>
      generation === requestGeneration.current && mounted.current && isCurrent();
    pendingMore.current = true;
    setLoadingMore(true);
    setError('');
    try {
      const next = await repo.get(projectId, currentPage.nextCursor);
      if (!stillCurrent()) return;
      const merged = appendPaymentsPage(currentPage, next);
      if (!merged) {
        // A different ledger revision invalidates both pages. Read the head, not the old cursor.
        setLastVerified(undefined);
        refreshHead('revision-changed');
        return;
      }
      // The ledger revision covers movements, not changes to the agreed amount.
      setLastVerified(merged.summary.status === 'verified' ? merged.summary : undefined);
      setPage(merged);
    } catch (failure) {
      if (!stillCurrent()) return;
      if (invalidatesSummary(failure)) {
        setLastVerified(undefined);
        setPage(null);
      }
      if (!reportNetworkUnavailable(failure))
        setError(paymentErrorMessage(failure, 'No se ha podido cargar la página de historial.'));
    } finally {
      pendingMore.current = false;
      if (mounted.current && isCurrent()) setLoadingMore(false);
    }
  }

  function refreshHead(reason: HeadRefreshReason) {
    requestGeneration.current += 1;
    setPage(null);
    setHeadRefreshReason(reason);
    setAttempt((value) => value + 1);
  }

  function applySaved(saved: PaymentSaved) {
    if (!mounted.current || !isCurrent()) return;
    setLastVerified(saved.summary);
    refreshHead('mutation-saved');
  }

  function applyFailure(failure: unknown) {
    if (mounted.current && isCurrent() && invalidatesSummary(failure)) {
      setLastVerified(undefined);
      setPage(null);
      setError(paymentErrorMessage(failure, 'No se ha podido verificar el saldo.'));
    }
  }

  return {
    repo,
    online,
    refreshing,
    availability,
    staleHistoryReason,
    currentPage,
    historicalSummary: isCurrent() && (!online || staleHistoryReason) ? lastVerified : undefined,
    isActiveSession: () => mounted.current && isCurrent(),
    error,
    loadMore,
    loadingMore,
    applySaved,
    applyFailure,
    retry: () => setAttempt((value) => value + 1),
  };
}
