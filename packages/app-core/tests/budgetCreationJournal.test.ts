import { describe, expect, it, vi } from 'vitest';
import {
  contentOf,
  createEmptyDocument,
  encodeContent,
  MAX_CONTENT_BYTES,
  splitUtf8,
  utf8ByteLength,
  type ConstructionDocument,
} from '@bg/domain/construction-document';
import {
  BudgetCreationJournalError,
  budgetCreationJournalKey,
  budgetCreationRecord,
  createBudgetCreationJournal,
  type BudgetCreationScope,
  type BudgetCreationJournalStorage,
} from '../src/stores/budgetCreationJournal.js';

const normal = { uid: 'uid:a', draftKey: 'budget' };
const lead = { uid: 'uid:a', draftKey: 'budget:lead:L' };
const current = () => true;
const draft = {
  id: '',
  revision: 0,
  number: 0,
  createdAt: '',
  updatedAt: '',
  document: createEmptyDocument('budget', { clientName: 'María' }),
};
const input = {
  attemptId: 'original',
  snapshot: JSON.stringify(draft, null, 2),
  totalBudgetsCreatedBefore: 0,
};

const richDocument: ConstructionDocument = {
  ...draft.document,
  header: { ...draft.document.header, baseUrl: 'https://example.test/', versionDate: '30112026' },
  settings: { ...draft.document.settings, sourceRecord: '~K||0\\0\\0\\0\\0|' },
  business: { ...draft.document.business, adjustment: { multiplier: 1.1, reason: 'Ajuste' } },
  concepts: {
    c0: {
      ...draft.document.concepts.c0!,
      decomposition: [{ conceptId: 'item', factor: '', yield: '1', percentageCodes: ['%MAT'] }],
    },
    item: {
      id: 'item',
      code: 'ITEM',
      unit: 'm²',
      summary: 'Partida',
      type: '3',
      text: 'Descripción',
      prices: ['12.50'],
      dates: [],
      decomposition: [],
      synonyms: ['ALT'],
      priceLabels: ['Venta'],
      cost: '4.20',
      privatePrices: [{ label: 'Coste', price: '4.20', date: '30112026' }],
      source: { catalogConceptId: 'original', catalogChapterId: 'chapter' },
      priceEvidence: {
        origin: 'bc3',
        prices: ['12.50'],
        labels: ['Venta'],
        column: 0,
        monetary: { currency: 'EUR', decimals: draft.document.settings.decimals },
      },
    },
  },
  tree: [
    {
      id: 'node',
      conceptId: 'item',
      factor: '',
      quantity: '1',
      children: [],
      measurement: {
        position: '1',
        total: '1',
        label: 'Medición',
        lines: [{ type: '', comment: 'Línea', units: '1', bimIds: ['bim'] }],
      },
    },
  ],
};

function badDocument(path: string, value: unknown) {
  const document = structuredClone(richDocument);
  const keys = path.split('.');
  const key = keys.pop()!;
  const owner = keys.reduce<Record<string, unknown>>(
    (parent, child) => parent[child] as Record<string, unknown>,
    document as unknown as Record<string, unknown>,
  );
  owner[key] = value;
  return document;
}

const attempt = (snapshot: string) => ({
  ...normal,
  ...input,
  snapshot,
  version: 1 as const,
  phase: 'prepared' as const,
});

function reasonOf(result: Promise<unknown>) {
  return result.then(
    () => 'accepted',
    (error: BudgetCreationJournalError) => error.reason,
  );
}

async function expectInvalidSnapshot(snapshot: string) {
  const { journal, slots } = fixture();
  const dispatch = vi.fn();
  expect(
    await reasonOf(journal.prepareAndDispatch(normal, { ...input, snapshot }, current, dispatch)),
  ).toBe('invalid');
  expect(dispatch).not.toHaveBeenCalled();
  expect(slots.size).toBe(0);
  expect(() => budgetCreationRecord(attempt(snapshot))).toThrow(
    expect.objectContaining({ reason: 'invalid' }),
  );
  slots.set(budgetCreationJournalKey(normal), JSON.stringify(attempt(snapshot)));
  expect(await reasonOf(journal.read(normal))).toBe('corrupt');
}

function fixture() {
  const slots = new Map<string, unknown>();
  const storage: BudgetCreationJournalStorage = {
    async read(scope) {
      const key = budgetCreationJournalKey(scope);
      return slots.has(key) ? slots.get(key) : null;
    },
    async update(scope, change) {
      const key = budgetCreationJournalKey(scope);
      const next = change(slots.has(key) ? slots.get(key) : null);
      if (next === null) slots.delete(key);
      else if (next !== undefined) slots.set(key, next);
    },
  };
  const copies = new Map<string, string>();
  const draftKey = ({ uid, draftKey }: BudgetCreationScope) => `cimbra-draft:${uid}:${draftKey}`;
  const drafts = {
    getItem: (scope: BudgetCreationScope) => copies.get(draftKey(scope)) ?? null,
    removeItem: (scope: BudgetCreationScope) => void copies.delete(draftKey(scope)),
  };
  return { journal: createBudgetCreationJournal(storage), slots, storage, copies, drafts };
}

describe('budget creation journal', () => {
  it.each([
    ['concepts.c0.decomposition.0.conceptId', 'constructor'],
    ['concepts.c0.decomposition.0.conceptId', '__proto__'],
    ['tree.0.conceptId', 'constructor'],
    ['tree.0.conceptId', '__proto__'],
    ['concepts.item.id', 'otro-id'],
  ])(
    'rechaza referencias no resueltas en preparación, lectura y replay (%s: %s)',
    async (field, id) => {
      await expectInvalidSnapshot(JSON.stringify({ ...draft, document: badDocument(field, id) }));
    },
  );

  it('solo expone el scope congelado a la limpieza, sin redirigir una copia idéntica hacia B', async () => {
    const { journal, copies, drafts } = fixture();
    const other = { uid: 'uid:b', draftKey: 'budget:lead:B' };
    const keyA = 'cimbra-draft:uid:a:budget';
    const keyB = 'cimbra-draft:uid:b:budget:lead:B';
    copies.set(keyA, input.snapshot);
    copies.set(keyB, input.snapshot);
    const prepared = await journal.prepareAndDispatch(
      normal,
      input,
      current,
      async (saved) => saved,
    );
    const seen: BudgetCreationScope[] = [];

    await expect(
      journal.clearConfirmed(prepared, current, {
        getItem(scope) {
          seen.push(scope);
          const copy = drafts.getItem(scope);
          Reflect.set(scope, 'uid', other.uid);
          Reflect.set(scope, 'draftKey', other.draftKey);
          return copy;
        },
        removeItem(scope) {
          seen.push(scope);
          drafts.removeItem(scope);
        },
      }),
    ).resolves.toBe(true);

    expect(copies.get(keyB)).toBe(input.snapshot);
    expect(copies.has(keyA)).toBe(false);
    expect(await journal.read(normal)).toBeNull();
    expect(seen).toEqual([normal, normal, normal]);
    expect(seen.every(Object.isFrozen)).toBe(true);
  });

  it('captura la identidad de limpieza antes de la primera guarda externa', async () => {
    const { journal, copies, drafts } = fixture();
    const other = { uid: 'uid:b', draftKey: 'budget' };
    const keyA = 'cimbra-draft:uid:a:budget';
    const keyB = 'cimbra-draft:uid:b:budget';
    copies.set(keyA, input.snapshot);
    copies.set(keyB, input.snapshot);
    const prepared = {
      ...(await journal.prepareAndDispatch(normal, input, current, async (saved) => saved)),
    };
    await journal.prepareAndDispatch(other, input, current, async () => undefined);

    await expect(
      journal.clearConfirmed(
        prepared,
        () => {
          prepared.uid = other.uid;
          return true;
        },
        drafts,
      ),
    ).resolves.toBe(true);
    expect(copies.get(keyB)).toBe(input.snapshot);
    expect(copies.has(keyA)).toBe(false);
    expect(await journal.read(normal)).toBeNull();
    expect(await journal.read(other)).not.toBeNull();
  });

  it('rechaza contenido que supera el límite real en bytes UTF-8 antes de ocupar el slot', async () => {
    const document = { ...draft.document, extensions: [{ type: 'X', raw: 'á'.repeat(3_600_000) }] };
    expect(() => encodeContent(contentOf(document))).toThrow();
    await expectInvalidSnapshot(JSON.stringify({ ...draft, document }));
  });

  it('rechaza el noveno chunk aunque el contenido esté dentro del límite en bytes', async () => {
    const document = { ...draft.document, extensions: [{ type: 'X', raw: '' }] };
    const empty = JSON.stringify(contentOf(document));
    const at = empty.indexOf('"raw":"') + '"raw":"'.length;
    // Waste space at the first split: a 4-byte character won't fit in a one-byte remainder.
    const prefix = 'x'.repeat((3 - (at % 4) + 4) % 4);
    const remaining = MAX_CONTENT_BYTES - utf8ByteLength(empty) - prefix.length;
    document.extensions[0]!.raw =
      prefix + '🧱'.repeat(Math.floor(remaining / 4)) + 'x'.repeat(remaining % 4);
    const encoded = JSON.stringify(contentOf(document));
    expect(utf8ByteLength(encoded)).toBe(MAX_CONTENT_BYTES);
    expect(splitUtf8(encoded)).toHaveLength(9);
    expect(() => encodeContent(contentOf(document))).toThrow();
    await expectInvalidSnapshot(JSON.stringify({ ...draft, document }));
  });

  it('mide el sobre en UTF-8 tras escaparlo, aunque el snapshot represente un presupuesto pequeño', async () => {
    const snapshot = '\t'.repeat(8_000_000) + input.snapshot;
    expect(utf8ByteLength(snapshot)).toBeLessThan(16_000_000);
    expect(utf8ByteLength(JSON.stringify(attempt(snapshot)))).toBeGreaterThan(16_000_000);
    await expectInvalidSnapshot(snapshot);
  });

  it('limita el registro leído antes de parsearlo, incluidos los espacios externos', async () => {
    const { journal, slots } = fixture();
    slots.set(
      budgetCreationJournalKey(normal),
      ' '.repeat(16_000_000) + JSON.stringify(attempt(input.snapshot)),
    );
    expect(await reasonOf(journal.read(normal))).toBe('corrupt');
  });

  it('conserva los campos privados y opcionales válidos en preparación, lectura y replay', async () => {
    const { journal } = fixture();
    const snapshot = JSON.stringify({ ...draft, document: richDocument, sourceLeadId: 'L' });
    const dispatched = await journal.prepareAndDispatch(
      lead,
      { ...input, snapshot },
      current,
      async (_attempt, record) => record,
    );
    const stored = (await journal.read(lead))!;
    expect(stored.snapshot).toBe(snapshot);
    expect(dispatched.document).toEqual(richDocument);
    expect(budgetCreationRecord(stored)).toEqual(dispatched);
  });

  it.each([
    ['header.baseUrl', 42],
    ['settings.sourceRecord', []],
    ['business.ivaRate', 2],
    ['business.adjustment.multiplier', 12],
    ['concepts.item.cost', '-1'],
    ['concepts.item.privatePrices', {}],
    ['concepts.item.privatePrices.0.price', '1e999'],
    ['concepts.item.priceEvidence.monetary', {}],
    ['concepts.item.source.catalogConceptId', []],
    ['concepts.c0.decomposition.0.percentageCodes', {}],
    ['tree.0.measurement.position', 99],
  ] satisfies [string, unknown][])(
    'rechaza opcionales o campos no canónicos en las tres entradas: %s',
    async (field, invalid) => {
      await expectInvalidSnapshot(
        JSON.stringify({ ...draft, document: badDocument(field, invalid) }),
      );
    },
  );

  it.each([
    { attemptId: 'bad/path' },
    { attemptId: 'bad\npath' },
    { version: 2 },
    { phase: 'created' },
    { totalBudgetsCreatedBefore: -1 },
    { sourceLeadId: 'L' },
    { extra: 'extra' },
  ])('no acepta un sobre forjado al construir el replay (%o)', (override) => {
    const forged = { ...attempt(input.snapshot), ...override } as ReturnType<typeof attempt>;
    expect(() => budgetCreationRecord(forged)).toThrow(
      expect.objectContaining({ reason: 'invalid' }),
    );
  });

  it('no adjunta datos privados de JSON inválido a los errores de lectura o replay', async () => {
    const { journal, slots } = fixture();
    const privateText = 'Coste confidencial del cliente';
    slots.set(budgetCreationJournalKey(normal), privateText);
    const fromRead = await journal.read(normal).catch((cause: unknown) => cause);
    const fromReplay = await Promise.resolve()
      .then(() => budgetCreationRecord(attempt(privateText)))
      .catch((cause: unknown) => cause);
    expect(fromRead).toMatchObject({ reason: 'corrupt' });
    expect(fromReplay).toMatchObject({ reason: 'invalid' });
    expect(fromRead).not.toHaveProperty('cause');
    expect(fromReplay).not.toHaveProperty('cause');
  });

  it('espera al commit local antes del despacho y recupera el mismo snapshot e ID en frío', async () => {
    const { journal, storage } = fixture();
    let commit!: () => void;
    const gate = new Promise<void>((resolve) => (commit = resolve));
    const update = storage.update;
    storage.update = async (...args) => {
      await gate;
      await update(...args);
    };
    const dispatch = vi.fn(async () => {
      const reopened = createBudgetCreationJournal(storage);
      const attempt = (await reopened.read(normal))!;
      expect(attempt).toEqual({ ...normal, ...input, version: 1, phase: 'prepared' });
      expect(budgetCreationRecord(attempt)).toEqual({ ...draft, id: 'original' });
      throw new Error('ACK perdido');
    });
    const saving = journal.prepareAndDispatch(normal, input, current, dispatch);
    expect(await journal.read(normal)).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
    commit();
    await expect(saving).rejects.toThrow('ACK perdido');
    const reopened = createBudgetCreationJournal(storage);
    expect((await reopened.read(normal))?.snapshot).toBe(input.snapshot);
    await expect(
      reopened.prepareAndDispatch(normal, { ...input, attemptId: 'second' }, current, dispatch),
    ).rejects.toMatchObject({ reason: 'occupied' });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('aísla el borrador normal, cada solicitud y cada UID sin compartir sus claves editables', async () => {
    const { journal, copies, slots } = fixture();
    const leadInput = { ...input, snapshot: JSON.stringify({ ...draft, sourceLeadId: 'L' }) };
    copies.set('cimbra-draft:uid:a:budget:lead:L', leadInput.snapshot);
    await journal.prepareAndDispatch(lead, leadInput, current, async () => undefined);
    expect((await journal.read(lead))?.sourceLeadId).toBe('L');
    expect(await journal.read(normal)).toBeNull();
    expect(await journal.read({ ...lead, uid: 'otro' })).toBeNull();
    expect(await journal.read({ ...lead, draftKey: 'budget:lead:B' })).toBeNull();
    expect([...slots.keys()]).toEqual(['bg-budget-create:v1:uid%3Aa:budget%3Alead%3AL']);
    expect(copies.get('cimbra-draft:uid:a:budget:lead:L')).toBe(leadInput.snapshot);
  });

  it.each([
    ['JSON incompleto', () => '{'],
    ['dato no textual', () => 1],
    ['versión distinta', (data) => JSON.stringify({ ...data, version: 2 })],
    ['fase desconocida', (data) => JSON.stringify({ ...data, phase: 'created' })],
    ['UID ajeno', (data) => JSON.stringify({ ...data, uid: 'otro' })],
    ['clave ajena', (data) => JSON.stringify({ ...data, draftKey: 'budget:lead:B' })],
    ['ID de documento inválido', (data) => JSON.stringify({ ...data, attemptId: '../otro' })],
    [
      'testigo ausente',
      (data) => JSON.stringify({ ...data, totalBudgetsCreatedBefore: undefined }),
    ],
    ['testigo inválido', (data) => JSON.stringify({ ...data, totalBudgetsCreatedBefore: 1.5 })],
    ['campo desconocido', (data) => JSON.stringify({ ...data, unused: true })],
    ['snapshot ajeno', (data) => JSON.stringify({ ...data, snapshot: '{"sourceLeadId":"L"}' })],
    [
      'presupuesto persistido',
      (data) => JSON.stringify({ ...data, snapshot: JSON.stringify({ ...draft, revision: 1 }) }),
    ],
    [
      'documento dañado',
      (data) =>
        JSON.stringify({
          ...data,
          snapshot: JSON.stringify({ ...draft, document: { kind: 'budget' } }),
        }),
    ],
    [
      'ocurrencia incompleta',
      (data) =>
        JSON.stringify({
          ...data,
          snapshot: JSON.stringify({
            ...draft,
            document: {
              ...draft.document,
              concepts: {
                ...draft.document.concepts,
                item: {
                  ...draft.document.concepts.c0,
                  id: 'item',
                  code: 'ITEM',
                  prices: ['1'],
                },
              },
              tree: [{ conceptId: 'item', quantity: '1', children: [] }],
            },
          }),
        }),
    ],
  ] satisfies [string, (data: object) => unknown][])(
    'bloquea un slot corrupto (%s), en vez de tratarlo como ausente',
    async (_reason, raw) => {
      const { journal, slots } = fixture();
      const value = raw({ ...normal, ...input, version: 1, phase: 'prepared' });
      slots.set(budgetCreationJournalKey(normal), value);
      const dispatch = vi.fn();
      await expect(journal.read(normal)).rejects.toBeInstanceOf(BudgetCreationJournalError);
      await expect(
        journal.prepareAndDispatch(normal, input, current, dispatch),
      ).rejects.toMatchObject({
        reason: 'corrupt',
      });
      expect(dispatch).not.toHaveBeenCalled();
      expect(slots.get(budgetCreationJournalKey(normal))).toBe(value);
    },
  );

  it('rechaza un snapshot válido procedente de otra solicitud antes de escribir', async () => {
    const { journal } = fixture();
    const dispatch = vi.fn();
    await expect(journal.prepareAndDispatch(lead, input, current, dispatch)).rejects.toMatchObject({
      reason: 'invalid',
    });
    expect(await journal.read(lead)).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('solo admite un intento cuando dos guardados compiten por el mismo slot', async () => {
    const { journal } = fixture();
    const dispatch = vi.fn(async () => 'original');
    const first = journal.prepareAndDispatch(normal, input, current, dispatch);
    const second = journal.prepareAndDispatch(
      normal,
      { ...input, attemptId: 'second' },
      current,
      dispatch,
    );
    await expect(second).rejects.toMatchObject({ reason: 'occupied' });
    await expect(first).resolves.toBe('original');
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('no despacha ni reintenta si la escritura confirma un error', async () => {
    const { journal, storage } = fixture();
    storage.update = async () => {
      throw new Error('sin espacio');
    };
    const dispatch = vi.fn();
    await expect(
      journal.prepareAndDispatch(normal, input, current, dispatch),
    ).rejects.toMatchObject({
      reason: 'storage',
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('propaga un error de lectura sin asumir que el slot no existe', async () => {
    const { journal, storage } = fixture();
    storage.read = async () => {
      throw new Error('IO');
    };
    await expect(journal.read(normal)).rejects.toMatchObject({ reason: 'storage' });
  });

  it('no despacha cuando cambia la sesión durante el commit', async () => {
    const { journal, storage } = fixture();
    const update = storage.update;
    let active = true;
    storage.update = async (...args) => {
      await update(...args);
      active = false;
    };
    const dispatch = vi.fn();
    await expect(
      journal.prepareAndDispatch(normal, input, () => active, dispatch),
    ).rejects.toMatchObject({
      reason: 'stale',
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect((await journal.read(normal))?.attemptId).toBe('original');
  });

  it('borra primero solo el borrador exacto, luego el journal; conserva el intento si falla el borrado', async () => {
    const { journal, slots, copies, drafts } = fixture();
    const key = 'cimbra-draft:uid:a:budget';
    copies.set(key, input.snapshot);
    copies.set(`${key}:lead:L`, 'otro borrador');
    const attempt = await journal.prepareAndDispatch(
      normal,
      input,
      current,
      async (saved) => saved,
    );
    await expect(
      journal.clearConfirmed(attempt, current, {
        ...drafts,
        removeItem() {
          throw new Error('fallo de persistencia');
        },
      }),
    ).rejects.toMatchObject({ reason: 'storage' });
    expect(await journal.read(normal)).toEqual(attempt);
    expect(copies.get(key)).toBe(input.snapshot);
    await expect(
      journal.clearConfirmed(attempt, current, {
        ...drafts,
        removeItem(draftKey) {
          expect(slots.has(budgetCreationJournalKey(normal))).toBe(true);
          drafts.removeItem(draftKey);
        },
      }),
    ).resolves.toBe(true);
    expect(copies.get(key)).toBeUndefined();
    expect(copies.get(`${key}:lead:L`)).toBe('otro borrador');
    expect(await journal.read(normal)).toBeNull();
  });

  it('no borra una copia editada, un intento posterior ni datos de una sesión obsoleta', async () => {
    const { journal, copies, drafts } = fixture();
    const key = 'cimbra-draft:uid:a:budget';
    const attempt = await journal.prepareAndDispatch(
      normal,
      input,
      current,
      async (saved) => saved,
    );
    copies.set(key, JSON.stringify(draft)); // Same data, different bytes.
    await expect(journal.clearConfirmed(attempt, current, drafts)).resolves.toBe(false);
    expect(await journal.read(normal)).toEqual(attempt);
    expect(copies.has(key)).toBe(true);
    copies.set(key, input.snapshot);
    await expect(journal.clearConfirmed(attempt, () => false, drafts)).resolves.toBe(false);
    expect(await journal.read(normal)).toEqual(attempt);
    expect(copies.get(key)).toBe(input.snapshot);
    await journal.clearConfirmed(attempt, current, drafts);
    const next = await journal.prepareAndDispatch(
      normal,
      { ...input, attemptId: 'next' },
      current,
      async (saved) => saved,
    );
    copies.set(key, input.snapshot);
    await expect(journal.clearConfirmed(attempt, current, drafts)).resolves.toBe(false);
    expect(await journal.read(normal)).toEqual(next);
    expect(copies.get(key)).toBe(input.snapshot);
  });

  it('puede terminar el cleanup al reabrir si solo llegó a borrar el borrador', async () => {
    const { journal, storage, copies, drafts } = fixture();
    const key = 'cimbra-draft:uid:a:budget';
    copies.set(key, input.snapshot);
    const attempt = await journal.prepareAndDispatch(
      normal,
      input,
      current,
      async (saved) => saved,
    );
    const update = storage.update;
    storage.update = async (scope, change) => {
      await update(scope, (raw) => {
        change(raw);
        throw new Error('commit local fallido');
      });
    };
    await expect(journal.clearConfirmed(attempt, current, drafts)).rejects.toMatchObject({
      reason: 'storage',
    });
    expect(await journal.read(normal)).toEqual(attempt);
    expect(copies.has(key)).toBe(false);
    storage.update = update;
    await expect(journal.clearConfirmed(attempt, current, drafts)).resolves.toBe(true);
    expect(await journal.read(normal)).toBeNull();
  });
});
