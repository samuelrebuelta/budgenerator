import { bc3FileName, serializeBc3, type Bc3ExportOptions } from '@bg/domain/bc3';
import { inspectBc3Export } from '@bg/domain/bc3/inspectExport';
import type { ConstructionDocument, PriceReviewScope } from '@bg/domain/construction-document';
import { UserFacingError } from '@bg/domain/lib/errors';

declare const destinationBrand: unique symbol;
/** Local capability, never a path or URI. */
export type CopyDestination = { readonly [destinationBrand]: true };

interface CopyOperation {
  readonly id: number;
  readonly uid: string;
  readonly sessionRevision: number;
  readonly generation: number;
}

/** Internal port, not a raw-bytes product API. */
export interface Bc3CopyPort {
  chooseDestination(operation: CopyOperation, fileName: string): Promise<CopyDestination | null>;
  admit(operation: CopyOperation, destination: CopyDestination): Promise<boolean>;
  writeAndClose(
    operation: CopyOperation,
    destination: CopyDestination,
    bytes: Uint8Array,
  ): Promise<'closed' | 'incomplete' | 'collision'>;
  /** Synchronously record revocation and request cleanup, without waiting for provider I/O. */
  revoke(operation: CopyOperation): boolean;
}

interface PrepareOptions extends Bc3ExportOptions {
  name: string;
  scope: PriceReviewScope;
  current: () =>
    { document: ConstructionDocument; id: string; revision: number } | null | undefined;
}

interface Prepared {
  readonly fileName: string;
  readonly warnings: readonly string[];
}

interface Snapshot {
  document: ConstructionDocument;
  exact: string;
  scope: PriceReviewScope;
  generation: number;
  now: Date;
  review: Bc3ExportOptions['review'];
  current: PrepareOptions['current'];
}

const COPY_NOTICE =
  'La copia se guarda en la ubicación que elijas. BudGenerator no vuelve a abrirla ni la borra al salir.';
const DESTINATION_ERROR = 'No se ha podido abrir el destino de la copia BC3.';
const WRITE_ERROR =
  'No se ha podido confirmar el guardado BC3. Puede quedar una copia parcial en el destino.';
const COLLISION_ERROR = 'Ya existe un archivo con ese nombre. No se ha sobrescrito.';
const REVOKE_ERROR = 'No se ha podido invalidar la operación de copia BC3.';

function stale(): never {
  throw new UserFacingError(
    'La sesión o el documento ha cambiado. Vuelve a preparar la copia BC3.',
  );
}

/** Only instantiated by host tests until a native arbiter and its D3 wiring are verified. */
export function createBc3CopyController(
  port: Bc3CopyPort,
  readSession: () => { uid: string; revision: number } | null,
) {
  let nextId = 0;
  const generations = new Map<string, number>();
  const owners = new WeakMap<Prepared, string>();
  const preparedByUid = new Map<string, WeakMap<Prepared, Snapshot>>();
  const active = new Map<CopyOperation, Snapshot>();
  const starting = new Set<string>();
  // Keep only opaque operation metadata, never its destination, document, review
  // or bytes. D3 must be able to retry a negative/thrown port revocation.
  const unretired = new Set<CopyOperation>();
  const revocationsInProgress = new Set<CopyOperation>();
  const generationOf = (uid: string) => generations.get(uid) ?? 0;

  const assertSnapshot = (snapshot: Snapshot) => {
    const live = snapshot.current();
    const { scope } = snapshot;
    if (
      live?.document !== snapshot.document ||
      live.id !== scope.documentId ||
      live.revision !== scope.documentRevision ||
      JSON.stringify(snapshot.document) !== snapshot.exact
    )
      stale();
    const session = readSession();
    if (
      session?.uid !== scope.uid ||
      session.revision !== scope.sessionRevision ||
      generationOf(scope.uid) !== snapshot.generation
    )
      stale();
  };

  function prepare(document: ConstructionDocument, options: PrepareOptions): Prepared {
    const scope = { ...options.scope };
    const snapshot = {
      document,
      exact: JSON.stringify(document),
      scope,
      generation: generationOf(scope.uid),
      now: new Date(options.now?.getTime() ?? Date.now()),
      review: options.review,
      current: options.current,
    };
    assertSnapshot(snapshot);
    const warnings = inspectBc3Export(document, {
      now: snapshot.now,
      scope,
      review: snapshot.review,
    });
    const prepared = Object.freeze({
      fileName: bc3FileName(options.name),
      warnings: Object.freeze([COPY_NOTICE, ...warnings]),
    });
    let bucket = preparedByUid.get(scope.uid);
    if (!bucket) {
      bucket = new WeakMap();
      preparedByUid.set(scope.uid, bucket);
    }
    owners.set(prepared, scope.uid);
    bucket.set(prepared, snapshot);
    return prepared;
  }

  function take(prepared: Prepared) {
    const uid = owners.get(prepared);
    const bucket = uid === undefined ? undefined : preparedByUid.get(uid);
    const snapshot = bucket?.get(prepared);
    owners.delete(prepared);
    bucket?.delete(prepared);
    return snapshot;
  }

  function start(prepared: Prepared, acknowledged: readonly string[]): CopyOperation {
    const snapshot = take(prepared);
    if (!snapshot) throw new UserFacingError('Vuelve a preparar la copia BC3.');
    if (
      !Array.isArray(acknowledged) ||
      acknowledged.length !== prepared.warnings.length ||
      prepared.warnings.some((warning, index) => acknowledged[index] !== warning)
    )
      throw new UserFacingError('Confirma los avisos antes de guardar una copia BC3.');
    assertSnapshot(snapshot);
    const { uid, sessionRevision } = snapshot.scope;
    if (starting.has(uid) || [...active.keys()].some((operation) => operation.uid === uid))
      throw new UserFacingError('Ya hay una operación de copia BC3 en curso.');
    starting.add(uid);
    try {
      // One synchronous retry per outstanding identifier; never wait on the provider.
      assertRetired([...unretired].filter((operation) => operation.uid === uid));
      assertSnapshot(snapshot);
      const operation = Object.freeze({
        id: ++nextId,
        uid,
        sessionRevision,
        generation: snapshot.generation,
      });
      active.set(operation, snapshot);
      return operation;
    } finally {
      starting.delete(uid);
    }
  }

  function assertActive(operation: CopyOperation): Snapshot {
    const snapshot = active.get(operation);
    if (!snapshot) return stale();
    assertSnapshot(snapshot);
    return snapshot;
  }

  async function observe<T>(
    operation: CopyOperation,
    result: Promise<T>,
    failure: string,
  ): Promise<T> {
    try {
      return await result;
    } catch {
      assertActive(operation);
      throw new UserFacingError(failure);
    }
  }

  function callPort<T>(
    operation: CopyOperation,
    call: () => Promise<T>,
    failure: string,
  ): Promise<T> {
    try {
      return observe(operation, call(), failure);
    } catch {
      assertActive(operation);
      throw new UserFacingError(failure);
    }
  }

  function emit(operation: CopyOperation, destination: CopyDestination) {
    const snapshot = assertActive(operation);
    const { bytes } = serializeBc3(snapshot.document, {
      scope: snapshot.scope,
      review: snapshot.review,
      now: snapshot.now,
    });
    assertActive(operation);
    return callPort(
      operation,
      () => port.writeAndClose(operation, destination, bytes),
      WRITE_ERROR,
    );
  }

  function revoke(operation: CopyOperation) {
    if (revocationsInProgress.has(operation)) return false;
    // Fail closed on synchronous re-entry into the controller during a port call.
    unretired.add(operation);
    revocationsInProgress.add(operation);
    let retired = false;
    try {
      retired = port.revoke(operation) === true;
    } catch {
      // Leave the metadata available for retry, not the snapshot.
    } finally {
      revocationsInProgress.delete(operation);
    }
    if (retired) unretired.delete(operation);
    return retired;
  }

  function assertRetired(operations: CopyOperation[]) {
    if (operations.map(revoke).some((ok) => !ok)) throw new UserFacingError(REVOKE_ERROR);
  }

  function finish<T extends 'saved' | 'cancelled'>(operation: CopyOperation, result: T): T {
    const snapshot = assertActive(operation);
    active.delete(operation);
    assertRetired([operation]);
    assertSnapshot(snapshot);
    return result;
  }

  async function save(
    prepared: Prepared,
    acknowledged: readonly string[],
  ): Promise<'saved' | 'cancelled'> {
    // Keep only the in-flight ID here. D3 can drop the snapshot even if a port
    // promise never resolves; bytes exist only for the already-admitted call.
    const operation = start(prepared, acknowledged);
    try {
      const destination = await callPort(
        operation,
        () => port.chooseDestination(operation, prepared.fileName),
        DESTINATION_ERROR,
      );
      assertActive(operation);
      if (destination === null) return finish(operation, 'cancelled');
      if (typeof destination !== 'object' || Array.isArray(destination))
        throw new UserFacingError(DESTINATION_ERROR);
      if (
        (await callPort(operation, () => port.admit(operation, destination), DESTINATION_ERROR)) !==
        true
      ) {
        assertActive(operation);
        throw new UserFacingError(DESTINATION_ERROR);
      }
      const result = await emit(operation, destination);
      if (result !== 'closed') {
        assertActive(operation);
        throw new UserFacingError(result === 'collision' ? COLLISION_ERROR : WRITE_ERROR);
      }
      return finish(operation, 'saved');
    } finally {
      if (active.delete(operation)) revoke(operation);
    }
  }

  // Integration point for D3, not registered in production. No waits on picker,
  // admission or writing: the port must retire the generation before scheduling cleanup.
  function revokeUid(uid: string): void {
    generations.set(uid, generationOf(uid) + 1);
    preparedByUid.delete(uid);
    const retiring = [...new Set([...active.keys(), ...unretired])].filter(
      (operation) => operation.uid === uid,
    );
    for (const operation of retiring) active.delete(operation);
    assertRetired(retiring);
  }

  return {
    prepare,
    cancel: (prepared: Prepared) => {
      take(prepared);
    },
    save,
    revokeUid,
  };
}
