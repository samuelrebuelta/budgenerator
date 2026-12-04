import { expect, it } from 'vitest';
import {
  buildStarterCatalog,
  type StarterSelection,
} from '../src/catalog/starter/buildStarterCatalog';
import { DEMO_STARTER_DATASET } from '../src/catalog/starter/demoCatalog';
import { DEMO_STARTER_DATASET_V2 } from '../src/catalog/starter/demoCatalogV2';
import { DEMO_STARTER_CATALOG_NOTICE } from '../src/catalog/starter/version';
import {
  CONTENT_CHUNK_BYTES,
  MAX_CONTENT_CHUNKS,
  contentOf,
  decodeContent,
  encodeContent,
  utf8ByteLength,
} from '../src/construction-document';
import { normalizeCatalogText } from '../src/lib/text';

const candidate = DEMO_STARTER_DATASET_V2;
const editionOrder =
  'PRE DEM ALB PLA AIS ELE FON EVA CLI VEN SOL MAD MET CER COC BAN PAM SUA PIN CUB FAC JAR RIE'.split(
    ' ',
  );
const electrical = '010 020 040 050 060 070 080 090 100 110 170 180 200 210 220 230 300 330 340';
const water = '010 020 030 040 050 060 070';
const roomPrep = '010 020 030 040 090 100';
const roomPaint = '010 020 030 050 070 080 090';

// null means the chapter must be included in full, without an explicit allowlist.
const matrix: Record<string, Record<string, string | null>> = {
  'reformas-integrales': Object.fromEntries(editionOrder.map((prefix) => [prefix, null])),
  albanileria: {
    PRE: '020 040 050 080 090',
    DEM: '010 020 030 040 070 120 130 140 190',
    ALB: null,
  },
  electricidad: { ELE: null },
  fontaneria: { FON: null, EVA: null },
  'carpinteria-madera': { DEM: '080', MAD: null, PAM: null, SUA: '030' },
  'carpinteria-metalica-pvc': { MET: null },
  pintura: { PRE: '020 030 060 070 080', PIN: null },
  'pladur-techos': {
    DEM: '090 100 110 170',
    PLA: null,
    AIS: '010 020 030 090 100 110 120 130 160',
  },
  climatizacion: { CLI: null, VEN: null },
  cocinas: {
    PRE: roomPrep,
    DEM: '010 030 040 070 120 130 150 180',
    ALB: '020 030 060 070 080 120 190',
    ELE: `${electrical} 130 150 160 240 250`,
    FON: `${water} 090 100 140 190`,
    EVA: '010 020 050 070 100 120 130 160',
    COC: null,
    SUA: '010 020 030 040 050 060 080 090 100 130 140 150 170 200 210 220',
    PIN: roomPaint,
  },
  banos: {
    PRE: roomPrep,
    DEM: '010 030 040 070 120 130 160',
    ALB: '020 030 060 070 080 110 120 170 190',
    ELE: `${electrical} 290`,
    FON: `${water} 080 100 110 120 130 190`,
    EVA: '010 020 030 050 060 080 090 110 120 130 150 170 180',
    VEN: '010 020',
    BAN: null,
    SUA: '010 020 030 040 050 060 070 080 090 100 130 140 150 170 200 210 220',
    PIN: roomPaint,
  },
  'suelos-alicatados': { DEM: '010 030 040 050 070 130', ALB: '020 120 200', SUA: null },
  'cubiertas-impermeabilizacion': { AIS: '140 150 160', CUB: null },
  'energia-solar': {
    ELE: '130 270 280 300 310 320',
    SOL: '010 020 030 040 050 060 070 080 090 100 110 120 130 140 200',
  },
  cerrajeria: { CER: null },
  'jardineria-exteriores': { JAR: null, RIE: null },
};

const selection = (
  tradeIds: readonly string[],
  patch: Partial<StarterSelection> = {},
): StarterSelection => ({
  tradeIds,
  excludedChapterIds: [],
  excludedItemCodes: [],
  priceAdjustment: 0,
  ...patch,
});

it('keeps the candidate separate with 16 trades, 23 chapters and 427 unique dated demo items', () => {
  expect(candidate).toMatchObject({ kind: 'demo', version: 2, reference: '2026-11-29' });
  expect(new Date(candidate.reference).toISOString().slice(0, 10)).toBe(candidate.reference);
  expect(DEMO_STARTER_CATALOG_NOTICE).toMatch(/ejemplo sin IVA.*no usar para presupuestar/);
  expect(candidate.trades.map(({ id }) => id)).toEqual(Object.keys(matrix));
  expect(candidate.chapters.map(({ code }) => code)).toEqual(
    editionOrder.map((code) => `${code}#`),
  );
  const items = candidate.chapters.flatMap(({ items }) => items);
  const codes = new Set(items.map(({ code }) => code));
  expect(items).toHaveLength(427);
  expect(codes.size).toBe(427);
  expect(
    new Set(items.map(({ summary, unit }) => `${normalizeCatalogText(summary)}|${unit}`)).size,
  ).toBe(427);
  const v1 = new Map(
    DEMO_STARTER_DATASET.chapters.flatMap(({ items }) => items.map((item) => [item.code, item])),
  );
  expect(v1.size).toBe(20);
  for (const [code, item] of v1) {
    expect(item.measurement).toBeUndefined();
    const { measurement, ...retained } = items.find((candidate) => candidate.code === code)!;
    expect(retained).toEqual(item);
    expect(measurement).toBeTruthy();
    expect(item.sourceIds).toEqual(['demo-synthetic-v1']);
  }
  for (const item of items) {
    expect(item.sourceIds).toEqual([v1.has(item.code) ? 'demo-synthetic-v1' : 'demo-synthetic-v2']);
    expect(item.longText?.trim()).toBeTruthy();
    expect(item.measurement?.trim()).toBeTruthy();
    expect(item.cost).toBeGreaterThan(0);
    expect(item.price).toBeGreaterThanOrEqual(item.cost);
    for (const reference of `${item.longText} ${item.measurement}`.match(/\b[A-Z]{3}\d{3}\b/g) ??
      [])
      expect(codes.has(reference), `${item.code} references ${reference}`).toBe(true);
  }
  expect(
    new Set(items.map(({ price, cost }) => Math.round((price / cost - 1) * 100))).size,
  ).toBeGreaterThan(1);
});

it.each(Object.entries(matrix))(
  'resolves the exact chapter and item matrix for %s',
  (tradeId, expected) => {
    const chapters = candidate.chapters.filter(({ code }) =>
      Object.hasOwn(expected, code.slice(0, -1)),
    );
    expect(chapters).toHaveLength(Object.keys(expected).length);
    const trade = candidate.trades.find(({ id }) => id === tradeId)!;
    expect(trade.chapterIds).toEqual(chapters.map(({ id }) => id));
    const proposal = buildStarterCatalog(selection([tradeId]), candidate);
    expect(proposal.chapters.map(({ id, items }) => [id, items.map(({ code }) => code)])).toEqual(
      chapters.map(({ id, code, items }) => {
        const prefix = code.slice(0, -1);
        const suffixes = expected[prefix];
        const allowlist = suffixes
          ?.split(' ')
          .map((suffix) => `${prefix}${suffix}`)
          .sort();
        expect(trade.itemCodesByChapter?.[id]?.toSorted()).toEqual(allowlist);
        return [id, allowlist ?? items.map(({ code }) => code)];
      }),
    );
    expect(new Set(Object.keys(trade.itemCodesByChapter ?? {}))).toEqual(
      new Set(
        chapters.filter(({ code }) => expected[code.slice(0, -1)] !== null).map(({ id }) => id),
      ),
    );
  },
);

it('unions all 16 trades to the same 427 items as integral renovations, within content limits', () => {
  const proposal = buildStarterCatalog(
    selection(candidate.trades.map(({ id }) => id).reverse()),
    candidate,
  );
  expect(proposal).toEqual(buildStarterCatalog(selection(['reformas-integrales']), candidate));
  expect(proposal.itemCount).toBe(427);
  const content = contentOf(proposal.document);
  const chunks = encodeContent(content);
  expect(chunks.length).toBeLessThanOrEqual(MAX_CONTENT_CHUNKS);
  expect(chunks.every((chunk) => utf8ByteLength(chunk) <= CONTENT_CHUNK_BYTES)).toBe(true);
  expect(decodeContent(chunks)).toEqual(content);
});

it('keeps the shared adhesive, demolition and AC verification codes without resurrecting retired codes', () => {
  const items = candidate.chapters.flatMap(({ items }) => items);
  const lookup = (code: string) => items.find((item) => item.code === code);
  for (const code of ['PAM120', 'SOL210', 'DEM060', 'PAM050', 'COC010', 'BAN210'])
    expect(lookup(code)).toBeUndefined();
  expect(JSON.stringify(candidate)).not.toContain('SOL210');
  for (const code of ['SUA030', 'PAM030', 'DEM080', 'DEM150', 'ALB110', 'ELE300'])
    expect(items.filter((item) => item.code === code)).toHaveLength(1);
  expect(lookup('DEM160')?.longText).toMatch(/no sumar.*retirada con desconexión.*mismo aparato/i);
  expect(lookup('BAN030')?.longText).toMatch(
    /ya estén desconectadas.*solo el desmontaje.*nunca sumar/i,
  );
  expect(lookup('SOL100')?.longText).toMatch(
    /verificación eléctrica del circuito de salida.*si se ejecuta y no está incluida/i,
  );
  expect(lookup('SOL130')?.longText).toMatch(/solo en corriente continua/);
  expect(lookup('SOL140')?.longText).toMatch(/campo DC ya ensayado.*salida AC ya verificada/);
  expect(lookup('PAM060')?.longText).toMatch(/merma.*no.*montaje/i);
  expect(lookup('PAM070')?.longText).toMatch(
    /sin merma.*manta incorporada.*no sumar.*manta independiente/i,
  );
  expect(lookup('PAM080')?.longText).toMatch(/no añadir.*incorporada.*tarima flotante multicapa/i);
  expect(lookup('PIN080')?.longText).toMatch(/alternativa a la pintura plástica mate.*mismo paño/i);
  expect(lookup('PIN090')?.longText).toMatch(/alternativa a la pintura plástica mate.*ese techo/i);
});

it('does not use source codes as literal references in any exportable item scope', () => {
  const items = candidate.chapters.flatMap(({ items }) => items);
  expect(
    items
      .filter(({ longText }) => /\b[A-Z]{3}(?:\d{3}\b|#)/i.test(longText ?? ''))
      .map(({ code }) => code),
  ).toEqual([]);
});

it('excludes and reactivates the single shared adhesive without opening the whole floor chapter', () => {
  const tradeIds = ['carpinteria-madera'];
  const baseline = buildStarterCatalog(selection(tradeIds), candidate);
  const excluded = buildStarterCatalog(
    selection(tradeIds, {
      excludedChapterIds: ['suelos-alicatados'],
      excludedItemCodes: ['PAM030', 'PAM120', 'SUA040'],
    }),
    candidate,
  );
  expect(excluded.itemCount).toBe(baseline.itemCount - 2);
  expect(excluded.chapters.find(({ id }) => id === 'suelos-alicatados')).toMatchObject({
    items: [{ code: 'SUA030' }],
    priceRange: null,
  });
  const reactivated = buildStarterCatalog(
    selection(tradeIds, { excludedItemCodes: ['PAM120', 'SUA040'] }),
    candidate,
  );
  expect(reactivated).toEqual(baseline);
});
