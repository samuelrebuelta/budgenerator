import { describe, expect, it } from 'vitest';
import { readLegacyBudget } from '../src/budget/legacy';
import { evaluateLegacyBudgetConversion } from '../src/budget/legacyConversion';
import {
  addChapter,
  addItem,
  contentOf,
  createConcept,
  createEmptyDocument,
  decodeContent,
  documentTotals,
  encodeContent,
  MAX_CONTENT_BYTES,
  projectWorkItems,
  validateConstructionContent,
} from '../src/construction-document/index';
import fixture from './fixtures/legacyBudget.json';

type TestLine = {
  id: string;
  description: string;
  unit: string;
  quantity: number;
  price: number;
  cost?: number;
  catalogConceptId?: string;
};

const line = (id: string, quantity: number, price: number): TestLine => ({
  id,
  description: `  Partida ${id}  `,
  unit: 'm²',
  quantity,
  price,
});

const positive = {
  id: 'legacy-ok',
  createdAt: '2026-11-07T10:00:00.000Z',
  info: { ...fixture.info, clientName: '  Cliente  ', budgetNumber: '0007' },
  workItems: [
    {
      id: 'chapter-a',
      name: ' Preparación ',
      catalogPartId: 'old-part',
      tasks: [{ ...line('row-a', 2, 10.25), catalogConceptId: 'old-concept', cost: 0 }],
    },
    { id: 'chapter-b', name: 'Remates', tasks: [line('row-b', 3, 2)] },
    { id: 'chapter-empty', name: '', tasks: [] },
  ],
};

function engines(tasks: ReturnType<typeof line>[]) {
  const legacy = readLegacyBudget({
    ...positive,
    ivaRate: 0,
    workItems: [{ id: 'chapter-a', name: '', tasks }],
  });
  if (legacy.status !== 'readable') throw new Error('El fixture sintético debe ser legible');
  const modern = createEmptyDocument('budget', { ivaRate: 0 });
  for (const [index, task] of tasks.entries()) {
    const concept = createConcept(`c${index + 1}`, `P${index + 1}`, {
      prices: [String(task.price)],
    });
    modern.concepts[concept.id] = concept;
    modern.tree.push({
      id: task.id,
      conceptId: concept.id,
      factor: '',
      quantity: String(task.quantity),
      children: [],
    });
  }
  return { legacy: legacy.budget, canonical: documentTotals(modern) };
}

describe('evaluateLegacyBudgetConversion', () => {
  it('bloquea un capítulo que agotaría los IDs seguros en tres altas consecutivas', () => {
    const id = 'n9007199254740990';
    const source = { ...positive, workItems: [{ id, name: '', tasks: [] }] };
    const result = evaluateLegacyBudgetConversion(source, source.id);
    if (result.status === 'candidate') {
      const first = addChapter(result.document, 'Primero');
      const second = addItem(first.document, id);
      const third = addChapter(second.document, 'Último');
      expect(validateConstructionContent(third.document)).toStrictEqual([]);
    }
    expect(result).toStrictEqual({
      status: 'blocked',
      issue: { code: 'invalid-id', path: '$.chapters[0].id' },
    });
  });

  it('también bloquea sufijos sin margen en partidas, aunque tengan ceros iniciales', () => {
    const suffix = Number.MAX_SAFE_INTEGER - MAX_CONTENT_BYTES + 1;
    const source = {
      ...positive,
      workItems: [{ id: 'chapter-a', name: '', tasks: [line(`n000${suffix}`, 1, 0)] }],
    };
    expect(evaluateLegacyBudgetConversion(source, source.id)).toStrictEqual({
      status: 'blocked',
      issue: { code: 'invalid-id', path: '$.chapters[0].lines[0].id' },
    });
  });

  it('preserva los IDs en el límite permitido y admite altas canónicas consecutivas', () => {
    const suffix = Number.MAX_SAFE_INTEGER - MAX_CONTENT_BYTES;
    const chapterId = `n000${suffix}`;
    const existingId = 'n9007199254740990-original'; // Not read as a suffix by the allocator.
    const source = {
      ...positive,
      workItems: [{ id: chapterId, name: '', tasks: [line(existingId, 1, 0)] }],
    };
    const result = evaluateLegacyBudgetConversion(source, source.id);
    expect(result.status).toBe('candidate');
    if (result.status !== 'candidate') return;
    const first = addChapter(result.document, 'Primero');
    const second = addItem(first.document, chapterId);
    const third = addChapter(second.document, 'Último');
    expect([first.chapterId, second.nodeId, third.chapterId]).toStrictEqual([
      `n${suffix + 1}`,
      `n${suffix + 2}`,
      `n${suffix + 3}`,
    ]);
    expect(third.document.tree[0]).toMatchObject({
      id: chapterId,
      children: [{ id: existingId }, { id: second.nodeId }],
    });
    expect(validateConstructionContent(third.document)).toStrictEqual([]);
  });

  it('bloquea el caso histórico 83,21 -> 83,22 en la partida, no solo en el total', () => {
    const { legacy, canonical } = engines([line('row', 8.5, 9.79)]);
    expect(legacy.totals.total).toBe(83.21);
    expect(canonical.total).toBe(83.22);
    expect(evaluateLegacyBudgetConversion(fixture, fixture.id)).toStrictEqual({
      status: 'blocked',
      issue: { code: 'monetary-mismatch', path: '$.chapters[0].lines[0].rawAmount' },
    });
  });

  it('bloquea una discrepancia solo en coste aunque la venta coincida', () => {
    const source = {
      ...positive,
      workItems: [{ id: 'chapter-a', name: '', tasks: [{ ...line('row', 8.5, 2), cost: 9.79 }] }],
    };
    expect(evaluateLegacyBudgetConversion(source, source.id)).toStrictEqual({
      status: 'blocked',
      issue: { code: 'monetary-mismatch', path: '$.chapters[0].lines[0].costAmount' },
    });
  });

  it('bloquea dos diferencias opuestas aunque el total exacto coincida', () => {
    const tasks = [line('row-up', 9.5, 4.21), line('row-down', 11, 999_999_999_999.91)];
    const { legacy, canonical } = engines(tasks);
    expect(legacy.chapters[0]?.lines.map(({ amount }) => amount)).toStrictEqual([
      39.99, 10_999_999_999_999.01,
    ]);
    expect([...canonical.nodes.values()].map(({ amount }) => amount)).toStrictEqual([
      40, 10_999_999_999_999,
    ]);
    expect(legacy.totals.total).toBe(11_000_000_000_039);
    expect(canonical.total).toBe(legacy.totals.total);
    expect(
      evaluateLegacyBudgetConversion(
        { ...positive, ivaRate: 0, workItems: [{ id: 'chapter-a', name: '', tasks }] },
        positive.id,
      ),
    ).toMatchObject({
      status: 'blocked',
      issue: { code: 'monetary-mismatch', path: '$.chapters[0].lines[0].rawAmount' },
    });
  });

  it.each([
    [{}, 'absent', 0.1, 0, 26.5, 2.65, 29.15],
    [{ ivaRate: 0 }, 'explicit', 0, 0, 26.5, 0, 26.5],
    [
      { adjustment: { multiplier: 1.2, reason: ' Recargo ' } },
      'absent',
      0.1,
      5.3,
      31.8,
      3.18,
      34.98,
    ],
    [
      { adjustment: { multiplier: 0.8, reason: 'Descuento' } },
      'absent',
      0.1,
      -5.3,
      21.2,
      2.12,
      23.32,
    ],
    [{ adjustment: { multiplier: 0, reason: '' } }, 'absent', 0.1, -26.5, 0, 0, 0],
  ] as const)(
    'conserva IVA y ajuste con paridad exacta (%#)',
    (patch, ivaOrigin, ivaRate, discount, subtotal, iva, total) => {
      const result = evaluateLegacyBudgetConversion({ ...positive, ...patch }, positive.id);
      expect(result.status).toBe('candidate');
      if (result.status !== 'candidate') return;
      expect(result.ivaOrigin).toBe(ivaOrigin);
      expect(result.document.business.ivaRate).toBe(ivaRate);
      expect(result.document.business.budgetNumber).toBe('0007');
      if ('adjustment' in patch)
        expect(result.document.business.adjustment).toStrictEqual(patch.adjustment);
      else expect(result.document.business).not.toHaveProperty('adjustment');
      expect(documentTotals(result.document)).toMatchObject({
        raw: 26.5,
        discount,
        subtotal,
        iva,
        total,
      });
    },
  );

  it('conserva orden, ceros, textos, procedencia de catálogo por nodo y costes al pasar por fragmentos', () => {
    const source = structuredClone({ ...positive, info: { ...positive.info, budgetNumber: '' } });
    source.workItems[1]!.tasks.push(
      { ...line('row-zero-qty', 0, 1), cost: 3 },
      line('row-zero-price', 1, 0),
    );
    const before = structuredClone(source);
    const result = evaluateLegacyBudgetConversion(source, source.id);
    expect(result.status).toBe('candidate');
    if (result.status !== 'candidate') return;
    expect(result).toStrictEqual(evaluateLegacyBudgetConversion(before, source.id));
    expect(source).toStrictEqual(before);
    expect(result).toMatchObject({ id: source.id, createdAt: source.createdAt });
    for (const field of ['number', 'revision', 'updatedAt', 'eligible'])
      expect(result).not.toHaveProperty(field);
    expect(result.document.business).toMatchObject(source.info);
    const content = contentOf(result.document);
    expect(validateConstructionContent(content)).toStrictEqual([]);
    const restored = {
      ...decodeContent(encodeContent(content)),
      business: result.document.business,
    };
    expect(restored).toStrictEqual(result.document);
    const chapters = projectWorkItems(restored);
    expect(
      chapters.map(({ id, name, tasks }) => [id, name, tasks.map((task) => task.id)]),
    ).toStrictEqual([
      ['chapter-a', ' Preparación ', ['row-a']],
      ['chapter-b', 'Remates', ['row-b', 'row-zero-qty', 'row-zero-price']],
      ['chapter-empty', '', []],
    ]);
    expect(chapters[0]).toMatchObject({
      catalogPartId: 'old-part',
      tasks: [{ catalogConceptId: 'old-concept', description: '  Partida row-a  ', unit: 'm²' }],
    });
    const rows = restored.tree.flatMap((node) => node.children);
    expect(rows.map((node) => restored.concepts[node.conceptId]!.cost)).toStrictEqual([
      '0',
      undefined,
      '3',
      undefined,
    ]);
    expect(restored.concepts[rows[1]!.conceptId]).not.toHaveProperty('cost');
  });

  it('conserva un candidato en más de un fragmento con alias equivalentes y metadatos de flujo nulos', () => {
    const tasks = Array.from({ length: 17 }, (_, i) => ({
      ...line(`line-${i}`, 1, 2),
      description: 'a'.repeat(58_000),
    }));
    const chapter = { id: 'legacy-chapter', name: '', tasks: null, concepts: tasks };
    const equivalent = {
      ...positive,
      workItems: null,
      sections: [chapter],
      acceptedAt: null,
      projectId: null,
    };
    const result = evaluateLegacyBudgetConversion(equivalent, positive.id);
    expect(result.status).toBe('candidate');
    if (result.status !== 'candidate') return;
    const content = contentOf(result.document);
    const chunks = encodeContent(content);
    expect(chunks.length).toBeGreaterThan(1);
    expect(decodeContent(chunks)).toStrictEqual(content);
    expect(documentTotals(result.document).raw).toBe(34);
    const small = [
      { ...chapter, concepts: tasks.slice(0, 1), rows: structuredClone(tasks.slice(0, 1)) },
    ];
    expect(
      evaluateLegacyBudgetConversion({ ...equivalent, sections: small }, positive.id).status,
    ).toBe('candidate');
  });

  it('devuelve un bloqueo sanitizado si la entrada no es un objeto decodificable', () => {
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Proxy(
            {},
            {
              getPrototypeOf() {
                throw new Error('private');
              },
            },
          );
        },
      },
    );
    expect(evaluateLegacyBudgetConversion(hostile, positive.id)).toStrictEqual({
      status: 'blocked',
      issue: { code: 'invalid-field', path: '$' },
    });
  });

  it.each([
    [{ ...positive, revision: 1 }, positive.id, 'unsupported-format'],
    [{ ...positive, sections: [] }, positive.id, 'conflicting-aliases'],
    [{ ...positive, catalogId: 'private' }, positive.id, 'unsupported-field'],
    [{ ...positive, extraPrivateField: 'private' }, positive.id, 'unsupported-field'],
    [{ ...positive, acceptedAt: '2026-11-07T10:00:00Z' }, positive.id, 'incompatible-state'],
    [{ ...positive, sourceLeadId: 'private' }, positive.id, 'incompatible-state'],
    [positive, 'wrong-id', 'invalid-id'],
    [{ ...positive, id: 'new' }, 'new', 'invalid-id'],
    [{ ...positive, createdAt: '2026-02-30T10:00:00Z' }, positive.id, 'invalid-date'],
    [{ ...positive, info: { ...positive.info, date: 'not-a-date' } }, positive.id, 'invalid-date'],
    [
      { ...positive, info: { ...positive.info, address: 'a'.repeat(301) } },
      positive.id,
      'text-limit',
    ],
    [{ ...positive, ivaRate: 0.105 }, positive.id, 'unsupported-precision'],
    [
      { ...positive, workItems: [{ id: 'x', name: '', tasks: [line('x', 1, 0)] }] },
      positive.id,
      'invalid-id',
    ],
    [{ ...positive, workItems: [{ id: '_root', name: '', tasks: [] }] }, positive.id, 'invalid-id'],
    [
      { ...positive, workItems: [{ id: 'x', name: '', tasks: [line('y', 0.0000001, 0)] }] },
      positive.id,
      'unsupported-precision',
    ],
    [
      { ...positive, workItems: [{ id: 'x', name: '', tasks: [line('y', 1e12, 1e12)] }] },
      positive.id,
      'unsafe-cents',
    ],
  ] as const)('bloquea contenido no representable sin datos privados (%#)', (source, id, code) => {
    const result = evaluateLegacyBudgetConversion(source, id);
    expect(result).toMatchObject({ status: 'blocked', issue: { code } });
    expect(JSON.stringify(result)).not.toContain('private');
    expect(result).not.toHaveProperty('document');
  });
});
