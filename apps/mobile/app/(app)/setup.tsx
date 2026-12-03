import { Redirect, useRouter } from 'expo-router';
import { getSetupBinding } from '@mobile/setup-binding';
import { useSession } from '../../src/session';

/** Explicit re-entry only; the automatic decision is never taken from URL parameters. */
export default function ManualSetup() {
  const router = useRouter();
  const { uid, deviceReady, status } = useSession();
  const Wizard = getSetupBinding()?.Wizard;
  if (!Wizard || !uid || !deviceReady || status !== 'signedIn') return <Redirect href="/" />;
  return (
    <Wizard
      uid={uid}
      mode="manual"
      onExit={(destination) => {
        if (destination) router.replace(destination);
        else if (router.canGoBack()) router.back();
        else router.replace('/menu/catalog');
      }}
    />
  );
}
