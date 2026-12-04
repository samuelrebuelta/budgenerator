import { Alert } from 'react-native';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { readLegacyBudget } from '@bg/domain/budget/legacy';
import { createEmptyDocument } from '@bg/domain/construction-document';
import type { BudgetOverlayList } from '@bg/firebase-api/budget';
import { budgetRecord } from '../../../packages/domain/tests/fixtures';
import { legacyBudget } from '../../../packages/firebase-api/tests/legacyBudgetFixture';
import type { Bc3CopyBinding } from '../src/features/bc3-export/binding';
import * as copyRuntime from '../src/platform/bc3CopyRuntime.internal';
import { coordinator, repositories, useBudgetStore } from '../src/state/stores';
import { fakeUser, setMockUser } from './helpers';

jest.mock('../src/platform/legacyBudgetDemo', () => ({ isBudgetConsultationDemo: () => true }));
jest.mock('@mobile/setup-binding', () => require('../src/features/setup/binding.demo'), {
  virtual: true,
});
jest.mock('../src/platform/setupEnvironment', () => ({ canUseSetupDemo: () => true }));
const mockGetBc3CopyBinding = jest.fn<Bc3CopyBinding | null, []>();
jest.mock('../src/features/bc3-export/binding', () => ({
  getBc3CopyBinding: () => mockGetBc3CopyBinding() ?? null,
}));

const standard = budgetRecord('current');
const old = legacyBudget('old', 'sections');
const projection = readLegacyBudget({ ...old, info: { ...old.info, date: '2025-02-30' } });
if (projection.status !== 'readable') throw new Error('Fixture histórico no válido');
const detail = { status: 'legacy-readable', id: 'old', budget: projection.budget } as const;
const list: BudgetOverlayList = {
  records: [standard],
  legacyCount: 1,
  issues: [{ stage: 'root.shape', code: 'invalid' }],
  legacyEntries: [
    {
      status: 'legacy-readable',
      id: 'old',
      total: projection.budget.totals.total,
      createdAt: projection.budget.createdAt,
      clientName: projection.budget.info.clientName,
      date: projection.budget.info.date,
      budgetNumber: projection.budget.info.budgetNumber,
    },
  ],
};

beforeEach(() => {
  coordinator.resetSession(null);
  jest.clearAllMocks();
  mockGetBc3CopyBinding.mockReset().mockReturnValue(null);
  setNetworkOnline(true);
  setMockUser({ uid: 'overlay-test' });
  jest.mocked(repositories.budget.fetchBudgetOverlay).mockResolvedValue(list);
  jest.mocked(repositories.budget.fetchBudgetConsultation).mockResolvedValue(detail);
});

afterEach(() => jest.restoreAllMocks());

it.each([true, false])(
  'con catálogo vacío decide el alta automática según haya historial (%s)',
  async (hasHistory) => {
    const creationTime = '2026-11-29T00:00:00Z';
    setMockUser(
      Object.assign(fakeUser(`overlay-setup-${hasHistory}`), { metadata: { creationTime } }),
    );
    jest.mocked(repositories.profile.fetchProfile).mockResolvedValue(null);
    jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValue({
      id: 'main',
      revision: 1,
      createdAt: creationTime,
      updatedAt: creationTime,
      document: createEmptyDocument('catalog', { name: 'Mi catálogo' }),
    });
    jest.mocked(repositories.budget.fetchBudgetOverlay).mockResolvedValueOnce({
      records: [],
      legacyEntries: hasHistory ? list.legacyEntries : [],
      legacyCount: hasHistory ? 1 : 0,
      issues: [],
    });
    await renderRouter('./app', { initialUrl: '/budgets' });
    if (hasHistory) {
      expect(await screen.findByTestId('legacy-budget-row-old')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Continuar' })).toBeNull();
    } else {
      expect(await screen.findByRole('button', { name: 'Continuar' })).toBeOnTheScreen();
    }
  },
);

it('lista canónicos e históricos con aviso y abre el detalle histórico sin editor ni borrador', async () => {
  await renderRouter('./app', { initialUrl: '/budgets' });
  expect(await screen.findByTestId('budget-row-current')).toBeOnTheScreen();
  expect(screen.getByText('Lista de presupuestos incompleta')).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('legacy-budget-row-old'));
  expect(await screen.findByText('Total histórico')).toBeOnTheScreen();
  expect(screen.getByText(/Fecha no disponible/)).toBeOnTheScreen();
  expect(screen.queryByTestId('budget-share-link')).toBeNull();
  expect(screen.queryByTestId('budget-row-delete')).toBeNull();
  expect(useBudgetStore.getState().draft).toBeNull();
  expect(repositories.budget.createBudget).not.toHaveBeenCalled();
});

it('excluye la consulta histórica incluso con la exportación disponible en host', async () => {
  const open = jest.spyOn(copyRuntime, 'openMobileBc3Copy');
  const incarnation = Symbol();
  mockGetBc3CopyBinding.mockReturnValue({
    readSession: () => ({ uid: 'overlay-test', revision: 1, incarnation, ready: true }),
    isSaved: () => true,
    subscribe: () => () => {},
  });
  await renderRouter('./app', { initialUrl: '/budgets/old' });
  expect(await screen.findByText('Total histórico')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Exportar BC3' })).toBeNull();
  expect(mockGetBc3CopyBinding).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it('el enlace directo consulta por servidor aunque falle el listado, y distingue permisos de ausencia', async () => {
  jest
    .mocked(repositories.budget.fetchBudgetOverlay)
    .mockRejectedValueOnce({ code: 'permission-denied' });
  jest
    .mocked(repositories.budget.fetchBudgetConsultation)
    .mockRejectedValueOnce({ code: 'permission-denied' });
  await renderRouter('./app', { initialUrl: '/budgets/old' });
  expect(await screen.findByText(/No tienes permiso para consultar/)).toBeOnTheScreen();
  expect(screen.queryByText('No se ha encontrado el presupuesto.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByText('Total histórico')).toBeOnTheScreen();
  expect(repositories.budget.fetchBudgetConsultation).toHaveBeenLastCalledWith(
    'overlay-test',
    'old',
  );
  expect(useBudgetStore.getState().draft).toBeNull();
});

it.each(['foco', 'UID', 'documento'])(
  'descarta el callback Alert de un presupuesto si cambió %s',
  async (change) => {
    const alert = jest.spyOn(Alert, 'alert');
    await renderRouter('./app', { initialUrl: '/budgets' });
    await screen.findByTestId('budget-row-current');
    await fireEvent.press(screen.getByTestId('budget-row-delete'));
    const remove = alert.mock.lastCall?.[2]?.find(
      (button) => button.style === 'destructive',
    )?.onPress;
    expect(remove).toBeDefined();
    if (change === 'foco') {
      await act(async () => router.push('/projects'));
      await act(async () => router.back());
      expect(await screen.findByTestId('budget-row-current')).toBeOnTheScreen();
    } else if (change === 'UID') setMockUser({ uid: 'other-overlay-account' });
    else
      await act(async () =>
        useBudgetStore.setState({
          records: [{ ...standard, document: { ...standard.document } }],
        }),
      );
    await act(async () => remove?.());
    expect(repositories.budget.deleteBudgetDoc).not.toHaveBeenCalled();
  },
);
