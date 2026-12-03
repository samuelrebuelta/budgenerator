import { Stack, useNavigation } from 'expo-router';
import { StackActions } from 'expo-router/react-navigation';
import { HeaderIconButton } from '../../../src/navigation/HeaderIconButton';
import { menuScreenOptions, sheetOptions } from '../../../src/navigation/options';

function CloseMenuButton() {
  const navigation = useNavigation('/(app)');

  function closeMenu() {
    const state = navigation.getState();
    if (!state || state.index === 0) return;
    const route = state.routes[state.index];
    if (route?.name !== 'menu') return;

    // Close the sheet itself, not a screen inside it or the tabs behind it.
    navigation.dispatch({ ...StackActions.pop(1), source: route.key, target: state.key });
  }

  return <HeaderIconButton icon="x" label="Cerrar" onPress={closeMenu} />;
}

/** Account menu (§4.2): a native sheet with a list, not a drawer. */
export default function MenuLayout() {
  return (
    <Stack screenOptions={{ ...menuScreenOptions, headerRight: () => <CloseMenuButton /> }}>
      <Stack.Screen name="index" options={{ title: 'Menú' }} />
      <Stack.Screen name="account" options={{ title: 'Mi cuenta' }} />
      <Stack.Screen name="change-password" options={{ title: 'Cambiar contraseña' }} />
      <Stack.Screen name="delete-account" options={{ title: 'Borrar cuenta' }} />
      <Stack.Screen name="profile" options={{ title: 'Mi empresa' }} />
      <Stack.Screen name="catalog" options={{ title: 'Catálogo' }} />
      <Stack.Screen name="catalog-import" options={{ title: 'Importar por categoría' }} />
      <Stack.Screen name="catalog/chapter" options={sheetOptions('Capítulo')} />
      <Stack.Screen name="catalog/item" options={sheetOptions('Partida')} />
      <Stack.Screen name="templates" options={{ title: 'Plantillas de presupuestos' }} />
      <Stack.Screen name="template/[templateId]" options={{ title: 'Plantilla' }} />
      <Stack.Screen name="estimator" options={{ title: 'Estimador público' }} />
      <Stack.Screen name="help" options={{ title: 'Ayuda' }} />
    </Stack>
  );
}
