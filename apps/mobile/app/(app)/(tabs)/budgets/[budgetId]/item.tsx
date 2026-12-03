import { useLocalSearchParams, useRouter } from 'expo-router';
import { ItemSheet } from '../../../../../src/features/budgets/ItemSheet';
import { ProtectedBudgetSheetUnavailable } from '../../../../../src/features/budgets/ProtectedBudgetSheetUnavailable';
import {
  DRAFT_ID,
  isReadOnly,
  runEdit,
  useActiveBudget,
  useBudgetConfirmation,
  useEditorRecord,
} from '../../../../../src/features/budgets/editing';
import { PROTECTED_BUDGET_ROUTE_ID } from '../../../../../src/features/budgets/sheetPorts';
import { useBudgetStore, useCatalogStore } from '../../../../../src/state/stores';

export default function ItemRoute() {
  const {
    budgetId = DRAFT_ID,
    chapterId = '',
    itemId = '',
  } = useLocalSearchParams<{ budgetId: string; chapterId: string; itemId: string }>();
  if (budgetId === PROTECTED_BUDGET_ROUTE_ID) return <ProtectedBudgetSheetUnavailable />;
  return <OrdinaryItemSheet budgetId={budgetId} chapterId={chapterId} itemId={itemId} />;
}

function OrdinaryItemSheet({
  budgetId,
  chapterId,
  itemId,
}: {
  budgetId: string;
  chapterId: string;
  itemId: string;
}) {
  const router = useRouter();
  const isDraft = budgetId === DRAFT_ID;
  const record = useEditorRecord(budgetId);
  const budget = useActiveBudget(budgetId);
  const captureConfirmation = useBudgetConfirmation(budgetId);
  const catalogRecord = useCatalogStore((state) => state.record);
  const updateTask = useBudgetStore((state) => state.updateTask);
  const removeTask = useBudgetStore((state) => state.removeTask);
  const applyCatalogConcept = useBudgetStore((state) => state.applyCatalogConcept);
  return (
    <ItemSheet
      chapterId={chapterId}
      itemId={itemId}
      budget={budget}
      readOnly={isReadOnly(record)}
      catalogRecord={catalogRecord}
      captureConfirmation={() => captureConfirmation(budgetId, true)}
      close={() => router.back()}
      updateTask={(chapter, item, patch) =>
        runEdit(isDraft, () => updateTask(chapter, item, patch))
      }
      removeTask={(chapter, item) =>
        Boolean(runEdit(isDraft, () => (removeTask(chapter, item), true)))
      }
      applyCatalogConcept={(item, conceptId, partId) => {
        const content = useCatalogStore.getState().record?.document;
        if (content) runEdit(isDraft, () => applyCatalogConcept(item, content, conceptId, partId));
      }}
    />
  );
}
