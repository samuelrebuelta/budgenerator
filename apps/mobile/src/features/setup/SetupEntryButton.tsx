import { useRouter } from 'expo-router';
import { getSetupBinding } from '@mobile/setup-binding';
import { Button } from '../../ui';

export function SetupEntryButton() {
  const router = useRouter();
  if (!getSetupBinding()) return null;
  return (
    <Button
      label="Catálogo base por oficio"
      variant="secondary"
      onPress={() => router.push('/setup')}
    />
  );
}
