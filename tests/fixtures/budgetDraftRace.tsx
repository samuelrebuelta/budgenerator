import { createRoot } from 'react-dom/client';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { setSessionUid } from '@bg/app-core/session';
import { useAuthStore } from '@/entities/auth';
import { useBudgetStore } from '@/entities/budget';
import { useUserStore } from '@/entities/user';
import { BudgetDetailPage } from '@/pages/budget-detail/BudgetDetailPage';
import { BudgetsPage } from '@/pages/budgets/BudgetsPage';
import { budgetRecord, user } from '../../packages/domain/tests/fixtures';

const scenario = new URLSearchParams(location.search).get('scenario');
const uid = 'draft-fixture';
setSessionUid(uid);
useAuthStore.setState({
  user: { uid } as NonNullable<ReturnType<typeof useAuthStore.getState>['user']>,
});
useUserStore.setState({
  userData: { ...user(uid), totalBudgetsCreated: scenario ? 3 : 0 },
  loaded: true,
});
if (scenario === 'resume' || scenario === 'list')
  sessionStorage.setItem(`cimbra-draft:${uid}:budget`, JSON.stringify(budgetRecord('')));

const confirmed = budgetRecord('confirmado');
useBudgetStore.setState({
  loaded: true,
  saveDraft: async () => {
    document.documentElement.dataset.saving = 'true';
    await new Promise<void>((resolve) =>
      window.addEventListener('draft:finish', () => resolve(), { once: true }),
    );
    useBudgetStore.setState({
      records: [confirmed],
      activeBudgetId: confirmed.id,
      draft: null,
      draftKey: null,
      draftDirty: false,
    });
    document.documentElement.dataset.ack = 'true';
    return confirmed.id;
  },
});

const router = createMemoryRouter(
  [
    {
      element: <Outlet context={true} />,
      children: [
        { path: '/budgets', element: <BudgetsPage /> },
        { path: '/budget/new', element: <BudgetDetailPage /> },
        { path: '/budget/confirmado', element: <p>Presupuesto confirmado</p> },
        { path: '/other', element: <p>Otro destino</p> },
      ],
    },
  ],
  { initialEntries: [scenario === 'list' ? '/budgets' : '/budget/new'] },
);
document.documentElement.dataset.route = router.state.location.pathname;
router.subscribe((state) => {
  document.documentElement.dataset.route = state.location.pathname;
});
window.addEventListener('draft:leave', () => void router.navigate('/other'));
window.addEventListener('draft:session', () => setSessionUid(uid));
const deferTransition = (update: () => void) => {
  const finished = new Promise<void>((resolve) => {
    window.addEventListener(
      'draft:transition',
      () => {
        update();
        resolve();
      },
      { once: true },
    );
  });
  return { finished };
};
if (scenario !== 'list')
  document.startViewTransition = deferTransition as typeof document.startViewTransition;

createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />);
