import { parseBc3 } from '@bg/domain/bc3';
import { confirmPriceReview, inspectPriceReview } from '@bg/domain/construction-document';
import type { Bc3CopyPort, CopyDestination } from '../src/platform/bc3Copy.internal';
import {
  createBc3CopyRegistry,
  type Bc3CopyRetirement,
} from '../src/platform/bc3CopyRegistry.internal';

const destination = Object.freeze({}) as CopyDestination;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: () => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = () => fail(new Error('private provider error'));
  });
  return { promise, resolve, reject };
}

function scenario(prices: boolean | 'blocked' = false) {
  const document = parseBc3(
    Uint8Array.from(
      '~V|X|FIEBDC-3/2020|Prueba|Obra\\COSTE\\VENTA|ANSI||2|\r\n~C|R##||Obra|||0|\r\n~C|P|ud|Partida|987654.32\\12.50||0|\r\n~D|R##|P\\1\\1\\|',
      (char) => char.charCodeAt(0),
    ),
    { target: 'budget' },
  ).document!;
  if (prices) {
    const item = document.concepts[document.tree[0]!.conceptId]!;
    delete item.priceEvidence;
    delete item.cost;
    document.header.priceLabels = [];
    if (prices === 'blocked') item.prices = ['987654.32', '12.50'];
  }
  const registry = createBc3CopyRegistry();
  let status: Bc3CopyRetirement = 'drained';
  let session = { uid: 'qa-a', incarnation: Symbol(), revision: 1, ready: true };
  let focus: symbol | null = Symbol();
  let live = { document, id: 'budget/qa', revision: 1 };
  const port = {
    chooseDestination: jest.fn(async () => destination as CopyDestination | null),
    admit: jest.fn(async () => true),
    writeAndClose: jest
      .fn<ReturnType<Bc3CopyPort['writeAndClose']>, []>()
      .mockResolvedValue('closed'),
    revoke: jest.fn(() => true),
  } satisfies Bc3CopyPort;
  const binding = {
    port,
    invalidate: jest.fn(() => undefined as void),
    retirementStatus: jest.fn(() => status),
  };
  const load = jest.fn(() => binding);
  const source = { readSession: () => session, readFocus: () => focus, readDocument: () => live };
  return {
    registry,
    load,
    binding,
    port,
    open: () => registry.open(source, load),
    setStatus: (value: Bc3CopyRetirement) => {
      status = value;
    },
    setSession: (patch: Partial<typeof session>) => {
      session = { ...session, ...patch };
    },
    blur: () => {
      focus = null;
    },
    refocus: () => {
      focus = Symbol();
    },
    replaceDocument: () => {
      live = { ...live, document: { ...document } };
    },
    mutateDocument: () => {
      document.header.title = 'Otra obra';
    },
  };
}

it('no carga adaptador con autoridad no ready y solo registra un intento global', () => {
  const s = scenario();
  s.setSession({ ready: false });
  expect(s.open()).toBeNull();
  expect(s.load).not.toHaveBeenCalled();
  s.setSession({ ready: true });
  expect(s.open()).not.toBeNull();
  expect(s.open()).toBeNull();
  expect(s.load).toHaveBeenCalledTimes(1);
  expect(s.port.chooseDestination).not.toHaveBeenCalled();
});

it.each(['fulfilled', 'rejected'])(
  'cerca durante E/S (%s) sin esperarla ni desbloquear el siguiente UID',
  async (settlement) => {
    const s = scenario();
    const context = s.open()!;
    const prepared = context.prepare('Obra');
    const writing = deferred<void>();
    const pending = deferred<'closed'>();
    s.port.writeAndClose.mockImplementationOnce(() => {
      writing.resolve();
      return pending.promise;
    });
    const result = context.save(prepared, prepared.warnings);
    await writing.promise;
    s.setStatus('pending');
    s.binding.invalidate.mockImplementationOnce(() => {
      expect(context.isCurrent()).toBe(false);
      expect(s.open()).toBeNull();
    });
    expect(s.registry.fence()).toBe('pending');
    expect(s.port.revoke).toHaveBeenCalledTimes(1);
    s.setSession({ uid: 'qa-b', incarnation: Symbol() });
    expect(s.open()).toBeNull();
    if (settlement === 'fulfilled') pending.resolve('closed');
    else pending.reject();
    await expect(result).resolves.toBeNull();
    expect(s.open()).toBeNull(); // Promise settlement does not prove physical release.
    s.setStatus('drained');
    expect(s.registry.retryRetirement()).toBe('drained');
    const next = s.open()!;
    context.retire();
    expect(next.isCurrent()).toBe(true);
  },
);

it('conserva deuda global si el revoke lanza aunque el sondeo diga drained', async () => {
  const s = scenario();
  const selection = deferred<CopyDestination>();
  s.port.chooseDestination.mockReturnValueOnce(selection.promise);
  const context = s.open()!;
  const prepared = context.prepare('Obra');
  const result = context.save(prepared, prepared.warnings);
  s.binding.invalidate.mockImplementation(() => {
    throw new Error('private lease');
  });
  s.port.revoke.mockImplementation(() => {
    throw new Error('private lease');
  });
  expect(s.registry.fence()).toBe('unknown');
  expect(s.port.revoke).toHaveBeenCalledTimes(1);
  s.setSession({ uid: 'qa-b', incarnation: Symbol() });
  expect(s.open()).toBeNull();
  expect(s.registry.retryRetirement()).toBe('unknown');
  s.binding.invalidate.mockImplementation(() => undefined);
  expect(s.registry.retryRetirement()).toBe('unknown');
  s.port.revoke.mockReturnValue(true);
  expect(s.registry.retryRetirement()).toBe('drained');
  const next = s.open()!;
  selection.resolve(destination);
  await expect(result).resolves.toBeNull();
  expect(s.port.admit).not.toHaveBeenCalled();
  expect(next.isCurrent()).toBe(true);
});

it.each(['blur', 'A-B-A', 'same UID', 'revision', 'not ready', 'identity', 'content'])(
  'no resucita el preparado después de %s',
  async (change) => {
    const s = scenario();
    const context = s.open()!;
    const prepared = context.prepare('Obra');
    if (change === 'blur') s.blur();
    if (change === 'A-B-A') s.setSession({ uid: 'qa-b', incarnation: Symbol() });
    if (change === 'same UID') s.setSession({ incarnation: Symbol() });
    if (change === 'revision') s.setSession({ revision: 2 });
    if (change === 'not ready') s.setSession({ ready: false });
    if (change === 'identity') s.replaceDocument();
    if (change === 'content') s.mutateDocument();
    expect(context.isCurrent()).toBe(false); // Called synchronously by the source subscription.
    if (change === 'blur') s.refocus();
    if (change === 'A-B-A') s.setSession({ uid: 'qa-a', incarnation: Symbol() });
    if (change === 'not ready') s.setSession({ ready: true });
    await expect(context.save(prepared, prepared.warnings)).resolves.toBeNull();
    expect(s.port.chooseDestination).not.toHaveBeenCalled();
    expect(s.open()).not.toBeNull();
  },
);

it('no acepta resultados nativos no reconocidos como prueba de drenaje', () => {
  const s = scenario();
  expect(s.open()).not.toBeNull();
  s.binding.retirementStatus.mockImplementationOnce(() => {
    throw new Error('provider');
  });
  expect(s.registry.fence()).toBe('unknown');
  s.setStatus('unknown');
  expect(s.open()).toBeNull();
});

it('no reutiliza el contexto tras despachar el primer save', async () => {
  const s = scenario();
  const context = s.open()!;
  const prepared = context.prepare('Obra');
  const extra = context.prepare('Obra');
  await expect(context.save(prepared, prepared.warnings)).resolves.toBe('saved');
  await expect(context.save(extra, extra.warnings)).resolves.toBeNull();
  expect(() => context.prepare('Obra')).toThrow();
  expect(s.port.chooseDestination).toHaveBeenCalledTimes(1);
});

it.each([
  'blur/refoco',
  'A→B→A',
  'nuevo login del mismo UID',
  'intento nuevo sin cambiar autoridad',
])(
  'no acepta un recibo de dominio de otro intento tras %s, aunque objeto y scope coincidan',
  (change) => {
    const s = scenario(true);
    const first = s.open()!;
    const { document, scope } = first.candidate()!;
    const plan = inspectPriceReview(document, { channel: 'bc3', scope });
    const receipt = confirmPriceReview(plan, plan.required);
    if (change === 'blur/refoco') {
      s.blur();
      s.refocus();
    } else if (change === 'A→B→A') {
      s.setSession({ uid: 'qa-b', incarnation: Symbol() });
      s.setSession({ uid: 'qa-a', incarnation: Symbol() });
    } else if (change === 'nuevo login del mismo UID') {
      s.setSession({ incarnation: Symbol() });
    } else {
      first.retire();
    }
    expect(first.isCurrent()).toBe(false);
    const next = s.open()!;
    expect(next.candidate()!.document).toBe(document);
    expect(next.candidate()!.scope).toEqual(scope);
    // @ts-expect-error A domain receipt is not a mobile approval; also enforce it at runtime.
    expect(() => next.prepare('Obra', receipt)).toThrow(/revisar/i);
    expect(s.port.chooseDestination).not.toHaveBeenCalled();
  },
);

it.each(['blur/refoco', 'A→B→A', 'nuevo intento'])(
  'no transfiere plan ni aprobación opaca tras %s',
  (change) => {
    const s = scenario(true);
    const first = s.open()!;
    const plan = first.inspectPrices();
    const approval = first.approvePrices(plan, plan.required);
    const unapproved = first.inspectPrices();
    const currentApproval = first.approvePrices(unapproved, unapproved.required);
    if (change === 'blur/refoco') {
      s.blur();
      s.refocus();
    } else if (change === 'A→B→A') {
      s.setSession({ uid: 'qa-b', incarnation: Symbol() });
      s.setSession({ uid: 'qa-a', incarnation: Symbol() });
    } else first.retire();
    expect(first.isCurrent()).toBe(false);
    const next = s.open()!;
    const newPlan = next.inspectPrices();
    expect(newPlan).toEqual(plan);
    expect(() => next.approvePrices(unapproved, unapproved.required)).toThrow(/revisar/i);
    expect(() => next.prepare('Obra', approval)).toThrow(/revisar/i);
    expect(() => next.prepare('Obra', currentApproval)).toThrow(/revisar/i);
    expect(() => next.prepare('Obra', next.approvePrices(newPlan, newPlan.required))).not.toThrow();
    expect(s.port.chooseDestination).not.toHaveBeenCalled();
  },
);

it('confirma los lexemas exactos y consume la aprobación PVP una sola vez', async () => {
  const s = scenario(true);
  const context = s.open()!;
  const plan = context.inspectPrices();
  expect(plan.required).toHaveLength(1);
  expect(Object.isFrozen(plan.required)).toBe(true);
  const confirmed = plan.required[0]!;
  expect(() => context.approvePrices(plan, [])).toThrow(/precio/i);
  expect(() =>
    context.approvePrices(plan, [{ ...confirmed, price: `${confirmed.price}0` }]),
  ).toThrow(/precio/i);
  expect(() => context.approvePrices(plan, [{ ...confirmed, currency: 'USD' }])).toThrow(/precio/i);
  const approval = context.approvePrices(plan, [{ ...confirmed }]);
  expect(Object.keys(approval)).toEqual([]);
  expect(() => context.approvePrices(plan, plan.required)).toThrow(/revisar/i);
  const prepared = context.prepare('Obra', approval);
  expect(() => context.prepare('Obra', approval)).toThrow(/revisar/i);
  expect(s.port.chooseDestination).not.toHaveBeenCalled();
  await expect(context.save(prepared, [...prepared.warnings])).resolves.toBe('saved');
});

it('aunque el PVP esté aprobado no abre destino con avisos alterados', async () => {
  const s = scenario(true);
  const context = s.open()!;
  const plan = context.inspectPrices();
  const prepared = context.prepare('Obra', context.approvePrices(plan, plan.required));
  await expect(context.save(prepared, [...prepared.warnings, 'aviso adicional'])).rejects.toThrow(
    /avisos/i,
  );
  expect(s.port.chooseDestination).not.toHaveBeenCalled();
  expect(s.port.writeAndClose).not.toHaveBeenCalled();
});

it('no aprueba un plan sustituido dentro del mismo handle', () => {
  const s = scenario(true);
  const context = s.open()!;
  const oldPlan = context.inspectPrices();
  const approval = context.approvePrices(oldPlan, oldPlan.required);
  const newPlan = context.inspectPrices();
  expect(newPlan).toEqual(oldPlan);
  expect(() => context.approvePrices(oldPlan, oldPlan.required)).toThrow(/revisar/i);
  expect(() => context.prepare('Obra', approval)).toThrow(/revisar/i);
  expect(() =>
    context.prepare('Obra', context.approvePrices(newPlan, newPlan.required)),
  ).not.toThrow();
  expect(s.port.chooseDestination).not.toHaveBeenCalled();
});

it('mantiene el bloqueo y el error de dominio para precios ambiguos', () => {
  const s = scenario('blocked');
  const context = s.open()!;
  const plan = context.inspectPrices();
  expect(plan.blocked).toHaveLength(1);
  expect(() => context.approvePrices(plan, plan.required)).toThrow(/precio/i);
  expect(() => context.prepare('Obra')).toThrow(/precio/i);
  expect(s.port.chooseDestination).not.toHaveBeenCalled();
});
