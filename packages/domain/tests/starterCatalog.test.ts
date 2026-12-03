import { expect, it } from 'vitest';
import {
  buildStarterCatalog,
  type StarterSelection,
} from '../src/catalog/starter/buildStarterCatalog';
import { DEMO_STARTER_DATASET } from '../src/catalog/starter/demoCatalog';
import type { StarterDataset } from '../src/catalog/starter/version';
import {
  CONTENT_CHUNK_BYTES,
  MAX_CONTENT_CHUNKS,
  contentOf,
  decodeContent,
  encodeContent,
  projectCatalogParts,
  utf8ByteLength,
} from '../src/construction-document';

const demo = DEMO_STARTER_DATASET;
const selection = (patch: Partial<StarterSelection> = {}): StarterSelection => ({
  tradeIds: ['electricidad'],
  excludedChapterIds: [],
  excludedItemCodes: [],
  priceAdjustment: 0,
  ...patch,
});

it('combines trades in taxonomy order without duplicate chapters or items', () => {
  const proposal = buildStarterCatalog(
    selection({
      tradeIds: ['carpinteria-madera', 'electricidad', 'reformas-integrales', 'electricidad'],
    }),
    demo,
  );
  expect(proposal.chapters.map(({ id }) => id)).toEqual([
    'demoliciones',
    'albanileria',
    'electricidad',
    'carpinteria-madera',
    'pavimentos-madera',
    'suelos-alicatados',
    'pintura',
  ]);
  expect(proposal.itemCount).toBe(20);
  expect(
    new Set(proposal.chapters.flatMap(({ items }) => items.map(({ code }) => code))).size,
  ).toBe(20);
  expect(proposal).toEqual(
    buildStarterCatalog(selection({ tradeIds: demo.trades.map(({ id }) => id) }), demo),
  );
  expect(
    buildStarterCatalog(
      selection({ tradeIds: ['carpinteria-madera', 'electricidad'] }),
      demo,
    ).chapters.map(({ id }) => id),
  ).toEqual(['electricidad', 'carpinteria-madera', 'pavimentos-madera']);
});

it('retains excluded items and empty chapters in review without exporting them', () => {
  const itemCodes = ['ELE010', 'ELE020', 'ELE030', 'ELE040', 'ELE050'];
  const filtered = selection({
    tradeIds: ['electricidad', 'carpinteria-madera'],
    excludedChapterIds: ['carpinteria-madera'],
    excludedItemCodes: [...itemCodes, 'PAM020'],
  });
  const { chapters, itemCount, document } = buildStarterCatalog(filtered, demo);
  expect(chapters.map(({ id, priceRange }) => [id, priceRange])).toEqual([
    ['electricidad', null],
    ['carpinteria-madera', null],
    ['pavimentos-madera', [51.65, 51.65]],
  ]);
  expect(chapters[0]?.items.map(({ code }) => code)).toEqual(itemCodes);
  expect(chapters[1]?.items.map(({ code }) => code)).toEqual(['MAD010', 'MAD020', 'MAD030']);
  expect(chapters[2]?.items.map(({ code }) => code)).toEqual(['PAM010', 'PAM020']);
  expect(itemCount).toBe(1);
  expect(projectCatalogParts(document)).toMatchObject([
    { code: 'PAM#', concepts: [{ code: 'PAM010' }] },
  ]);
  expect(Object.values(document.concepts).map(({ code }) => code)).toEqual([
    'CATALOGO##',
    'PAM#',
    'PAM010',
  ]);
  const none = buildStarterCatalog(
    { ...filtered, excludedItemCodes: [...itemCodes, 'PAM010', 'PAM020'] },
    demo,
  );
  expect(none.itemCount).toBe(0);
  expect(none.document.tree).toEqual([]);
  const restored = buildStarterCatalog(
    { ...filtered, excludedChapterIds: [], excludedItemCodes: [] },
    demo,
  );
  expect(restored.itemCount).toBe(10);
  expect(restored.chapters[0]?.priceRange).toEqual([8.9, 438]);
});

const [chapter] = demo.chapters;
const fixtureItem = { ...chapter!.items[0]!, price: 100, cost: 80 };
const fixture: StarterDataset = {
  ...demo,
  trades: [{ ...demo.trades[0]!, chapterIds: [chapter!.id] }],
  chapters: [{ ...chapter!, items: [fixtureItem] }],
};

const partial: StarterDataset = {
  ...demo,
  trades: demo.trades.map((trade) => ({
    ...trade,
    itemCodesByChapter:
      trade.id === 'reformas-integrales'
        ? { electricidad: ['ELE030', 'ELE020'], demoliciones: [] }
        : trade.id === 'electricidad'
          ? { electricidad: ['ELE020', 'ELE010'] }
          : undefined,
  })),
};

it('unions partial chapters by code in edition order, independent of input order', () => {
  const tradeIds = ['electricidad', 'reformas-integrales'];
  const proposal = buildStarterCatalog(selection({ tradeIds }), partial);
  expect(proposal.chapters[0]?.id).toBe('albanileria');
  expect(
    proposal.chapters.find(({ id }) => id === 'electricidad')?.items.map(({ code }) => code),
  ).toEqual(['ELE010', 'ELE020', 'ELE030']);
  expect(proposal).toEqual(
    buildStarterCatalog(selection({ tradeIds: [...tradeIds].reverse() }), partial),
  );
});

it('includes the entire chapter when at least one selected trade omits its allowlist', () => {
  const dataset: StarterDataset = {
    ...partial,
    trades: partial.trades.map((trade) =>
      trade.id === 'reformas-integrales' ? { ...trade, itemCodesByChapter: undefined } : trade,
    ),
  };
  const { chapters } = buildStarterCatalog(
    selection({ tradeIds: ['electricidad', 'reformas-integrales'] }),
    dataset,
  );
  expect(chapters.find(({ id }) => id === 'electricidad')?.items.map(({ code }) => code)).toEqual([
    'ELE010',
    'ELE020',
    'ELE030',
    'ELE040',
    'ELE050',
  ]);
});

it('retains excluded candidates for review but only reactivates codes in the union', () => {
  const filtered = selection({
    excludedChapterIds: ['electricidad'],
    excludedItemCodes: ['ELE010', 'ELE030'],
  });
  const excluded = buildStarterCatalog(filtered, partial);
  expect(excluded.itemCount).toBe(0);
  expect(excluded.chapters).toMatchObject([
    { id: 'electricidad', priceRange: null, items: [{ code: 'ELE010' }, { code: 'ELE020' }] },
  ]);
  const one = buildStarterCatalog({ ...filtered, excludedChapterIds: [] }, partial);
  expect(projectCatalogParts(one.document)[0]?.concepts.map(({ code }) => code)).toEqual([
    'ELE020',
  ]);
  const both = buildStarterCatalog(selection(), partial);
  expect(projectCatalogParts(both.document)[0]?.concepts.map(({ code }) => code)).toEqual([
    'ELE010',
    'ELE020',
  ]);
});

it.each([
  { chapterIds: ['electricidad', 'electricidad'] },
  { itemCodesByChapter: { inexistente: ['ELE010'] } },
  { itemCodesByChapter: { albanileria: ['ALB010'] } },
  { itemCodesByChapter: { electricidad: ['ALB010'] } },
  { itemCodesByChapter: { electricidad: ['ELE999'] } },
  { itemCodesByChapter: { electricidad: ['ELE010', 'ELE010'] } },
])('rejects invalid trade membership in the edition: %j', (patch) => {
  const trades = demo.trades.map((trade) =>
    trade.id === 'electricidad' ? { ...trade, ...patch } : trade,
  );
  expect(() =>
    buildStarterCatalog(selection({ tradeIds: ['carpinteria-madera'] }), { ...demo, trades }),
  ).toThrow(/electricidad/);
});

it('preserves every edition 1 item code, price and cost', () => {
  const { document } = buildStarterCatalog(
    selection({ tradeIds: demo.trades.map(({ id }) => id) }),
    demo,
  );
  expect(
    projectCatalogParts(document).flatMap(({ concepts }) =>
      concepts.map(({ code, basePrice, cost }) => [code, basePrice, cost]),
    ),
  ).toEqual([
    ['DEM010', 18.6, 12.35],
    ['DEM020', 26.4, 19.8],
    ['DEM030', 69, 53.5],
    ['ALB010', 42.8, 28.9],
    ['ALB020', 21.75, 15.1],
    ['ALB030', 12.37, 8.01],
    ['ELE010', 47.2, 29.6],
    ['ELE020', 39.45, 25.8],
    ['ELE030', 438, 312.4],
    ['ELE040', 8.9, 5.85],
    ['ELE050', 31, 18.45],
    ['MAD010', 278.5, 193.65],
    ['MAD020', 490, 338.4],
    ['MAD030', 57.8, 34.2],
    ['PAM010', 51.65, 37.25],
    ['PAM020', 10.85, 6.7],
    ['SUA010', 44.65, 31.7],
    ['SUA020', 40.2, 28.85],
    ['PIN010', 10.95, 7.3],
    ['PIN020', 13.4, 9.65],
  ]);
});

it.each([
  [-20, 80, 64],
  [-15, 85, 68],
  [-10, 90, 72],
  [-5, 95, 76],
  [0, 100, 80],
  [5, 105, 84],
  [10, 110, 88],
  [15, 115, 92],
  [20, 120, 96],
  [25, 125, 100],
  [30, 130, 104],
])('adjusts both price and cost at %i%%', (priceAdjustment, price, cost) => {
  const { chapters, document } = buildStarterCatalog(
    selection({ tradeIds: ['reformas-integrales'], priceAdjustment }),
    fixture,
  );
  expect(chapters[0]?.items[0]).toMatchObject({ price, cost });
  expect(projectCatalogParts(document)[0]?.concepts[0]).toMatchObject({ basePrice: price, cost });
});

it('rounds both adjusted amounts to cents', () => {
  const { chapters } = buildStarterCatalog(
    selection({ tradeIds: ['reformas-integrales'], priceAdjustment: 5 }),
    demo,
  );
  expect(
    chapters.find(({ id }) => id === 'albanileria')?.items.find(({ code }) => code === 'ALB030'),
  ).toMatchObject({
    price: 12.99,
    cost: 8.41,
  });
});

it.each([
  { tradeIds: [] },
  { tradeIds: ['electricidad', 'fontaneria'] },
  { priceAdjustment: -25 },
  { priceAdjustment: 35 },
  { priceAdjustment: 3 },
  { priceAdjustment: 4.9 },
  { priceAdjustment: NaN },
  { priceAdjustment: Infinity },
])('rejects invalid selection %j', (patch) => {
  expect(() => buildStarterCatalog(selection(patch), demo)).toThrow();
});

it.each([
  { price: 0 },
  { price: Infinity },
  { cost: 0 },
  { cost: 101 },
  { unit: 'unit' },
  { sourceIds: [] },
  { summary: '' },
])('rejects invalid edition amounts or metadata %j', (patch) => {
  const dataset = {
    ...fixture,
    chapters: [{ ...chapter!, items: [{ ...fixtureItem, ...patch }] }],
  };
  expect(() =>
    buildStarterCatalog(selection({ tradeIds: ['reformas-integrales'] }), dataset),
  ).toThrow();
});

it('rejects broken chapter references and duplicate source codes or descriptions', () => {
  const input = selection({ tradeIds: ['reformas-integrales'] });
  expect(() => buildStarterCatalog(input, { ...fixture, chapters: [] })).toThrow();
  for (const duplicate of [
    { ...fixtureItem, summary: 'Otro concepto' },
    { ...fixtureItem, code: 'DEM099', summary: ` ${fixtureItem.summary.toUpperCase()} ` },
  ]) {
    expect(() =>
      buildStarterCatalog(input, {
        ...fixture,
        chapters: [{ ...chapter!, items: [fixtureItem, duplicate] }],
      }),
    ).toThrow();
  }
});

it('stores all trades together within Firestore chunk limits with prices and costs intact', () => {
  const { document } = buildStarterCatalog(
    selection({ tradeIds: demo.trades.map(({ id }) => id) }),
    demo,
  );
  const content = contentOf(document);
  const chunks = encodeContent(content);
  expect(chunks.length).toBeLessThanOrEqual(MAX_CONTENT_CHUNKS);
  for (const chunk of chunks)
    expect(utf8ByteLength(chunk)).toBeLessThanOrEqual(CONTENT_CHUNK_BYTES);
  expect(decodeContent(chunks)).toEqual(content);
});
