type QaOperation = 'recordProjectPayment' | 'voidProjectPayment';
type Evidence = 'commit-ocultado' | 'reenvío-idéntico' | 'reenvío-distinto';

/** QA only: keep the evidence in RAM and never log inputs or identifiers. */
export function createPaymentsQaFault(
  target: QaOperation,
  enabled: () => boolean,
  mark: (event: Evidence) => void,
) {
  let committed: { input: string; id: string; revision: number } | undefined;
  let replayed = false;

  return async <Request, Response>(
    name: string,
    invoke: (data?: Request) => Promise<{ data: Response }>,
    data?: Request,
  ) => {
    if (name !== target || !enabled() || replayed) return invoke(data);
    if (
      !data ||
      typeof data !== 'object' ||
      !('operationId' in data) ||
      typeof data.operationId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        data.operationId,
      )
    )
      throw new Error('BG019-QA: falta un UUID válido');

    // Both write DTOs are flat. Also compare the absence of fields, including confirmationToken.
    const input = JSON.stringify(Object.entries(data).sort(([a], [b]) => a.localeCompare(b)));
    if (committed && input !== committed.input) {
      mark('reenvío-distinto');
      throw new Error('BG019-QA: el reenvío no coincide');
    }
    const response = await invoke(data);
    const movement = (
      response.data as {
        movement?: { id?: unknown; revision?: unknown; kind?: unknown };
      } | null
    )?.movement;
    if (
      typeof movement?.id !== 'string' ||
      !/^[a-zA-Z0-9]{20}$/.test(movement.id) ||
      typeof movement.revision !== 'number' ||
      !Number.isSafeInteger(movement.revision) ||
      movement.revision < 1 ||
      movement.kind !== (target === 'recordProjectPayment' ? 'receipt' : 'void')
    )
      throw new Error('BG019-QA: el SDK no devolvió un movimiento confirmado');

    if (!committed) {
      committed = { input, id: movement.id, revision: movement.revision };
      mark('commit-ocultado');
      throw new Error('BG019-QA: respuesta ocultada');
    }
    if (committed.id !== movement.id || committed.revision !== movement.revision) {
      mark('reenvío-distinto');
      throw new Error('BG019-QA: el servidor no devolvió el mismo movimiento');
    }
    replayed = true;
    committed = undefined;
    mark('reenvío-idéntico');
    return response;
  };
}
