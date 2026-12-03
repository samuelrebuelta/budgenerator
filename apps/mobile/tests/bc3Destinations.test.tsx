import { Alert } from 'react-native';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { budgetRecord } from '../../../packages/domain/tests/fixtures';
import { mmkvDraftStorage } from '../src/platform/draftStorage';
import { coordinator, repositories, useBudgetStore } from '../src/state/stores';
import { setMockUser } from './helpers';

const mockPick = jest.fn();
jest.mock('../src/platform/firebase', () => ({
  ...jest.requireActual('../src/platform/firebase'),
  isOrdinaryBudgetCreationEnabled: () => true,
}));
jest.mock('expo-file-system', () => ({
  File: { pickFileAsync: (...args: unknown[]) => mockPick(...args) },
  FileMode: { ReadOnly: 'r' },
}));

const uid = 'bc3-destinations';
const key = `cimbra-draft:${uid}:budget`;
const leadKey = `${key}:lead:lead-1`;
const optIn = process.env.EXPO_PUBLIC_BG018_BC3_DEMO;
const create = jest.mocked(repositories.template.createTemplate);
const submit = jest.mocked(repositories.budget.createBudget);

const previousDraft = () =>
  JSON.stringify({
    id: '',
    revision: 0,
    number: 0,
    createdAt: '',
    updatedAt: '',
    document: budgetRecord().document,
  });

function file() {
  const bytes = Uint8Array.from(
    [
      '~V|X|FIEBDC-3/2020|Prueba|Obra BC3|ANSI||2|',
      '~C|R##||Obra BC3|||0|',
      '~C|P|ud|Una partida BC3|25||0|',
      '~D|R##|P\\1\\1\\|',
    ].join('\r\n'),
    (character) => character.charCodeAt(0),
  );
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
      close() {},
    }),
  };
}

const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));
const open = async (url: string) => renderRouter('./app', { initialUrl: url });
const pick = async () => {
  mockPick.mockResolvedValueOnce(file());
  await press('Importar BC3');
};

beforeEach(() => {
  process.env.EXPO_PUBLIC_BG018_BC3_DEMO = 'true';
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid });
  mmkvDraftStorage.removeItem(key, uid);
  mmkvDraftStorage.removeItem(leadKey, uid);
  jest.clearAllMocks();
  mockPick.mockReset();
});

afterEach(() => {
  if (optIn === undefined) delete process.env.EXPO_PUBLIC_BG018_BC3_DEMO;
  else process.env.EXPO_PUBLIC_BG018_BC3_DEMO = optIn;
  setNetworkOnline(true);
  jest.restoreAllMocks();
});

it.each(['/budgets', '/menu/templates'])('no ofrece BC3 en %s sin el opt-in', async (url) => {
  delete process.env.EXPO_PUBLIC_BG018_BC3_DEMO;
  await open(url);
  expect(screen.queryByRole('button', { name: 'Importar BC3' })).toBeNull();
});

it('confirma antes de reemplazar un borrador no hidratado y deja intacta una solicitud', async () => {
  const previous = previousDraft();
  await open('/budgets');
  mmkvDraftStorage.setItem(key, previous);
  mmkvDraftStorage.setItem(leadKey, previous);
  expect(useBudgetStore.getState().draft).toBeNull();
  const dialog = jest.spyOn(Alert, 'alert');
  await pick();
  await press('Abrir como borrador');
  const buttons = dialog.mock.calls.at(-1)?.[2];
  expect(buttons?.some((button) => button.text === 'Reemplazar borrador')).toBe(true);
  expect(mmkvDraftStorage.getItem(key)).toBe(previous);
  await act(async () => buttons?.find((button) => button.style === 'cancel')?.onPress?.());
  expect(mmkvDraftStorage.getItem(key)).toBe(previous);
  expect(screen).toHavePathname('/budgets');
  await press('Cerrar importación BC3');
  await pick();
  await press('Abrir como borrador');
  await act(async () => setNetworkOnline(false));
  await act(async () =>
    dialog.mock.calls
      .at(-1)?.[2]
      ?.find((button) => button.text === 'Reemplazar borrador')
      ?.onPress?.(),
  );
  await waitFor(() => expect(screen).toHavePathname('/budgets/new'));
  expect(useBudgetStore.getState().draftDirty).toBe(true);
  expect(useBudgetStore.getState().draft?.sourceLeadId).toBeUndefined();
  expect(mmkvDraftStorage.getItem(key)).not.toBe(previous);
  expect(mmkvDraftStorage.getItem(leadKey)).toBe(previous);
  expect(submit).not.toHaveBeenCalled();
});

it.each(['foco', 'UID', 'borrador'])(
  'un reemplazo pendiente no navega si cambia %s',
  async (change) => {
    await open('/budgets');
    const previous = previousDraft();
    mmkvDraftStorage.setItem(key, previous);
    const dialog = jest.spyOn(Alert, 'alert');
    await pick();
    await press('Abrir como borrador');
    const replace = dialog.mock.calls
      .at(-1)?.[2]
      ?.find((button) => button.text === 'Reemplazar borrador');
    expect(replace).toBeDefined();
    if (change === 'foco') await act(async () => router.push('/menu/help'));
    if (change === 'UID') setMockUser({ uid: 'otra-cuenta' });
    if (change === 'borrador') await act(async () => useBudgetStore.getState().startDraft());
    const current = mmkvDraftStorage.getItem(key);
    await act(async () => replace?.onPress?.());
    expect(screen).not.toHavePathname('/budgets/new');
    expect(mmkvDraftStorage.getItem(key)).toBe(current);
    expect(submit).not.toHaveBeenCalled();
  },
);

it('muestra el nombre y exige confirmar la plantilla; reintenta el mismo documento e ID tras fallo ambiguo', async () => {
  await open('/menu/templates');
  await act(async () => useBudgetStore.getState().startDraft());
  const draft = useBudgetStore.getState().draft;
  create.mockRejectedValueOnce({ code: 'unavailable' });
  await pick();
  await press('Revisar nombre y crear');
  expect(await screen.findByText('Obra BC3')).toBeOnTheScreen();
  expect(create).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(false));
  await press('Crear plantilla BC3');
  expect(create).not.toHaveBeenCalled();
  await act(async () => setNetworkOnline(true));
  await press('Reintentar creación');
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(screen).toHavePathname('/menu/templates');
  await press('Reintentar creación');
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  const [, id, document] = create.mock.calls[0]!;
  expect(create.mock.calls[1]?.slice(0, 3)).toEqual([uid, id, document]);
  await waitFor(() => expect(screen).toHavePathname(`/menu/template/${id}`));
  expect(useBudgetStore.getState().draft).toBe(draft);
  expect(submit).not.toHaveBeenCalled();
});

it('una respuesta de plantilla después de cerrar no navega', async () => {
  await open('/menu/templates');
  let resolve!: (value: Awaited<ReturnType<typeof create>>) => void;
  create.mockReturnValueOnce(
    new Promise((settle) => {
      resolve = settle;
    }),
  );
  await pick();
  await press('Revisar nombre y crear');
  await press('Crear plantilla BC3');
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  const [, id, document] = create.mock.calls[0]!;
  await press('Cerrar confirmación de plantilla');
  await act(async () => resolve({ id, document, revision: 1, createdAt: '', updatedAt: '' }));
  expect(screen).toHavePathname('/menu/templates');
});
