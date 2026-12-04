import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Platform, Share, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { isValidPrivacyPolicyUrl } from '@bg/domain/quote-estimator/leads';
import type { EstimatorLinkStatus } from '@bg/domain/quote-estimator/types';
import { colors, spacing } from '@bg/ui-tokens';
import { menuOnGlass } from '../../navigation/options';
import { PUBLIC_WEB_ORIGIN } from '../../platform/webLinks';
import { repositories, useAuthStore, useNetworkStore, useProfileStore } from '../../state/stores';
import { Button, Card, Notice, Screen, Text } from '../../ui';
import { EmailVerificationNotice } from '../account/EmailVerificationNotice';
import { allowMenuMutation } from '../account/menuMutations';

export function EstimatorScreen() {
  const router = useRouter();
  const online = useNetworkStore((state) => state.online);
  const verified = useAuthStore((state) => state.emailVerified);
  const profile = useProfileStore((state) => state.profile);
  const [status, setStatus] = useState<EstimatorLinkStatus>();
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const mutation = useRef(0);

  // The form can change in the browser while this screen is still mounted underneath it.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setAttempt((value) => value + 1);
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!online) return;
    let active = true;
    const revision = mutation.current;
    void repositories.quoteEstimator.fetchEstimatorLinkStatus().then(
      (data) => {
        if (active && mutation.current === revision) {
          setStatus(data);
          setLoadError(false);
        }
      },
      () => {
        if (active) setLoadError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [online, attempt]);

  const url =
    status?.published &&
    (status.slug
      ? `${PUBLIC_WEB_ORIGIN}/p/${encodeURIComponent(status.slug)}`
      : status.token
        ? `${PUBLIC_WEB_ORIGIN}/solicitar-presupuesto/${encodeURIComponent(status.token)}`
        : '');
  const missingName = !profile.name.trim();
  const missingPrivacy = !isValidPrivacyPolicyUrl(profile.privacyPolicyUrl?.trim());

  const toggle = async () => {
    if (saving || !status?.published || !allowMenuMutation()) return;
    mutation.current++;
    setSaving(true);
    setError('');
    try {
      const { paused } = await repositories.quoteEstimator.setEstimatorPaused(!status.paused);
      mutation.current++;
      setStatus((current) => current && { ...current, paused });
    } catch {
      setError('No se ha podido cambiar el estado del formulario. Inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const open = async (target: string, message: string) => {
    setError('');
    try {
      await Linking.openURL(target);
    } catch {
      setError(message);
    }
  };

  const share = async () => {
    if (!url) return;
    const title = 'Formulario de solicitudes';
    setError('');
    try {
      await Share.share(Platform.OS === 'ios' ? { title, url } : { title, message: url }, {
        dialogTitle: 'Compartir enlace del estimador',
        subject: title,
      });
    } catch {
      setError('No se ha podido compartir el enlace. Puedes copiarlo desde aquí.');
    }
  };

  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      <Text tone="muted">Comparte tu formulario para recibir solicitudes de presupuesto.</Text>
      {status ? (
        <Notice
          title={status.published ? (status.paused ? 'Pausado' : 'Activo') : 'Sin configurar'}
          tone={status.published ? (status.paused ? 'warning' : 'success') : 'info'}
        >
          {status.published
            ? status.paused
              ? 'El formulario no acepta solicitudes. Puedes reanudarlo sin cambiar el enlace.'
              : 'El formulario está disponible para quien tenga el enlace.'
            : 'Configura y publica tu formulario desde la web para obtener un enlace.'}
        </Notice>
      ) : !online ? (
        <Notice title="Sin conexión" tone="warning">
          Conéctate para consultar el estado del formulario.
        </Notice>
      ) : loadError ? (
        <>
          <Notice tone="danger" plain>
            No se ha podido consultar el formulario.
          </Notice>
          <Button
            label="Reintentar"
            variant="secondary"
            onPress={() => {
              setLoadError(false);
              setAttempt((value) => value + 1);
            }}
          />
        </>
      ) : (
        <ActivityIndicator accessibilityLabel="Consultando el estimador" color={colors.primary} />
      )}
      {url ? (
        <Card style={styles.link}>
          <Text variant="label" accessibilityRole="header">
            Enlace público
          </Text>
          <Text tone="strong" selectable>
            {url}
          </Text>
          <Button
            label="Compartir enlace"
            variant="secondary"
            icon="share"
            onPress={() => void share()}
          />
          <Button
            label="Compartir por WhatsApp"
            variant="ghost"
            onPress={() =>
              void open(
                `https://wa.me/?text=${encodeURIComponent(url)}`,
                'No se ha podido abrir WhatsApp.',
              )
            }
          />
        </Card>
      ) : null}
      {status?.published ? (
        <Button
          label={status.paused ? 'Reanudar formulario' : 'Pausar formulario'}
          icon={status.paused ? 'play-circle' : 'pause-circle'}
          variant="secondary"
          loading={saving}
          onPress={() => void toggle()}
        />
      ) : null}
      {!verified ? (
        <EmailVerificationNotice reason="Verifica el email antes de publicar el formulario." />
      ) : null}
      {missingName || missingPrivacy ? (
        <Card style={styles.link}>
          <Text variant="label" accessibilityRole="header">
            Datos para publicar
          </Text>
          {missingName ? <Text tone="muted">Añade el nombre de tu empresa.</Text> : null}
          {missingPrivacy ? (
            <Text tone="muted">
              Añade un enlace HTTPS al aviso de privacidad o crea un aviso desde la web.
            </Text>
          ) : null}
          <Button
            label="Ir a Mi empresa"
            variant="link"
            onPress={() => router.push('/menu/profile')}
          />
        </Card>
      ) : null}
      {error ? (
        <Notice plain tone="danger">
          {error}
        </Notice>
      ) : null}
      <Button
        label="Configurar en la web"
        icon="external-link"
        onPress={() =>
          void open(
            `${PUBLIC_WEB_ORIGIN}/estimator`,
            'No se ha podido abrir la configuración en el navegador.',
          )
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ link: { gap: spacing[2] } });
