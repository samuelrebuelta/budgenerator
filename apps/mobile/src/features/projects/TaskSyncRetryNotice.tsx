import { View } from 'react-native';
import { offlineTasks, useOfflineTasks } from '../../state/stores';
import { Button, Notice, Text } from '../../ui';

export function TaskSyncRetryNotice() {
  const failed = useOfflineTasks((state) => state.syncFailed);
  if (!failed) return null;
  return (
    <View>
      <Notice tone="danger">
        <Text
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          tone="danger"
        >
          No se ha podido sincronizar. Los cambios siguen guardados en este dispositivo.
        </Text>
      </Notice>
      <Button
        label="Reintentar"
        accessibilityLabel="Reintentar sincronización"
        variant="secondary"
        onPress={() => void offlineTasks.kick()}
      />
    </View>
  );
}
