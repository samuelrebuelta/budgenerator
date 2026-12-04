import { BudgetReadError } from '@bg/firebase-api/budget';
import { firestoreErrorCode } from '@bg/firebase-api/firestorePort';
import { toUserMessage } from '@bg/domain/lib/errors';
import { appVariant } from '../platform/variant';

export function qaDiagnosticsEnabled() {
  return appVariant === 'development' || process.env.EXPO_PUBLIC_STARTUP_DIAGNOSTICS === '1';
}

function startupErrorCode(error: unknown) {
  if (error instanceof BudgetReadError) return `${error.stage}/${error.code}`;
  return firestoreErrorCode(error);
}

export function formatStartupError(error: unknown) {
  return toUserMessage(
    { code: firestoreErrorCode(error) },
    'No hemos podido abrir tu espacio de trabajo.',
  );
}

export function trackStartupLoads(report: (diagnostic: string) => void) {
  const enabled = qaDiagnosticsEnabled();
  return async (operation: string, load: () => Promise<unknown>) => {
    try {
      await load();
    } catch (error) {
      if (enabled) report(`${operation} · ${startupErrorCode(error)}`);
      throw error;
    }
  };
}
