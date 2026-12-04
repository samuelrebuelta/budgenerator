import { useState } from 'react';
import { Redirect, Stack, useGlobalSearchParams, type Href } from 'expo-router';
import { safeNotificationLoginReturnPath } from '@bg/domain/notifications/navigation';
import { colors } from '@bg/ui-tokens';
import { useSession } from '../../src/session';
import { LoadingScreen } from '../../src/ui';

/**
 * Login, registration and password recovery; a signed-in user returns to a validated notification
 * deep link (`returnTo`) or falls back to the entry route (D8).
 */
export default function AuthLayout() {
  const { status, deviceReady, resetError, retryReset, retryLabel } = useSession();
  const { returnTo } = useGlobalSearchParams<{ returnTo?: string | string[] }>();
  const validReturn =
    typeof returnTo === 'string' ? safeNotificationLoginReturnPath(returnTo) : null;
  // Keep the validated destination while the auth stack unmounts during the redirect, because
  // global search params switch to the target route before AuthLayout unmounts. Clear it whenever
  // the active auth screen drops or invalidates `returnTo`, and consume it once on sign-in.
  const [savedReturn, setSavedReturn] = useState<string | null>(validReturn);
  const [redirectHref, setRedirectHref] = useState<Href | null>(null);

  if (status !== 'signedIn') {
    if (savedReturn !== validReturn) setSavedReturn(validReturn);
    if (redirectHref !== null) setRedirectHref(null);
  } else if (redirectHref === null) {
    setRedirectHref((savedReturn ?? '/') as Href);
    if (savedReturn !== null) setSavedReturn(null);
  }

  if (!deviceReady)
    return <LoadingScreen error={resetError} onRetry={retryReset} retryLabel={retryLabel} />;
  if (status === 'signedIn')
    return <Redirect href={redirectHref ?? ((savedReturn ?? '/') as Href)} />;
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}
    />
  );
}
