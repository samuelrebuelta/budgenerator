import { Stack } from 'expo-router';
import { detailOptions, sheetOptions, tabRootOptions } from '../../../../src/navigation/options';

/**
 * Team stack (BG-014 phase 2): weekly schedule → manage team / new job, with daily project
 * override, member editor and crew editor as native sheets (formSheet on iOS, modal on Android).
 */
export default function EquipoLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={tabRootOptions('Equipo')} />
      <Stack.Screen name="manage" options={detailOptions('Gestionar equipo')} />
      <Stack.Screen name="daily" options={sheetOptions('Equipo del día', [0.85, 1])} />
      <Stack.Screen name="jobs/new" options={detailOptions('Nuevo trabajo')} />
      <Stack.Screen name="member" options={sheetOptions('Persona', [0.55, 1])} />
      <Stack.Screen name="crew" options={sheetOptions('Cuadrilla', [0.85, 1])} />
    </Stack>
  );
}
