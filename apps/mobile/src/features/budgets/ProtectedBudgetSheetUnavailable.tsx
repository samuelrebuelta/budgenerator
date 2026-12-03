import { Stack } from 'expo-router';
import { Notice, Screen } from '../../ui';

/** Static destinations cannot edit until the base screen can grant a live sheet scope. */
export function ProtectedBudgetSheetUnavailable() {
  return (
    <>
      <Stack.Screen options={{ title: 'Borrador protegido BC3' }} />
      <Screen edges={[]}>
        <Notice tone="warning">Esta hoja del borrador protegido BC3 no está disponible.</Notice>
      </Screen>
    </>
  );
}
