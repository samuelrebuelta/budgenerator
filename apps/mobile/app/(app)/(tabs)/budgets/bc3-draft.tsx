import { useLocalSearchParams } from 'expo-router';
import { sessionRevision } from '@bg/app-core/session';
import { ProtectedBudgetScreen } from '../../../../src/features/budgets/ProtectedBudgetScreen';
import { useProtectedBudgetBinding } from '../../../../src/platform/protectedBudgetBinding';
import { useSession } from '../../../../src/session';
import { Notice, Screen } from '../../../../src/ui';

/** Explicit standalone destination; a deep link cannot select an ordinary draft or a lead. */
export default function Bc3DraftRoute() {
  const params = useLocalSearchParams();
  const { uid, deviceReady } = useSession();
  const binding = useProtectedBudgetBinding();
  if (!binding || !uid || !deviceReady || Object.keys(params).length > 0) {
    return (
      <Screen edges={[]}>
        <Notice tone="warning">El borrador protegido BC3 no está disponible.</Notice>
      </Screen>
    );
  }
  return <ProtectedBudgetScreen key={`${uid}:${sessionRevision()}`} binding={binding} uid={uid} />;
}
