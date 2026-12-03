import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { t } from '@bg/domain/i18n';
import { toUserMessage } from '@bg/domain/lib/errors';
import { spacing } from '@bg/ui-tokens';
import { EmailVerificationNotice } from '../../../src/features/account/EmailVerificationNotice';
import { NotificationSettingsSection } from '../../../src/features/account/NotificationSettingsSection';
import { LegalLinks } from '../../../src/features/legal/LegalLinks';
import { signOutAndWipe, useSession } from '../../../src/session';
import { useAuthStore, useUserStore } from '../../../src/state/stores';
import { menuOnGlass } from '../../../src/navigation/options';
import { Button, ListGroup, ListRow, Notice, Screen, Text } from '../../../src/ui';

function formatPlanDate(value: string) {
  return new Date(value).toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Account settings, with an informational plan (D7) and device data wipe on sign-out (D3).
 */
export default function AccountScreen() {
  const router = useRouter();
  const { admitted } = useSession();
  const email = useAuthStore((state) => state.user?.email ?? '');
  const userData = useUserStore((state) => state.userData);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plan = userData?.accountData.plan ?? 'free';
  const premiumExpiresAt = userData?.accountData.premiumExpiresAt;
  const isExpired =
    plan === 'premium' && !!premiumExpiresAt && new Date(premiumExpiresAt) < new Date();

  const signOut = async () => {
    setSigningOut(true);
    setError(null);
    try {
      await signOutAndWipe(
        admitted,
        (pending) =>
          new Promise<boolean>((resolve) => {
            Alert.alert(
              'Cerrar sesión',
              pending
                ? 'Hay partidas pendientes de sincronizar. Si cierras sesión, se perderán los cambios que aún no se hayan enviado.'
                : 'Se borrarán de este dispositivo los datos guardados para usar sin conexión.',
              [
                { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
                {
                  text: pending ? 'Descartar y cerrar sesión' : 'Cerrar sesión',
                  style: 'destructive',
                  onPress: () => resolve(true),
                },
              ],
              { cancelable: true, onDismiss: () => resolve(false) },
            );
          }),
      );
    } catch (e) {
      setError(toUserMessage(e, 'No se ha podido cerrar la sesión. Inténtalo de nuevo.'));
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      <Text variant="label" tone="muted" weight="regular" testID="account-email">
        {email}
      </Text>
      <EmailVerificationNotice />
      {plan === 'premium' ? (
        <Notice
          tone={isExpired ? 'danger' : 'warning'}
          title={t('account.planPremium')}
          icon="award"
        >
          {!premiumExpiresAt
            ? t('account.premiumNoExpiry')
            : isExpired
              ? t('account.premiumExpiredOn', { date: formatPlanDate(premiumExpiresAt) })
              : t('account.premiumValidUntil', { date: formatPlanDate(premiumExpiresAt) })}
        </Notice>
      ) : (
        <Notice tone="info" title={t('account.planFree')} icon="star" />
      )}
      <ListGroup>
        <ListRow
          title="Cambiar contraseña"
          icon="lock"
          onPress={() => router.push('/menu/change-password')}
        />
      </ListGroup>
      <NotificationSettingsSection />
      {error ? (
        <Notice tone="danger" plain>
          {error}
        </Notice>
      ) : null}
      <View style={styles.actions}>
        <Button
          label="Cerrar sesión"
          icon="log-out"
          variant="secondary"
          fullWidth
          loading={signingOut}
          onPress={() => void signOut()}
        />
        <Button
          label="Borrar cuenta"
          icon="trash-2"
          variant="danger"
          fullWidth
          disabled={signingOut}
          onPress={() => router.push('/menu/delete-account')}
        />
      </View>
      <LegalLinks />
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing[2] },
});
