import { Platform } from 'react-native';
import { parseBc3 } from '@bg/domain/bc3';
import { loadAndroidBc3CopyBinding } from '../src/platform/bc3CopyAndroid.internal';
import { createBc3CopyRegistry } from '../src/platform/bc3CopyRegistry.internal';

const mockReadOptional = jest.fn();
jest.mock('expo', () => ({ requireOptionalNativeModule: mockReadOptional }));

const lease = '21111111-2222-4333-8444-555555555555';
const token = '11111111-2222-4333-8444-555555555555';
const fileName = 'Venta.bc3';
const name = 'Venta-38c89292397e4be1838dd5958fad4513.bc3';
const operation = { id: 1, uid: 'uid', sessionRevision: 1, generation: 1 };

function nativeModule() {
  return {
    isCopyEnabled: jest.fn(() => true),
    reserve: jest.fn<string | null, []>(() => lease),
    choose: jest.fn<{ status: string; token: string; name: string }, [string, string, string]>(
      () => ({ status: 'selected', token, name }),
    ),
    write: jest.fn<Promise<string>, [string, string, string, Uint8Array]>(async () => 'completed'),
    isCurrent: jest.fn(() => true),
    revoke: jest.fn(() => true),
    copyRetirementStatus: jest.fn(() => 'drained'),
    fenceCopyProcess: jest.fn(() => 'revoked'),
    processRetirementStatus: jest.fn(() => 'revoked'),
  };
}

function selection() {
  return {
    chooseSubfolder: jest.fn(async (): Promise<string | null> => 'Obras 2026'),
    confirmDestination: jest.fn(async () => true),
  };
}

beforeEach(() => {
  mockReadOptional.mockReset();
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
});

afterEach(() => jest.restoreAllMocks());

it('no consulta Expo con el gate apagado, en API 32 o en iOS', () => {
  expect(loadAndroidBc3CopyBinding(selection())).toBeNull();
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(32);
  expect(loadAndroidBc3CopyBinding(selection(), true)).toBeNull();
  jest.replaceProperty(Platform, 'OS', 'ios');
  expect(loadAndroidBc3CopyBinding(selection(), true)).toBeNull();
  expect(mockReadOptional).not.toHaveBeenCalled();
});

it('solo sondea disponibilidad; no reserva, pide nombre ni presenta confirmación', () => {
  const native = nativeModule();
  const picker = selection();
  mockReadOptional.mockReturnValueOnce(null).mockReturnValueOnce({ reserve: native.reserve });
  expect(loadAndroidBc3CopyBinding(picker, true)).toBeNull();
  expect(loadAndroidBc3CopyBinding(picker, true)).toBeNull();
  mockReadOptional.mockReturnValue(native);
  native.isCopyEnabled.mockReturnValueOnce(false);
  expect(loadAndroidBc3CopyBinding(picker, true)).toBeNull();
  expect(loadAndroidBc3CopyBinding(picker, true)).not.toBeNull();
  expect(mockReadOptional).toHaveBeenLastCalledWith('Bg018DownloadsCopy');
  expect(native.reserve).not.toHaveBeenCalled();
  expect(native.choose).not.toHaveBeenCalled();
  expect(native.write).not.toHaveBeenCalled();
  expect(picker.chooseSubfolder).not.toHaveBeenCalled();
  expect(picker.confirmDestination).not.toHaveBeenCalled();
});

it('pide una subcarpeta explícita, confirma el nombre exacto y no entrega una ruta al controlador', async () => {
  const native = nativeModule();
  const picker = selection();
  mockReadOptional.mockReturnValue(native);
  const { port } = loadAndroidBc3CopyBinding(picker, true)!;
  const destination = (await port.chooseDestination(operation, fileName))!;
  expect(destination).toEqual({});
  expect(native.choose).toHaveBeenCalledWith(lease, 'Obras 2026', fileName);
  expect(picker.confirmDestination).toHaveBeenCalledWith({ subfolder: 'Obras 2026', name });
  const bytes = new Uint8Array([1]);
  await expect(port.writeAndClose(operation, destination, bytes)).rejects.toThrow();
  expect(await port.admit(operation, destination)).toBe(true);
  expect(await port.writeAndClose(operation, destination, bytes)).toBe('closed');
  await expect(port.writeAndClose(operation, destination, bytes)).rejects.toThrow();
  expect(native.write).toHaveBeenCalledTimes(1);
  expect(native.write).toHaveBeenCalledWith(lease, token, fileName, bytes);
});

it.each([
  ['.Obra.bc3', 'Obra.bc3'],
  ['Obra..bc3', 'Obra.bc3'],
  ['....bc3', 'documento.bc3'],
  ['Obra.BC3.bc3.bc3', 'Obra.bc3'],
  [`${'a'.repeat(101)}.bc3`, `${'a'.repeat(100)}.bc3`],
])('adapta solo el basename Android %s a %s', async (input, adapted) => {
  const native = nativeModule();
  const picker = selection();
  const proposed = `${adapted.slice(0, -4)}-38c89292397e4be1838dd5958fad4513.bc3`;
  native.choose.mockReturnValue({ status: 'selected', token, name: proposed });
  mockReadOptional.mockReturnValue(native);
  const { port } = loadAndroidBc3CopyBinding(picker, true)!;
  const destination = (await port.chooseDestination(operation, input))!;
  expect(native.choose).toHaveBeenCalledWith(lease, 'Obras 2026', adapted);
  expect(picker.confirmDestination).toHaveBeenCalledWith({
    subfolder: 'Obras 2026',
    name: proposed,
  });
  expect(await port.admit(operation, destination)).toBe(true);
  const bytes = new Uint8Array([1]);
  expect(await port.writeAndClose(operation, destination, bytes)).toBe('closed');
  expect(native.write).toHaveBeenCalledWith(lease, token, adapted, bytes);
});

it('cancelar, usar una ruta o rechazar el nombre no cae en una carpeta por defecto', async () => {
  const native = nativeModule();
  mockReadOptional.mockReturnValue(native);
  for (const value of [null, '../Privado', 'Obras/Pendientes', 'Obras\n', '']) {
    const picker = selection();
    picker.chooseSubfolder.mockResolvedValue(value);
    const { port } = loadAndroidBc3CopyBinding(picker, true)!;
    if (value === null)
      await expect(port.chooseDestination(operation, fileName)).resolves.toBeNull();
    else await expect(port.chooseDestination(operation, fileName)).rejects.toThrow();
    expect(port.revoke(operation)).toBe(true);
  }
  expect(native.choose).not.toHaveBeenCalled();
  const picker = selection();
  picker.confirmDestination.mockResolvedValue(false);
  const { port } = loadAndroidBc3CopyBinding(picker, true)!;
  await expect(port.chooseDestination(operation, fileName)).resolves.toBeNull();
  expect(port.revoke(operation)).toBe(true);
  expect(native.write).not.toHaveBeenCalled();
});

it('no presenta un nombre del bridge que no sea la propuesta exacta esperada', async () => {
  const native = nativeModule();
  native.choose.mockReturnValue({ status: 'selected', token, name: `${name}\n` });
  const picker = selection();
  mockReadOptional.mockReturnValue(native);
  const { port } = loadAndroidBc3CopyBinding(picker, true)!;
  await expect(port.chooseDestination(operation, fileName)).rejects.toThrow();
  expect(picker.confirmDestination).not.toHaveBeenCalled();
  expect(native.write).not.toHaveBeenCalled();
  expect(port.revoke(operation)).toBe(true);
});

it('no anuncia copia guardada cuando Kotlin no confirma la lectura final', async () => {
  const native = nativeModule();
  native.write.mockResolvedValue('cleanupUnconfirmed');
  mockReadOptional.mockReturnValue(native);
  const { port } = loadAndroidBc3CopyBinding(selection(), true)!;
  const destination = (await port.chooseDestination(operation, fileName))!;
  expect(await port.admit(operation, destination)).toBe(true);
  await expect(port.writeAndClose(operation, destination, new Uint8Array([1]))).resolves.toBe(
    'incomplete',
  );
  expect(native.write).toHaveBeenCalledTimes(1);
});

it('una reserva ambigua exige cerca y revocado nativo no se toma por drenado', async () => {
  const native = nativeModule();
  const picker = selection();
  mockReadOptional.mockReturnValue(native);
  const binding = loadAndroidBc3CopyBinding(picker, true)!;
  native.reserve.mockImplementation(() => {
    throw new Error('ACK de reserva perdido');
  });
  await expect(binding.port.chooseDestination(operation, fileName)).rejects.toThrow();
  expect(native.fenceCopyProcess).toHaveBeenCalledTimes(1);
  expect(binding.retirementStatus()).toBe('pending');
  native.processRetirementStatus.mockReturnValue('drained');
  expect(binding.retirementStatus()).toBe('unknown');
  expect(picker.chooseSubfolder).not.toHaveBeenCalled();
});

it('un rechazo de reserva no se convierte en evidencia de drenaje', async () => {
  const native = nativeModule();
  native.reserve.mockReturnValueOnce(null);
  const picker = selection();
  mockReadOptional.mockReturnValue(native);
  const binding = loadAndroidBc3CopyBinding(picker, true)!;
  await expect(binding.port.chooseDestination(operation, fileName)).rejects.toThrow();
  expect(binding.retirementStatus()).toBe('unknown');
  expect(picker.chooseSubfolder).not.toHaveBeenCalled();
});

it('pendiente puede confirmar retirada, pero cuarentena o pérdida del lease no drenan', async () => {
  const native = nativeModule();
  mockReadOptional.mockReturnValue(native);
  const binding = loadAndroidBc3CopyBinding(selection(), true)!;
  await binding.port.chooseDestination(operation, fileName);
  binding.invalidate();
  native.copyRetirementStatus.mockReturnValue('revoked');
  expect(binding.retirementStatus()).toBe('pending');
  native.copyRetirementStatus.mockReturnValue('unconfirmed');
  expect(binding.retirementStatus()).toBe('unknown');
  native.copyRetirementStatus.mockReturnValue('unknown');
  expect(binding.retirementStatus()).toBe('unknown');
  native.copyRetirementStatus.mockReturnValue('drained');
  expect(binding.retirementStatus()).toBe('unknown');
  await expect(binding.port.chooseDestination(operation, fileName)).rejects.toThrow();
  expect(native.reserve).toHaveBeenCalledTimes(1);
});

it('una confirmación tardía tras invalidar no habilita I/O', async () => {
  const native = nativeModule();
  mockReadOptional.mockReturnValue(native);
  let accept!: (accepted: boolean) => void;
  const picker = selection();
  picker.confirmDestination.mockImplementation(() => new Promise((resolve) => (accept = resolve)));
  const binding = loadAndroidBc3CopyBinding(picker, true)!;
  const result = binding.port.chooseDestination(operation, fileName);
  await Promise.resolve();
  expect(picker.confirmDestination).toHaveBeenCalled();
  binding.invalidate();
  accept(true);
  await expect(result).rejects.toThrow();
  expect(native.revoke).toHaveBeenCalledWith(lease);
  expect(native.write).not.toHaveBeenCalled();
});

it('el registro que usa la acción solo entrega el BC3 de venta tras la confirmación del destino', async () => {
  const native = nativeModule();
  mockReadOptional.mockReturnValue(native);
  native.choose.mockImplementation((_lease, _folder, basename) => ({
    status: 'selected',
    token,
    name: `${basename.slice(0, -4)}-38c89292397e4be1838dd5958fad4513.bc3`,
  }));
  const document = parseBc3(
    Uint8Array.from(
      '~V|X|FIEBDC-3/2020|Prueba|Obra\\COSTE\\VENTA|ANSI||2|\r\n~C|R##||Obra|||0|\r\n~C|P|ud|Partida|987654.32\\12.50||0|\r\n~D|R##|P\\1\\1\\|',
      (char) => char.charCodeAt(0),
    ),
    { target: 'budget' },
  ).document!;
  const session = { uid: 'qa', incarnation: Symbol(), revision: 1, ready: true };
  const focus = Symbol();
  const registry = createBc3CopyRegistry();
  const handle = registry.open(
    {
      readSession: () => session,
      readFocus: () => focus,
      readDocument: () => ({ document, id: 'budget/qa', revision: 1 }),
    },
    () => loadAndroidBc3CopyBinding(selection(), true),
  )!;
  const prepared = handle.prepare('Obra');
  await expect(handle.save(prepared, prepared.warnings)).resolves.toBe('saved');
  const text = Array.from(native.write.mock.calls[0]![3], (byte) => String.fromCharCode(byte)).join(
    '',
  );
  expect(text).toContain('12.50');
  expect(text).not.toContain('987654.32');
  handle.retire();
});
