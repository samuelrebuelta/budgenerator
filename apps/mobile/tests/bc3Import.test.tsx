import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { setNetworkLink, setNetworkOnline } from '@bg/app-core/network';
import { setSessionUid } from '@bg/app-core/session';
import { catalogView } from '@bg/domain/catalog/record';
import { addChapter, addItem, createEmptyDocument } from '@bg/domain/construction-document';
import { RevisionConflictError } from '@bg/firebase-api/storedDocument';
import { coordinator, repositories, useCatalogStore } from '../src/state/stores';
import { setMockUser } from './helpers';

const mockPick = jest.fn();
jest.mock('expo-file-system', () => ({
  File: { pickFileAsync: (...args: unknown[]) => mockPick(...args) },
  FileMode: { ReadOnly: 'r' },
}));

const uid = 'bc3-catalog-test';
const optIn = process.env.EXPO_PUBLIC_BG018_BC3_DEMO;
const save = jest.mocked(repositories.catalog.saveCatalog);
const label = 'Importar BC3';
const confirmLabel = 'Añadir al catálogo';
const reloadLabel = 'Recargar catálogo';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function file(text: string) {
  const bytes = Uint8Array.from(text, (character) => character.charCodeAt(0));
  let offset = 0;
  return {
    name: 'prueba.bc3',
    open: () => ({
      size: bytes.length,
      get offset() {
        return offset;
      },
      readBytes: async (max: number) => {
        const chunk = bytes.subarray(offset, offset + max);
        offset += chunk.length;
        return chunk;
      },
      close: () => undefined,
    }),
  };
}

const header = '~V|X|FIEBDC-3/2020|Prueba|Base|ANSI||1|';
const selectedFile = (name: string) => file(`${header}\r\n~C|P|ud|${name}|25||0|`);
const withEmptyChapter = (withItem: boolean) =>
  file(
    [
      header,
      '~C|R##||Base|||0|',
      '~C|VAC#||Capítulo vacío|||0|',
      ...(withItem ? ['~C|P|ud|Partida disponible|25||0|'] : []),
      `~D|R##|VAC#\\1\\1\\${withItem ? 'P\\1\\1\\' : ''}|`,
    ].join('\r\n'),
  );

function button(name: string) {
  return screen.getByRole('button', { name });
}

async function openCatalog() {
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  await screen.findByLabelText('Buscar en catálogo');
}

beforeEach(() => {
  process.env.EXPO_PUBLIC_BG018_BC3_DEMO = 'true';
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid });
  jest.clearAllMocks();
  mockPick.mockReset();
  save.mockReset().mockResolvedValue(8);
  const { document, chapterId } = addChapter(
    createEmptyDocument('catalog'),
    'Partidas sin capítulo',
  );
  jest.mocked(repositories.catalog.ensureCatalog).mockResolvedValueOnce({
    id: 'main',
    document: addItem(document, chapterId, {
      description: 'Existente',
      unit: 'ud',
      quantity: 1,
      price: 0,
      cost: 9,
    }).document,
    revision: 7,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  });
});

afterEach(() => {
  if (optIn === undefined) delete process.env.EXPO_PUBLIC_BG018_BC3_DEMO;
  else process.env.EXPO_PUBLIC_BG018_BC3_DEMO = optIn;
  setNetworkOnline(true);
});

it('no ofrece BC3 sin opt-in y conserva la importación por categoría', async () => {
  delete process.env.EXPO_PUBLIC_BG018_BC3_DEMO;
  await openCatalog();
  expect(screen.queryByRole('button', { name: label })).toBeNull();
  expect(button('Importar por categoría')).toBeOnTheScreen();
  expect(mockPick).not.toHaveBeenCalled();
});

it('guarda solo lo seleccionado con revisión esperada, sin publicar antes de confirmar el guardado', async () => {
  const pending = deferred<number>();
  save.mockReturnValueOnce(pending.promise);
  mockPick.mockResolvedValueOnce(
    file(`${header}\r\n~C|A|ud|Existente|25||0|\r\n~C|B|ud|Nueva|12||0|\r\n~C|C|ud|Excluida|6||0|`),
  );
  await openCatalog();
  const before = useCatalogStore.getState().record!;
  await fireEvent.press(button(label));
  expect(mockPick).toHaveBeenCalledWith(undefined, '*/*');
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Excluida' }));
  expect(save).not.toHaveBeenCalled();
  await fireEvent.press(button(confirmLabel));
  expect(save).toHaveBeenCalledWith(uid, expect.anything(), 7, expect.any(Function));
  expect(useCatalogStore.getState().record).toBe(before);
  expect(button(confirmLabel)).toBeDisabled();
  expect(screen.queryByText('Importación BC3 completada')).toBeNull();
  await act(async () => pending.resolve(8));
  expect(await screen.findByText('Importación BC3 completada')).toBeOnTheScreen();
  expect(save).toHaveBeenCalledTimes(1);
  expect(catalogView(useCatalogStore.getState().record!).tariffs).toEqual([
    expect.objectContaining({ description: 'Existente', basePrice: 0, cost: 9 }),
    expect.objectContaining({ description: 'Nueva', basePrice: 12 }),
  ]);
});

it.each(['éxito', 'error'])('ignora el %s tardío de A después de mostrar B', async (outcome) => {
  const first = deferred<ReturnType<typeof file>>();
  const second = deferred<ReturnType<typeof file>>();
  mockPick.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await openCatalog();
  await fireEvent.press(button(label));
  await fireEvent.press(button('Elegir otro archivo'));
  expect(button(confirmLabel)).toBeDisabled();
  await act(async () => second.resolve(selectedFile('Partida B')));
  expect(await screen.findByRole('checkbox', { name: 'Partida B' })).toBeOnTheScreen();
  await act(async () => {
    if (outcome === 'éxito') first.resolve(selectedFile('Partida A'));
    else first.reject(new Error('Proveedor no disponible'));
  });
  expect(screen.queryByRole('checkbox', { name: 'Partida A' })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('checkbox', { name: 'Partida B' })).toBeOnTheScreen();
  expect(save).not.toHaveBeenCalled();
});

it('borra la previa antigua inmediatamente al volver al selector, también si se cancela B', async () => {
  const second = deferred<ReturnType<typeof file>>();
  mockPick.mockResolvedValueOnce(selectedFile('Partida A')).mockReturnValueOnce(second.promise);
  await openCatalog();
  await fireEvent.press(button(label));
  expect(button(confirmLabel)).toBeEnabled();
  await fireEvent.press(button('Elegir otro archivo'));
  expect(screen.queryByRole('checkbox', { name: 'Partida A' })).toBeNull();
  expect(button(confirmLabel)).toBeDisabled();
  await act(async () => second.reject({ code: 'ERR_PICKER_CANCELLED' }));
  expect(button(label)).toBeOnTheScreen();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it.each(['cerrar', 'salir de la ruta'])('invalida la lectura pendiente al %s', async (exit) => {
  const pending = deferred<ReturnType<typeof file>>();
  mockPick.mockReturnValueOnce(pending.promise);
  await openCatalog();
  await fireEvent.press(button(label));
  if (exit === 'cerrar') await fireEvent.press(button('Cerrar importación BC3'));
  else await act(async () => router.push('/menu/help'));
  await act(async () => pending.resolve(selectedFile('Partida tardía')));
  if (exit !== 'cerrar') await act(async () => router.back());
  expect(await screen.findByRole('button', { name: label })).toBeOnTheScreen();
  expect(screen.queryByRole('checkbox', { name: 'Partida tardía' })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it.each(['sesión', 'auth nativa', 'revisión', 'identidad'])(
  'no confirma si cambió %s',
  async (change) => {
    mockPick.mockResolvedValueOnce(selectedFile('Partida válida'));
    await openCatalog();
    await fireEvent.press(button(label));
    expect(button(confirmLabel)).toBeEnabled();
    await act(async () => {
      if (change === 'sesión') setSessionUid(uid);
      else if (change === 'auth nativa') setMockUser({ uid: 'otra-cuenta' });
      else {
        const current = useCatalogStore.getState().record!;
        useCatalogStore.setState({
          record: { ...current, revision: current.revision + (change === 'revisión' ? 1 : 0) },
        });
      }
    });
    await fireEvent.press(button(confirmLabel));
    expect(save).not.toHaveBeenCalled();
  },
);

it('muestra diagnósticos bloqueantes y no guarda un archivo inválido', async () => {
  mockPick.mockResolvedValueOnce(file('No es FIEBDC'));
  await openCatalog();
  await fireEvent.press(button(label));
  expect(await screen.findByText('No se puede importar este archivo')).toBeOnTheScreen();
  expect(button(confirmLabel)).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
});

it('muestra avisos no bloqueantes y deshabilita confirmar sin raíces seleccionadas', async () => {
  mockPick.mockResolvedValueOnce(
    file(`Preámbulo\r\n${header}\r\n~C|P|ud|Partida con aviso|25||0|`),
  );
  await openCatalog();
  await fireEvent.press(button(label));
  expect(await screen.findByText('Avisos del archivo')).toBeOnTheScreen();
  expect(button(confirmLabel)).toBeEnabled();
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Partida con aviso' }));
  expect(button(confirmLabel)).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
});

it('no ofrece confirmar una base sin partidas', async () => {
  mockPick.mockResolvedValueOnce(file(header));
  await openCatalog();
  await fireEvent.press(button(label));
  expect(await screen.findByText('No hay partidas que importar')).toBeOnTheScreen();
  expect(button(confirmLabel)).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
});

it.each([false, true])(
  'no confirma si solo queda seleccionado un capítulo vacío (archivo mixto: %s)',
  async (withItem) => {
    mockPick.mockResolvedValueOnce(withEmptyChapter(withItem));
    await openCatalog();
    await fireEvent.press(button(label));
    expect(await screen.findByRole('checkbox', { name: 'Capítulo vacío' })).toBeChecked();
    if (withItem) {
      expect(button(confirmLabel)).toBeEnabled();
      await fireEvent.press(screen.getByRole('checkbox', { name: 'Partida disponible' }));
    } else {
      expect(screen.getByText('No hay partidas que importar')).toBeOnTheScreen();
    }
    expect(button(confirmLabel)).toBeDisabled();
    await fireEvent.press(button(confirmLabel));
    expect(save).not.toHaveBeenCalled();
  },
);

it('recuperar el enlace sin recuperar el servicio no guarda ni conserva una confirmación pendiente', async () => {
  mockPick.mockResolvedValueOnce(selectedFile('Partida válida'));
  await openCatalog();
  await fireEvent.press(button(label));
  jest.mocked(repositories.probeConnection).mockRejectedValueOnce({ code: 'unavailable' });
  await act(async () => {
    setNetworkLink(false);
    setNetworkLink(true);
  });
  expect(repositories.probeConnection).toHaveBeenCalledWith(uid);
  await fireEvent.press(button(confirmLabel));
  expect(await screen.findByText(/Conéctate para importar/)).toBeOnTheScreen();
  await act(async () => setNetworkOnline(true));
  expect(screen.queryByRole('button', { name: confirmLabel })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it('un conflicto del servidor no publica el merge ni ofrece sobreescribirlo', async () => {
  mockPick.mockResolvedValueOnce(selectedFile('Partida válida'));
  save.mockRejectedValueOnce(new RevisionConflictError());
  await openCatalog();
  const before = useCatalogStore.getState().record;
  await fireEvent.press(button(label));
  await fireEvent.press(button(confirmLabel));
  expect(await screen.findByText(/El catálogo ha cambiado/)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Guardar mis cambios' })).toBeNull();
  expect(screen.queryByText('Importación BC3 completada')).toBeNull();
  expect(useCatalogStore.getState().record).toBe(before);
});

it.each(['CAS', 'no-op'])(
  'recarga del servidor tras conflicto %s y obliga a revisar de nuevo',
  async (mode) => {
    const fetch = jest.mocked(repositories.catalog.fetchCatalog);
    const name = mode === 'CAS' ? 'Partida válida' : 'Existente';
    mockPick
      .mockResolvedValueOnce(selectedFile(name))
      .mockResolvedValueOnce(selectedFile('Partida nueva'));
    await openCatalog();
    const before = useCatalogStore.getState().record!;
    const fresh = { ...before, revision: 9 };
    if (mode === 'CAS') save.mockRejectedValueOnce(new RevisionConflictError());
    else fetch.mockResolvedValueOnce(fresh);
    fetch.mockResolvedValueOnce(fresh);
    await fireEvent.press(button(label));
    await fireEvent.press(button(confirmLabel));
    expect(await screen.findByRole('button', { name: reloadLabel })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Guardar mis cambios' })).toBeNull();
    expect(screen.queryByRole('button', { name: confirmLabel })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Elegir otro archivo' })).toBeNull();
    await fireEvent.press(button(reloadLabel));
    expect(fetch).toHaveBeenLastCalledWith(uid, 'server', expect.any(Function));
    expect(useCatalogStore.getState().record).toBe(fresh);
    expect(save).toHaveBeenCalledTimes(mode === 'CAS' ? 1 : 0);
    await fireEvent.press(await screen.findByRole('button', { name: label }));
    await fireEvent.press(button(confirmLabel));
    expect(save).toHaveBeenLastCalledWith(uid, expect.anything(), 9, expect.any(Function));
  },
);

it.each(['foco', 'UID', 'error'])('protege la respuesta de recarga BC3 ante %s', async (change) => {
  mockPick.mockResolvedValueOnce(selectedFile('Partida válida'));
  save.mockRejectedValueOnce(new RevisionConflictError());
  await openCatalog();
  const before = useCatalogStore.getState().record!;
  const pending = deferred<typeof before>();
  jest.mocked(repositories.catalog.fetchCatalog).mockReturnValueOnce(pending.promise);
  await fireEvent.press(button(label));
  await fireEvent.press(button(confirmLabel));
  await fireEvent.press(await screen.findByRole('button', { name: reloadLabel }));
  if (change === 'foco') await act(async () => router.push('/menu/help'));
  if (change === 'UID') setMockUser({ uid: 'otra-cuenta' });
  await act(async () => {
    if (change === 'error') pending.reject({ code: 'unavailable' });
    else pending.resolve({ ...before, revision: 9 });
  });
  expect(useCatalogStore.getState().record).toBe(before);
  expect(save).toHaveBeenCalledTimes(1);
  if (change === 'foco') {
    await act(async () => router.back());
    expect(await screen.findByRole('button', { name: label })).toBeOnTheScreen();
  }
  if (change === 'error')
    expect(await screen.findByRole('button', { name: reloadLabel })).toBeEnabled();
});

it('cerrar durante un guardado enviado no publica su resultado en el importador', async () => {
  const pending = deferred<number>();
  save.mockReturnValueOnce(pending.promise);
  mockPick.mockResolvedValueOnce(selectedFile('Importación cerrada'));
  await openCatalog();
  await fireEvent.press(button(label));
  await fireEvent.press(button(confirmLabel));
  expect(save).toHaveBeenCalledTimes(1);
  await fireEvent.press(button('Cerrar importación BC3'));
  await act(async () => pending.resolve(8));
  expect(useCatalogStore.getState().record?.revision).toBe(8);
  expect(button(label)).toBeOnTheScreen();
  expect(screen.queryByText('Importación BC3 completada')).toBeNull();
});
