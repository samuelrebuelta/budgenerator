import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Switch, View } from 'react-native';
import { colors, spacing } from '@bg/ui-tokens';
import type { NotificationSettingsResponse } from '@bg/domain/types';
import { repositories, useNetworkStore } from '../../state/stores';
import { Button, Card, Notice, Text } from '../../ui';
import { allowMenuMutation } from './menuMutations';

export function NotificationSettingsSection() {
  const online = useNetworkStore((state) => state.online);
  const [settings, setSettings] = useState<NotificationSettingsResponse | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!online) return;
    let active = true;
    void repositories.notifications.getNotificationSettings().then(
      (data) => {
        if (active) setSettings(data);
      },
      () => {
        if (active) setLoadError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [online, attempt]);

  const update = async (id: string, operation: () => Promise<void>, fallback: string) => {
    if (busy || !allowMenuMutation()) return;
    setBusy(id);
    setError('');
    try {
      await operation();
    } catch {
      setError(fallback);
    } finally {
      setBusy(null);
    }
  };

  const toggle = (pushEnabled: boolean) =>
    update(
      'switch',
      async () => {
        const { preferences } = await repositories.notifications.setNotificationPreferences({
          pushEnabled,
        });
        setSettings((current) => current && { ...current, preferences });
      },
      'No se han podido cambiar los avisos. Inténtalo de nuevo.',
    );

  const revoke = (id: string) =>
    update(
      id,
      async () => {
        await repositories.notifications.revokePushDevice(id);
        setSettings(
          (current) =>
            current && {
              ...current,
              devices: current.devices.filter((device) => device.installationId !== id),
            },
        );
      },
      'No se ha podido revocar el dispositivo. Inténtalo de nuevo.',
    );

  return (
    <Card style={styles.section}>
      <Text variant="title" accessibilityRole="header">
        Avisos
      </Text>
      <Text variant="label" weight="regular" tone="muted">
        El registro de avisos nativos en este dispositivo se activará cuando la app esté firmada con
        soporte para push.
      </Text>
      {settings ? (
        <>
          <View style={styles.row}>
            <Text weight="semibold" style={styles.grow}>
              Avisos push
            </Text>
            <Switch
              accessibilityLabel="Avisos push"
              accessibilityRole="switch"
              value={settings.preferences.pushEnabled}
              disabled={busy !== null}
              onValueChange={(value) => void toggle(value)}
              trackColor={{ true: colors.primary }}
            />
          </View>
          <Text variant="label" accessibilityRole="header">
            Dispositivos vinculados
          </Text>
          {settings.devices.length === 0 ? (
            <Text variant="label" tone="muted" weight="regular">
              No hay dispositivos vinculados.
            </Text>
          ) : null}
          {settings.devices.map((device, index) => (
            <View key={device.installationId} style={styles.device}>
              <View style={styles.grow}>
                <Text variant="label">Dispositivo {index + 1}</Text>
                <Text variant="caption" tone="muted">
                  {device.recoveryRequired
                    ? 'Requiere volver a vincularse'
                    : device.enabled
                      ? 'Vinculado'
                      : 'Desactivado'}
                  {device.lastSeenAt
                    ? ` · ${new Date(device.lastSeenAt).toLocaleDateString('es-ES')}`
                    : ''}
                </Text>
              </View>
              <Button
                label="Revocar"
                variant="secondary"
                accessibilityHint={`Dispositivo ${index + 1}`}
                loading={busy === device.installationId}
                disabled={busy !== null}
                onPress={() => void revoke(device.installationId)}
              />
            </View>
          ))}
        </>
      ) : !online ? (
        <Notice tone="warning" plain>
          Conéctate para consultar los avisos y dispositivos vinculados.
        </Notice>
      ) : loadError ? (
        <>
          <Notice tone="danger" plain>
            No se han podido cargar los avisos.
          </Notice>
          <Button
            label="Reintentar avisos"
            variant="secondary"
            onPress={() => {
              setLoadError(false);
              setAttempt((value) => value + 1);
            }}
          />
        </>
      ) : (
        <ActivityIndicator accessibilityLabel="Cargando avisos" color={colors.primary} />
      )}
      {error ? (
        <Notice plain tone="danger">
          {error}
        </Notice>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 48 },
  grow: { flex: 1, gap: spacing[1] },
  device: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing[2],
  },
});
