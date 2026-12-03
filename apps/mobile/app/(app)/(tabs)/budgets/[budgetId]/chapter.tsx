import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChapterSheet } from '../../../../../src/features/budgets/ChapterSheet';
import { ProtectedBudgetSheetUnavailable } from '../../../../../src/features/budgets/ProtectedBudgetSheetUnavailable';
import {
  DRAFT_ID,
  runEdit,
  useActiveBudget,
  useBudgetConfirmation,
} from '../../../../../src/features/budgets/editing';
import { PROTECTED_BUDGET_ROUTE_ID } from '../../../../../src/features/budgets/sheetPorts';
import { useBudgetStore, useCatalogStore } from '../../../../../src/state/stores';

export default function ChapterRoute() {
  const { budgetId = DRAFT_ID, chapterId } = useLocalSearchParams<{
    budgetId: string;
    chapterId?: string;
  }>();
  if (budgetId === PROTECTED_BUDGET_ROUTE_ID) return <ProtectedBudgetSheetUnavailable />;
  return <OrdinaryChapterSheet budgetId={budgetId} chapterId={chapterId} />;
}

function OrdinaryChapterSheet({ budgetId, chapterId }: { budgetId: string; chapterId?: string }) {
  const router = useRouter();
  const isDraft = budgetId === DRAFT_ID;
  const budget = useActiveBudget(budgetId);
  const captureConfirmation = useBudgetConfirmation(budgetId);
  const catalogRecord = useCatalogStore((state) => state.record);
  const addWorkItem = useBudgetStore((state) => state.addWorkItem);
  const renameWorkItem = useBudgetStore((state) => state.renameWorkItem);
  const removeWorkItem = useBudgetStore((state) => state.removeWorkItem);
  return (
    <ChapterSheet
      chapterId={chapterId}
      budget={budget}
      catalogRecord={catalogRecord}
      captureConfirmation={() => captureConfirmation(budgetId, true)}
      close={() => router.back()}
      addWorkItem={(name, partId) => Boolean(runEdit(isDraft, () => addWorkItem(name, partId)))}
      renameWorkItem={(id, name) => runEdit(isDraft, () => renameWorkItem(id, name))}
      removeWorkItem={(id) => Boolean(runEdit(isDraft, () => (removeWorkItem(id), true)))}
    />
  );
}
