import { Outlet } from 'react-router-dom';
import { AuthGuard } from './AuthGuard';
import { AdminGuard } from './AdminGuard';
import { useSessionStore } from './session';

/** Lazy route layouts: the shell and session stores only load behind authentication. */
export function ProtectedLayout() {
  const ready = useSessionStore((state) => state.status === 'ready');
  return (
    <AuthGuard>
      <Outlet context={ready} />
    </AuthGuard>
  );
}

export function SetupLayout() {
  return (
    <AuthGuard variant="setup">
      <Outlet />
    </AuthGuard>
  );
}

export function AdminLayout() {
  return (
    <AdminGuard>
      <Outlet />
    </AdminGuard>
  );
}
