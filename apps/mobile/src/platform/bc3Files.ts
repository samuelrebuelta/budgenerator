import { getAuth } from '@react-native-firebase/auth';
import { File, FileMode } from 'expo-file-system';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import {
  bc3FileName,
  parseBc3,
  serializeBc3,
  type Bc3ExportOptions,
  type Bc3ParseOptions,
} from '@bg/domain/bc3';
import type { ConstructionDocument, PriceReviewScope } from '@bg/domain/construction-document';
import { UserFacingError } from '@bg/domain/lib/errors';

export const MAX_NATIVE_BC3_BYTES = 8_000_000;
const READ_BLOCK_BYTES = 64 * 1024;
const PICK_CANCELLED = new Set(['ERR_PICKER_CANCELLED', 'ERR_FILE_PICKING_CANCELLED']);
const invalidated = new Map<string, number>();
let startupGeneration = 0;
let invalidatedAtStartup = false;

function begin(uid: string, contextIsCurrent: () => boolean = () => true) {
  const revision = sessionRevision();
  const uidGeneration = invalidated.get(uid) ?? 0;
  const generation = startupGeneration;
  const assertCurrent = () => {
    if (
      !isSessionCurrent(uid, revision) ||
      getAuth().currentUser?.uid !== uid ||
      uidGeneration !== (invalidated.get(uid) ?? 0) ||
      generation !== startupGeneration ||
      !contextIsCurrent()
    )
      throw new UserFacingError(
        'La sesión o el documento ha cambiado. Vuelve a preparar la operación BC3.',
      );
  };
  assertCurrent();
  return assertCurrent;
}

function readError() {
  return new UserFacingError(
    'No se puede hacer una lectura acotada de este archivo. Prueba con un archivo local.',
  );
}

function oversized() {
  return new UserFacingError('El archivo supera el límite piloto de 8 MB de importación BC3.');
}

function descriptorSize(handle: ReturnType<File['open']>): number | null {
  const size = handle.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) return null;
  if (size > MAX_NATIVE_BC3_BYTES) throw oversized();
  return size;
}

function changedDuringRead() {
  return new UserFacingError('El archivo cambió durante la lectura o está incompleto.');
}

async function pick(assertCurrent: () => void): Promise<Uint8Array | null> {
  let file: File | File[];
  try {
    // In SDK 58 the object overload maps *every* native failure to `canceled`.
    // Use the positional overload so provider failures still surface as errors.
    file = await File.pickFileAsync(undefined, '*/*');
  } catch (error) {
    assertCurrent();
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    if (typeof code === 'string' && PICK_CANCELLED.has(code)) return null;
    throw new UserFacingError('No se ha podido abrir el selector de archivos BC3.');
  }
  assertCurrent();
  if (Array.isArray(file)) throw new UserFacingError('Selecciona un solo archivo BC3.');
  if (!/\.bc3$/i.test(file.name))
    throw new UserFacingError(
      'Selecciona un archivo con extensión .bc3 verificable, o guárdalo localmente primero.',
    );

  let handle: ReturnType<File['open']>;
  try {
    handle = file.open(FileMode.ReadOnly);
  } catch {
    throw readError();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  let closeFailed = false;
  try {
    if (handle.offset !== 0) throw readError();
    // The provider listing may be wrong. Only the opened descriptor can give
    // us an expected length, and some descriptors cannot give one at all.
    let expectedSize = descriptorSize(handle);
    for (;;) {
      const requested =
        total === MAX_NATIVE_BC3_BYTES
          ? 1
          : Math.min(READ_BLOCK_BYTES, MAX_NATIVE_BC3_BYTES - total);
      const block = await handle.readBytes(requested);
      assertCurrent();
      // SDK Android may return the whole allocated buffer when a file shrinks.
      // The descriptor position must confirm the count, not the picker metadata.
      if (block.length > requested || handle.offset !== total + block.length) throw readError();
      const observedSize = descriptorSize(handle);
      if (expectedSize !== null && observedSize !== null && observedSize !== expectedSize)
        throw changedDuringRead();
      expectedSize ??= observedSize;
      total += block.length;
      if (total > MAX_NATIVE_BC3_BYTES) throw oversized();
      if (
        expectedSize !== null &&
        (total > expectedSize || (!block.length && total !== expectedSize))
      )
        throw changedDuringRead();
      if (!block.length) break;
      chunks.push(block);
    }
  } catch (error) {
    if (error instanceof UserFacingError) throw error;
    assertCurrent();
    throw readError();
  } finally {
    try {
      handle.close();
    } catch {
      closeFailed = true;
    }
  }
  if (closeFailed) throw new UserFacingError('No se ha podido cerrar el archivo BC3 seleccionado.');
  if (!total) throw new UserFacingError('El archivo BC3 está vacío.');
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/** Local bytes only. No app copy of the picker result and no parse before the limit check. */
export async function pickBc3Bytes(uid: string): Promise<Uint8Array | null> {
  const assertCurrent = begin(uid);
  const bytes = await pick(assertCurrent);
  assertCurrent();
  return bytes;
}

/** The caller also gives a live guard for the import destination/draft shown by its UI. */
export async function pickBc3Preview(
  uid: string,
  options: Bc3ParseOptions,
  contextIsCurrent: () => boolean,
) {
  const assertCurrent = begin(uid, contextIsCurrent);
  const bytes = await pick(assertCurrent);
  assertCurrent();
  return bytes ? parseBc3(bytes, options) : null;
}

/** First device reconciliation of the process invalidates unissued capabilities. */
export function invalidateBc3AtStartup(): void {
  if (invalidatedAtStartup) return;
  startupGeneration++;
  preparedByUid.clear();
  invalidatedAtStartup = true;
}

/** D3 invalidates in-memory operations. Disabled handoff means no owned BC3 files to purge. */
export async function purgeBc3Files(uid: string): Promise<void> {
  invalidated.set(uid, (invalidated.get(uid) ?? 0) + 1);
  preparedByUid.delete(uid);
}

interface CurrentBc3Document {
  document: ConstructionDocument;
  id: string;
  revision: number;
}

interface PrepareBc3ShareOptions extends Bc3ExportOptions {
  name: string;
  scope: PriceReviewScope;
  current: () => CurrentBc3Document | null | undefined;
}

export interface PreparedBc3Share {
  readonly fileName: string;
  readonly warnings: readonly string[];
}

// A retained capability can only keep its UID, not the document snapshot after D3.
const preparedOwner = new WeakMap<PreparedBc3Share, string>();
const preparedByUid = new Map<string, WeakMap<PreparedBc3Share, () => void>>();

/** No I/O. There is intentionally no public raw-bytes share bypassing the PVP gate. */
export function prepareBc3Share(
  document: ConstructionDocument,
  options: PrepareBc3ShareOptions,
): PreparedBc3Share {
  const scope = { ...options.scope };
  const current = options.current;
  const assertCurrent = begin(scope.uid, () => {
    const live = current();
    return (
      sessionRevision() === scope.sessionRevision &&
      live?.document === document &&
      live.id === scope.documentId &&
      live.revision === scope.documentRevision
    );
  });
  const { warnings } = serializeBc3(document, {
    now: options.now,
    scope,
    review: options.review,
  });
  const original = JSON.stringify(document);
  const assertPrepared = () => {
    assertCurrent();
    if (JSON.stringify(document) !== original)
      throw new UserFacingError(
        'La sesión o el documento ha cambiado. Vuelve a preparar la operación BC3.',
      );
  };
  const prepared = Object.freeze({
    fileName: bc3FileName(options.name),
    warnings: Object.freeze(warnings),
  });
  let pending = preparedByUid.get(scope.uid);
  if (!pending) {
    pending = new WeakMap();
    preparedByUid.set(scope.uid, pending);
  }
  pending.set(prepared, assertPrepared);
  preparedOwner.set(prepared, scope.uid);
  return prepared;
}

/** Fail closed: Expo provides neither a completed read nor a safe revocation signal. */
export async function sharePreparedBc3(prepared: PreparedBc3Share): Promise<void> {
  const uid = preparedOwner.get(prepared);
  const bucket = uid === undefined ? undefined : preparedByUid.get(uid);
  const pending = bucket?.get(prepared);
  preparedOwner.delete(prepared);
  if (!pending) throw new UserFacingError('Vuelve a preparar el archivo BC3 antes de compartir.');
  bucket?.delete(prepared);
  pending();
  throw new UserFacingError(
    'La exportación BC3 nativa no está habilitada: no se puede garantizar una entrega compatible con el borrado de sesión.',
  );
}
