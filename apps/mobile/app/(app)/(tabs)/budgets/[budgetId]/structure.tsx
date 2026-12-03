import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { sessionRevision } from '@bg/app-core/session';
import { budgetView } from '@bg/domain/budget/record';
import { catalogView } from '@bg/domain/catalog/record';
import { ProtectedBudgetSheetUnavailable } from '../../../../../src/features/budgets/ProtectedBudgetSheetUnavailable';
import {
  StructureSheet,
  type StructureSnapshot,
} from '../../../../../src/features/budgets/StructureSheet';
import {
  activeEditorRecord,
  DRAFT_ID,
  useBudgetConfirmation,
} from '../../../../../src/features/budgets/editing';
import { PROTECTED_BUDGET_ROUTE_ID } from '../../../../../src/features/budgets/sheetPorts';
import { useBudgetStore, useCatalogStore } from '../../../../../src/state/stores';

export default function StructureRoute() {
  const { budgetId = DRAFT_ID } = useLocalSearchParams<{ budgetId: string }>();
  if (budgetId === PROTECTED_BUDGET_ROUTE_ID) return <ProtectedBudgetSheetUnavailable />;
  return <OrdinaryStructureSheet budgetId={budgetId} />;
}

function OrdinaryStructureSheet({ budgetId }: { budgetId: string }) {
  const router = useRouter();
  const captureConfirmation = useBudgetConfirmation(budgetId);
  // Budget view and catalog chapters when the flow opened; a change makes the selection stale.
  const [snapshot] = useState<(StructureSnapshot & { revision: number }) | null>(() => {
    const record = activeEditorRecord(useBudgetStore.getState(), budgetId);
    const catalog = useCatalogStore.getState().record;
    if (!record) return null;
    return {
      budget: budgetView(record),
      parts: catalog ? catalogView(catalog).parts : [],
      revision: sessionRevision(),
    };
  });
  const currentRecord = useBudgetStore((state) => activeEditorRecord(state, budgetId));
  const currentCatalog = useCatalogStore((state) => state.record);
  const stale =
    !snapshot ||
    !currentRecord ||
    budgetView(currentRecord) !== snapshot.budget ||
    (currentCatalog ? catalogView(currentCatalog).parts : []) !== snapshot.parts ||
    sessionRevision() !== snapshot.revision;
  return (
    <StructureSheet
      snapshot={snapshot}
      stale={stale}
      captureConfirmation={() => captureConfirmation(budgetId, true)}
      close={() => router.back()}
      appendStructure={(chapters, expected) => {
        useBudgetStore
          .getState()
          .appendStructure(chapters, expected, useCatalogStore.getState().record?.document);
        return true;
      }}
    />
  );
}
