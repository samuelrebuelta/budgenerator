import {
  bc3FileName,
  preparePublicPrices,
  serializeBc3,
  type Bc3ExportOptions,
  type Bc3ExportResult,
} from '@/entities/construction-document';
import type { ConstructionDocument } from '@/entities/construction-document';
import { sessionRevision, sessionUid } from '@/shared/model/session';

export interface PreparedExport extends Bc3ExportResult {
  fileName: string;
}

const pendingExports = new WeakMap<
  PreparedExport,
  {
    document: ConstructionDocument;
    uid: string | null;
    revision: number;
    options?: Bc3ExportOptions;
  }
>();

function exportSessionError() {
  return new Error('La sesión o el documento ha cambiado. Vuelve a preparar la exportación.');
}

/** Serializes locally; nothing is uploaded. */
export function prepareBc3Export(
  document: ConstructionDocument,
  name: string,
  options?: Bc3ExportOptions,
): PreparedExport {
  const uid = sessionUid();
  const revision = sessionRevision();
  if (options?.scope && (options.scope.uid !== uid || options.scope.sessionRevision !== revision))
    throw exportSessionError();
  const prepared = { ...serializeBc3(document, options), fileName: bc3FileName(name) };
  pendingExports.set(prepared, {
    document,
    uid,
    revision,
    ...(options?.review
      ? { options: { ...options, scope: options.scope && { ...options.scope } } }
      : {}),
  });
  return prepared;
}

export function downloadPreparedBc3(
  prepared: PreparedExport,
  document: ConstructionDocument | null | undefined,
) {
  const context = pendingExports.get(prepared);
  if (
    !context ||
    context.document !== document ||
    context.uid !== sessionUid() ||
    context.revision !== sessionRevision()
  )
    throw exportSessionError();
  if (context.options?.review)
    preparePublicPrices(
      document,
      { channel: 'bc3', scope: context.options.scope },
      context.options.review,
    );
  downloadBytes(prepared.bytes, prepared.fileName);
}

/** Saves the bytes through a temporary object URL that is always released. */
export function downloadBytes(bytes: Uint8Array, fileName: string) {
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

export async function readFileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}
