import { getAuth } from '@react-native-firebase/auth';
import { sessionRevision, setSessionUid } from '@bg/app-core/session';
import { parseBc3 } from '@bg/domain/bc3';
import { confirmPriceReview, inspectPriceReview } from '@bg/domain/construction-document';
import {
  MAX_NATIVE_BC3_BYTES,
  invalidateBc3AtStartup,
  pickBc3Bytes,
  pickBc3Preview,
  prepareBc3Share,
  purgeBc3Files,
  sharePreparedBc3,
} from '../src/platform/bc3Files';

const mockPick = jest.fn();
const mockAvailable = jest.fn();
const mockShare = jest.fn();
const mockWrite = jest.fn();
const mockCloseWrite = jest.fn();
const mockParse = jest.fn();
const mockDirectories = new Set<string>();
const mockFiles = new Set<string>();
const mockDelete = jest.fn((path: string) => {
  for (const entry of [...mockDirectories, ...mockFiles]) {
    if (entry === path || entry.startsWith(`${path}/`)) {
      mockDirectories.delete(entry);
      mockFiles.delete(entry);
    }
  }
});

jest.mock('expo-file-system', () => {
  const uri = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  return {
    FileMode: { ReadOnly: 'r', WriteOnly: 'w' },
    Paths: { cache: { uri: 'file:///cache' } },
    Directory: class {
      uri: string;
      constructor(...parts: (string | { uri: string })[]) {
        this.uri = uri(parts);
      }
      get exists() {
        return [...mockDirectories, ...mockFiles].some(
          (entry) => entry === this.uri || entry.startsWith(`${this.uri}/`),
        );
      }
      create() {
        mockDirectories.add(this.uri);
      }
      delete() {
        mockDelete(this.uri);
      }
    },
    File: class {
      static pickFileAsync(...args: unknown[]) {
        return mockPick(...args);
      }
      uri: string;
      constructor(...parts: (string | { uri: string })[]) {
        this.uri = uri(parts);
      }
      create() {
        mockFiles.add(this.uri);
      }
      open(mode: string) {
        if (mode !== 'w' || !mockFiles.has(this.uri)) throw new Error('opened before create');
        return { writeBytes: mockWrite, close: mockCloseWrite };
      }
    },
  };
});
jest.mock('expo-sharing', () => ({
  isAvailableAsync: () => mockAvailable(),
  shareAsync: (...args: unknown[]) => mockShare(...args),
}));
jest.mock('@bg/domain/bc3', () => {
  const actual = jest.requireActual<typeof import('@bg/domain/bc3')>('@bg/domain/bc3');
  return {
    ...actual,
    parseBc3: (...args: Parameters<typeof actual.parseBc3>) => {
      mockParse();
      return actual.parseBc3(...args);
    },
  };
});

const mockAuth: { currentUser: { uid: string } | null } = { currentUser: null };
jest.mock('@react-native-firebase/auth', () => ({ getAuth: jest.fn(() => mockAuth) }));

function session(uid: string | null) {
  mockAuth.currentUser = uid ? { uid } : null;
  setSessionUid(uid);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Models the Expo FileHandle contract, not filesystem/provider compatibility. */
function pickedFile(data: Uint8Array, size: number | null, name = 'Mediciones.BC3') {
  let offset = 0;
  const handle = {
    get offset() {
      return offset;
    },
    readBytes: jest.fn(async (max: number) => {
      const read = data.subarray(offset, offset + max);
      offset += read.length;
      return read;
    }),
    close: jest.fn(),
  };
  return {
    name,
    size,
    type: 'application/octet-stream',
    uri: 'content://provider/Mediciones.BC3',
    open: jest.fn(() => handle),
    handle,
  };
}

const bytes = Uint8Array.from(
  '~V|X|FIEBDC-3/2020|Prueba|Base|ANSI||1|\r\n~C|P|ud|Partida|25||0|',
  (character) => character.charCodeAt(0),
);
const work = Uint8Array.from(
  '~V|X|FIEBDC-3/2020|Prueba|Obra\\COSTE\\VENTA|ANSI||2|\r\n~C|R##||Obra|||0|\r\n~C|P|ud|Partida|987654.32\\12.50||0|\r\n~D|R##|P\\1\\1\\|',
  (character) => character.charCodeAt(0),
);

beforeEach(() => {
  jest.clearAllMocks();
  mockDirectories.clear();
  mockFiles.clear();
  mockAvailable.mockResolvedValue(true);
  mockShare.mockReset().mockResolvedValue(undefined);
  mockWrite.mockResolvedValue(undefined);
  session('alice');
});

it.each(['ERR_PICKER_CANCELLED', 'ERR_FILE_PICKING_CANCELLED'])(
  'treats only picker cancellation %s as inert',
  async (code) => {
    mockPick.mockRejectedValueOnce({ code });
    await expect(pickBc3Bytes('alice')).resolves.toBeNull();
    expect(mockPick).toHaveBeenCalledWith(undefined, '*/*');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockFiles.size).toBe(0);
    mockPick.mockRejectedValueOnce({
      code: 'ERR_PERMISSION',
      message: 'content://private/provider',
    });
    await expect(pickBc3Bytes('alice')).rejects.toThrow(/^No se ha podido abrir el selector/);
  },
);

it('rejects a descriptor oversize before reading or an unverifiable extension before opening', async () => {
  const large = pickedFile(bytes, MAX_NATIVE_BC3_BYTES + 1);
  Object.defineProperty(large.handle, 'size', { value: MAX_NATIVE_BC3_BYTES + 1 });
  const opaque = pickedFile(bytes, null, '19');
  mockPick.mockResolvedValueOnce(large).mockResolvedValueOnce(opaque);
  await expect(pickBc3Bytes('alice')).rejects.toThrow(/8 MB/);
  await expect(pickBc3Bytes('alice')).rejects.toThrow(/\.bc3/);
  expect(large.handle.readBytes).not.toHaveBeenCalled();
  expect(large.handle.close).toHaveBeenCalledTimes(1);
  expect(opaque.open).not.toHaveBeenCalled();
});

it.each([null, 1])(
  'bounds actual reads to the pilot limit plus one probe with metadata %j',
  async (size) => {
    const actual = new Uint8Array(MAX_NATIVE_BC3_BYTES + 2);
    const file = pickedFile(actual, size);
    mockPick.mockResolvedValueOnce(file);
    await expect(pickBc3Preview('alice', { target: 'catalog' }, () => true)).rejects.toThrow(
      /8 MB/,
    );
    expect(file.handle.offset).toBe(MAX_NATIVE_BC3_BYTES + 1);
    expect(file.handle.readBytes.mock.calls.at(-1)).toEqual([1]);
    expect(file.handle.close).toHaveBeenCalledTimes(1);
    expect(mockParse).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  },
);

it('accepts a seekable file at exactly 8,000,000 bytes without relying on MIME or metadata', async () => {
  const actual = new Uint8Array(MAX_NATIVE_BC3_BYTES).fill(0x1a);
  actual.set(bytes);
  const file = pickedFile(actual, null);
  mockPick.mockResolvedValueOnce(file);
  expect(
    (await pickBc3Preview('alice', { target: 'catalog', today: '2026-02-01' }, () => true))
      ?.document?.kind,
  ).toBe('catalog');
  expect(file.open).toHaveBeenCalledWith('r');
  expect(file.handle.readBytes.mock.calls.at(-1)).toEqual([1]);
  expect(file.handle.close).toHaveBeenCalledTimes(1);
  expect(mockParse).toHaveBeenCalledTimes(1);
});

it('closes empty/failed/misreported reads and never copies or deletes the selected file', async () => {
  const empty = pickedFile(new Uint8Array(), 50);
  const failing = pickedFile(bytes, null);
  const padded = pickedFile(bytes, null);
  failing.handle.readBytes.mockRejectedValueOnce(new Error('permission denied for private URI'));
  padded.handle.readBytes.mockResolvedValueOnce(new Uint8Array(100)); // Android buffer without equivalent offset advance.
  mockPick
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce(failing)
    .mockResolvedValueOnce(padded);
  await expect(pickBc3Bytes('alice')).rejects.toThrow(/vacío/);
  await expect(pickBc3Bytes('alice')).rejects.toThrow(/lectura acotada/);
  await expect(pickBc3Bytes('alice')).rejects.toThrow(/lectura acotada/);
  for (const file of [empty, failing, padded]) expect(file.handle.close).toHaveBeenCalledTimes(1);
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockFiles.size).toBe(0);
});

it.each(['an early EOF', 'an observable shrink'])(
  'rejects a valid PEM 25 prefix with %s on the opened descriptor',
  async (kind) => {
    const prefix = Uint8Array.from(
      '~V|X|FIEBDC-3/2020|Prueba|Obra|ANSI||2|\r\n~C|R##||Obra|||0|\r\n~C|P|ud|Partida|25||0|\r\n~D|R##|P\\1\\1\\|',
      (character) => character.charCodeAt(0),
    );
    expect(parseBc3(prefix, { target: 'budget' }).summary.computedTotal).toBe(25);
    mockParse.mockClear();
    const file = pickedFile(prefix, prefix.length);
    Object.defineProperty(file.handle, 'size', {
      get: () =>
        kind === 'an observable shrink' && file.handle.offset > 0
          ? prefix.length
          : prefix.length + 100,
    });
    mockPick.mockResolvedValueOnce(file);
    await expect(pickBc3Preview('alice', { target: 'budget' }, () => true)).rejects.toThrow(
      /cambió|incompleto/i,
    );
    expect(mockParse).not.toHaveBeenCalled();
    expect(file.handle.close).toHaveBeenCalledTimes(1);
  },
);

it('uses descriptor length, not picker metadata, when the two disagree', async () => {
  const misplaced = pickedFile(bytes, MAX_NATIVE_BC3_BYTES + 1);
  const huge = pickedFile(bytes, 1);
  Object.defineProperty(misplaced.handle, 'size', { value: bytes.length });
  Object.defineProperty(huge.handle, 'size', { value: MAX_NATIVE_BC3_BYTES + 1 });
  mockPick.mockResolvedValueOnce(misplaced).mockResolvedValueOnce(huge);
  await expect(pickBc3Bytes('alice')).resolves.toEqual(bytes);
  await expect(pickBc3Bytes('alice')).rejects.toThrow(/8 MB/);
  expect(huge.handle.readBytes).not.toHaveBeenCalled();
  expect(huge.handle.close).toHaveBeenCalledTimes(1);
});

it('does not open a late pick after A→B→A or after the import target changes', async () => {
  const file = pickedFile(bytes, null);
  const selection = deferred<typeof file>();
  mockPick.mockReturnValueOnce(selection.promise);
  const pending = pickBc3Bytes('alice');
  session('bob');
  session('alice');
  selection.resolve(file);
  await expect(pending).rejects.toThrow(/sesión.*documento/);
  expect(file.open).not.toHaveBeenCalled();

  let current = true;
  mockPick.mockImplementationOnce(async () => {
    current = false;
    return file;
  });
  await expect(pickBc3Preview('alice', { target: 'catalog' }, () => current)).rejects.toThrow(
    /sesión.*documento/,
  );
  expect(file.open).not.toHaveBeenCalled();
});

it('fails closed for non-seekable providers and closes a handle after the target changes mid-read', async () => {
  const pipe = pickedFile(bytes, null);
  Object.defineProperty(pipe.handle, 'offset', { get: () => null });
  mockPick.mockResolvedValueOnce(pipe);
  await expect(pickBc3Bytes('alice')).rejects.toThrow(/lectura acotada/);
  expect(pipe.handle.readBytes).not.toHaveBeenCalled();
  expect(pipe.handle.close).toHaveBeenCalledTimes(1);

  const file = pickedFile(bytes, null);
  const reading = deferred<Uint8Array>();
  const started = deferred<void>();
  file.handle.readBytes.mockImplementationOnce(() => {
    started.resolve();
    return reading.promise;
  });
  mockPick.mockResolvedValueOnce(file);
  let current = true;
  const pending = pickBc3Preview('alice', { target: 'catalog' }, () => current);
  await started.promise;
  current = false;
  reading.resolve(bytes);
  await expect(pending).rejects.toThrow(/sesión.*documento/);
  expect(file.handle.close).toHaveBeenCalledTimes(1);
  expect(mockFiles.size).toBe(0);
});

it('closes the descriptor without parsing if D3 purges the same UID during a read', async () => {
  const file = pickedFile(bytes, null);
  const started = deferred<void>();
  const reading = deferred<Uint8Array>();
  file.handle.readBytes.mockImplementationOnce(() => {
    started.resolve();
    return reading.promise;
  });
  mockPick.mockResolvedValueOnce(file);

  const pending = pickBc3Preview('alice', { target: 'catalog' }, () => true);
  await started.promise;
  await purgeBc3Files('alice');
  reading.resolve(bytes);

  await expect(pending).rejects.toThrow(/sesión.*documento/);
  expect(getAuth().currentUser?.uid).toBe('alice');
  expect(file.handle.close).toHaveBeenCalledTimes(1);
  expect(mockParse).not.toHaveBeenCalled();
  expect(mockWrite).not.toHaveBeenCalled();
});

function exportSource() {
  const document = parseBc3(work, { target: 'budget' }).document!;
  const scope = {
    uid: 'alice',
    sessionRevision: sessionRevision(),
    documentId: 'obra-1',
    documentRevision: 7,
  };
  let live = { document, id: scope.documentId, revision: scope.documentRevision };
  const options = { name: 'Obra / propia', scope, current: () => live, now: new Date(2026, 1, 1) };
  return {
    document,
    options,
    change: () => {
      live = { ...live, revision: 8 };
    },
  };
}

it('D3 must not revoke a file during an active share, and no share may start without a safe handoff', async () => {
  const { document, options } = exportSource();
  const nativeStarted = deferred<string>();
  const nativeFinished = deferred<void>();
  mockShare.mockImplementationOnce((uri: string) => {
    nativeStarted.resolve(uri);
    return nativeFinished.promise;
  });
  const pending = sharePreparedBc3(prepareBc3Share(document, options)).catch(
    (error: Error) => error,
  );
  const first = await Promise.race([nativeStarted.promise, pending]);
  if (typeof first === 'string') {
    try {
      await purgeBc3Files('alice');
      expect(mockFiles.has(first)).toBe(true);
    } finally {
      nativeFinished.resolve();
      await pending;
    }
    throw new Error('Unconfirmed native transfer started');
  }
  expect(first).toMatchObject({ message: expect.stringMatching(/no (está|se).*habilitad/i) });
  await purgeBc3Files('alice');
  expect(mockFiles.size).toBe(0);
  expect(mockAvailable).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});

it('prepares reviewed export with no I/O and consumes it on the blocked handoff', async () => {
  const { document, options } = exportSource();
  const prepared = prepareBc3Share(document, options);
  expect(prepared.fileName).toBe('Obra-propia.bc3');
  expect(prepared.warnings.join(' ')).toMatch(/costes internos/);
  expect(mockFiles.size).toBe(0); // Cancelling the review/preview drops the token; no I/O.
  await expect(sharePreparedBc3(prepared)).rejects.toThrow(/no está habilitada/);
  expect(mockFiles.size).toBe(0);
  expect(mockWrite).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
  await expect(sharePreparedBc3(prepared)).rejects.toThrow(/preparar/);
});

it('cannot bypass the codec PVP gate or reuse a receipt for a different scope', () => {
  const { document, options } = exportSource();
  const item = document.concepts[document.tree[0]!.conceptId]!;
  delete item.priceEvidence;
  delete item.cost;
  document.header.priceLabels = [];
  expect(() => prepareBc3Share(document, options)).toThrow(/revisa el precio/i);
  const plan = inspectPriceReview(document, { channel: 'bc3', scope: options.scope });
  const review = confirmPriceReview(plan, plan.required);
  expect(prepareBc3Share(document, { ...options, review }).fileName).toBe('Obra-propia.bc3');
  expect(() =>
    prepareBc3Share(document, {
      ...options,
      review,
      scope: { ...options.scope, documentRevision: 8 },
      current: () => ({ document, id: options.scope.documentId, revision: 8 }),
    }),
  ).toThrow(/revisa el precio/i);
  expect(mockFiles.size).toBe(0);
});

it.each(['revision', 'content'] as const)(
  'revalidates document %s before the disabled handoff and never creates a late file',
  async (changed) => {
    const { document, options, change } = exportSource();
    const prepared = prepareBc3Share(document, options);
    if (changed === 'revision') change();
    else document.business.address = 'Otra obra';
    await expect(sharePreparedBc3(prepared)).rejects.toThrow(/sesión.*documento/);
    expect(mockFiles.size).toBe(0);
    expect(mockShare).not.toHaveBeenCalled();
  },
);

it('drops an unissued preparation for the old UID while the caller still retains the token', async () => {
  const { document, options } = exportSource();
  const prepared = prepareBc3Share(document, options);
  const another = prepareBc3Share(document, options);
  await purgeBc3Files('bob');
  await expect(sharePreparedBc3(another)).rejects.toThrow(/no está habilitada/);
  await purgeBc3Files('alice');
  await expect(sharePreparedBc3(prepared)).rejects.toThrow(/vuelve a preparar el archivo/i);
  expect(mockFiles.size).toBe(0);
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});

it('rejects an unissued preparation after A→B→A even before D3 runs', async () => {
  const { document, options } = exportSource();
  const prepared = prepareBc3Share(document, options);
  session('bob');
  session('alice');
  await expect(sharePreparedBc3(prepared)).rejects.toThrow(/sesión.*documento/);
  expect(mockFiles.size).toBe(0);
});

it('drops unissued preparations once at startup while the caller still retains the token', async () => {
  const { document, options } = exportSource();
  const prepared = prepareBc3Share(document, options);
  mockFiles.add('file:///cache/presupuesto.pdf');
  invalidateBc3AtStartup();
  await expect(sharePreparedBc3(prepared)).rejects.toThrow(/vuelve a preparar el archivo/i);
  const later = prepareBc3Share(document, options);
  invalidateBc3AtStartup();
  await expect(sharePreparedBc3(later)).rejects.toThrow(/no está habilitada/);
  expect(mockDelete).not.toHaveBeenCalled();
  expect([...mockFiles]).toEqual(['file:///cache/presupuesto.pdf']);
  expect(getAuth().currentUser?.uid).toBe('alice');
});
