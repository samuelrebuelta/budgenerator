import {
  fenceMobileBc3Copy,
  fenceMobileBc3CopyProcess,
  openMobileBc3Copy,
  readMobileBc3CopyProcessRetirement,
} from '../src/platform/bc3CopyRuntime.internal';

const mockLoadBindingModule = jest.fn();
const mockLoadRegistryModule = jest.fn();
const mockLoadBinding = jest.fn(() => null);
const mockFenceProcess = jest.fn(() => 'pending');
const mockProcessStatus = jest.fn(() => 'unknown');

jest.mock('../src/platform/bc3CopyBinding.internal', () => {
  mockLoadBindingModule();
  return {
    loadIosBc3CopyBinding: mockLoadBinding,
    fenceIosBc3CopyProcess: mockFenceProcess,
    readIosBc3CopyProcessRetirement: mockProcessStatus,
  };
});
jest.mock('../src/platform/bc3CopyRegistry.internal', () => {
  mockLoadRegistryModule();
  return jest.requireActual('../src/platform/bc3CopyRegistry.internal');
});

it('no carga el detector ni el registry con el gate por defecto o la cerca de lifecycle inactiva', () => {
  const source = { readSession: jest.fn(), readFocus: jest.fn(), readDocument: jest.fn() };
  expect(openMobileBc3Copy(source)).toBeNull();
  expect(fenceMobileBc3Copy()).toBe('unknown');
  expect(mockLoadBindingModule).not.toHaveBeenCalled();
  expect(mockLoadRegistryModule).not.toHaveBeenCalled();
  expect(source.readSession).not.toHaveBeenCalled();
  expect(source.readFocus).not.toHaveBeenCalled();
  expect(source.readDocument).not.toHaveBeenCalled();
});

it('sin binding no carga registry, no lee sesión o documento y no registra lifecycle', () => {
  const source = { readSession: jest.fn(), readFocus: jest.fn(), readDocument: jest.fn() };
  expect(openMobileBc3Copy(source, true)).toBeNull();
  expect(fenceMobileBc3Copy()).toBe('unknown');
  expect(mockLoadBinding).toHaveBeenCalledTimes(1);
  expect(mockLoadRegistryModule).not.toHaveBeenCalled();
  expect(source.readSession).not.toHaveBeenCalled();
  expect(source.readFocus).not.toHaveBeenCalled();
  expect(source.readDocument).not.toHaveBeenCalled();
});

it('el retiro de proceso funciona sin registry ni contexto JS', () => {
  expect(fenceMobileBc3CopyProcess()).toBe('pending');
  expect(readMobileBc3CopyProcessRetirement()).toBe('unknown');
  expect(mockFenceProcess).toHaveBeenCalledTimes(1);
  expect(mockProcessStatus).toHaveBeenCalledTimes(1);
  expect(mockLoadRegistryModule).not.toHaveBeenCalled();
});
