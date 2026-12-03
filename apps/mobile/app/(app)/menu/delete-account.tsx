import { useState } from 'react';
import { allowMenuMutation } from '../../../src/features/account/menuMutations';
import { passwordError } from '../../../src/features/account/passwordError';
import { menuOnGlass } from '../../../src/navigation/options';
import { SessionResetError } from '../../../src/platform/sessionReset';
import { deleteAccountAndWipe, useSession } from '../../../src/session';
import { Button, Notice, Screen, TextField } from '../../../src/ui';

export default function DeleteAccountScreen() {
  const { admitted } = useSession();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const valid = password.length > 0 && confirmation === 'BORRAR';

  const erase = async () => {
    if (busy || !valid || !allowMenuMutation()) return;
    setError('');
    setBusy(true);
    try {
      await deleteAccountAndWipe(admitted, password);
    } catch (reason) {
      // SessionProvider owns any retry after Auth has signed out and this screen unmounts.
      if (reason instanceof SessionResetError) return;
      const code = (reason as { code?: string } | null)?.code;
      setError(
        code === 'auth/requires-recent-login' ||
          code === 'functions/unauthenticated' ||
          code === 'unauthenticated'
          ? 'Por seguridad, vuelve a introducir tu contraseña. Si el problema continúa, inicia sesión de nuevo.'
          : passwordError(reason, 'No se ha podido borrar la cuenta. Inténtalo de nuevo.'),
      );
      setBusy(false);
    }
  };

  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      <Notice tone="danger" title="Esta acción es irreversible">
        Se borrarán tu cuenta y sus datos, incluidos presupuestos, proyectos, plantillas y
        solicitudes. No podrás recuperarlos.
      </Notice>
      <TextField
        label="Contraseña actual"
        password
        autoComplete="current-password"
        value={password}
        onChangeText={setPassword}
        editable={!busy}
      />
      <TextField
        label="Escribe BORRAR"
        hint="Escríbelo exactamente así para confirmar."
        value={confirmation}
        onChangeText={setConfirmation}
        editable={!busy}
      />
      {error ? (
        <Notice tone="danger" plain>
          {error}
        </Notice>
      ) : null}
      <Button
        label="Borrar cuenta definitivamente"
        variant="danger"
        icon="trash-2"
        disabled={!valid}
        loading={busy}
        onPress={() => void erase()}
      />
    </Screen>
  );
}
