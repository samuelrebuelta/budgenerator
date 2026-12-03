import type { ComponentProps, PropsWithChildren } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { setNetworkOnline } from '@bg/app-core/network';
import { budgetCreationRecord } from '@bg/app-core/stores/budgetCreationJournal';
import type { ProtectedBudgetLocalState } from '@bg/app-core/stores/protectedBudgetDraft';
import { decodeBudgetDocument } from '@bg/domain/budget/documentSchema';
import { readBudgetContent, readBudgetRoot, recordFromStored } from '@bg/firebase-api/budget';
import type { CallableLike, FunctionsPort } from '@bg/firebase-api/functionsPort';
import type { ProtectedBudgetNewAttempt } from '@bg/firebase-api/protectedBudgetCreation';
import { newRootFields } from '@bg/firebase-api/storedDocument';
import { createProtectedBudgetCreation } from '../../../functions/src/budget/protectedCreation';
import { sampleDocument } from '../../../packages/domain/tests/fixtures';
import { memoryFirestore } from '../../../packages/firebase-api/tests/memoryFirestore';
import {
  ProtectedBudgetBinding,
  type ProtectedBudgetDependencies,
} from '../src/platform/protectedBudgetBinding';
import {
  coordinator,
  repositories,
  useBudgetStore,
  useCatalogStore,
  useUserStore,
} from '../src/state/stores';
import { emitAuthUser, fakeUser, setMockUser } from './helpers';

const mockPick = jest.fn();
const mockCaptureSave = jest.fn<void, [() => void]>();
const mockCaptureVat = jest.fn<void, [((text: string) => void) | undefined]>();
const mockCaptureAdjustment = jest.fn<void, [() => void]>();
jest.mock('../src/ui', () => {
  const ui = jest.requireActual<typeof import('../src/ui')>('../src/ui');
  return {
    ...ui,
    Button(props: ComponentProps<typeof ui.Button>) {
      if (props.label === 'Guardar presupuesto')
        mockCaptureSave(() => props.onPress?.(null as never));
      if (props.label === 'Aplicar descuento')
        mockCaptureAdjustment(() => props.onPress?.(null as never));
      return require('react').createElement(ui.Button, props);
    },
    TextField(props: ComponentProps<typeof ui.TextField>) {
      if (props.testID === 'budget-iva-rate') mockCaptureVat(props.onChangeText);
      return require('react').createElement(ui.TextField, props);
    },
  };
});
jest.mock('expo-file-system', () => ({
  File: { pickFileAsync: (...args: unknown[]) => mockPick(...args) },
  FileMode: { ReadOnly: 'r' },
}));

const uid = 'uid:protected';
const rootId = 'bg018_00000000000000000000000000000001';
const path = '/budgets/bc3-draft';

function bc3File(empty = false, extension = '') {
  const bytes = Buffer.from(
    [
      '~V|X|FIEBDC-3/2020|Prueba|Obra BC3|ANSI||2|',
      '~C|R##||Obra BC3|||0|',
      ...(empty
        ? ['~C|C#||Capítulo vacío|||0|', '~D|R##|C#\\1\\1\\|']
        : ['~C|P|ud|Una partida BC3|25||0|', '~D|R##|P\\1\\1\\|']),
      ...(extension ? [`~Z|${extension}|`] : []),
    ].join('\r\n'),
    'latin1',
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

function host() {
  const calls: string[] = [];
  const resolved: string[] = [];
  const access = { read: true, write: true };
  const listeners = new Set<() => void>();
  const locals = new Map<string, ProtectedBudgetLocalState>();
  const keyOf = (scope: { uid: string; draftKey: string }) =>
    JSON.stringify([scope.uid, scope.draftKey]);
  const key = keyOf({ uid, draftKey: 'budget:bc3' });
  const remote = new Map<string, unknown>([
    ['account', { uid, accountData: { plan: 'free' }, totalBudgetsCreated: 2 }],
  ]);
  let lose: string | null = null;
  let hold: Promise<void> | undefined;
  let deferWrite: Promise<void> | undefined;
  let rejectStatus = false;
  let rejectLocalUpdate = false;
  let issued = 0;
  const projectId = 'demo-bg018-protected-creation';
  const endpoints = { firestore: '127.0.0.1:58427', auth: '127.0.0.1:58423' };
  const service = createProtectedBudgetCreation({
    port: {
      async transaction(owner, run, beforePublish) {
        expect(owner).toBe(uid);
        const changes = new Map<string, unknown>();
        const result = await run({
          read: async (at) => remote.get(at.join('/')),
          stage({ at, mode, value }) {
            const key = at.join('/');
            if (mode === 'create') expect(remote.has(key)).toBe(false);
            changes.set(
              key,
              mode === 'patch' ? { ...(remote.get(key) as object), ...value } : value,
            );
          },
        });
        if (changes.size) {
          beforePublish();
          for (const [key, value] of changes) remote.set(key, value);
        }
        return result;
      },
    },
    codec: {
      decodeDraft: ({ uid, id, snapshot }) =>
        budgetCreationRecord({
          uid,
          draftKey: 'budget',
          attemptId: id,
          version: 1,
          phase: 'prepared',
          totalBudgetsCreatedBefore: 0,
          snapshot,
        }).document,
      root({ id, number, document, createdAt }) {
        return newRootFields(
          id,
          {
            ...document,
            business: {
              ...document.business,
              budgetNumber: document.business.budgetNumber.trim() || String(number),
            },
          },
          createdAt,
        );
      },
      async read(id, fields, chunks) {
        const root = readBudgetRoot(fields, id);
        if (!root || root.number <= 0) return null;
        const db = memoryFirestore();
        chunks.forEach((value, index) => {
          if (value) db.data.set(`${id}/content/${index}`, value as Record<string, unknown>);
        });
        const document = await readBudgetContent(db.sdk, db.reference(id), root, true);
        return document ? recordFromStored(root, document) : null;
      },
    },
    runtime: {
      endpoints,
      env: {
        FUNCTIONS_EMULATOR: 'true',
        GCLOUD_PROJECT: projectId,
        FIREBASE_CONFIG: JSON.stringify({ projectId }),
        FIRESTORE_EMULATOR_HOST: endpoints.firestore,
        FIREBASE_AUTH_EMULATOR_HOST: endpoints.auth,
        BG018_PROTECTED_CREATION_READ: projectId,
        BG018_PROTECTED_CREATION_WRITE: projectId,
      },
    },
    now: () => Date.parse('2026-11-30T12:00:00Z'),
    keyV1: Buffer.alloc(32, 7),
    issueIdentity: () => ({
      id: `bg018_${(++issued).toString().padStart(32, '0')}`,
      generation: `generation-${issued}`,
    }),
  });
  const functions: FunctionsPort = {
    httpsCallable<Request, Response>(name: string): CallableLike<Request, Response> {
      resolved.push(name);
      return async (input) => {
        calls.push(name);
        if (name === 'retryNew') {
          // Host-only contrast. The real authenticated/transactional binding does not exist.
          const attempt = input as ProtectedBudgetNewAttempt;
          const slot = remote.get('slot') as
            { from: typeof attempt.expected; commandId: string } | undefined;
          if (
            attempt.uid !== uid ||
            !slot ||
            slot.commandId !== attempt.commandId ||
            slot.from.phase !== attempt.expected.phase ||
            slot.from.generation !== attempt.expected.generation
          )
            return { data: { kind: 'stale' } as Response };
          return { data: (await service.status({ uid }, { uid })) as Response };
        }
        if (name !== 'status' && name !== 'newDraft' && name !== 'commit') throw Error(name);
        if (name === 'status' && rejectStatus) throw Error('Falló la consulta');
        const data = await service[name]({ uid }, input);
        if (lose === name) {
          lose = null;
          throw Error('Se perdió la respuesta después de publicar');
        }
        await hold;
        return { data: data as Response };
      };
    },
  };
  const binding: ProtectedBudgetDependencies = {
    transport: {
      functions,
      names: { status: 'status', newDraft: 'newDraft', commit: 'commit', retryNew: 'retryNew' },
      decodeDocument: decodeBudgetDocument,
    },
    guardMutation:
      (dispatch) =>
      async (...args) => {
        await deferWrite;
        return dispatch(...args);
      },
    readAccess: () => access,
    subscribeAccess(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    storage: {
      read: (scope) => locals.get(keyOf(scope)) ?? { copies: [] },
      update(scope, change) {
        if (rejectLocalUpdate) return false;
        const next = change(this.read(scope));
        if (!next) return false;
        locals.set(keyOf(scope), next);
        return true;
      },
    },
  };
  return {
    binding,
    service,
    calls,
    resolved,
    locals,
    key,
    remote,
    loseAck: (operation = 'commit') => {
      lose = operation;
    },
    holdResponse: (gate: Promise<void>) => {
      hold = gate;
    },
    holdWrite: (gate: Promise<void>) => {
      deferWrite = gate;
    },
    rejectStatus: () => {
      rejectStatus = true;
    },
    rejectLocalUpdate(value: boolean) {
      rejectLocalUpdate = value;
    },
    readOn(value: boolean) {
      access.read = value;
      for (const listener of listeners) listener();
    },
    writeOn(value: boolean) {
      access.write = value;
      for (const listener of listeners) listener();
    },
  };
}

const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));
const quota = () => useUserStore.getState().canCreateBudget;
const open = (initialUrl: string, value?: ProtectedBudgetDependencies) =>
  renderRouter('./app', {
    initialUrl,
    wrapper: ({ children }: PropsWithChildren) => (
      <ProtectedBudgetBinding value={value}>{children}</ProtectedBudgetBinding>
    ),
  });

beforeEach(() => {
  coordinator.resetSession(null);
  setNetworkOnline(true);
  setMockUser({ uid });
  jest.clearAllMocks();
  mockPick.mockReset();
});

afterEach(() => setNetworkOnline(true));

it.each(['sin binding', 'lectura OFF', 'con solicitud'])(
  'cierra la ruta protegida %s sin resolver ningún callable',
  async (scenario) => {
    const h = host();
    if (scenario === 'lectura OFF') h.readOn(false);
    await open(
      scenario === 'con solicitud' ? `${path}?leadId=lead-1` : path,
      scenario === 'sin binding' ? undefined : h.binding,
    );
    expect(
      await screen.findByText('El borrador protegido BC3 no está disponible.'),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Importar BC3' })).toBeNull();
    expect(h.resolved).toEqual([]);
    expect(useBudgetStore.getState().draft).toBeNull();
    expect(repositories.budget.createBudget).not.toHaveBeenCalled();
  },
);

it.each(['desde otra solicitud', 'copia eliminada'])(
  'recupera en 3/3 la misma raíz tras perder el ACK (%s)',
  async (scenario) => {
    const h = host();
    if (scenario === 'desde otra solicitud')
      jest.mocked(repositories.quoteEstimator.fetchLead).mockResolvedValueOnce({
        id: 'lead-1',
        schemaVersion: 2,
        contact: {
          name: 'Cliente de la solicitud',
          email: 'cliente@example.com',
          phone: '600111222',
        },
        selections: [],
        startTiming: 'oneToThreeMonths',
        estimate: { minimumCents: 10000, maximumCents: 15000, includesVat: false, currency: 'EUR' },
        createdAt: '2026-11-10T09:30:00.000Z',
        consentAt: '2026-11-10T09:30:00.000Z',
        privacyPolicyUrl: 'https://example.com/privacidad',
      });
    await open('/budgets', h.binding);
    const originalQuota = quota();
    const checkQuota = jest.fn(() => h.calls.includes('status'));
    await act(async () => useUserStore.setState({ canCreateBudget: checkQuota }));
    try {
      await press('Borrador protegido BC3');
      expect(screen).toHavePathname(path);
      await screen.findByRole('button', { name: 'Importar BC3' });
      expect(h.calls).toEqual(['status']);
      expect(checkQuota).not.toHaveBeenCalled();
      mockPick.mockResolvedValueOnce(bc3File());
      await press('Importar BC3');
      await press('Preparar borrador BC3');
      expect(await screen.findByText('Una partida BC3')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Importar BC3' })).toBeNull();
      await fireEvent.changeText(screen.getByTestId('budget-client-name'), 'Cliente enviado');
      h.loseAck();
      await press('Guardar presupuesto');
      expect(await screen.findByRole('button', { name: 'Consultar estado' })).toBeOnTheScreen();
      expect(h.calls).toEqual(['status', 'newDraft', 'commit']);
      expect(checkQuota).toHaveBeenCalledTimes(1);
      const live = h.locals.get(h.key);
      await act(async () => router.replace('/budgets'));
      let leadDraft: ReturnType<typeof useBudgetStore.getState>['draft'] = null;
      if (scenario === 'desde otra solicitud') {
        await act(async () => router.push('/leads/lead-1'));
        await fireEvent.press(await screen.findByTestId('lead-create-budget'));
        await waitFor(() => expect(screen).toHavePathname('/budgets/new'));
        leadDraft = useBudgetStore.getState().draft;
        expect(leadDraft?.sourceLeadId).toBe('lead-1');
      }
      checkQuota.mockReturnValue(false);
      const callsBeforeReplay = checkQuota.mock.calls.length;
      if (scenario === 'copia eliminada') h.locals.clear();
      if (scenario === 'desde otra solicitud') await act(async () => router.push(path));
      else await press('Borrador protegido BC3');
      await press('Abrir presupuesto guardado');
      expect(await screen.findByDisplayValue('Cliente enviado')).toBeOnTheScreen();
      expect(screen.getByTestId(`protected-budget-root-${rootId}`)).toBeOnTheScreen();
      expect(h.remote.get('account')).toMatchObject({
        totalBudgetsCreated: 3,
        lastCreatedBudgetId: rootId,
      });
      expect([...h.remote.keys()].filter((key) => key.startsWith('root/'))).toEqual([
        `root/${rootId}`,
      ]);
      expect(h.remote.get(`chunk/${rootId}/0`)).toMatchObject({ index: 0, revision: 1 });
      expect(h.remote.get(`root/${rootId}`)).not.toHaveProperty('sourceLeadId');
      expect(h.locals.get(h.key)).toEqual(scenario === 'copia eliminada' ? undefined : live);
      expect(h.calls).toEqual(['status', 'newDraft', 'commit', 'status']);
      expect(checkQuota).toHaveBeenCalledTimes(callsBeforeReplay);
      expect(useBudgetStore.getState().draft).toBe(leadDraft);
      expect(repositories.budget.createBudget).not.toHaveBeenCalled();
    } finally {
      await act(async () => useUserStore.setState({ canCreateBudget: originalQuota }));
    }
  },
);

it.each(['foco', 'Auth A→B→A', 'lectura OFF→ON', 'reset', 'destino'])(
  'invalida definitivamente un despacho en cola por %s',
  async (reason) => {
    const h = host();
    await open(path, h.binding);
    mockPick.mockResolvedValueOnce(bc3File());
    await press('Importar BC3');
    let release!: () => void;
    h.holdWrite(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    await press('Preparar borrador BC3');
    await waitFor(() => expect(h.locals.get(h.key)?.pendingNew).toBeDefined());
    await act(async () => {
      if (reason === 'foco') router.push('/menu/help');
      if (reason === 'Auth A→B→A') {
        emitAuthUser(fakeUser('otra'));
        emitAuthUser(fakeUser(uid));
      }
      if (reason === 'lectura OFF→ON') {
        h.readOn(false);
        h.readOn(true);
      }
      if (reason === 'reset') coordinator.resetSession(null);
      if (reason === 'destino') router.setParams({ leadId: 'lead-1' });
    });
    if (reason === 'foco') await waitFor(() => expect(screen).toHavePathname('/menu/help'));
    await act(async () => release());
    expect(h.calls).not.toContain('newDraft');
    expect(h.resolved).not.toContain('newDraft');
    expect(screen.queryByText('Una partida BC3')).toBeNull();
    expect(h.locals.get(h.key)?.pendingNew).toBeDefined();
  },
);

it('contrasta la preparación perdida sin reservar otra, ni sustituir sus bytes', async () => {
  const h = host();
  await open(path, h.binding);
  h.loseAck('newDraft');
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await press('Consultar estado');
  expect(screen.queryByRole('button', { name: 'Importar BC3' })).toBeNull();
  const pending = h.locals.get(h.key)?.pendingNew;
  expect(pending?.snapshot).toContain('Una partida BC3');
  await press('Comprobar preparación anterior');
  expect(await screen.findByText('Una partida BC3')).toBeOnTheScreen();
  expect(h.locals.get(h.key)?.copies[0]).toMatchObject({ id: rootId, snapshot: pending?.snapshot });
  expect(h.calls).toEqual(['status', 'newDraft', 'status', 'retryNew']);
  expect(repositories.budget.createBudget).not.toHaveBeenCalled();
});

it('conserva una edición posterior sin aplicarla a la raíz confirmada y abre con escritura OFF', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await fireEvent.changeText(await screen.findByTestId('budget-client-name'), 'Cliente enviado');
  let release!: () => void;
  h.holdResponse(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  await press('Guardar presupuesto');
  await waitFor(() => expect(h.remote.get('account')).toMatchObject({ totalBudgetsCreated: 3 }));
  await fireEvent.changeText(screen.getByTestId('budget-client-name'), 'Edición pendiente');
  expect(screen.getByDisplayValue('Edición pendiente')).toBeOnTheScreen();
  await act(async () => {
    h.writeOn(false);
    release();
  });
  await press('Abrir presupuesto guardado');
  expect(await screen.findByDisplayValue('Cliente enviado')).toBeOnTheScreen();
  const copy = h.locals.get(h.key)?.copies[0];
  expect(copy?.id).toBe(rootId);
  expect(copy?.snapshot).toContain('Edición pendiente');
  expect(copy?.sent?.snapshot).toContain('Cliente enviado');
  expect(
    screen.queryByRole('button', {
      name: /Editar capítulo|Añadir|Crear paso a paso|Guardar presupuesto/,
    }),
  ).toBeNull();
  expect(h.calls).toEqual(['status', 'newDraft', 'commit']);
});

it('no reutiliza una vista previa ligada a una consulta anterior', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await screen.findByRole('button', { name: 'Preparar borrador BC3' });
  await press('Consultar estado');
  await waitFor(() => expect(h.calls).toEqual(['status', 'status']));
  const prepare = screen.queryByRole('button', { name: 'Preparar borrador BC3' });
  if (prepare) await fireEvent.press(prepare);
  expect(h.calls).toEqual(['status', 'status']);
  expect(h.locals.has(h.key)).toBe(false);
});

it('un fallo de status no abre el editor ordinario ni permite preparar otro archivo', async () => {
  const h = host();
  h.rejectStatus();
  await open(path, h.binding);
  expect(await screen.findByText(/No se ha podido confirmar el estado/)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Importar BC3' })).toBeNull();
  expect(useBudgetStore.getState().draft).toBeNull();
  expect(repositories.budget.createBudget).not.toHaveBeenCalled();
  expect(h.calls).toEqual(['status']);
});

it('un capítulo vacío bloquea la preparación y no llega a resolver newDraft', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File(true));
  await press('Importar BC3');
  expect(await screen.findByText('No hay partidas que importar')).toBeOnTheScreen();
  const prepare = screen.getByRole('button', { name: 'Preparar borrador BC3' });
  expect(prepare).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent(/No hay partidas que importar/);
  await fireEvent.press(prepare);
  expect(h.resolved).toEqual(['status']);
  expect(h.locals.has(h.key)).toBe(false);
});

it.each(['límite', 'CAS'] as const)(
  'conserva el dato rechazado por %s y no publica la versión anterior',
  async (reason) => {
    const h = host();
    await open(path, h.binding);
    mockPick.mockResolvedValueOnce(bc3File());
    await press('Importar BC3');
    await press('Preparar borrador BC3');
    await screen.findByText('Una partida BC3');
    const pressBeforeError = mockCaptureSave.mock.calls.at(-1)?.[0];
    expect(pressBeforeError).toBeDefined();
    const before = h.locals.get(h.key);
    const rejected = reason === 'límite' ? 'Á'.repeat(201) : 'Cambio no confirmado';
    h.rejectLocalUpdate(reason === 'CAS');
    await fireEvent.changeText(screen.getByTestId('budget-client-name'), rejected);
    expect(screen.getByTestId('budget-client-name')).toHaveProp('value', rejected);
    expect(screen.getByRole('alert')).toHaveTextContent(/cliente/i);
    expect(screen.getByRole('button', { name: 'Guardar presupuesto' })).toBeDisabled();
    await act(async () => pressBeforeError?.());
    expect(h.calls).toEqual(['status', 'newDraft']);
    expect(h.locals.get(h.key)).toBe(before);
    h.rejectLocalUpdate(false);
    if (reason === 'límite') {
      await fireEvent.changeText(screen.getByTestId('budget-client-name'), 'Nombre corregido');
      expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('Nombre corregido');
    } else {
      await press('Descartar cambios rechazados');
      expect(screen.getByTestId('budget-client-name')).not.toHaveProp('value', rejected);
      expect(h.locals.get(h.key)).toBe(before);
    }
    expect(screen.getByRole('button', { name: 'Guardar presupuesto' })).toBeEnabled();
    expect(h.calls).toEqual(['status', 'newDraft']);
  },
);

it('edita una partida y añade un capítulo por las hojas protegidas sin recargar status', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await screen.findByRole('button', { name: 'Guardar presupuesto' });
  const previousSave = mockCaptureSave.mock.calls.at(-1)?.[0];
  expect(previousSave).toBeDefined();
  await press('Añadir capítulo');
  expect(screen).toHavePathname(`${path}/chapter`);
  await act(async () => previousSave?.());
  expect(h.calls).toEqual(['status', 'newDraft']);
  await fireEvent.press(await screen.findByRole('tab', { name: /personalizad/i }));
  await fireEvent.changeText(screen.getByTestId('chapter-custom-name'), 'Instalaciones');
  await fireEvent.press(screen.getByTestId('chapter-add'));
  await waitFor(() => expect(screen).toHavePathname(path));
  expect(await screen.findByText('INSTALACIONES')).toBeOnTheScreen();
  await act(async () => previousSave?.());
  expect(h.calls).toEqual(['status', 'newDraft']);
  await fireEvent.press(await screen.findByRole('button', { name: /Capítulo Instalaciones/ }));
  await fireEvent.changeText(await screen.findByTestId('chapter-name'), 'Instalaciones nuevas');
  await press('Hecho');
  expect(await screen.findByText('INSTALACIONES NUEVAS')).toBeOnTheScreen();
  await fireEvent.press(await screen.findByRole('button', { name: /Una partida BC3/ }));
  expect(screen).toHavePathname(`${path}/item`);
  await fireEvent.changeText(await screen.findByTestId('item-description'), 'Partida corregida');
  const alerts = jest.spyOn(Alert, 'alert');
  try {
    await fireEvent.press(screen.getByTestId('item-delete'));
    const lateDelete = alerts.mock.calls
      .at(-1)?.[2]
      ?.find((button) => button.style === 'destructive');
    expect(lateDelete).toBeDefined();
    await fireEvent.press(screen.getByTestId('item-done'));
    await waitFor(() => expect(screen).toHavePathname(path));
    await act(async () => lateDelete?.onPress?.());
    expect(await screen.findByText('Partida corregida')).toBeOnTheScreen();
    expect(h.calls).toEqual(['status', 'newDraft']);
    expect(useBudgetStore.getState().draft).toBeNull();
    await press('Guardar presupuesto');
    await press('Abrir presupuesto guardado');
    expect(await screen.findByText('Partida corregida')).toBeOnTheScreen();
    expect(h.calls).toEqual(['status', 'newDraft', 'commit']);
  } finally {
    alerts.mockRestore();
  }
});

it('anexa estructura desde el catálogo sin tocar el store de presupuestos ordinario', async () => {
  const h = host();
  await open(path, h.binding);
  await act(async () =>
    useCatalogStore.setState({
      record: {
        id: 'main',
        revision: 1,
        createdAt: '',
        updatedAt: '',
        document: sampleDocument('catalog'),
      },
    }),
  );
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await press('Crear paso a paso');
  expect(screen).toHavePathname(`${path}/structure`);
  await fireEvent.press(await screen.findByRole('checkbox', { name: 'Pintura' }));
  await press('Continuar');
  await fireEvent.press(await screen.findByRole('checkbox', { name: 'Original' }));
  await fireEvent.changeText(screen.getByLabelText('Cantidad para Original'), '3');
  await press('Continuar');
  await press('Crear estructura');
  await waitFor(() => expect(screen).toHavePathname(path));
  expect(await screen.findByText('Original')).toBeOnTheScreen();
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('Original');
  expect(h.calls).toEqual(['status', 'newDraft']);
  expect(useBudgetStore.getState().draft).toBeNull();
  expect(repositories.budget.saveBudget).not.toHaveBeenCalled();
});

it('no elimina la última partida ni cierra la hoja si no se escribió el borrador', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await fireEvent.press(await screen.findByRole('button', { name: /Una partida BC3/ }));
  const alerts = jest.spyOn(Alert, 'alert');
  try {
    const stored = h.locals.get(h.key);
    await fireEvent.press(await screen.findByTestId('item-delete'));
    const confirm = alerts.mock.calls.at(-1)?.[2]?.find((button) => button.style === 'destructive');
    expect(confirm).toBeDefined();
    await act(async () => confirm?.onPress?.());
    expect(alerts).toHaveBeenLastCalledWith(
      'Cambio sin guardar',
      'El borrador debe tener al menos una partida.',
    );
    expect(screen).toHavePathname(`${path}/item`);
    expect(h.locals.get(h.key)).toBe(stored);
    expect(h.calls).toEqual(['status', 'newDraft']);
  } finally {
    alerts.mockRestore();
  }
});

it('cerrar y reabrir la lectura no reactiva una confirmación de una hoja', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await fireEvent.press(await screen.findByRole('button', { name: /Una partida BC3/ }));
  const alerts = jest.spyOn(Alert, 'alert');
  try {
    await fireEvent.press(await screen.findByTestId('item-delete'));
    const late = alerts.mock.calls.at(-1)?.[2]?.find((button) => button.style === 'destructive');
    expect(late).toBeDefined();
    const stored = h.locals.get(h.key);
    await act(async () => {
      h.readOn(false);
      h.readOn(true);
    });
    await act(async () => late?.onPress?.());
    expect(
      await screen.findByText('Esta hoja del borrador protegido BC3 no está disponible.'),
    ).toBeOnTheScreen();
    expect(alerts).toHaveBeenCalledTimes(1);
    expect(h.locals.get(h.key)).toBe(stored);
    expect(h.calls).toEqual(['status', 'newDraft']);
  } finally {
    alerts.mockRestore();
  }
});

it('consulta un conflicto CAS real y solo reaplica explícitamente sobre la misma copia revisada', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await screen.findByTestId('budget-client-name');
  const scope = { uid, draftKey: 'budget:bc3' } as const;
  expect(
    h.binding.storage.update(scope, (state) => ({
      ...state,
      copies: state.copies.map((copy) => {
        const live = JSON.parse(copy.snapshot);
        live.document.business.address = 'Dirección de la otra instancia';
        return { ...copy, editRevision: copy.editRevision + 1, snapshot: JSON.stringify(live) };
      }),
    })),
  ).toBe(true);
  await fireEvent.changeText(screen.getByTestId('budget-client-name'), 'Nombre pendiente');
  const changed = h.locals.get(h.key);
  expect(screen.getByRole('button', { name: 'Consultar estado' })).toBeEnabled();
  await press('Consultar estado');
  await screen.findByDisplayValue('Dirección de la otra instancia');
  expect(screen.getByTestId('budget-client-name')).toHaveProp('value', 'Nombre pendiente');
  expect(screen.getByRole('button', { name: 'Guardar presupuesto' })).toBeDisabled();
  expect(h.locals.get(h.key)).toBe(changed);
  await press('Reaplicar cambios rechazados');
  expect(screen.getByRole('button', { name: 'Guardar presupuesto' })).toBeEnabled();
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('Nombre pendiente');
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('Dirección de la otra instancia');
  expect(h.calls).toEqual(['status', 'newDraft', 'status']);
});

it.each(['guardado', 'error de consulta'] as const)(
  'conserva el valor rechazado al llegar la respuesta pendiente: %s',
  async (outcome) => {
    const h = host();
    await open(path, h.binding);
    mockPick.mockResolvedValueOnce(bc3File());
    await press('Importar BC3');
    await press('Preparar borrador BC3');
    await fireEvent.changeText(
      await screen.findByTestId('budget-client-name'),
      'Versión persistida',
    );
    let release!: () => void;
    h.holdResponse(
      new Promise<void>((resolve, reject) => {
        release = outcome === 'guardado' ? resolve : () => reject(new Error('Sin conexión'));
      }),
    );
    await press(outcome === 'guardado' ? 'Guardar presupuesto' : 'Consultar estado');
    await waitFor(() => expect(h.calls).toHaveLength(3));
    h.rejectLocalUpdate(true);
    await fireEvent.changeText(
      screen.getByTestId('budget-client-name'),
      'Texto rechazado posterior',
    );
    await act(async () => release());
    expect(await screen.findByText(/Texto rechazado posterior/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Reaplicar cambios rechazados' })).toBeNull();
    if (outcome === 'guardado') {
      h.rejectLocalUpdate(false);
      await press('Abrir presupuesto guardado');
      expect(await screen.findByDisplayValue('Versión persistida')).toBeOnTheScreen();
      expect(screen.getByText(/Texto rechazado posterior/)).toBeOnTheScreen();
    }
  },
);

it('IVA y ajuste del borrador protegido no escriben nunca el ordinario ni la raíz confirmada', async () => {
  const h = host();
  await open(path, h.binding);
  await act(async () =>
    useBudgetStore
      .getState()
      .startDraftFromLead({ id: 'lead-iva', contact: { name: 'Solicitud' } }),
  );
  const ordinary = useBudgetStore.getState().draft;
  expect(ordinary?.sourceLeadId).toBe('lead-iva');
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  const vat = await screen.findByTestId('budget-iva-rate');
  const capturedVat = mockCaptureVat.mock.calls.at(-1)?.[0];
  expect(vat).toHaveProp('editable', true);
  await fireEvent.changeText(vat, '21');
  await press('Añadir descuento');
  await fireEvent.changeText(screen.getByLabelText('Porcentaje'), '10');
  await press('Aplicar descuento');
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('"ivaRate":0.21');
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('"multiplier":0.9');
  await press('Quitar descuento');
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).not.toContain('"adjustment"');
  await press('Guardar presupuesto');
  await press('Abrir presupuesto guardado');
  expect(await screen.findByTestId('budget-iva-rate')).toHaveProp('editable', false);
  expect(mockCaptureVat.mock.calls.at(-1)?.[0]).toBeUndefined();
  await act(async () => capturedVat?.('35'));
  expect(useBudgetStore.getState().draft).toBe(ordinary);
  expect(repositories.budget.saveBudget).not.toHaveBeenCalled();
});

it('el cambio de IVA invalida la confirmación del ajuste y exige revisarlo sin perder el formulario', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await press('Añadir descuento');
  await fireEvent.changeText(screen.getByLabelText('Porcentaje'), '12,5');
  await fireEvent.changeText(screen.getByLabelText('Motivo (opcional)'), 'Acuerdo previo');
  await fireEvent.changeText(screen.getByTestId('budget-iva-rate'), '21');
  const obsolete = mockCaptureAdjustment.mock.calls.at(-1)?.[0];
  await press('Aplicar descuento');
  expect(screen.getByRole('alert')).toHaveTextContent(/presupuesto ha cambiado/i);
  expect(screen.getByLabelText('Porcentaje')).toHaveDisplayValue('12,5');
  expect(screen.getByLabelText('Motivo (opcional)')).toHaveDisplayValue('Acuerdo previo');
  expect(screen.getByRole('button', { name: 'Aplicar descuento' })).toBeDisabled();
  await press('Revisar ajuste actualizado');
  await act(async () => obsolete?.());
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).not.toContain('"adjustment"');
  expect(screen.getByLabelText('Porcentaje')).toHaveDisplayValue('12,5');
  expect(screen.getByLabelText('Motivo (opcional)')).toHaveDisplayValue('Acuerdo previo');
  await press('Aplicar descuento');
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('"multiplier":0.875');
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('Acuerdo previo');
  expect(h.locals.get(h.key)?.copies[0]?.snapshot).toContain('"ivaRate":0.21');
  expect(h.calls).toEqual(['status', 'newDraft']);
});

it('una confirmación renovada no muta tras perder la sesión', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await press('Añadir descuento');
  await fireEvent.changeText(screen.getByLabelText('Porcentaje'), '12');
  await fireEvent.changeText(screen.getByTestId('budget-iva-rate'), '21');
  await press('Aplicar descuento');
  await press('Revisar ajuste actualizado');
  const newConfirmation = mockCaptureAdjustment.mock.calls.at(-1)?.[0];
  expect(newConfirmation).toBeDefined();
  const before = h.locals.get(h.key);
  await act(async () => {
    emitAuthUser(fakeUser('otra'));
    emitAuthUser(fakeUser(uid));
    newConfirmation?.();
  });
  expect(h.locals.get(h.key)).toBe(before);
  expect(h.calls).toEqual(['status', 'newDraft']);
});

it('permite editar el borrador activo offline incluso desde una hoja y no congela ni guarda hasta otro gesto', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await screen.findByTestId('budget-client-name');
  const staleSave = mockCaptureSave.mock.calls.at(-1)?.[0];
  await act(async () => setNetworkOnline(false));
  await fireEvent.press(await screen.findByRole('button', { name: /Una partida BC3/ }));
  await fireEvent.changeText(await screen.findByTestId('item-description'), 'Partida sin red');
  await fireEvent.press(screen.getByTestId('item-done'));
  expect(await screen.findByText('Partida sin red')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Guardar presupuesto' })).toBeDisabled();
  await act(async () => staleSave?.());
  expect(h.locals.get(h.key)?.copies[0]?.sent).toBeUndefined();
  expect(h.calls).toEqual(['status', 'newDraft']);
  await act(async () => setNetworkOnline(true));
  expect(h.calls).toEqual(['status', 'newDraft']);
  await press('Guardar presupuesto');
  await press('Abrir presupuesto guardado');
  expect(await screen.findByText('Partida sin red')).toBeOnTheScreen();
  expect(h.calls).toEqual(['status', 'newDraft', 'commit']);
});

it.each([
  ['newDraft', false],
  ['commit', false],
  ['commit', true],
] as const)(
  'no despacha %s si pierde la red en la cola, incluso si al liberarla ya se reconectó (%s)',
  async (operation, reconnected) => {
    const h = host();
    await open(path, h.binding);
    mockPick.mockResolvedValueOnce(bc3File());
    await press('Importar BC3');
    if (operation === 'commit') {
      await press('Preparar borrador BC3');
      await screen.findByRole('button', { name: 'Guardar presupuesto' });
    }
    let release!: () => void;
    h.holdWrite(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    await press(operation === 'commit' ? 'Guardar presupuesto' : 'Preparar borrador BC3');
    await waitFor(() =>
      expect(
        operation === 'commit'
          ? h.locals.get(h.key)?.copies[0]?.sent
          : h.locals.get(h.key)?.pendingNew,
      ).toBeDefined(),
    );
    await act(async () => {
      setNetworkOnline(false);
      if (reconnected) setNetworkOnline(true);
      release();
    });
    expect(h.resolved).not.toContain(operation);
    expect(h.locals.get(h.key)?.pendingNew).toBeUndefined();
    expect(h.locals.get(h.key)?.copies[0]?.sent).toBeUndefined();
    await act(async () => setNetworkOnline(true));
    expect(h.calls).not.toContain(operation);
    await press(operation === 'commit' ? 'Guardar presupuesto' : 'Preparar borrador BC3');
    await waitFor(() => expect(h.calls.filter((call) => call === operation)).toHaveLength(1));
  },
);

it('no ofrece reaplicar la cabecera rechazada cuando status activa otra generación', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File());
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  await fireEvent.changeText(await screen.findByTestId('budget-client-name'), 'Á'.repeat(201));
  const current = h.locals.get(h.key)?.copies[0];
  expect(current).toBeDefined();
  const advanced = await h.service.newDraft(
    { uid },
    {
      uid,
      expected: { phase: 'ready', generation: current!.generation },
      commandId: 'other-editor',
    },
  );
  expect(advanced.kind).toBe('ready');
  if (advanced.kind !== 'ready') throw Error('Expected another activation');
  const next = { ...current!, id: advanced.id, generation: advanced.head.generation };
  h.locals.set(h.key, { copies: [current!, next] });
  await press('Consultar estado');
  expect(await screen.findByText(/Nombre del cliente: Á{20}/)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Reaplicar cambios rechazados' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Guardar presupuesto' })).toBeDisabled();
  expect(h.locals.get(h.key)?.copies[1]).toBe(next);
});

it('distingue el límite de documento canónico del archivo de 8 MB y conserva la previa', async () => {
  const h = host();
  await open(path, h.binding);
  mockPick.mockResolvedValueOnce(bc3File(false, 'x'.repeat(7_300_000)));
  await press('Importar BC3');
  await press('Preparar borrador BC3');
  expect(await screen.findByText(/documento supera .*7,2 MB.*ocho bloques/i)).toBeOnTheScreen();
  expect(screen.getByText(/\d+ capítulos · 1 partidas/)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Preparar borrador BC3' })).toBeDisabled();
  expect(h.resolved).toEqual(['status']);
  expect(h.locals.has(h.key)).toBe(false);
});
