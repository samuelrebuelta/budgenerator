import { describe, expect, it } from 'vitest';
import {
  addChapter,
  addItem,
  calculateConstructionTotals,
  cloneAsKind,
  ContentTooLargeError,
  contentOf,
  copyConcept,
  createConcept,
  createEmptyDocument,
  decodeContent,
  encodeContent,
  evaluateMeasurementExpression,
  formatDecimal,
  MAX_CONTENT_BYTES,
  measurementLinesTotal,
  mergeIntoCatalog,
  projectWorkItems,
  removeNode,
  roundTo,
  splitUtf8,
  updateBusiness,
  updateItem,
  utf8ByteLength,
  validateConstructionContent,
  walkNodes,
  type ConstructionDocument,
} from '../src/construction-document/index';
import { sampleDocument } from './fixtures';

describe('canonical concept references', () => {
  it.each(['constructor', '__proto__'])(
    'rejects inherited %s for the root, tree and decomposition',
    (id) => {
      const document = createEmptyDocument('budget');
      document.rootConceptId = id;
      document.concepts.c0!.decomposition = [{ conceptId: id, factor: '1', yield: '1' }];
      document.tree = [{ id: 'item', conceptId: id, factor: '1', quantity: '1', children: [] }];
      const content = contentOf(document);
      expect(validateConstructionContent(content).map((issue) => issue.code)).toEqual([
        'unknown-concept-reference',
        'missing-root',
        'unknown-concept-reference',
      ]);
      expect(() => encodeContent(content)).toThrow(/concepto inexistente/);
      expect(() => decodeContent([JSON.stringify(content)])).toThrow(/concepto inexistente/);
    },
  );

  it.each(['constructor', '__proto__'])(
    'preserves %s when it is a valid own concept record',
    (id) => {
      const document = createEmptyDocument('budget');
      document.concepts = { ...document.concepts, [id]: createConcept(id, 'OWN') };
      document.concepts.c0!.decomposition = [{ conceptId: id, factor: '1', yield: '1' }];
      document.tree = [{ id: 'item', conceptId: id, factor: '1', quantity: '1', children: [] }];
      const content = contentOf(document);
      expect(validateConstructionContent(content)).toEqual([]);
      expect(decodeContent(encodeContent(content))).toEqual(content);

      document.concepts[id]!.id = 'wrong-id';
      expect(() => encodeContent(content)).toThrow(/identificador interno/);
    },
  );
});

it('rejects a ninth UTF-8 chunk even at the total byte limit', () => {
  const content = contentOf(createEmptyDocument('catalog'));
  const empty = JSON.stringify(content);
  const prefixBytes = Buffer.byteLength(empty.split('"comment":"')[0] + '"comment":"');
  const pad = (5 - (prefixBytes % 4)) % 4;
  const remaining = MAX_CONTENT_BYTES - Buffer.byteLength(empty) - pad;
  content.header.comment =
    'a'.repeat(pad) + '😀'.repeat(Math.floor(remaining / 4)) + 'a'.repeat(remaining % 4);
  const text = JSON.stringify(content);
  expect(Buffer.byteLength(text)).toBe(MAX_CONTENT_BYTES);
  expect(splitUtf8(text)).toHaveLength(9);
  expect(() => encodeContent(content)).toThrow(ContentTooLargeError);

  content.header.comment = 'a'.repeat(MAX_CONTENT_BYTES - Buffer.byteLength(empty));
  expect(encodeContent(content)).toHaveLength(8);
});

describe('price provenance across documents', () => {
  const legacyCatalog = () => {
    const source = sampleDocument('catalog');
    source.header.priceLabels = ['COSTO', 'VENTA'];
    const id = source.tree[0]!.children[0]!.conceptId;
    delete source.concepts[id]!.priceLabels;
    delete source.concepts[id]!.priceEvidence;
    Object.assign(source.concepts[id]!, {
      prices: ['987654.32', '18'],
      cost: '987654.32',
      decomposition: [
        { conceptId: 'c99', factor: '1', yield: '1' },
        { conceptId: 'c99', factor: '1', yield: '2' },
      ],
    });
    source.concepts.c99 = createConcept('c99', 'COMP', {
      prices: ['0', '18'],
      dates: ['01012026', '02022026'],
    });
    return { source, id };
  };

  it('rejects a labelled legacy item and its shared component before copying or merging', () => {
    const { source, id } = legacyCatalog();
    const original = structuredClone(source);
    const target = createEmptyDocument('catalog');
    expect(() => copyConcept(target, source, id)).toThrow(/revisa el precio/i);
    expect(() => mergeIntoCatalog(target, source)).toThrow(/revisa el precio/i);
    expect(source).toEqual(original);
  });

  it('does not borrow destination labels to copy unknown prices', () => {
    const { source, id } = legacyCatalog();
    const target = createEmptyDocument('catalog');
    target.header.priceLabels = ['VENTA', 'COSTE'];
    source.header.priceLabels = [];
    expect(() => copyConcept(target, source, id)).toThrow(/revisa el precio o reimporta/i);
    expect(() => mergeIntoCatalog(target, source)).toThrow(/revisa el precio o reimporta/i);
  });

  it('lets an explicit price repair a legacy vector without relabelling its old values', () => {
    const document = sampleDocument('budget');
    const node = document.tree[0]!.children[0]!;
    const concept = document.concepts[node.conceptId]!;
    delete concept.priceLabels;
    delete concept.priceEvidence;
    Object.assign(concept, { prices: ['987654.32', '25'], cost: '987654.32', dates: ['01012026'] });
    const edited = updateItem(document, node.id, { price: 25 });
    expect(edited.concepts[node.conceptId]).toMatchObject({
      prices: ['25'],
      dates: [],
      cost: '987654.32',
    });
    expect(document.concepts[node.conceptId]!.prices).toEqual(['987654.32', '25']);
  });
});

describe('decimal policy', () => {
  it('rounds half away from zero without binary noise', () => {
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(8.5 * 9.79, 2)).toBe(83.22);
    expect(roundTo(-2.345, 2)).toBe(-2.35);
    expect(formatDecimal(12.5)).toBe('12.5');
    expect(formatDecimal(0.1 + 0.2)).toBe('0.3');
  });

  it('adds line amounts rounded to the cent, then IVA on the subtotal', () => {
    let document = createEmptyDocument('budget', { ivaRate: 0.21 });
    const chapter = addChapter(document, 'Varios');
    document = chapter.document;
    for (const [quantity, price] of [
      [3, 0.335],
      [1.5, 19.99],
      [7, 1.005],
    ] as const)
      document = addItem(document, chapter.chapterId, {
        description: 'x',
        quantity,
        price,
      }).document;
    const totals = calculateConstructionTotals(document);
    // 3 × 0.34 = 1.02; 1.5 × 19.99 = 29.985 → 29.99; 7 × 1.01 = 7.07
    expect(totals.raw).toBe(38.08);
    expect(totals.iva).toBe(8);
    expect(totals.total).toBe(46.08);
  });

  it('applies surcharges per unit price and discounts on the subtotal', () => {
    const base = sampleDocument();
    const surcharged = calculateConstructionTotals(
      updateBusiness(base, { adjustment: { multiplier: 1.2, reason: '' } }),
    );
    expect(surcharged.subtotal).toBe(32.25); // 2.5 × 12.90
    const discounted = calculateConstructionTotals(
      updateBusiness(base, { adjustment: { multiplier: 0.9, reason: '' } }),
    );
    expect(discounted.subtotal).toBe(24.19);
    expect(discounted.discount).toBe(-2.69);
  });
});

describe('measurement lines', () => {
  it('multiplies present factors, ignores subtotals and evaluates expressions', () => {
    expect(
      measurementLinesTotal({
        lines: [
          { type: '', comment: 'a', units: '2', length: '3', height: '2.5' },
          { type: '1', comment: 'subtotal' },
          { type: '3', comment: '(a+b)*c', units: '1', length: '2', width: '4' },
          { type: '', comment: 'solo comentario' },
        ],
      }),
    ).toBe(27);
    expect(evaluateMeasurementExpression('a*b^2-d/2', { a: 2, b: 3, c: 0, d: 4 })).toBe(16);
    expect(evaluateMeasurementExpression('a*sqrt(b)', { a: 1, b: 4, c: 0, d: 0 })).toBeNull();
    expect(evaluateMeasurementExpression('1/0', { a: 0, b: 0, c: 0, d: 0 })).toBeNull();
  });
});

describe('edit operations', () => {
  it('copies a shared concept on write so other occurrences keep their values', () => {
    let document = sampleDocument();
    const chapterId = document.tree[0]!.id;
    const first = document.tree[0]!.children[0]!;
    document = {
      ...document,
      tree: [
        {
          ...document.tree[0]!,
          children: [...document.tree[0]!.children, { ...first, id: 'n99', quantity: '4' }],
        },
      ],
    };
    expect(projectWorkItems(document)[0]!.tasks.every((task) => task.shared)).toBe(true);
    document = updateItem(document, 'n99', { price: 20 });
    const tasks = projectWorkItems(document)[0]!.tasks;
    expect(tasks.map((task) => task.price)).toEqual([10.75, 20]);
    expect(tasks[0]!.conceptId).not.toBe(tasks[1]!.conceptId);
    expect(tasks.every((task) => !task.shared)).toBe(true);
    expect(chapterId).toBe(projectWorkItems(document)[0]!.id);
  });

  it('removes unreachable concepts and never mutates the input', () => {
    const document = sampleDocument();
    const snapshot = JSON.stringify(document);
    const next = removeNode(document, document.tree[0]!.id);
    expect(JSON.stringify(document)).toBe(snapshot);
    expect(Object.keys(next.concepts)).toEqual([next.rootConceptId]);
  });

  it('keeps IDs and codes unique when adding many items', () => {
    let document: ConstructionDocument = createEmptyDocument('budget');
    const chapter = addChapter(document, 'A');
    document = chapter.document;
    for (let index = 0; index < 30; index++)
      document = addItem(document, chapter.chapterId).document;
    const ids: string[] = [];
    walkNodes(document.tree, (node) => ids.push(node.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(validateConstructionContent(document)).toEqual([]);
  });

  it('converts between template and budget keeping the FIEBDC content', () => {
    const template = cloneAsKind(sampleDocument(), 'template', {
      ...sampleDocument().business,
      name: 'Plantilla',
    });
    expect(template.concepts[template.rootConceptId]!.code).toBe('PLANTILLA##');
    expect(template.header.informationType).toBe(2);
    expect(projectWorkItems(template)[0]!.tasks[0]!.description).toBe('Pintura de paredes');
  });
});

describe('chunked storage', () => {
  it('splits by UTF-8 bytes without breaking surrogate pairs', () => {
    const text = 'añ😀'.repeat(1000);
    const chunks = splitUtf8(text, 100);
    expect(chunks.join('')).toBe(text);
    expect(chunks.every((chunk) => utf8ByteLength(chunk) <= 100)).toBe(true);
  });

  it('round-trips content and rejects invalid documents or schema versions', () => {
    const document = sampleDocument();
    const { business: _business, ...content } = document;
    void _business;
    expect(decodeContent(encodeContent(content))).toEqual(content);
    const broken = { ...content, tree: [{ ...content.tree[0]!, conceptId: 'missing' }] };
    expect(() => encodeContent(broken)).toThrow();
    expect(() => decodeContent([JSON.stringify({ ...content, schemaVersion: 2 })])).toThrow();
  });

  it('reports documents over the storage limit', () => {
    let document: ConstructionDocument = createEmptyDocument('catalog');
    const chapter = addChapter(document, 'Grande');
    document = chapter.document;
    const huge = 'x'.repeat(800_000);
    for (let index = 0; index < 10; index++)
      document = addItem(document, chapter.chapterId, { description: `${index}${huge}` }).document;
    const { business: _b, ...content } = document;
    void _b;
    expect(() => encodeContent(content)).toThrow(/supera el máximo/);
  });
});
