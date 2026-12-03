import { Alert } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { flushWrites } from '@bg/app-core/sync';
import { addChapter, createEmptyDocument } from '@bg/domain/construction-document';
import { catalogView } from '@bg/domain/catalog/record';
import { RevisionConflictError } from '@bg/firebase-api/storedDocument';
import { coordinator, repositories, useCatalogStore } from '../src/state/stores';
import { setMockUser } from './helpers';

beforeEach(() => {
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid: 'catalog-test' });
  jest.clearAllMocks();
});
afterEach(() => {
  setNetworkOnline(true);
  jest.restoreAllMocks();
});

const record = (document = createEmptyDocument('catalog')) => ({
  id: 'main',
  document,
  revision: 1,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
});

it('filtra por partida y conserva sus importes y margen accesibles', async () => {
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  await fireEvent.changeText(await screen.findByLabelText('Buscar en catálogo'), 'rampa de acceso');
  expect(screen.getByText('Rampa de acceso')).toBeOnTheScreen();
  expect(screen.queryByText('Carpintería')).toBeNull();
  expect(screen.getByText(/Coste/)).toBeOnTheScreen();
  expect(screen.getByText(/PVP/)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Editar partida' }).props.accessibilityHint).toBe(
    'Rampa de acceso',
  );
});

it('añade un capítulo solo con conexión', async () => {
  await renderRouter('./app', { initialUrl: '/menu/catalog/chapter' });
  await fireEvent.changeText(
    await screen.findByLabelText('Nombre del capítulo'),
    'Capítulo de prueba',
  );
  const save = screen.getByRole('button', { name: 'Guardar capítulo' });
  const previous = useCatalogStore.getState().record;
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(save);
  expect(useCatalogStore.getState().record).toBe(previous);
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(save);
  expect(useCatalogStore.getState().record?.document).not.toBe(previous?.document);
});

it('renombra un capítulo y muestra el número de partidas antes de eliminarlo', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const chapter = addChapter(createEmptyDocument('catalog'), 'Reparaciones');
  (repositories.catalog.ensureCatalog as jest.Mock).mockResolvedValueOnce(record(chapter.document));
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Reparaciones' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Renombrar' }));
  const name = await screen.findByLabelText('Nombre del capítulo');
  expect(name).toHaveDisplayValue('Reparaciones');
  await fireEvent.changeText(name, 'Averías');
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar capítulo' }));
  const updated = await screen.findByRole('button', { name: 'Averías' });
  if (!screen.queryByRole('button', { name: 'Eliminar capítulo' })) await fireEvent.press(updated);
  await fireEvent.press(screen.getByRole('button', { name: 'Eliminar capítulo' }));
  expect(alert.mock.calls.at(-1)?.[1]).toMatch(/0 partidas.*No se modificarán los presupuestos/);
  await act(async () =>
    alert.mock.calls
      .at(-1)?.[2]
      ?.find((button) => button.style === 'destructive')
      ?.onPress?.(),
  );
  expect(await screen.findByText('Catálogo vacío')).toBeOnTheScreen();
});

it('crea, revalida el margen al editar y elimina una partida', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  (repositories.catalog.ensureCatalog as jest.Mock).mockResolvedValueOnce(
    record(addChapter(createEmptyDocument('catalog'), 'Pintura de prueba').document),
  );
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Pintura de prueba' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Añadir partida' }));
  await fireEvent.changeText(await screen.findByLabelText('Descripción'), 'Una mano de pintura');
  await fireEvent.changeText(screen.getByLabelText('Coste'), '-1');
  const save = screen.getByRole('button', { name: 'Guardar partida' });
  expect(save).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Coste'), '6,25');
  await fireEvent.changeText(screen.getByLabelText('PVP'), '12,50');
  await fireEvent.press(save);
  expect(await screen.findByText('Margen 50 %')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Editar partida' }));
  await fireEvent.changeText(await screen.findByLabelText('PVP'), '25');
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar partida' }));
  expect(await screen.findByText('Margen 75 %')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Eliminar partida' }));
  await act(async () =>
    alert.mock.calls
      .at(-1)?.[2]
      ?.find((button) => button.style === 'destructive')
      ?.onPress?.(),
  );
  expect(screen.queryByText('Una mano de pintura')).toBeNull();
});

it('importa categorías sin duplicar partidas y muestra cuántas añade', async () => {
  (repositories.catalog.ensureCatalog as jest.Mock).mockResolvedValueOnce(record());
  await renderRouter('./app', { initialUrl: '/menu/catalog-import' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Cocinas' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Importar categoría completa' }));
  expect(await screen.findAllByText('Ya en tu catálogo')).not.toHaveLength(0);
  const current = useCatalogStore.getState().record!;
  expect(catalogView(current).tariffs.length).toBeGreaterThan(0);
  expect(
    screen.getByText(`${catalogView(current).tariffs.length} partidas añadidas al catálogo.`),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Importar categoría completa' })).toBeNull();
});

it('permite importar una sola partida y después el resto del capítulo', async () => {
  (repositories.catalog.ensureCatalog as jest.Mock).mockResolvedValueOnce(record());
  await renderRouter('./app', { initialUrl: '/menu/catalog-import' });
  await fireEvent.press(await screen.findByRole('button', { name: 'Cocinas' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Encimeras' }));
  const single = screen.getByRole('button', { name: 'Importar partida: Encimera laminada' });
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(single);
  expect(catalogView(useCatalogStore.getState().record!).tariffs).toHaveLength(0);
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(single);
  expect(await screen.findByText('1 partida añadida al catálogo.')).toBeOnTheScreen();
  expect(catalogView(useCatalogStore.getState().record!).tariffs).toEqual([
    expect.objectContaining({ description: 'Encimera laminada' }),
  ]);
  await fireEvent.press(screen.getByRole('button', { name: 'Importar capítulo' }));
  expect(await screen.findByText('5 partidas añadidas al catálogo.')).toBeOnTheScreen();
  const contents = catalogView(useCatalogStore.getState().record!);
  expect(contents.parts.map((part) => part.name)).toEqual(['Encimeras']);
  expect(contents.tariffs).toHaveLength(6);
});

it('bloquea la resolución de conflicto sin conexión y recarga la versión remota', async () => {
  const remote = record(addChapter(createEmptyDocument('catalog'), 'Versión remota').document);
  (repositories.catalog.fetchCatalog as jest.Mock).mockResolvedValueOnce(remote);
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  await screen.findByLabelText('Buscar en catálogo');
  await act(async () => {
    useCatalogStore.setState({ conflict: true });
    setNetworkOnline(false);
  });
  expect(screen.getByText('Cambios en otro dispositivo')).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Recargar' }));
  expect(repositories.catalog.fetchCatalog).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(true));
  await fireEvent.press(screen.getByRole('button', { name: 'Recargar' }));
  expect(await screen.findByRole('button', { name: 'Versión remota' })).toBeOnTheScreen();
  expect(screen.queryByText('Cambios en otro dispositivo')).toBeNull();
});

it('puede conservar sus cambios sobre la revisión remota', async () => {
  jest.mocked(repositories.catalog.ensureCatalog).mockResolvedValueOnce(record());
  jest.mocked(repositories.catalog.fetchCatalog).mockResolvedValueOnce({
    ...record(),
    revision: 6,
  });
  const save = jest.mocked(repositories.catalog.saveCatalog);
  save.mockRejectedValueOnce(new RevisionConflictError()).mockResolvedValueOnce(7);
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  await screen.findByLabelText('Buscar en catálogo');
  await act(async () => {
    useCatalogStore.getState().addPart('Versión local');
    await expect(flushWrites()).rejects.toBeInstanceOf(RevisionConflictError);
  });
  const local = useCatalogStore.getState().record;
  await fireEvent.press(screen.getByRole('button', { name: 'Guardar mis cambios' }));
  expect(save).toHaveBeenLastCalledWith('catalog-test', local, 6);
  expect(screen.queryByText('Cambios en otro dispositivo')).toBeNull();
  expect(screen.getByRole('button', { name: 'Versión local' })).toBeOnTheScreen();
});
