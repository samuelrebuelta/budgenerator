import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router, Stack } from 'expo-router';
import { AppState, Platform } from 'react-native';
import { setNetworkOnline } from '@bg/app-core/network';
import { sessionRevision, sessionUid } from '@bg/app-core/session';
import { syncStatus } from '@bg/app-core/sync';
import { parseBc3 } from '@bg/domain/bc3';
import type { ConstructionDocumentKind } from '@bg/domain/construction-document';
import { RevisionConflictError } from '@bg/firebase-api/storedDocument';
import { budgetRecord, sampleDocument } from '../../../packages/domain/tests/fixtures';
import type { Bc3CopyBinding, Bc3CopyRecord } from '../src/features/bc3-export/binding';
import { loadAndroidBc3CopyBinding } from '../src/platform/bc3CopyAndroid.internal';
import { createBc3CopyRegistry } from '../src/platform/bc3CopyRegistry.internal';
import type { CopyDestination } from '../src/platform/bc3Copy.internal';
import type { Bc3CopyBinding as NativeBinding } from '../src/platform/bc3CopyRegistry.internal';
import { fenceMobileBc3Copy } from '../src/platform/bc3CopyRuntime.internal';
import {
  coordinator,
  repositories,
  useBudgetStore,
  useCatalogStore,
  useTemplateStore,
} from '../src/state/stores';
import { setMockUser } from './helpers';

let mockBinding: Bc3CopyBinding | null;
const mockEvaluateCopyUi = jest.fn();
const mockLoadPort = jest.fn<NativeBinding | null, []>();
const mockOpenCopy = jest.fn();
const mockDownloads = jest.fn();
const mockEncodeWindows1252 = jest.fn();
jest.mock('../../../packages/domain/src/lib/charset', () => {
  const charset = jest.requireActual<typeof import('../../../packages/domain/src/lib/charset')>(
    '../../../packages/domain/src/lib/charset',
  );
  return {
    ...charset,
    encodeWindows1252: (text: string) => {
      mockEncodeWindows1252();
      return charset.encodeWindows1252(text);
    },
  };
});
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: (name: string) =>
    name === 'Bg018DownloadsCopy'
      ? mockDownloads()
      : jest.requireActual('expo').requireOptionalNativeModule(name),
}));
jest.mock('../src/platform/bc3CopyBinding.internal', () => ({
  // The host exercises the same handle on both presets; this is not Android registration.
  loadIosBc3CopyBinding: () => mockLoadPort(),
}));
jest.mock('../src/platform/bc3CopyRuntime.internal', () => {
  const runtime = jest.requireActual<typeof import('../src/platform/bc3CopyRuntime.internal')>(
    '../src/platform/bc3CopyRuntime.internal',
  );
  return {
    ...runtime,
    openMobileBc3Copy: (...args: Parameters<typeof runtime.openMobileBc3Copy>) => {
      mockOpenCopy(...args);
      return runtime.openMobileBc3Copy(args[0], true);
    },
  };
});
jest.mock('../src/features/bc3-export/Bc3CopyAction', () => {
  mockEvaluateCopyUi();
  return jest.requireActual('../src/features/bc3-export/Bc3CopyAction');
});
jest.mock('../src/features/bc3-export/binding', () => ({
  getBc3CopyBinding: () =>
    mockBinding ?? jest.requireActual('../src/features/bc3-export/binding').getBc3CopyBinding(),
}));

const uid = 'bc3-copy-action';
const destination = Object.freeze({}) as CopyDestination;
const routes = [
  ['catalog', '/menu/catalog'],
  ['budget', '/budgets/b1'],
  ['template', '/menu/template/t1'],
] as const;
const exportButton = () => screen.queryByRole('button', { name: 'Exportar BC3' });
const press = async (label: string) =>
  fireEvent.press(await screen.findByRole('button', { name: label }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function setup(kind: ConstructionDocumentKind, prices: string | null = '12.500') {
  const source = [
    '~V|X|FIEBDC-3/2020|Prueba|Obra|ANSI||2|',
    '~C|R##||Archivo de prueba|||0|',
    ...(kind === 'catalog' ? ['~C|CAP#||Capítulo de prueba|||0|', '~D|R##|CAP#\\1\\1\\|'] : []),
    '~C|A|ud|Una partida|12.500||0|',
    '~C|B|ud|Otra partida|42.01||0|',
    `~D|${kind === 'catalog' ? 'CAP#' : 'R##'}|A\\1\\1\\B\\1\\1\\|`,
  ].join('\r\n');
  const document = parseBc3(
    Uint8Array.from(source, (char) => char.charCodeAt(0)),
    { target: kind },
  ).document!;
  if (prices !== null) {
    const concept = Object.values(document.concepts).find(({ code }) => code === 'A')!;
    delete concept.priceEvidence;
    concept.prices = prices.split('\\');
    if (prices.includes('\\')) document.header.priceLabels = [];
  }
  const second = Object.values(document.concepts).find(({ code }) => code === 'B')!;
  second.cost = '764321.89';
  second.privatePrices = [{ label: 'COSTE', price: second.cost }];
  const meta = { revision: 3, createdAt: '2026-01-01', updatedAt: '2026-01-01' };
  const saved =
    kind === 'catalog'
      ? { ...meta, id: 'main', document }
      : kind === 'budget'
        ? { ...budgetRecord('b1'), ...meta, document }
        : { ...meta, id: 't1', document };
  if (kind === 'catalog') jest.mocked(repositories.catalog.ensureCatalog).mockResolvedValue(saved);
  if (kind === 'budget')
    jest
      .mocked(repositories.budget.fetchBudgets)
      .mockResolvedValue([saved as ReturnType<typeof budgetRecord>]);
  if (kind === 'template')
    jest.mocked(repositories.template.fetchTemplates).mockResolvedValue([saved]);
  const chooseDestination = jest
    .fn<Promise<CopyDestination | null>, []>()
    .mockResolvedValue(destination);
  const admit = jest.fn(async () => true);
  const writeAndClose = jest
    .fn<Promise<'closed'>, [unknown, CopyDestination, Uint8Array]>()
    .mockResolvedValue('closed');
  const revoke = jest.fn(() => true);
  const listeners = new Set<() => void>();
  const savedRecords = new Set<Bc3CopyRecord>([saved]);
  let sessionOffset = 0;
  let incarnation = Symbol();
  let publishedUid = uid;
  let hasSaveProof = true;
  const readSession = () =>
    sessionUid() === uid
      ? { uid: publishedUid, revision: sessionRevision() + sessionOffset, incarnation, ready: true }
      : null;
  const port = { chooseDestination, admit, writeAndClose, revoke };
  mockLoadPort.mockReturnValue({
    port,
    invalidate: () => undefined,
    retirementStatus: () => 'drained',
  });
  mockBinding = {
    readSession,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isSaved: (candidate) => hasSaveProof && savedRecords.has(candidate),
  };
  return {
    ...port,
    saved,
    proveSaved: (record: Bc3CopyRecord) => savedRecords.add(record),
    rotate: () => {
      sessionOffset++;
      listeners.forEach((listener) => listener());
    },
    returnToSameUid: () => {
      for (const next of ['qa-b', uid]) {
        publishedUid = next;
        incarnation = Symbol();
        listeners.forEach((listener) => listener());
      }
    },
    loseProof: () => {
      hasSaveProof = false;
      listeners.forEach((listener) => listener());
    },
  };
}

beforeEach(() => {
  fenceMobileBc3Copy();
  mockLoadPort.mockReset();
  coordinator.resetSession(null);
  mockBinding = null;
  setNetworkOnline(true);
  setMockUser({ uid });
  jest.clearAllMocks();
});

it.each(routes)('no evalúa la UI de exportación OFF en %s', async (kind, initialUrl) => {
  setup(kind);
  mockBinding = null;
  await renderRouter('./app', { initialUrl });
  expect(exportButton()).toBeNull();
  expect(screen.queryByText('Antes de guardar la copia BC3')).toBeNull();
  expect(mockEvaluateCopyUi).not.toHaveBeenCalled();
  expect(mockOpenCopy).not.toHaveBeenCalled();
  expect(mockLoadPort).not.toHaveBeenCalled();
});

it.each(['CAS', 'no-op'])(
  'bloquea la exportación tras el 409 de %s hasta una recarga estricta',
  async (branch) => {
    const port = setup('catalog');
    const fresh = { ...port.saved, revision: 4 };
    port.proveSaved(fresh);
    const read = jest.spyOn(repositories.catalog, 'fetchCatalog');
    const save = jest.spyOn(repositories.catalog, 'saveCatalog');
    if (branch === 'CAS') save.mockRejectedValueOnce(new RevisionConflictError());
    else read.mockResolvedValueOnce(fresh);

    await renderRouter('./app', { initialUrl: '/menu/catalog' });
    await press('Exportar BC3');
    await press('Confirmar precios');
    const { importDocument, reloadBc3Catalog } = useCatalogStore.getState();
    await act(async () => {
      await expect(
        importDocument(branch === 'CAS' ? sampleDocument('catalog') : port.saved.document),
      ).rejects.toBeInstanceOf(RevisionConflictError);
    });
    expect(save).toHaveBeenCalledTimes(branch === 'CAS' ? 1 : 0);
    expect(useCatalogStore.getState().record).toBe(port.saved);
    expect(exportButton()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Elegir destino y guardar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Guardar mis cambios' })).toBeNull();
    expect(port.chooseDestination).not.toHaveBeenCalled();

    read.mockResolvedValueOnce(fresh);
    await act(async () => useCatalogStore.getState().reloadCatalog());
    expect(useCatalogStore.getState().record).toBe(fresh);
    expect(exportButton()).toBeNull();

    read.mockResolvedValueOnce(fresh);
    await act(async () => reloadBc3Catalog(uid, () => {}));
    expect(read).toHaveBeenLastCalledWith(uid, 'server', expect.any(Function));
    expect(exportButton()).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Elegir destino y guardar' })).toBeNull();
  },
);

it.each(routes)(
  'guarda el documento exacto en %s solo después de revisar y elegir destino',
  async (kind, initialUrl) => {
    const port = setup(kind);
    await renderRouter('./app', { initialUrl });
    if (kind === 'catalog')
      await fireEvent.changeText(await screen.findByLabelText('Buscar en catálogo'), 'Una partida');
    await press('Exportar BC3');
    expect(mockOpenCopy.mock.calls[0]).toHaveLength(1); // No production activation argument.
    expect(mockLoadPort).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/PVP: 12\.500 EUR/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Elegir destino y guardar' })).toBeNull();
    expect(port.chooseDestination).not.toHaveBeenCalled();
    expect(port.writeAndClose).not.toHaveBeenCalled();
    await press('Confirmar precios');
    expect(screen.getByText(/no vuelve a abrirla ni la borra al salir/)).toBeOnTheScreen();
    expect(
      screen.getByText('Los costes internos son privados y no se exportan.'),
    ).toBeOnTheScreen();
    expect(port.chooseDestination).not.toHaveBeenCalled();
    expect(port.writeAndClose).not.toHaveBeenCalled();
    await press('Elegir destino y guardar');
    expect(await screen.findByText('Copia BC3 guardada')).toBeOnTheScreen();
    expect(port.chooseDestination).toHaveBeenCalledTimes(1);
    const copy = String.fromCharCode(...port.writeAndClose.mock.calls[0]![2]);
    expect(copy).toContain('Otra partida');
    expect(copy).not.toMatch(/764321|COSTE/);
    expect(repositories.catalog.saveCatalog).not.toHaveBeenCalled();
    expect(repositories.budget.saveBudget).not.toHaveBeenCalled();
    expect(repositories.template.saveTemplate).not.toHaveBeenCalled();
  },
);

const lease = '21111111-2222-4333-8444-555555555555';
const token = '11111111-2222-4333-8444-555555555555';
const suffix = '-38c89292397e4be1838dd5958fad4513.bc3';
const originalAppState = AppState.currentState;
const folderLabel = 'Nombre de la subcarpeta';
const chooseFolder = () => press('Elegir subcarpeta');
const propose = () => press('Continuar');
const confirmDestination = () => press('Confirmar y guardar');
const enterFolder = async (value: string) =>
  fireEvent.changeText(await screen.findByLabelText(folderLabel), value);

function androidDownloads() {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  AppState.currentState = 'active';
  const native = {
    isCopyEnabled: jest.fn(() => true),
    reserve: jest.fn(() => lease),
    choose: jest.fn((_lease: string, _folder: string, basename: string) => ({
      status: 'selected',
      token,
      name: `${basename.slice(0, -4)}${suffix}`,
    })),
    write: jest.fn<Promise<string>, [string, string, string, Uint8Array]>(async () => 'completed'),
    isCurrent: jest.fn(() => true),
    revoke: jest.fn(() => true),
    copyRetirementStatus: jest.fn(() => 'drained'),
    fenceCopyProcess: jest.fn(() => 'revoked'),
    processRetirementStatus: jest.fn(() => 'revoked'),
  };
  mockDownloads.mockReturnValue(native);
  if (!mockBinding) throw new Error('Missing fixture authority');
  const registry = createBc3CopyRegistry();
  mockBinding = {
    ...mockBinding,
    androidDownloads: (source, selection) =>
      registry.open(source, () => loadAndroidBc3CopyBinding(selection, true)),
  };
  return native;
}

afterEach(() => {
  AppState.currentState = originalAppState;
  jest.restoreAllMocks();
});

it.each(routes)(
  'Android propone el nombre nativo exacto en %s antes de escribir',
  async (kind, initialUrl) => {
    setup(kind);
    const native = androidDownloads();
    await renderRouter('./app', { initialUrl });
    await press('Exportar BC3');
    expect(screen.getByText(/PVP: 12\.500 EUR/)).toBeOnTheScreen();
    await press('Confirmar precios');
    expect(
      screen.getByText('Los costes internos son privados y no se exportan.'),
    ).toBeOnTheScreen();
    expect(mockEncodeWindows1252).not.toHaveBeenCalled();
    expect(native.reserve).not.toHaveBeenCalled();
    await chooseFolder();
    expect(screen.getByLabelText(folderLabel)).toHaveDisplayValue('');
    await enterFolder('../Obras');
    await propose();
    expect(screen.getByRole('alert')).toHaveTextContent(/^Escribe un solo nombre de subcarpeta/);
    await enterFolder('á'.repeat(51));
    await propose();
    expect(screen.getByRole('alert')).toHaveTextContent(/^El nombre supera el tamaño permitido/);
    expect(native.reserve).not.toHaveBeenCalled();
    expect(native.choose).not.toHaveBeenCalled();
    await enterFolder('Obras 2026');
    await propose();
    expect(native.reserve).toHaveBeenCalledTimes(1);
    const [reservation, folder, basename] = native.choose.mock.calls[0]!;
    expect([reservation, folder]).toEqual([lease, 'Obras 2026']);
    expect(screen.getByText(`Descargas / ${folder}`)).toBeOnTheScreen();
    expect(screen.getByText(`${basename.slice(0, -4)}${suffix}`)).toBeOnTheScreen();
    expect(native.write).not.toHaveBeenCalled();
    expect(mockEncodeWindows1252).not.toHaveBeenCalled();
    expect(screen.queryByText('Copia BC3 guardada')).toBeNull();
    await confirmDestination();
    expect(await screen.findByText('Copia BC3 guardada')).toBeOnTheScreen();
    expect(native.write).toHaveBeenCalledTimes(1);
    expect(mockEncodeWindows1252).toHaveBeenCalledTimes(1);
    expect(native.write).toHaveBeenCalledWith(lease, token, basename, expect.any(Uint8Array));
    expect(String.fromCharCode(...native.write.mock.calls[0]![3])).not.toMatch(/764321|COSTE/);
    expect(mockOpenCopy).not.toHaveBeenCalled();
  },
);

it.each(['cerrar', 'sesión', 'foco', 'background', 'registro'])(
  'Android retira la propuesta por %s sin escribir ni reutilizar destino',
  async (change) => {
    const authority = setup('budget', null);
    const native = androidDownloads();
    const background = jest.spyOn(AppState, 'addEventListener');
    await renderRouter('./app', { initialUrl: '/budgets/b1' });
    await press('Exportar BC3');
    await chooseFolder();
    await enterFolder('Temporal');
    await propose();
    const lateConfirm = (await screen.findByRole('button', { name: 'Confirmar y guardar' })).props
      .onClick;
    expect(lateConfirm).toEqual(expect.any(Function));
    if (change === 'cerrar') await press('Cerrar exportación BC3');
    if (change === 'sesión') await act(async () => authority.returnToSameUid());
    if (change === 'foco') {
      await act(async () => router.push('/budgets/new'));
      await act(async () => router.back());
    }
    if (change === 'background')
      await act(async () => {
        for (const [event, listener] of background.mock.calls)
          if (event === 'change') listener('background');
      });
    if (change === 'registro')
      await act(async () =>
        useBudgetStore.setState(({ records }) => ({
          records: records.map((record) => ({ ...record })),
        })),
      );
    await act(async () => lateConfirm?.({}));
    expect(native.write).not.toHaveBeenCalled();
    expect(native.revoke).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Descargas / Temporal')).toBeNull();
    expect(screen.queryByText('Copia BC3 guardada')).toBeNull();
    if (change === 'cerrar') {
      await press('Exportar BC3');
      await chooseFolder();
      expect(screen.getByLabelText(folderLabel)).toHaveDisplayValue('');
      expect(native.reserve).toHaveBeenCalledTimes(1);
    }
  },
);

it.each(['API 32', 'sin ABI', 'fallo', 'colisión', 'cierre tardío'])(
  'Android no da falso éxito ni usa iOS: %s',
  async (condition) => {
    const authority = setup('budget', null);
    const native = androidDownloads();
    const write = deferred<string>();
    if (condition === 'API 32') jest.spyOn(Platform, 'Version', 'get').mockReturnValue(32);
    if (condition === 'sin ABI') mockDownloads.mockReturnValue(null);
    if (condition === 'fallo') native.write.mockResolvedValue('failed');
    if (condition === 'colisión') native.write.mockResolvedValue('collision');
    if (condition === 'cierre tardío') native.write.mockReturnValue(write.promise);
    await renderRouter('./app', { initialUrl: '/budgets/b1' });
    await press('Exportar BC3');
    if (condition === 'API 32' || condition === 'sin ABI') {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'La copia BC3 en Descargas no está disponible.',
      );
      expect(native.reserve).not.toHaveBeenCalled();
      if (condition === 'API 32') expect(mockDownloads).not.toHaveBeenCalled();
    } else {
      await chooseFolder();
      await enterFolder('Obras');
      await propose();
      await confirmDestination();
      if (condition === 'cierre tardío') {
        await act(async () => authority.loseProof());
        await act(async () => write.resolve('completed'));
      } else expect(await screen.findByRole('alert')).toBeOnTheScreen();
    }
    expect(screen.queryByText('Copia BC3 guardada')).toBeNull();
    expect(mockOpenCopy).not.toHaveBeenCalled();
  },
);

it('el overlay Expo usa su propio ámbito sintético y no arrastra el destino entre fixtures', async () => {
  const { default: Bc3DownloadsQa } =
    jest.requireActual<typeof import('../qa/bc3-downloads')>('../qa/bc3-downloads');
  setup('catalog');
  const native = androidDownloads();
  mockBinding = null; // The fixture uses explicit injection, not the product getter.
  await renderRouter({ _layout: () => <Stack />, index: Bc3DownloadsQa });
  await press('Exportar BC3');
  expect(screen.getByText('PVP: 12.50 EUR / ud')).toBeOnTheScreen();
  await press('Confirmar precios');
  await chooseFolder();
  await enterFolder('Solo catalogo QA');
  await propose();
  expect(screen.getByText('Descargas / Solo catalogo QA')).toBeOnTheScreen();
  await press('Invalidar ámbito QA');
  expect(screen.queryByText('Descargas / Solo catalogo QA')).toBeNull();
  expect(native.write).not.toHaveBeenCalled();

  await press('Plantilla');
  await press('Exportar BC3');
  await press('Confirmar precios');
  await chooseFolder();
  expect(screen.getByLabelText(folderLabel)).toHaveDisplayValue('');
  await enterFolder('Solo plantilla QA');
  await propose();
  await confirmDestination();
  expect(await screen.findByText('Copia BC3 guardada')).toBeOnTheScreen();
  expect(native.write).toHaveBeenCalledTimes(1);
});

it('muestra los avisos antes de elegir destino también cuando el PVP ya es verificable', async () => {
  const port = setup('budget', null);
  await renderRouter('./app', { initialUrl: '/budgets/b1' });
  await press('Exportar BC3');
  expect(screen.queryByText('Revisar precios de venta')).toBeNull();
  expect(screen.getByText(/no vuelve a abrirla ni la borra al salir/)).toBeOnTheScreen();
  expect(port.chooseDestination).not.toHaveBeenCalled();
  expect(port.writeAndClose).not.toHaveBeenCalled();
});

it('descarta el aviso al perder la prueba de guardado sin que cambie la revisión', async () => {
  const port = setup('budget', null);
  await renderRouter('./app', { initialUrl: '/budgets/b1' });
  await press('Exportar BC3');
  await act(async () => port.loseProof());
  expect(exportButton()).toBeNull();
  expect(screen.queryByRole('button', { name: 'Elegir destino y guardar' })).toBeNull();
  expect(port.chooseDestination).not.toHaveBeenCalled();
});

it('no revela importes ambiguos ni permite confirmarlos', async () => {
  const port = setup('budget', '987654.32\\12.50');
  await renderRouter('./app', { initialUrl: '/budgets/b1' });
  await press('Exportar BC3');
  expect(screen.getByText('Hay partidas que no se pueden confirmar')).toBeOnTheScreen();
  expect(screen.queryByText(/987654\.32|PVP: 12\.50/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Confirmar precios' })).toBeNull();
  expect(port.chooseDestination).not.toHaveBeenCalled();
});

it('cancela antes del selector y también después, sin escribir ni anunciar éxito', async () => {
  const port = setup('budget');
  port.chooseDestination.mockResolvedValue(null);
  await renderRouter('./app', { initialUrl: '/budgets/b1' });
  await press('Exportar BC3');
  await press('Confirmar precios');
  await press('Cerrar exportación BC3');
  expect(port.chooseDestination).not.toHaveBeenCalled();
  await press('Exportar BC3');
  await press('Confirmar precios');
  await press('Elegir destino y guardar');
  expect(exportButton()).toBeOnTheScreen();
  expect(port.admit).not.toHaveBeenCalled();
  expect(port.writeAndClose).not.toHaveBeenCalled();
  expect(screen.queryByText('Copia BC3 guardada')).toBeNull();
});

it.each(['documento', 'sesión', 'cerrar', 'foco'])(
  'invalida durante el selector por %s',
  async (cause) => {
    const port = setup('budget');
    const picker = deferred<CopyDestination>();
    port.chooseDestination.mockReturnValue(picker.promise);
    await renderRouter('./app', { initialUrl: '/budgets/b1' });
    await press('Exportar BC3');
    await press('Confirmar precios');
    await press('Elegir destino y guardar');
    if (cause === 'documento')
      await act(async () =>
        useBudgetStore.setState(({ records }) => ({
          records: records.map((record) => ({ ...record, document: { ...record.document } })),
        })),
      );
    if (cause === 'sesión') await act(async () => port.rotate());
    if (cause === 'cerrar') await press('Cerrar exportación BC3');
    if (cause === 'foco') {
      await act(async () => router.push('/budgets/new'));
      await act(async () => router.back());
    }
    expect(port.revoke).toHaveBeenCalledTimes(1);
    await act(async () => picker.resolve(destination));
    expect(port.admit).not.toHaveBeenCalled();
    expect(port.writeAndClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Copia BC3 guardada')).toBeNull();
    expect(screen.queryByText('Antes de guardar la copia BC3')).toBeNull();
  },
);

it('no anuncia un cierre tardío después de cambiar el catálogo', async () => {
  const port = setup('catalog');
  const write = deferred<'closed'>();
  port.writeAndClose.mockReturnValue(write.promise);
  await renderRouter('./app', { initialUrl: '/menu/catalog' });
  await press('Exportar BC3');
  await press('Confirmar precios');
  await press('Elegir destino y guardar');
  expect(port.writeAndClose).toHaveBeenCalledTimes(1);
  await act(async () => useCatalogStore.setState({ conflict: true }));
  expect(port.revoke).toHaveBeenCalledTimes(1);
  await act(async () => write.resolve('closed'));
  expect(exportButton()).toBeNull();
  expect(screen.queryByText('Copia BC3 guardada')).toBeNull();
});

it('no ofrece una plantilla editada o desactualizada', async () => {
  setup('template');
  await renderRouter('./app', { initialUrl: '/menu/template/t1' });
  const name = await screen.findByLabelText('Nombre de la plantilla');
  const original = name.props.value as string;
  expect(exportButton()).toBeOnTheScreen();
  await fireEvent.changeText(name, 'Sin guardar');
  expect(exportButton()).toBeNull();
  await fireEvent.changeText(name, original);
  expect(exportButton()).toBeOnTheScreen();
  await act(async () =>
    useTemplateStore.setState(({ templates }) => ({
      templates: templates.map((template) => ({ ...template, revision: 4 })),
    })),
  );
  expect(exportButton()).toBeNull();
});

it('descarta la copia preparada al abrir el subeditor de la plantilla', async () => {
  const port = setup('template', null);
  await renderRouter('./app', { initialUrl: '/menu/template/t1' });
  await press('Exportar BC3');
  expect(screen.getByText('Antes de guardar la copia BC3')).toBeOnTheScreen();
  await press('Añadir capítulo');
  expect(screen.queryByRole('button', { name: 'Elegir destino y guardar' })).toBeNull();
  await press('Cancelar');
  expect(exportButton()).toBeOnTheScreen();
  expect(screen.queryByText('Antes de guardar la copia BC3')).toBeNull();
  expect(port.chooseDestination).not.toHaveBeenCalled();
});

it.each(['selector', 'escritura'])(
  'anuncia un fallo de %s como alerta sin éxito ni detalles privados',
  async (phase) => {
    const port = setup('budget', null);
    const failure = new Error('private: secret file name');
    if (phase === 'selector') port.chooseDestination.mockRejectedValueOnce(failure);
    else port.writeAndClose.mockRejectedValueOnce(failure);
    await renderRouter('./app', { initialUrl: '/budgets/b1' });
    await press('Exportar BC3');
    await press('Elegir destino y guardar');
    const message =
      phase === 'selector'
        ? 'No se ha podido abrir el destino de la copia BC3.'
        : 'No se ha podido confirmar el guardado BC3. Puede quedar una copia parcial en el destino.';
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByText(/secret file name|Copia BC3 guardada/)).toBeNull();
  },
);

it.each(['/budgets/new', '/menu/template/new'])(
  'no ofrece exportar un borrador en %s',
  async (initialUrl) => {
    setup('budget');
    await renderRouter('./app', { initialUrl });
    expect(exportButton()).toBeNull();
  },
);

it.each(['catalog', 'budget'] as const)(
  'no exporta mientras se guardan o fallan cambios en %s',
  async (kind) => {
    setup(kind);
    const key = kind === 'catalog' ? `catalog:${uid}/main` : `budget:${uid}/b1`;
    const initialUrl = kind === 'catalog' ? '/menu/catalog' : '/budgets/b1';
    await renderRouter('./app', { initialUrl });
    expect(exportButton()).toBeOnTheScreen();
    await act(async () => syncStatus(key, true));
    expect(exportButton()).toBeNull();
    await act(async () => syncStatus(key, false, new Error('test')));
    expect(exportButton()).toBeNull();
    await act(async () => syncStatus(key, false));
    expect(exportButton()).toBeOnTheScreen();
  },
);

it.each(['A→B→A', 'blur/refoco'])(
  'exige una revisión nueva tras %s, aunque el documento no cambie',
  async (transition) => {
    const port = setup('budget');
    await renderRouter('./app', { initialUrl: '/budgets' });
    await fireEvent.press(await screen.findByTestId('budget-row-b1'));
    await press('Exportar BC3');
    await press('Confirmar precios');
    expect(screen.getByText('Antes de guardar la copia BC3')).toBeOnTheScreen();
    if (transition === 'A→B→A') await act(async () => port.returnToSameUid());
    else {
      await act(async () => router.push('/budgets/b1/chapter'));
      await act(async () => router.back());
    }
    expect(screen.queryByRole('button', { name: 'Elegir destino y guardar' })).toBeNull();
    expect(port.chooseDestination).not.toHaveBeenCalled();
    await press('Exportar BC3');
    expect(screen.getByText(/PVP: 12\.500 EUR/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Elegir destino y guardar' })).toBeNull();
    await press('Confirmar precios');
    await press('Elegir destino y guardar');
    expect(await screen.findByText('Copia BC3 guardada')).toBeOnTheScreen();
    expect(port.chooseDestination).toHaveBeenCalledTimes(1);
  },
);

it('no ofrece exportar un borrador de solicitud ni abre el binding', async () => {
  setup('budget');
  await renderRouter('./app', { initialUrl: '/budgets' });
  await screen.findByTestId('budget-row-b1');
  await act(async () => {
    useBudgetStore.getState().startDraftFromLead({
      id: 'lead-copy',
      contact: { name: 'Cliente de la solicitud BC3' },
    });
    router.push('/budgets/new');
  });
  expect(useBudgetStore.getState().draft?.sourceLeadId).toBe('lead-copy');
  expect(exportButton()).toBeNull();
  expect(mockOpenCopy).not.toHaveBeenCalled();
  expect(mockLoadPort).not.toHaveBeenCalled();
});
