import { expect, it } from 'vitest';
import { parseBc3 } from '@bg/domain/bc3';
import { buildBc3ImportPreview, prepareBc3CatalogImport } from '@bg/domain/bc3/importPreview';
import { addChapter, addItem, ROOT_CHAPTER_ID } from '../src/construction-document/index';
import { sampleDocument } from './fixtures';

const summary = parseBc3(new Uint8Array(), { target: 'catalog' }).summary;
const snapshot = { uid: 'a', sessionRevision: 7, recordId: 'main', revision: 3 };

it('rejects a selection of empty chapters, even if other roots have items', () => {
  const { document, chapterId } = addChapter(sampleDocument('catalog'), 'Sin partidas');
  const preview = buildBc3ImportPreview({ document, summary, diagnostics: [] });
  expect(prepareBc3CatalogImport(preview, new Set([chapterId]), snapshot, snapshot)).toEqual({
    kind: 'invalid-selection',
  });
  expect(
    prepareBc3CatalogImport(preview, new Set(document.tree.map(({ id }) => id)), snapshot, snapshot)
      .kind,
  ).toBe('ready');
});

it('projects root groups, nested items and amounts from the parsed document', () => {
  const source = sampleDocument('budget');
  const root = source.tree[0]!;
  const nested = addChapter(source, 'Remates', { parentId: root.id });
  const document = addItem(nested.document, nested.chapterId, {
    description: 'Remate',
    unit: 'm',
    quantity: 2,
    price: 5,
  }).document;
  const warning = { code: 'default-vat', severity: 'warning', message: 'IVA por defecto' } as const;
  const preview = buildBc3ImportPreview({ document, summary, diagnostics: [warning] });
  expect(preview.groups).toEqual([
    { id: root.id, name: 'Pintura', chapter: true, items: 2, amount: 36.88 },
  ]);
  expect(preview.warnings).toEqual([warning]);
  expect(preview.errors).toEqual([]);
  expect(preview.executionTotal).toBe(36.88);
});

it('keeps only selected root groups without mutating the document and pins the revision', () => {
  const source = sampleDocument('catalog');
  const document = addItem(source, ROOT_CHAPTER_ID, {
    description: 'Partida suelta',
    unit: 'ud',
    quantity: 1,
    price: 2,
  }).document;
  const loose = document.tree[1]!;
  const preview = buildBc3ImportPreview({ document, summary, diagnostics: [] });
  expect(preview.groups[1]).toMatchObject({ name: 'Partida suelta', chapter: false, items: 1 });
  const selection = prepareBc3CatalogImport(preview, new Set([loose.id]), snapshot, snapshot);
  expect(selection).toEqual({
    kind: 'ready',
    document: { ...document, tree: [loose] },
    request: { expectedRevision: 3 },
  });
  expect(document.tree).toHaveLength(2);
});

it.each([{ uid: 'b' }, { sessionRevision: 8 }, { recordId: 'another' }, { revision: 4 }, null])(
  'rejects a stale catalog preview: %j',
  (change) => {
    const document = sampleDocument('catalog');
    const preview = buildBc3ImportPreview({ document, summary, diagnostics: [] });
    expect(
      prepareBc3CatalogImport(
        preview,
        new Set([document.tree[0]!.id]),
        snapshot,
        change && { ...snapshot, ...change },
      ),
    ).toEqual({ kind: 'stale-catalog' });
  },
);

it('blocks diagnostics, wrong targets and empty or unknown root selections', () => {
  const document = sampleDocument('catalog');
  const selected = new Set([document.tree[0]!.id]);
  const error = {
    code: 'invalid-record',
    severity: 'error',
    message: 'Registro inválido',
  } as const;
  const invalid = buildBc3ImportPreview({ document, summary, diagnostics: [error] });
  const budget = buildBc3ImportPreview({
    document: sampleDocument('budget'),
    summary,
    diagnostics: [],
  });
  const clean = buildBc3ImportPreview({ document, summary, diagnostics: [] });
  expect(prepareBc3CatalogImport(invalid, selected, snapshot, snapshot)).toEqual({
    kind: 'invalid-preview',
  });
  expect(prepareBc3CatalogImport(budget, selected, snapshot, snapshot)).toEqual({
    kind: 'invalid-preview',
  });
  for (const selection of [new Set<string>(), new Set([...selected, 'unknown'])]) {
    expect(prepareBc3CatalogImport(clean, selection, snapshot, snapshot)).toEqual({
      kind: 'invalid-selection',
    });
  }
});
