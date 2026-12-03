import { parseBc3 } from '@bg/domain/bc3';
import { confirmPriceReview, inspectPriceReview } from '@bg/domain/construction-document';
import {
  createBc3CopyController,
  type Bc3CopyPort,
  type CopyDestination,
} from '../src/platform/bc3Copy.internal';

const source = Uint8Array.from(
  '~V|X|FIEBDC-3/2020|Prueba|Obra\\COSTE\\VENTA|ANSI||2|\r\n~C|R##||Obra|||0|\r\n~C|P|ud|Partida|987654.32\\12.50||0|\r\n~D|R##|P\\1\\1\\|',
  (char) => char.charCodeAt(0),
);

const destination = Object.freeze({}) as CopyDestination;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const mockMethod = <Name extends keyof Bc3CopyPort>() =>
  jest.fn<ReturnType<Bc3CopyPort[Name]>, Parameters<Bc3CopyPort[Name]>>();

function scenario() {
  const document = parseBc3(source, { target: 'budget', today: '2026-02-01' }).document!;
  const scope = { uid: 'qa-a', sessionRevision: 1, documentId: 'budget/qa', documentRevision: 3 };
  let session = { uid: scope.uid, revision: scope.sessionRevision };
  let live = { document, id: scope.documentId, revision: scope.documentRevision };
  const port = {
    chooseDestination: mockMethod<'chooseDestination'>().mockResolvedValue(destination),
    admit: mockMethod<'admit'>().mockResolvedValue(true),
    writeAndClose: mockMethod<'writeAndClose'>().mockResolvedValue('closed'),
    revoke: mockMethod<'revoke'>().mockReturnValue(true),
  };
  const controller = createBc3CopyController(port, () => session);
  const options = { name: 'Obra / propia', scope, current: () => live, now: new Date(2026, 1, 1) };
  return {
    controller,
    port,
    document,
    options,
    prepare: () => controller.prepare(document, options),
    editRevision: () => {
      live = { ...live, revision: 4 };
    },
    rotate: () => {
      session = { uid: 'qa-b', revision: 2 };
      session = { uid: 'qa-a', revision: 3 };
    },
    switchTo: (uid: string) => {
      session = { uid, revision: session.revision + 1 };
      const current = parseBc3(source, { target: 'budget' }).document!;
      return controller.prepare(current, {
        ...options,
        scope: { ...scope, uid, sessionRevision: session.revision },
        current: () => ({
          document: current,
          id: scope.documentId,
          revision: scope.documentRevision,
        }),
      });
    },
  };
}

it('chooses a destination without bytes, admits the operation and only sends the sanitized BC3', async () => {
  const { controller, port, prepare } = scenario();
  const prepared = prepare();
  expect(prepared.fileName).toBe('Obra-propia.bc3');
  expect(prepared.warnings.join(' ')).toMatch(/ubicación|costes internos/i);
  expect(port.chooseDestination).not.toHaveBeenCalled();
  await expect(controller.save(prepared, [...prepared.warnings])).resolves.toBe('saved');
  const [operation, name] = port.chooseDestination.mock.calls[0]!;
  expect(name).toBe('Obra-propia.bc3');
  expect(operation).toEqual({
    id: expect.any(Number),
    uid: 'qa-a',
    sessionRevision: 1,
    generation: 0,
  });
  expect(port.chooseDestination.mock.calls[0]).toHaveLength(2);
  expect(port.admit).toHaveBeenCalledWith(operation, destination);
  const [writtenOperation, writtenDestination, written] = port.writeAndClose.mock.calls[0]!;
  expect(writtenOperation).toBe(operation);
  expect(writtenDestination).toBe(destination);
  expect(String.fromCharCode(...written)).toContain('12.50');
  expect(String.fromCharCode(...written)).not.toMatch(/COSTE|987654/);
  expect([...written.slice(-3)]).toEqual([13, 10, 26]);
  expect(port.revoke).toHaveBeenCalledTimes(1);
});

it('does not open a destination without exact acknowledgement or after cancelling the preparation', async () => {
  const { controller, port, prepare } = scenario();
  await expect(controller.save(prepare(), [])).rejects.toThrow(/avisos/);
  const discarded = prepare();
  controller.cancel(discarded);
  await expect(controller.save(discarded, discarded.warnings)).rejects.toThrow(/preparar/);
  expect(port.chooseDestination).not.toHaveBeenCalled();
  expect(port.writeAndClose).not.toHaveBeenCalled();
});

it('keeps the existing PVP review and requires the receipt bound to this scope', () => {
  const { controller, port, document, options } = scenario();
  const item = document.concepts[document.tree[0]!.conceptId]!;
  delete item.priceEvidence;
  delete item.cost;
  document.header.priceLabels = [];
  expect(() => controller.prepare(document, options)).toThrow(/revisa el precio/i);
  const plan = inspectPriceReview(document, { channel: 'bc3', scope: options.scope });
  const review = confirmPriceReview(plan, plan.required);
  expect(controller.prepare(document, { ...options, review }).fileName).toBe('Obra-propia.bc3');
  expect(() =>
    controller.prepare(document, {
      ...options,
      review,
      scope: { ...options.scope, documentRevision: 4 },
      current: () => ({ document, id: options.scope.documentId, revision: 4 }),
    }),
  ).toThrow(/revisa el precio/i);
  item.prices = ['987654.32', '12.50'];
  expect(() => controller.prepare(document, options)).toThrow(/^(?!.*987654).*revisa el precio/i);
  expect(port.chooseDestination).not.toHaveBeenCalled();
});

it('does not admit or emit on picker cancellation and disallows double use while it is open', async () => {
  const { controller, port, prepare } = scenario();
  const selection = deferred<CopyDestination | null>();
  const prepared = prepare();
  port.chooseDestination.mockReturnValueOnce(selection.promise);
  const first = controller.save(prepared, prepared.warnings);
  await expect(controller.save(prepared, prepared.warnings)).rejects.toThrow(/preparar/);
  selection.resolve(null);
  await expect(first).resolves.toBe('cancelled');
  expect(port.chooseDestination).toHaveBeenCalledTimes(1);
  expect(port.admit).not.toHaveBeenCalled();
  expect(port.writeAndClose).not.toHaveBeenCalled();
});

it('revokes an open selector immediately and drops prepared state for the UID without waiting', async () => {
  const { controller, port, prepare } = scenario();
  const selection = deferred<CopyDestination>();
  port.chooseDestination.mockReturnValueOnce(selection.promise);
  const other = prepare();
  const prepared = prepare();
  const pending = controller.save(prepared, prepared.warnings);
  controller.revokeUid('qa-a');
  expect(port.revoke).toHaveBeenCalledWith(port.chooseDestination.mock.calls[0]![0]);
  await expect(controller.save(other, other.warnings)).rejects.toThrow(/preparar/);
  selection.resolve(destination);
  await expect(pending).rejects.toThrow(/sesión.*documento/);
  expect(port.admit).not.toHaveBeenCalled();
  expect(port.revoke).toHaveBeenCalledTimes(1);
});

it('never emits bytes if D3 beats admission, even if a stale admission says yes afterward', async () => {
  const { controller, port, prepare } = scenario();
  const admission = deferred<boolean>();
  const started = deferred<void>();
  port.admit.mockImplementationOnce(() => {
    started.resolve();
    return admission.promise;
  });
  const prepared = prepare();
  const pending = controller.save(prepared, prepared.warnings);
  await started.promise;
  controller.revokeUid('qa-a');
  expect(port.revoke).toHaveBeenCalledTimes(1);
  admission.resolve(true);
  await expect(pending).rejects.toThrow(/sesión.*documento/);
  expect(port.writeAndClose).not.toHaveBeenCalled();
});

it('revokes without waiting if writing won the race, and suppresses a late closed result', async () => {
  const { controller, port, prepare } = scenario();
  const writing = deferred<'closed'>();
  const started = deferred<void>();
  port.writeAndClose.mockImplementationOnce(() => {
    started.resolve();
    return writing.promise;
  });
  const prepared = prepare();
  const pending = controller.save(prepared, prepared.warnings);
  await started.promise;
  controller.revokeUid('qa-a');
  expect(port.revoke).toHaveBeenCalledWith(port.writeAndClose.mock.calls[0]![0]);
  writing.resolve('closed');
  await expect(pending).rejects.toThrow(/sesión.*documento/);
  expect(port.revoke).toHaveBeenCalledTimes(1);
});

it.each(['A→B→A', 'revision', 'in-place edit'])(
  'revalidates %s after the picker before admitting or writing',
  async (kind) => {
    const { controller, port, prepare, rotate, editRevision, document } = scenario();
    const selection = deferred<CopyDestination>();
    port.chooseDestination.mockReturnValueOnce(selection.promise);
    const prepared = prepare();
    const pending = controller.save(prepared, prepared.warnings);
    if (kind === 'A→B→A') rotate();
    else if (kind === 'revision') editRevision();
    else document.business.address = 'Otra obra';
    selection.resolve(destination);
    await expect(pending).rejects.toThrow(/sesión.*documento/);
    expect(port.admit).not.toHaveBeenCalled();
    expect(port.writeAndClose).not.toHaveBeenCalled();
  },
);

it('does not emit if the port denies admission', async () => {
  const { controller, port, prepare } = scenario();
  port.admit.mockResolvedValueOnce(false);
  const prepared = prepare();
  await expect(controller.save(prepared, prepared.warnings)).rejects.toThrow(/destino/);
  expect(port.writeAndClose).not.toHaveBeenCalled();
});

it('does not emit on an ambiguous destination or admission result', async () => {
  const { controller, port, prepare } = scenario();
  port.chooseDestination.mockResolvedValueOnce(undefined as unknown as CopyDestination);
  const missing = prepare();
  await expect(controller.save(missing, missing.warnings)).rejects.toThrow(/destino/);
  expect(port.admit).not.toHaveBeenCalled();
  port.admit.mockResolvedValueOnce('unknown' as unknown as boolean);
  const ambiguous = prepare();
  await expect(controller.save(ambiguous, ambiguous.warnings)).rejects.toThrow(/destino/);
  expect(port.writeAndClose).not.toHaveBeenCalled();
});

it.each(['incomplete', 'close error'] as const)(
  'never reports success on %s and does not leak native errors',
  async (kind) => {
    const { controller, port, prepare } = scenario();
    if (kind === 'incomplete') port.writeAndClose.mockResolvedValueOnce('incomplete');
    else port.writeAndClose.mockRejectedValueOnce(new Error('private: secret file name'));
    const prepared = prepare();
    await expect(controller.save(prepared, prepared.warnings)).rejects.toThrow(
      /^(?!.*secret).*copia parcial/i,
    );
    expect(port.revoke).toHaveBeenCalledTimes(1);
  },
);

it('reports a D3 port failure without leaving JS admission open', async () => {
  const { controller, port, prepare } = scenario();
  const selection = deferred<CopyDestination>();
  port.chooseDestination.mockReturnValueOnce(selection.promise);
  port.revoke.mockReturnValueOnce(false).mockReturnValueOnce(false);
  const preparation = prepare();
  const pending = controller.save(preparation, preparation.warnings);
  expect(() => controller.revokeUid('qa-a')).toThrow(/invalidar/);
  // A retry must not report a clean reset while the same native operation is unretired.
  expect(() => controller.revokeUid('qa-a')).toThrow(/invalidar/);
  expect(() => controller.revokeUid('qa-a')).not.toThrow();
  expect(port.revoke).toHaveBeenCalledTimes(3);
  selection.resolve(destination);
  await expect(pending).rejects.toThrow(/sesión.*documento/);
  expect(port.writeAndClose).not.toHaveBeenCalled();
});

it('does not send bytes if the document changes during native admission', async () => {
  const { controller, port, prepare, editRevision } = scenario();
  const admission = deferred<boolean>();
  const started = deferred<void>();
  port.admit.mockImplementationOnce(() => {
    started.resolve();
    return admission.promise;
  });
  const prepared = prepare();
  const saving = controller.save(prepared, prepared.warnings);
  await started.promise;
  editRevision();
  admission.resolve(true);
  await expect(saving).rejects.toThrow(/sesión.*documento/);
  expect(port.writeAndClose).not.toHaveBeenCalled();
});

it.each(['false', 'throw'])(
  'does not present cancellation as clean when revoke returns %s',
  async (failure) => {
    const { controller, port, prepare } = scenario();
    port.chooseDestination.mockResolvedValueOnce(null);
    if (failure === 'false') port.revoke.mockReturnValueOnce(false);
    else
      port.revoke.mockImplementationOnce(() => {
        throw new Error('private provider error');
      });
    const prepared = prepare();
    await expect(controller.save(prepared, prepared.warnings)).rejects.toThrow(
      /^(?!.*private).*invalidar/i,
    );
    expect(port.admit).not.toHaveBeenCalled();
    expect(port.writeAndClose).not.toHaveBeenCalled();
    expect(port.revoke).toHaveBeenCalledTimes(1);
  },
);

it('retries outstanding revocation once per attempt before opening a selector for that UID', async () => {
  const { controller, port, prepare } = scenario();
  const first = prepare();
  const second = prepare();
  const third = prepare();
  port.chooseDestination.mockResolvedValueOnce(null);
  port.revoke.mockReturnValueOnce(false).mockReturnValueOnce(false);
  const old = controller.save(first, first.warnings);
  await old.catch(() => undefined); // Both versions reach the same native cleanup failure.
  await expect(controller.save(second, second.warnings)).rejects.toThrow(/invalidar/);
  expect(port.chooseDestination).toHaveBeenCalledTimes(1);
  expect(port.revoke).toHaveBeenCalledTimes(2);
  await expect(controller.save(third, third.warnings)).resolves.toBe('saved');
  expect(port.revoke).toHaveBeenNthCalledWith(3, port.chooseDestination.mock.calls[0]![0]);
  expect(port.revoke.mock.invocationCallOrder[2]).toBeLessThan(
    port.chooseDestination.mock.invocationCallOrder[1]!,
  );
});

it('does not open a second concurrent selector for the same UID after a retry succeeds', async () => {
  const { controller, port, prepare } = scenario();
  const previous = prepare();
  port.chooseDestination.mockResolvedValueOnce(null);
  port.revoke.mockReturnValueOnce(false);
  await controller.save(previous, previous.warnings).catch(() => undefined);
  const selection = deferred<CopyDestination | null>();
  port.chooseDestination.mockReturnValueOnce(selection.promise);
  const one = prepare();
  const two = prepare();
  const pending = controller.save(one, one.warnings);
  await expect(controller.save(two, two.warnings)).rejects.toThrow(/operación.*en curso/i);
  expect(port.chooseDestination).toHaveBeenCalledTimes(2);
  selection.resolve(null);
  await expect(pending).resolves.toBe('cancelled');
});

it('keeps revocation debt bound to its UID and does not retry it for another UID', async () => {
  const { controller, port, prepare, switchTo } = scenario();
  port.chooseDestination.mockResolvedValueOnce(null);
  port.revoke.mockReturnValueOnce(false);
  const failed = prepare();
  await expect(controller.save(failed, failed.warnings)).rejects.toThrow(/invalidar/);
  const other = switchTo('qa-b');
  await expect(controller.save(other, other.warnings)).resolves.toBe('saved');
  expect(port.revoke.mock.calls.map(([operation]) => operation.uid)).toEqual(['qa-a', 'qa-b']);
  controller.revokeUid('qa-a');
  expect(port.revoke.mock.calls.map(([operation]) => operation.uid)).toEqual([
    'qa-a',
    'qa-b',
    'qa-a',
  ]);
});

it('does not report a cancellation result as current after D3 changes scope during retirement', async () => {
  const { controller, port, prepare, rotate } = scenario();
  port.chooseDestination.mockResolvedValueOnce(null);
  port.revoke.mockImplementationOnce(() => {
    rotate();
    return true;
  });
  const prepared = prepare();
  await expect(controller.save(prepared, prepared.warnings)).rejects.toThrow(/sesión.*documento/);
  expect(port.writeAndClose).not.toHaveBeenCalled();
});
