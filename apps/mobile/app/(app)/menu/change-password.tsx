import { useState } from 'react';
import { useRouter } from 'expo-router';
import { t } from '@bg/domain/i18n';
import { allowMenuMutation } from '../../../src/features/account/menuMutations';
import { passwordError } from '../../../src/features/account/passwordError';
import { PasswordChecks } from '../../../src/features/auth/PasswordChecks';
import { usePasswordStrength } from '../../../src/features/auth/passwordStrength';
import { menuOnGlass } from '../../../src/navigation/options';
import { repositories } from '../../../src/state/stores';
import { Button, Notice, Screen, Text, TextField } from '../../../src/ui';

export default function ChangePasswordScreen() {
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const strength = usePasswordStrength(next);
  const matches = confirmation === next && confirmation.length > 0;
  const valid = current.length > 0 && strength.allMet && matches;

  const save = async () => {
    if (!valid || saving || !allowMenuMutation()) return;
    setSaving(true);
    setError('');
    try {
      await repositories.auth.changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirmation('');
      setSuccess(true);
    } catch (reason) {
      setError(passwordError(reason, t('settings.changePasswordError')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      {success ? (
        <>
          <Notice tone="success" title={t('settings.passwordChanged')}>
            {t('settings.passwordChangedHint')}
          </Notice>
          <Button label="Volver a mi cuenta" onPress={() => router.dismissTo('/menu/account')} />
        </>
      ) : (
        <>
          <Text tone="muted">Confirma tu contraseña actual para establecer una nueva.</Text>
          <TextField
            label={t('settings.currentPassword')}
            password
            autoComplete="current-password"
            value={current}
            onChangeText={setCurrent}
            editable={!saving}
          />
          <TextField
            label={t('settings.newPassword')}
            password
            autoComplete="new-password"
            value={next}
            onChangeText={setNext}
            editable={!saving}
          />
          {next ? <PasswordChecks {...strength} /> : null}
          <TextField
            label={t('settings.confirmPassword')}
            password
            autoComplete="new-password"
            value={confirmation}
            onChangeText={setConfirmation}
            editable={!saving}
            onSubmitEditing={() => void save()}
          />
          {confirmation && !matches ? (
            <Notice plain tone="danger">
              {t('settings.passwordsDoNotMatch')}
            </Notice>
          ) : null}
          {error ? (
            <Notice plain tone="danger">
              {error}
            </Notice>
          ) : null}
          <Button
            label={t('settings.changePasswordButton')}
            disabled={!valid}
            loading={saving}
            onPress={() => void save()}
          />
        </>
      )}
    </Screen>
  );
}
