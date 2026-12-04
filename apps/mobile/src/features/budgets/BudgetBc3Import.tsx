import { Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { getAuth } from '@react-native-firebase/auth';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import { UserFacingError } from '@bg/domain/lib/errors';
import { useBudgetStore } from '../../state/stores';
import { Bc3Import, type Bc3ImportDestination } from '../bc3-import/Bc3Import';
import { DRAFT_ID, useBudgetFocus } from './editing';

function confirmReplacement() {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      '¿Reemplazar el borrador anterior?',
      'El presupuesto sin guardar de este dispositivo se sustituirá por el del archivo BC3.',
      [
        { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Reemplazar borrador', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export function BudgetBc3Import({ uid }: { uid: string }) {
  const router = useRouter();
  const captureFocus = useBudgetFocus('budget-bc3');

  const captureDestination = (account: string): Bc3ImportDestination => {
    const revision = sessionRevision();
    const focused = captureFocus();
    const target = useBudgetStore.getState().inspectBc3Draft();
    const isCurrent = () =>
      focused() &&
      isSessionCurrent(account, revision) &&
      getAuth().currentUser?.uid === account &&
      target.isCurrent();
    return {
      isCurrent,
      async confirm({ document }) {
        if (!document || !isCurrent())
          throw new UserFacingError('El borrador ha cambiado. Revisa el archivo de nuevo.');
        const replace = target.needsReplacement && (await confirmReplacement());
        if (!isCurrent())
          throw new UserFacingError('El borrador ha cambiado. Revisa el archivo de nuevo.');
        if (target.needsReplacement && !replace)
          throw new UserFacingError('Se mantuvo el borrador anterior.');
        target.start(document, replace);
        router.push({ pathname: '/budgets/[budgetId]', params: { budgetId: DRAFT_ID } });
        return 'Se preparó el borrador. Todavía no se ha guardado como presupuesto.';
      },
    };
  };

  return (
    <Bc3Import
      uid={uid}
      target="budget"
      confirmLabel="Abrir como borrador"
      captureDestination={(account) => {
        // The shared picker has no preflight error channel: capture the error and surface it on confirmation.
        try {
          return captureDestination(account);
        } catch (error) {
          return {
            isCurrent: () => true,
            confirm: async () => {
              throw error;
            },
          };
        }
      }}
    />
  );
}
