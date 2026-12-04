import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { buildStarterCatalog } from '@bg/domain/catalog/starter/buildStarterCatalog';
import { DEMO_STARTER_DATASET } from '@bg/domain/catalog/starter/demoCatalog';
import { DEMO_STARTER_DATASET_V2 } from '@bg/domain/catalog/starter/demoCatalogV2';
import { projectCatalogParts, updateCatalogConcept } from '@bg/domain/construction-document';
import { createCatalogRepository } from '@bg/firebase-api/catalog';
import { memoryFirestore } from '../../../packages/firebase-api/tests/memoryFirestore';
import { coordinator, repositories } from '../src/state/stores';
import { getSetupBinding } from '../src/features/setup/binding.v2';
import { setMockUser } from './helpers';

jest.mock('@mobile/setup-binding', () => require('../src/features/setup/binding.v2'));
jest.mock('../src/platform/setupEnvironment', () => ({ canUseSetupDemo: () => true }));

it('usa la autoridad v2 en Expo e importa una vez sin reemplazar precios propios', async () => {
  coordinator.resetSession(null);
  const uid = 'setup-mobile-v2';
  setMockUser({ uid });
  const dataset = getSetupBinding()?.dataset;
  expect(dataset).toBe(DEMO_STARTER_DATASET_V2);
  expect(dataset?.trades).toHaveLength(16);
  expect(dataset?.chapters).toHaveLength(23);
  expect(dataset?.chapters.flatMap(({ items }) => items)).toHaveLength(427);

  const repository = createCatalogRepository(memoryFirestore());
  const { document } = buildStarterCatalog(
    {
      tradeIds: ['electricidad'],
      excludedChapterIds: [],
      excludedItemCodes: [],
      priceAdjustment: 0,
    },
    DEMO_STARTER_DATASET,
  );
  const [first, second] = projectCatalogParts(document)[0]!.concepts;
  const zero = updateCatalogConcept(document, first!.id, { price: 0, cost: 0 });
  const edited = updateCatalogConcept(zero, second!.id, { price: 123.45, cost: 45.67 });
  const saved = await repository.ensureCatalog(uid, edited);
  jest.mocked(repositories.catalog.fetchCatalog).mockImplementation(repository.fetchCatalog);
  jest
    .mocked(repositories.catalog.commitSetupImport)
    .mockImplementation(repository.commitSetupImport);

  await renderRouter('./app', { initialUrl: '/setup' });
  expect(await screen.findAllByRole('checkbox')).toHaveLength(16);
  const review = async () => {
    await fireEvent.press(await screen.findByRole('checkbox', { name: /^Electricidad/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Revisar propuesta' }));
    return screen.findByRole('button', { name: 'Añadir al catálogo' });
  };
  const add = await review();
  expect(repositories.catalog.commitSetupImport).not.toHaveBeenCalled();
  expect(await repository.fetchCatalog(uid, 'server')).toEqual(saved);
  await fireEvent.press(add);
  expect(await screen.findByText('Configuración lista')).toBeOnTheScreen();
  const imported = (await repository.fetchCatalog(uid, 'server'))!;
  const items = projectCatalogParts(imported.document).flatMap(({ concepts }) => concepts);
  expect(items).toHaveLength(34);
  expect(items.find(({ id }) => id === first!.id)).toMatchObject({ basePrice: 0, cost: 0 });
  expect(items.find(({ id }) => id === second!.id)).toMatchObject({
    basePrice: 123.45,
    cost: 45.67,
  });
  expect(repositories.budget.createBudget).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: 'Ver mi catálogo' }));
  await act(async () => router.push('/setup'));
  const repeat = await review();
  expect(repeat).toBeDisabled();
  expect(repositories.catalog.commitSetupImport).toHaveBeenCalledTimes(1);
  expect(await repository.fetchCatalog(uid, 'server')).toEqual(imported);
});
