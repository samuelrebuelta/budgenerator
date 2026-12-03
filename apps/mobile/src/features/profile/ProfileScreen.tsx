import { useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { isValidPrivacyPolicyUrl } from '@bg/domain/quote-estimator/leads';
import { isSessionCurrent, sessionRevision, sessionUid } from '@bg/app-core/session';
import { hasLegacyProfileDraft } from '@bg/app-core/stores/profile';
import { colors, spacing } from '@bg/ui-tokens';
import type { CompanyProfile } from '@bg/domain/types';
import { PUBLIC_WEB_ORIGIN } from '../../platform/webLinks';
import { repositories, useNetworkStore, useProfileStore } from '../../state/stores';
import { menuOnGlass } from '../../navigation/options';
import { Button, Card, Notice, Screen, Text, TextField, shapes } from '../../ui';
import { allowMenuMutation } from '../account/menuMutations';

const pickerOptions = {
  mediaTypes: ['images'],
  quality: 1,
} satisfies ImagePicker.ImagePickerOptions;
const isPermissionError = (reason: unknown) =>
  /permission/i.test((reason as { code?: string } | null)?.code ?? '');

// The system photo picker does not need broad library access on modern iOS and Android.
async function pickLogo() {
  try {
    return await ImagePicker.launchImageLibraryAsync(pickerOptions);
  } catch (reason) {
    if (!isPermissionError(reason)) throw reason;
    const { granted } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    return granted ? ImagePicker.launchImageLibraryAsync(pickerOptions) : null;
  }
}

type ProfileFields = Pick<
  CompanyProfile,
  'name' | 'cif' | 'address' | 'phone' | 'email' | 'privacyPolicyUrl'
>;

export function ProfileScreen() {
  const profile = useProfileStore((s) => s.profile);
  const loaded = useProfileStore((s) => s.loaded);
  const legacyDraft = useProfileStore(hasLegacyProfileDraft);
  const online = useNetworkStore((s) => s.online);
  // Keep the form separate: uploading a logo saves the store's current profile immediately.
  const [fields, setFields] = useState<Partial<ProfileFields>>({});
  const [busy, setBusy] = useState<'save' | 'upload' | 'remove' | 'discard' | null>(null);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const [brokenLogo, setBrokenLogo] = useState<string>();
  const current = { ...profile, ...fields };

  const change = (key: keyof ProfileFields, value: string) => {
    setSuccess('');
    setError('');
    setFields((previous) => ({ ...previous, [key]: value }));
  };

  const run = async (
    action: NonNullable<typeof busy>,
    operation: () => Promise<void>,
    fallback: string,
  ) => {
    if (busy || !allowMenuMutation()) return;
    setBusy(action);
    setError('');
    setSuccess('');
    try {
      await operation();
    } catch {
      setError(fallback);
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run(
      'save',
      async () => {
        const privacyPolicyUrl = current.privacyPolicyUrl?.trim() ?? '';
        if (privacyPolicyUrl && !isValidPrivacyPolicyUrl(privacyPolicyUrl)) {
          setError('El aviso de privacidad debe tener una URL HTTPS válida.');
          return;
        }
        const store = useProfileStore.getState();
        const patch = { ...fields };
        if (fields.privacyPolicyUrl !== undefined) patch.privacyPolicyUrl = privacyPolicyUrl;
        store.updateProfile(patch);
        await store.saveProfile();
        setFields({});
        setSuccess('Datos guardados');
        const storedUrl = privacyPolicyUrl ? new URL(privacyPolicyUrl) : null;
        if (
          storedUrl?.origin === PUBLIC_WEB_ORIGIN &&
          /^\/aviso-privacidad\/[A-Za-z0-9_-]{22}$/.test(storedUrl.pathname)
        ) {
          if (!allowMenuMutation()) return;
          try {
            await repositories.quoteEstimator.publishHostedPrivacyNotice();
          } catch {
            setSuccess('');
            setError(
              'Los datos se han guardado, pero no se ha podido actualizar el aviso alojado. Pulsa Guardar para reintentar.',
            );
          }
        }
      },
      'No se han podido guardar los datos de empresa. Inténtalo de nuevo.',
    );

  const discard = () => {
    const uid = sessionUid();
    const revision = sessionRevision();
    const draft = useProfileStore.getState().profile;
    if (!uid || busy || !legacyDraft || !allowMenuMutation()) return;
    Alert.alert(
      '¿Descartar el borrador anterior?',
      'Se perderán solo los cambios locales de este borrador y se volverá a cargar el perfil guardado.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Descartar borrador',
          style: 'destructive',
          onPress: () => {
            const store = useProfileStore.getState();
            if (
              !isSessionCurrent(uid, revision) ||
              store.profile !== draft ||
              !hasLegacyProfileDraft(store)
            )
              return;
            void run(
              'discard',
              async () => {
                if (
                  !(await store.discardLegacyDraftAndReload()) ||
                  !isSessionCurrent(uid, revision)
                )
                  return;
                setFields({});
                setSuccess('Perfil guardado recuperado');
              },
              'No se ha podido cargar el perfil guardado. Conservamos tu borrador.',
            );
          },
        },
      ],
    );
  };

  const upload = () =>
    run(
      'upload',
      async () => {
        const result = await pickLogo();
        if (!result) {
          setError(
            'No se ha concedido acceso a las fotos. Puedes permitirlo desde los ajustes del dispositivo.',
          );
          return;
        }
        if (result.canceled) return;
        const image = result.assets[0];
        if (!image || !allowMenuMutation()) return;
        const { uri, width, height } = image;
        await useProfileStore.getState().uploadLogo({ uri, width, height });
        setBrokenLogo(undefined);
        setSuccess('Logo guardado');
      },
      'No se ha podido guardar el logo. Prueba con otra imagen.',
    );

  const remove = () => {
    if (!allowMenuMutation()) return;
    Alert.alert(
      '¿Eliminar el logo?',
      'Tus próximos documentos mostrarán la inicial de la empresa.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar logo',
          style: 'destructive',
          onPress: () =>
            void run(
              'remove',
              async () => {
                await useProfileStore.getState().removeLogo();
                setSuccess('Logo eliminado');
              },
              'No se ha podido eliminar el logo. Inténtalo de nuevo.',
            ),
        },
      ],
    );
  };

  return (
    <Screen edges={['bottom']} transparent={menuOnGlass}>
      {!loaded ? (
        online ? (
          <ActivityIndicator accessibilityLabel="Cargando empresa" color={colors.primary} />
        ) : (
          <Notice tone="warning" title="Sin conexión">
            Conéctate para cargar los datos de tu empresa.
          </Notice>
        )
      ) : (
        <>
          <Text tone="muted">Estos datos aparecen en tus presupuestos y documentos.</Text>
          {legacyDraft ? (
            <>
              <Notice tone="warning" title="Borrador de una versión anterior">
                {online
                  ? 'Los cambios de este borrador solo están en este dispositivo y no se pueden guardar.'
                  : 'El borrador sigue en este dispositivo. Conéctate para cargar el perfil guardado.'}
              </Notice>
              <Button
                label="Descartar borrador y cargar el perfil guardado"
                variant="secondary"
                disabled={busy !== null || !online}
                loading={busy === 'discard'}
                onPress={discard}
              />
            </>
          ) : null}
          <Card style={styles.logoCard}>
            <View style={styles.avatar}>
              {profile.logo && brokenLogo !== profile.logo ? (
                <Image
                  accessibilityLabel="Logo de empresa"
                  source={{ uri: profile.logo }}
                  style={styles.image}
                  resizeMode="contain"
                  onError={() => setBrokenLogo(profile.logo)}
                />
              ) : (
                <Text variant="display" tone="strong">
                  {[...(current.name.trim() || 'E')][0]?.toLocaleUpperCase('es-ES')}
                </Text>
              )}
            </View>
            <View style={styles.logoActions}>
              <Text variant="label" accessibilityRole="header">
                Logo de empresa
              </Text>
              <Button
                label={profile.logo ? 'Cambiar logo' : 'Subir logo'}
                variant="secondary"
                icon="image"
                disabled={busy !== null || legacyDraft}
                loading={busy === 'upload'}
                onPress={() => void upload()}
              />
              {profile.logo ? (
                <Button
                  label="Eliminar logo"
                  variant="link"
                  disabled={busy !== null || legacyDraft}
                  loading={busy === 'remove'}
                  onPress={remove}
                />
              ) : null}
            </View>
          </Card>
          <TextField
            label="Nombre de empresa"
            value={current.name}
            onChangeText={(value) => change('name', value)}
            autoCapitalize="words"
            editable={!busy && !legacyDraft}
          />
          <TextField
            label="CIF"
            value={current.cif}
            onChangeText={(value) => change('cif', value)}
            autoCapitalize="characters"
            editable={!busy && !legacyDraft}
          />
          <TextField
            label="Dirección"
            value={current.address}
            onChangeText={(value) => change('address', value)}
            autoCapitalize="sentences"
            editable={!busy && !legacyDraft}
          />
          <TextField
            label="Teléfono"
            value={current.phone}
            onChangeText={(value) => change('phone', value)}
            keyboardType="phone-pad"
            autoComplete="tel"
            editable={!busy && !legacyDraft}
          />
          <TextField
            label="Email"
            value={current.email}
            onChangeText={(value) => change('email', value)}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
            editable={!busy && !legacyDraft}
            hint="Correo de contacto de tu empresa. No cambia tu acceso a la cuenta."
          />
          <TextField
            label="URL del aviso de privacidad"
            value={current.privacyPolicyUrl ?? ''}
            onChangeText={(value) => change('privacyPolicyUrl', value)}
            keyboardType="url"
            placeholder="https://tuempresa.es/privacidad"
            hint="Necesario para recibir solicitudes. Usa un enlace HTTPS o crea tu aviso desde el estimador en la web."
            editable={!busy && !legacyDraft}
          />
          {success ? <Notice tone="success" title={success} /> : null}
          {error ? (
            <Notice plain tone="danger">
              {error}
            </Notice>
          ) : null}
          <Button
            label="Guardar"
            disabled={busy !== null || legacyDraft}
            loading={busy === 'save'}
            onPress={() => void save()}
          />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  logoCard: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[4] },
  avatar: {
    width: 88,
    height: 88,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors['surface-muted'],
    borderRadius: shapes.field,
    overflow: 'hidden',
  },
  image: { width: '100%', height: '100%' },
  logoActions: { flex: 1, minWidth: 140, gap: spacing[1], alignItems: 'flex-start' },
});
