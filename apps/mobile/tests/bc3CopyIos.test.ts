import { parseBc3 } from '@bg/domain/bc3';
import { createBc3CopyController } from '../src/platform/bc3Copy.internal';
import { createIosBc3CopyPort, type Bc3CopyIosNative } from '../src/platform/bc3CopyIos.internal';

const lease = 'AAAAAAAA-AAAA-4AAA-AAAA-AAAAAAAAAAAA';
const token = 'BBBBBBBB-BBBB-4BBB-BBBB-BBBBBBBBBBBB';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function scenario() {
  const native = {
    reserve: jest.fn().mockReturnValue(lease),
    choose: jest.fn().mockResolvedValue({ status: 'selected', token }),
    write: jest.fn().mockResolvedValue('completed'),
    isCurrent: jest.fn().mockReturnValue(true),
    revoke: jest.fn().mockReturnValue(true),
    isCopyEnabled: jest.fn().mockReturnValue(true),
    copyRetirementStatus: jest.fn().mockReturnValue('drained'),
    fenceCopyProcess: jest.fn().mockReturnValue('unknown'),
    processRetirementStatus: jest.fn().mockReturnValue('unknown'),
  } satisfies Bc3CopyIosNative;
  const binding = createIosBc3CopyPort(native);
  const session = { uid: 'qa-a', revision: 1 };
  const scope = {
    uid: session.uid,
    sessionRevision: 1,
    documentId: 'budget/qa',
    documentRevision: 1,
  };
  const document = parseBc3(
    Uint8Array.from(
      '~V|X|FIEBDC-3/2020|Prueba|Obra\\COSTE\\VENTA|ANSI||2|\r\n~C|R##||Obra|||0|\r\n~C|P|ud|Partida|987654.32\\12.50||0|\r\n~D|R##|P\\1\\1\\|',
      (c) => c.charCodeAt(0),
    ),
    { target: 'budget' },
  ).document!;
  const controller = createBc3CopyController(binding.port, () => session);
  const save = () => {
    const prepared = controller.prepare(document, {
      name: 'Obra / propia',
      scope,
      current: () => ({ document, id: scope.documentId, revision: 1 }),
    });
    return controller.save(prepared, prepared.warnings);
  };
  return { native, binding, controller, save };
}

it('cruza el bridge solo con capacidades opacas, basename saneado y BC3 de venta', async () => {
  const { native, save } = scenario();
  await expect(save()).resolves.toBe('saved');
  expect(native.reserve).toHaveBeenCalledWith();
  expect(native.choose).toHaveBeenCalledWith(lease);
  expect(native.write).toHaveBeenCalledWith(
    lease,
    token,
    'Obra-propia.bc3',
    expect.any(Uint8Array),
  );
  const bytes = native.write.mock.calls[0]![3] as Uint8Array;
  expect(String.fromCharCode(...bytes)).toContain('12.50');
  expect(String.fromCharCode(...bytes)).not.toMatch(/COSTE|987654/);
  expect(native.revoke).toHaveBeenCalledWith(lease);
});

it('no escribe al cancelar y no admite una ruta como token', async () => {
  const { native, save } = scenario();
  native.choose.mockResolvedValueOnce({ status: 'cancelled' });
  await expect(save()).resolves.toBe('cancelled');
  native.choose.mockResolvedValueOnce({ status: 'selected', token: 'file:///qa' });
  await expect(save()).rejects.toThrow(/destino/i);
  expect(native.write).not.toHaveBeenCalled();
});

it('revoca sin esperar al picker al perder foco y no consume una selección que llega tarde', async () => {
  const { native, binding, save } = scenario();
  const pending = deferred<Awaited<ReturnType<Bc3CopyIosNative['choose']>>>();
  native.choose.mockReturnValueOnce(pending.promise);
  const result = save();
  binding.invalidate();
  expect(native.revoke).toHaveBeenCalledWith(lease);
  pending.resolve({ status: 'selected', token });
  await expect(result).rejects.toThrow();
  await expect(save()).rejects.toThrow();
  expect(native.reserve).toHaveBeenCalledTimes(1);
  expect(native.write).not.toHaveBeenCalled();
});

it('no presenta un completed tardío como guardado tras invalidar la sesión', async () => {
  const { native, controller, save } = scenario();
  const writing = deferred<void>();
  const pending = deferred<'completed'>();
  native.write.mockImplementationOnce(() => {
    writing.resolve();
    return pending.promise;
  });
  const result = save();
  await writing.promise;
  controller.revokeUid('qa-a');
  expect(native.revoke).toHaveBeenCalledWith(lease);
  pending.resolve('completed');
  await expect(result).rejects.toThrow(/sesi[oó]n/i);
});

it('descarta el resultado encolado si el módulo revocó el contexto en background', async () => {
  const { native, save } = scenario();
  native.write.mockImplementationOnce(async () => {
    native.isCurrent.mockReturnValue(false);
    return 'completed';
  });
  await expect(save()).rejects.toThrow(/parcial/i);
});

it.each([
  ['collision', /ya existe/i],
  ['cleanupUnconfirmed', /parcial/i],
  ['failed', /parcial/i],
] as const)('no traduce %s a guardado y distingue la colisión', async (value, message) => {
  const { native, save } = scenario();
  native.write.mockResolvedValueOnce(value);
  await expect(save()).rejects.toThrow(message);
});

it.each(['throw', 'malformed'])(
  'con reserva de resultado incierto (%s) no confirma revoke ni vuelve a reservar',
  async (failure) => {
    const { native, binding, save } = scenario();
    native.reserve.mockImplementationOnce(() => {
      if (failure === 'throw') throw new Error('private reserve state');
      return 'not a lease';
    });
    native.processRetirementStatus.mockReturnValue('drained'); // Not evidence until the fence is acknowledged.
    await expect(save()).rejects.toThrow(/destino/i);
    expect(native.fenceCopyProcess).toHaveBeenCalled();
    expect(binding.retirementStatus()).toBe('unknown');
    expect(native.processRetirementStatus).not.toHaveBeenCalled();
    expect(() => binding.invalidate()).toThrow();
    await expect(save()).rejects.toThrow();
    expect(native.reserve).toHaveBeenCalledTimes(1);
    expect(native.choose).not.toHaveBeenCalled();
  },
);

it('no trata el ACK de la cerca sin lease como drenaje y no abre otra reserva', async () => {
  const { native, binding, save } = scenario();
  native.reserve.mockReturnValueOnce(undefined);
  native.fenceCopyProcess.mockReturnValue('pending');
  native.processRetirementStatus.mockReturnValue('pending');
  await expect(save()).rejects.toThrow(/destino/i);
  expect(native.fenceCopyProcess).toHaveBeenCalledTimes(1);
  expect(native.revoke).not.toHaveBeenCalled();
  expect(binding.retirementStatus()).toBe('pending');
  native.processRetirementStatus.mockReturnValue('unknown');
  expect(binding.retirementStatus()).toBe('unknown');
  native.processRetirementStatus.mockReturnValue('drained');
  expect(binding.retirementStatus()).toBe('drained');
  await expect(save()).rejects.toThrow();
  expect(native.reserve).toHaveBeenCalledTimes(1);
  expect(native.choose).not.toHaveBeenCalled();
});

it('null no adquirió ningún lease; la revocación ordinaria pregunta por el lease exacto', async () => {
  const { native, binding, save } = scenario();
  native.reserve.mockReturnValueOnce(null);
  await expect(save()).rejects.toThrow(/destino/i);
  expect(native.fenceCopyProcess).not.toHaveBeenCalled();
  expect(native.copyRetirementStatus).not.toHaveBeenCalled();
  await expect(save()).resolves.toBe('saved');
  native.copyRetirementStatus.mockReturnValue('revoked');
  expect(binding.retirementStatus()).toBe('pending');
  expect(native.copyRetirementStatus).toHaveBeenCalledWith(lease);
  expect(native.processRetirementStatus).not.toHaveBeenCalled();
});

it('no invoca el selector si un revoke síncrono reentra durante reserve', async () => {
  const { native, binding, save } = scenario();
  native.reserve.mockImplementationOnce(() => {
    expect(() => binding.invalidate()).toThrow();
    return lease;
  });
  await expect(save()).rejects.toThrow();
  expect(native.choose).not.toHaveBeenCalled();
  expect(native.revoke).toHaveBeenCalledWith(lease);
  expect(() => binding.invalidate()).not.toThrow();
});
