import { useEffect, useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { Link, Navigate, useLocation, useMatch } from 'react-router-dom';
import { useAuthStore } from '@/entities/auth';
import { useCatalogStore } from '@/entities/catalog';
import { useProfileStore } from '@/entities/profile';
import { setupRoutePath } from '@/features/company-setup/dataset';
import {
  checkSetupAccess,
  deferAutomaticSetup,
  isAutomaticSetupDeferred,
  setupDataset,
  setupEntry,
  webSetup,
  webSetupCohort,
  type SetupAccess,
} from '@/features/company-setup';
import { LoadingScreen } from '@/shared/ui/LoadingScreen';
import { Button, buttonClassName } from '@/shared/ui';
import { onPageForeground } from '@/shared/platform';
import { budgetConsultationEnabled } from '@/shared/firebase/legacyBudgetDemo';
import { sessionRevision } from '@/shared/model/session';
import { useSessionStore, loadSession } from './session';
import { AppShell } from './AppShell';
import { useNetworkStore } from '@/shared/model/network';

function OfflineRestoreStatus() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-6 text-center">
      <p className="text-sm text-ink-muted" role="status" aria-live="polite">
        Abriendo la última copia guardada…
      </p>
    </main>
  );
}

function SetupAccessGate({
  user,
  route,
  online,
  children,
  onShellChecked,
}: {
  user: User;
  route: 'shell' | 'setup';
  online: boolean;
  children: ReactNode;
  onShellChecked?: (revision: number) => void;
}) {
  const [access, setAccess] = useState<SetupAccess | null>(null);
  const [retry, setRetry] = useState(0);
  const [admitted, setAdmitted] = useState(false);
  const catalogLoaded = useCatalogStore((state) => state.loaded);
  const revision = sessionRevision();

  useEffect(() => {
    if (!online) {
      onShellChecked?.(revision);
      return;
    }
    let active = true;
    let reading = false;
    const check = () => {
      if (reading) return;
      reading = true;
      void checkSetupAccess(user).then((value) => {
        reading = false;
        if (!active) return;
        setAccess(value);
        if (value !== 'eligible') onShellChecked?.(revision);
        if (route === 'setup' && value === 'eligible') setAdmitted(true);
        const state = webSetup?.store.getState();
        if (admitted && value === 'settled' && state?.draft && state.phase !== 'done')
          void state.refreshPreview().catch(() => {});
      });
    };
    check();
    const stop = onPageForeground(check);
    return () => {
      active = false;
      stop();
    };
  }, [admitted, catalogLoaded, online, onShellChecked, retry, revision, route, user]);

  if (route === 'shell') {
    if (online && access === 'eligible' && setupRoutePath)
      return <Navigate to={setupRoutePath} replace />;
    return null;
  }
  if (admitted) return children;
  if (online && (access === 'ineligible' || access === 'settled'))
    return <Navigate to="/budgets" replace />;
  if (online && access === null) return <LoadingScreen />;
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-4 px-5">
      <h1 className="text-display text-2xl">No se ha podido abrir el asistente</h1>
      <p role="status" className="setup-offline-notice text-ink-muted">
        {online
          ? 'No pudimos comprobar tu catálogo. Puedes reintentar o salir sin guardar cambios.'
          : 'Conéctate para comprobar tu catálogo. Tu selección guardada no se pierde.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!online} onClick={() => setRetry((value) => value + 1)}>
          Reintentar
        </Button>
        <Link
          to="/budgets"
          replace
          onClick={deferAutomaticSetup}
          className={buttonClassName({ variant: 'secondary' })}
        >
          Ir a Presupuestos
        </Link>
      </div>
    </main>
  );
}

/** Last account the guard admitted: a return path is only offered back to that same account. */
let lastAdmittedUid: string | null = null;

export function AuthGuard({
  children,
  variant = 'shell',
}: {
  children: ReactNode;
  variant?: 'shell' | 'setup';
}) {
  const user = useAuthStore((s) => s.user);
  const loading = useAuthStore((s) => s.loading);
  const location = useLocation();
  const budgetId = useMatch('/budget/:budgetId')?.params.budgetId;
  const session = useSessionStore();
  const online = useNetworkStore((state) => state.online);
  const setupStatus = useProfileStore((state) => state.profile.setup?.status);
  const [shellCheckedRevision, setShellCheckedRevision] = useState<number | null>(null);
  const uid = user?.uid ?? null;
  useEffect(() => {
    if (uid) lastAdmittedUid = uid;
  }, [uid]);
  if (loading) return online ? <LoadingScreen /> : <OfflineRestoreStatus />;
  if (!user)
    return <Navigate to="/login" state={{ from: location, uid: lastAdmittedUid }} replace />;
  // Only saved-budget consultation can bypass an unresolved workspace; the editor stays gated.
  const directConsultation =
    budgetConsultationEnabled && variant === 'shell' && online && !!budgetId && budgetId !== 'new';
  if (session.uid !== user.uid || (session.status !== 'ready' && !directConsultation)) {
    if (!online) return <OfflineRestoreStatus />;
    return <LoadingScreen error={session.error} onRetry={() => loadSession(user, true)} />;
  }
  const revision = sessionRevision();
  const key = `${user.uid}:${revision}`;
  const cohort = setupDataset ? webSetupCohort(user) : 'unknown';
  if (variant === 'setup') {
    if (!setupRoutePath || !setupDataset) return <Navigate to="/budgets" replace />;
    if (setupEntry(location.search).mode === 'manual')
      return <div key={`${key}:manual`}>{children}</div>;
    if (cohort !== 'new') return <Navigate to="/budgets" replace />;
    return (
      <SetupAccessGate key={`${key}:auto`} user={user} route="setup" online={online}>
        {children}
      </SetupAccessGate>
    );
  }
  // A known terminal status cannot become absent. Do not remount the shell (or its manual tour)
  // on a normal visit to Presupuestos; an absent status still needs strict server reads.
  const candidate =
    setupStatus !== 'skipped' &&
    setupStatus !== 'completed' &&
    cohort === 'new' &&
    (location.pathname === '/budgets' || location.pathname === '/projects') &&
    !isAutomaticSetupDeferred();
  const checkingLanding = candidate && online && shellCheckedRevision !== revision;
  return (
    <>
      {candidate && (
        <SetupAccessGate
          key={`${key}:${online}`}
          user={user}
          route="shell"
          online={online}
          onShellChecked={setShellCheckedRevision}
        >
          {null}
        </SetupAccessGate>
      )}
      {checkingLanding ? <LoadingScreen /> : <AppShell>{children}</AppShell>}
    </>
  );
}
