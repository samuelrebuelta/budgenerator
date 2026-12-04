import { describe, expect, it } from 'vitest';
import { canAttemptLegacyBudgetRead, readLegacyBudget } from '../src/budget/legacy';
import fixture from './fixtures/legacyBudget.json';

const firstChapter = fixture.workItems[0]!;
const firstLine = firstChapter.tasks[0]!;

// Monetary expectations were obtained from the unmodified budgetMath.ts at 3ce0260.
describe('readLegacyBudget', () => {
  it('reads historical JSON and keeps absent VAT distinct from its effective rate', () => {
    const result = readLegacyBudget(JSON.stringify(fixture));
    expect(result.status).toBe('readable');
    if (result.status !== 'readable') return;
    expect(result.budget).toMatchObject({
      id: fixture.id,
      info: fixture.info,
      effectiveIvaRate: 0.1,
      totals: { raw: 114.37, subtotal: 114.37, iva: 11.44, total: 125.81, discount: 0 },
      chapters: [
        {
          id: 'chapter-1',
          amount: 110.11,
          lines: [
            { unitPrice: 9.79, amount: 83.21 },
            { unitPrice: 10.76, amount: 26.9, cost: 4 },
          ],
        },
        { id: 'chapter-2', amount: 4.26, lines: [{ amount: 4.26 }] },
      ],
    });
    expect(result.budget).not.toHaveProperty('ivaRate');
    expect(result.budget.chapters[0]?.lines[0]).not.toHaveProperty('cost');
    expect(result.budget).not.toHaveProperty('document');
  });

  it('applies discounts only to the base total and rounds before VAT', () => {
    const result = readLegacyBudget({
      ...fixture,
      adjustment: { multiplier: 0.875, reason: 'Descuento de prueba' },
    });
    expect(result).toMatchObject({
      status: 'readable',
      budget: {
        chapters: [
          { amount: 110.11, lines: [{ amount: 83.21 }, { amount: 26.9 }] },
          { amount: 4.26 },
        ],
        totals: { raw: 114.37, subtotal: 100.07, iva: 10.01, total: 110.08, discount: -14.3 },
      },
    });
  });

  it('rounds surcharged prices before multiplying and preserves explicit zero VAT', () => {
    expect(
      readLegacyBudget({ ...fixture, ivaRate: 0, adjustment: { multiplier: 1.15, reason: '' } }),
    ).toMatchObject({
      status: 'readable',
      budget: {
        ivaRate: 0,
        effectiveIvaRate: 0,
        chapters: [
          {
            amount: 126.63,
            lines: [
              { unitPrice: 11.26, amount: 95.71 },
              { unitPrice: 12.37, amount: 30.92 },
            ],
          },
          { amount: 4.89 },
        ],
        totals: { raw: 114.37, subtotal: 131.52, iva: 0, total: 131.52, discount: 17.15 },
      },
    });
  });

  it('preserves explicit 100% discount', () => {
    expect(
      readLegacyBudget({ ...fixture, adjustment: { multiplier: 0, reason: '' } }),
    ).toMatchObject({
      status: 'readable',
      budget: { totals: { raw: 114.37, subtotal: 0, iva: 0, total: 0, discount: -114.37 } },
    });
  });

  it('falls back from null aliases and supports concepts and rows in their original order', () => {
    const { tasks, ...chapter } = firstChapter;
    expect(
      readLegacyBudget({
        ...fixture,
        workItems: null,
        sections: [
          { ...chapter, tasks: null, concepts: tasks, rows: tasks },
          { ...chapter, id: 'rows-chapter', rows: tasks },
        ],
      }),
    ).toMatchObject({
      status: 'readable',
      budget: {
        chapters: [
          { id: chapter.id, lines: [{ id: 'line-1' }, { id: 'line-2' }] },
          { id: 'rows-chapter', lines: [{ id: 'line-1' }, { id: 'line-2' }] },
        ],
      },
    });
  });

  it('allows structurally identical aliases despite differing object key order', () => {
    const { id, ...line } = firstLine;
    const chapter = { ...firstChapter, tasks: [firstLine], concepts: [{ ...line, id }] };
    expect(
      readLegacyBudget({ ...fixture, workItems: [chapter], sections: [chapter] }),
    ).toMatchObject({ status: 'readable', budget: { totals: { raw: 83.21 } } });
  });

  it.each([
    [{ ...fixture, workItems: [], sections: fixture.workItems }, '$.workItems', '$.sections'],
    [
      {
        ...fixture,
        workItems: [{ ...firstChapter, tasks: [], concepts: firstChapter.tasks, rows: [] }],
      },
      '$.workItems[0].tasks',
      '$.workItems[0].concepts',
    ],
    [
      {
        ...fixture,
        workItems: [{ ...firstChapter, tasks: null, concepts: [], rows: firstChapter.tasks }],
      },
      '$.workItems[0].concepts',
      '$.workItems[0].rows',
    ],
  ])(
    'blocks conflicting aliases rather than reporting a zero total (%#)',
    (input, path, otherPath) => {
      expect(readLegacyBudget(input)).toStrictEqual({
        status: 'unreadable',
        issue: { code: 'conflicting-aliases', path, otherPath },
      });
    },
  );

  it('allows explicit empty chapters or tasks without inventing missing amounts', () => {
    expect(readLegacyBudget({ ...fixture, workItems: [] })).toMatchObject({
      status: 'readable',
      budget: { chapters: [], totals: { total: 0 } },
    });
    expect(
      readLegacyBudget({ ...fixture, workItems: [{ ...firstChapter, tasks: [] }] }),
    ).toMatchObject({
      status: 'readable',
      budget: { chapters: [{ lines: [], amount: 0 }], totals: { total: 0 } },
    });
  });

  it('retains the recorded workflow links for consultation without altering the input', () => {
    const linked = {
      ...fixture,
      projectId: 'project',
      sourceLeadId: 'lead',
      acceptedAt: '2026-11-08T10:00:00.000Z',
    };
    const snapshot = structuredClone(linked);
    const result = readLegacyBudget(linked);
    expect(result).toMatchObject({
      status: 'readable',
      budget: { projectId: 'project', sourceLeadId: 'lead', acceptedAt: linked.acceptedAt },
    });
    expect(linked).toStrictEqual(snapshot);
  });

  it('omits null historical acceptance and project metadata without modifying the amounts', () => {
    expect(readLegacyBudget({ ...fixture, acceptedAt: null, projectId: null })).toStrictEqual(
      readLegacyBudget(fixture),
    );
  });

  it('reports invalid JSON without exposing its contents', () => {
    expect(readLegacyBudget('{…')).toStrictEqual({
      status: 'unreadable',
      issue: { code: 'invalid-json', path: '$' },
    });
  });

  it.each([
    'revision',
    'kind',
    'document',
    'schemaVersion',
    'chunkCount',
    'contentRevision',
    'updatedAt',
    'number',
    'name',
    'clientName',
    'address',
    'date',
    'budgetNumber',
    'root',
    'content',
    'business',
    'header',
    'settings',
    'rootConceptId',
    'concepts',
    'tree',
    'extensions',
  ])('does not fall back to legacy when the root has %s, even with a null marker', (key) => {
    const mixed = { ...fixture, [key]: null };
    expect(readLegacyBudget(mixed)).toStrictEqual({
      status: 'unreadable',
      issue: { code: 'unsupported-format', path: `$.${key}` },
    });
    expect(canAttemptLegacyBudgetRead(mixed)).toBe(false);
  });

  it('identifies the historical fixture as a candidate, not an arbitrary unversioned root', () => {
    expect(canAttemptLegacyBudgetRead(fixture)).toBe(true);
    expect(canAttemptLegacyBudgetRead({ sections: [] })).toBe(true);
    expect(canAttemptLegacyBudgetRead({ id: fixture.id })).toBe(false);
    expect(canAttemptLegacyBudgetRead(JSON.stringify(fixture))).toBe(false);
    expect(canAttemptLegacyBudgetRead(null)).toBe(false);
  });

  it.each([
    ['null', '$'],
    [{ ...fixture, info: { ...fixture.info, clientName: 42 } }, '$.info.clientName'],
    [{ ...fixture, workItems: null }, '$.workItems'],
    [{ ...fixture, workItems: {}, sections: fixture.workItems }, '$.workItems'],
    [{ ...fixture, workItems: [{ ...firstChapter, tasks: null }] }, '$.workItems[0].tasks'],
    [{ ...fixture, workItems: [{ ...firstChapter, tasks: [null] }] }, '$.workItems[0].tasks[0]'],
    [
      { ...fixture, workItems: [{ ...firstChapter, tasks: [{ ...firstLine, price: '9.79' }] }] },
      '$.workItems[0].tasks[0].price',
    ],
    [
      { ...fixture, workItems: [{ ...firstChapter, tasks: [{ ...firstLine, quantity: -1 }] }] },
      '$.workItems[0].tasks[0].quantity',
    ],
    [
      { ...fixture, workItems: [{ ...firstChapter, tasks: [{ ...firstLine, cost: null }] }] },
      '$.workItems[0].tasks[0].cost',
    ],
    [{ ...fixture, ivaRate: null }, '$.ivaRate'],
    [{ ...fixture, ivaRate: 21 }, '$.ivaRate'],
    [{ ...fixture, adjustment: { reason: '' } }, '$.adjustment.multiplier'],
    [{ ...fixture, adjustment: { multiplier: 12, reason: '' } }, '$.adjustment.multiplier'],
    [{ ...fixture, acceptedAt: false }, '$.acceptedAt'],
    [{ ...fixture, projectId: 7 }, '$.projectId'],
    [{ ...fixture, sourceLeadId: null }, '$.sourceLeadId'],
  ])(
    'blocks missing or incompatible fields without rebuilding monetary values (%#)',
    (input, path) => {
      expect(readLegacyBudget(input)).toStrictEqual({
        status: 'unreadable',
        issue: { code: 'invalid-field', path },
      });
    },
  );

  it('rejects a non-finite historical result even when the price and quantity are finite', () => {
    expect(
      readLegacyBudget({
        ...fixture,
        workItems: [{ ...firstChapter, tasks: [{ ...firstLine, quantity: 1e308 }] }],
      }),
    ).toStrictEqual({
      status: 'unreadable',
      issue: { code: 'invalid-amount', path: '$.workItems[0].tasks[0]' },
    });
  });

  it('caps raw JSON by UTF-8 bytes before parsing, not by UTF-16 length', () => {
    expect(readLegacyBudget(`{"private":"${'🧱'.repeat(500_001)}"}`)).toStrictEqual({
      status: 'unreadable',
      issue: { code: 'input-limit', path: '$' },
    });
  });

  it('caps a decoded multibyte field without including its contents in the issue', () => {
    const clientName = '🧱'.repeat(16_384);
    expect(readLegacyBudget({ ...fixture, info: { ...fixture.info, clientName } }).status).toBe(
      'readable',
    );
    expect(
      readLegacyBudget({ ...fixture, info: { ...fixture.info, clientName: `${clientName}x` } }),
    ).toStrictEqual({ status: 'unreadable', issue: { code: 'input-limit', path: '$' } });
  });

  it('caps the number of fields even in metadata that is not copied into the view', () => {
    const extra = Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`private-${i}`, 0]));
    expect(readLegacyBudget({ ...fixture, extra })).toStrictEqual({
      status: 'unreadable',
      issue: { code: 'input-limit', path: '$' },
    });
  });

  it('caps the aggregate UTF-8 bytes of a decoded object even if each field fits', () => {
    const field = '🧱'.repeat(16_384);
    expect(
      readLegacyBudget({ ...fixture, extra: Array.from({ length: 31 }, () => field) }),
    ).toStrictEqual({ status: 'unreadable', issue: { code: 'input-limit', path: '$' } });
  });

  it('bounds oversized aliases before comparing or projecting their entries', () => {
    expect(
      readLegacyBudget({ ...fixture, sections: Array.from({ length: 100_001 }, () => null) }),
    ).toStrictEqual({ status: 'unreadable', issue: { code: 'input-limit', path: '$' } });
  });

  it('bounds nested alias data even when both aliases share the same reference', () => {
    let extra: object = {};
    for (let i = 0; i < 33; i++) extra = { extra };
    const entries = [{ ...firstChapter, extra }];
    expect(readLegacyBudget({ ...fixture, workItems: entries, sections: entries })).toStrictEqual({
      status: 'unreadable',
      issue: { code: 'input-limit', path: '$' },
    });
  });

  it('stops at the structural limit on cyclic decoded aliases', () => {
    const sections: unknown[] = [];
    sections.push(sections);
    expect(readLegacyBudget({ ...fixture, sections })).toStrictEqual({
      status: 'unreadable',
      issue: { code: 'input-limit', path: '$' },
    });
  });

  it('rejects accessors without reading them or emitting their private exception', () => {
    let read = false;
    const input = {
      ...fixture,
      get info(): typeof fixture.info {
        read = true;
        throw new Error('private data');
      },
    };
    expect(readLegacyBudget(input)).toStrictEqual({
      status: 'unreadable',
      issue: { code: 'invalid-field', path: '$' },
    });
    expect(read).toBe(false);
  });

  it('uses the bounded JSON array entries without invoking a custom iterator', () => {
    const workItems = [...fixture.workItems];
    workItems[Symbol.iterator] = () => {
      throw new Error('private data');
    };
    expect(readLegacyBudget({ ...fixture, workItems })).toStrictEqual(readLegacyBudget(fixture));
  });
});
