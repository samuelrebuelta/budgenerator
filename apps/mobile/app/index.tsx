import { Redirect } from 'expo-router';
import { readLastTab } from '../src/navigation/lastTab';
import { useSession } from '../src/session';
import { LoadingScreen } from '../src/ui';

/** Entry route. D8: the last tab used on this device (MMKV of the UID); the first time, Presupuestos. */
export default function Index() {
  const { status, uid, deviceReady, resetError, retryReset, retryLabel } = useSession();
  if (status === 'loading') return null;
  if (!deviceReady)
    return <LoadingScreen error={resetError} onRetry={retryReset} retryLabel={retryLabel} />;
  if (status === 'signedOut') return <Redirect href="/login" />;
  return <Redirect href={`/${readLastTab(uid)}`} />;
}
