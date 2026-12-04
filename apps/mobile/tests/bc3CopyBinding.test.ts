import { Platform } from 'react-native';
import {
  fenceIosBc3CopyProcess,
  loadIosBc3CopyBinding,
  readIosBc3CopyProcessRetirement,
} from '../src/platform/bc3CopyBinding.internal';

const mockReadOptional = jest.fn();
const mockLoadExpo = jest.fn();
const mockLoadAdapter = jest.fn();

jest.mock('expo', () => {
  mockLoadExpo();
  return { requireOptionalNativeModule: mockReadOptional };
});

jest.mock('../src/platform/bc3CopyIos.internal', () => {
  mockLoadAdapter();
  return jest.requireActual('../src/platform/bc3CopyIos.internal');
});

afterEach(() => jest.restoreAllMocks());

it('con gate OFF no carga Expo ni el adaptador, incluso en iOS', () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  expect(loadIosBc3CopyBinding()).toBeNull();
  expect(loadIosBc3CopyBinding(false)).toBeNull();
  expect(mockLoadExpo).not.toHaveBeenCalled();
  expect(mockReadOptional).not.toHaveBeenCalled();
  expect(mockLoadAdapter).not.toHaveBeenCalled();
});

it('no consulta el registro nativo en una plataforma distinta de iOS', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  expect(loadIosBc3CopyBinding(true)).toBeNull();
  expect(mockLoadExpo).not.toHaveBeenCalled();
  expect(mockReadOptional).not.toHaveBeenCalled();
  expect(mockLoadAdapter).not.toHaveBeenCalled();
});

it('si falta el módulo o su API es incompatible, no carga el adaptador', () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockReadOptional.mockReturnValueOnce(null).mockReturnValueOnce({ reserve: jest.fn() });
  expect(loadIosBc3CopyBinding(true)).toBeNull();
  expect(loadIosBc3CopyBinding(true)).toBeNull();
  expect(mockReadOptional).toHaveBeenNthCalledWith(1, 'BgBc3Copy');
  expect(mockReadOptional).toHaveBeenNthCalledWith(2, 'BgBc3Copy');
  expect(mockLoadAdapter).not.toHaveBeenCalled();
});

function nativeModule() {
  return {
    reserve: jest.fn(),
    choose: jest.fn(),
    write: jest.fn(),
    isCurrent: jest.fn(),
    revoke: jest.fn(),
    isCopyEnabled: jest.fn(() => true),
    copyRetirementStatus: jest.fn(() => 'drained'),
    fenceCopyProcess: jest.fn(() => 'pending'),
    processRetirementStatus: jest.fn(() => 'drained'),
  };
}

it('requiere autorización nativa y un ABI con prueba de drenaje', () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const legacy = { ...nativeModule(), copyRetirementStatus: undefined };
  const disabled = { ...nativeModule(), isCopyEnabled: jest.fn(() => false) };
  mockReadOptional.mockReturnValueOnce(legacy).mockReturnValueOnce(disabled);
  expect(loadIosBc3CopyBinding(true)).toBeNull();
  expect(loadIosBc3CopyBinding(true)).toBeNull();
  expect(disabled.isCopyEnabled).toHaveBeenCalledTimes(1);
  expect(mockLoadAdapter).not.toHaveBeenCalled();
});

it('un módulo compatible solo crea el adaptador: no reserva ni presenta', () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const native = nativeModule();
  mockReadOptional.mockReturnValueOnce(native);
  const binding = loadIosBc3CopyBinding(true);
  expect(binding?.port.chooseDestination).toEqual(expect.any(Function));
  expect(binding?.invalidate).toEqual(expect.any(Function));
  expect(mockLoadAdapter).toHaveBeenCalledTimes(1);
  expect(native.isCopyEnabled).toHaveBeenCalledTimes(1);
  for (const [name, method] of Object.entries(native))
    if (name !== 'isCopyEnabled') expect(method).not.toHaveBeenCalled();
  expect(binding?.retirementStatus()).toBe('drained');
});

it('retira sin gate de apertura, adaptador o lease y no toma el PID como evidencia', () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const adapterLoads = mockLoadAdapter.mock.calls.length;
  const retirement = {
    fenceCopyProcess: jest.fn(() => 'pending'),
    processRetirementStatus: jest.fn(() => 'unknown'),
  };
  mockReadOptional.mockReturnValue(retirement);
  expect(fenceIosBc3CopyProcess()).toBe('pending');
  expect(readIosBc3CopyProcessRetirement()).toBe('unknown');
  expect(retirement.fenceCopyProcess).toHaveBeenCalledWith();
  expect(retirement.processRetirementStatus).toHaveBeenCalledWith();
  expect(mockLoadAdapter).toHaveBeenCalledTimes(adapterLoads);
});
