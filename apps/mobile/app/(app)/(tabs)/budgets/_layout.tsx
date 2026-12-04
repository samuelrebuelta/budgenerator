import { useState } from 'react';
import { Stack } from 'expo-router';
import {
  createProtectedSheetScope,
  ProtectedSheetScope,
} from '../../../../src/features/budgets/protectedSheetScope';
import { detailOptions, sheetOptions, tabRootOptions } from '../../../../src/navigation/options';

// Keep the list below a detail when opening this stack from another tab with `withAnchor`.
export const unstable_settings = { anchor: 'index' };

/**
 * Budgets stack: list → detail/editor (`new` is the unsaved draft, as `/budget/new` on the web) and
 * the editor's sheets (item, chapter, guided structure) as native sheets over the editor.
 */
export default function PresupuestosLayout() {
  const [protectedSheets] = useState(createProtectedSheetScope);
  return (
    <ProtectedSheetScope.Provider value={protectedSheets}>
      <Stack>
        <Stack.Screen name="index" options={tabRootOptions('Presupuestos')} />
        <Stack.Screen name="bc3-draft" options={detailOptions('Borrador protegido BC3')} />
        <Stack.Screen name="[budgetId]/index" options={detailOptions('Presupuesto')} />
        <Stack.Screen name="[budgetId]/item" options={sheetOptions('Partida', [0.75, 1])} />
        <Stack.Screen name="[budgetId]/chapter" options={sheetOptions('Capítulo', [0.6, 1])} />
        <Stack.Screen
          name="[budgetId]/structure"
          options={sheetOptions('Crear paso a paso', [1])}
        />
        <Stack.Screen name="bc3-draft/item" options={sheetOptions('Partida', [0.75, 1])} />
        <Stack.Screen name="bc3-draft/chapter" options={sheetOptions('Capítulo', [0.6, 1])} />
        <Stack.Screen name="bc3-draft/structure" options={sheetOptions('Crear paso a paso', [1])} />
      </Stack>
    </ProtectedSheetScope.Provider>
  );
}
