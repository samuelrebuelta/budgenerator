import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DEMO_STARTER_DATASET } from '../src/catalog/starter/demoCatalog';
import { STARTER_TRADES } from '../src/catalog/starter/trades';
import { DEMO_STARTER_CATALOG_NOTICE } from '../src/catalog/starter/version';
import { normalizeCatalogText } from '../src/lib/text';
import { isKnownUnit } from '../src/types/units';

const pilotTradeIds = ['reformas-integrales', 'electricidad', 'carpinteria-madera'];

it('has sixteen unique trade IDs in taxonomy order', () => {
  expect(STARTER_TRADES.map(({ id }) => id)).toEqual([
    'reformas-integrales',
    'albanileria',
    'electricidad',
    'fontaneria',
    'carpinteria-madera',
    'carpinteria-metalica-pvc',
    'pintura',
    'pladur-techos',
    'climatizacion',
    'cocinas',
    'banos',
    'suelos-alicatados',
    'cubiertas-impermeabilizacion',
    'energia-solar',
    'cerrajeria',
    'jardineria-exteriores',
  ]);
  const [wholeRenovation, ...specialties] = STARTER_TRADES;
  expect(wholeRenovation?.chapterIds).toEqual(
    expect.arrayContaining([...new Set(specialties.flatMap(({ chapterIds }) => chapterIds))]),
  );
  for (const trade of STARTER_TRADES) {
    expect(trade.name.trim()).not.toBe('');
    expect(trade.description.trim()).not.toBe('');
    expect(trade.illustration).toBe(`${trade.id}.svg`);
    expect(trade.chapterIds.length).toBeGreaterThan(0);
    expect(new Set(trade.chapterIds).size).toBe(trade.chapterIds.length);
  }
});

it('demo has only three named profiles with valid nonzero synthetic prices and costs', () => {
  const { kind, version, reference, trades, chapters } = DEMO_STARTER_DATASET;

  expect(kind).toBe('demo');
  expect(version).toBe(1);
  expect(reference).toBe('2026-11-29');
  expect(DEMO_STARTER_CATALOG_NOTICE).toMatch(/ejemplo sin IVA.*no usar para presupuestar/);
  expect(trades.map(({ id }) => id)).toEqual(pilotTradeIds);
  expect(trades.map(({ name }) => name)).toEqual([
    'Reformas integrales',
    'Electricidad',
    'Carpintería de madera',
  ]);

  for (const chapter of chapters) {
    expect(chapter.items.length).toBeGreaterThan(1);
    for (const item of chapter.items) {
      expect(item.summary.trim()).not.toBe('');
      expect(isKnownUnit(item.unit)).toBe(true);
      expect(Number.isFinite(item.price)).toBe(true);
      expect(item.price).toBeGreaterThan(0);
      expect(item.cost).toBeGreaterThan(0);
      expect(item.cost).toBeLessThanOrEqual(item.price);
      expect(item.sourceIds).toEqual(['demo-synthetic-v1']);
    }
  }
});

it('shares chapters by ID and defines each BC3 code and summary/unit only once', () => {
  const { trades, chapters } = DEMO_STARTER_DATASET;
  const chapterIds = chapters.map(({ id }) => id);
  const items = chapters.flatMap((chapter) => chapter.items);
  const codes = [...chapters.map(({ code }) => code), ...items.map(({ code }) => code)];

  expect(new Set(chapterIds).size).toBe(chapters.length);
  expect(new Set(codes).size).toBe(codes.length);
  expect(
    new Set(items.map(({ summary, unit }) => `${normalizeCatalogText(summary)}|${unit}`)).size,
  ).toBe(items.length);
  for (const chapter of chapters) {
    expect(chapter.id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
    expect(chapter.code).toMatch(/^[A-Z]{3}#$/);
    for (const item of chapter.items) expect(item.code).toMatch(/^[A-Z]{3}[0-9]{3}$/);
  }

  expect(trades.map(({ chapterIds }) => chapterIds)).toEqual([
    chapterIds,
    ['electricidad'],
    ['carpinteria-madera', 'pavimentos-madera'],
  ]);
  expect(chapterIds).toEqual([
    'demoliciones',
    'albanileria',
    'electricidad',
    'carpinteria-madera',
    'pavimentos-madera',
    'suelos-alicatados',
    'pintura',
  ]);
  expect(items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'ELE010', unit: 'ud' }),
      expect.objectContaining({ code: 'ELE030', unit: 'ud' }),
      expect.objectContaining({ code: 'MAD010', unit: 'ud' }),
      expect.objectContaining({ code: 'MAD020', unit: 'ml' }),
      expect.objectContaining({ code: 'PAM010', unit: 'm2' }),
    ]),
  );
});

it('trade assets match the pilot IDs and share a card viewBox', () => {
  const assets = new URL('../../../src/shared/assets/trades/', import.meta.url);
  const names = DEMO_STARTER_DATASET.trades.map(({ illustration }) => illustration);

  expect(names).toEqual(pilotTradeIds.map((id) => `${id}.svg`));
  expect(readdirSync(assets)).toEqual(expect.arrayContaining(names));
  for (const name of names) {
    const svg = readFileSync(new URL(name, assets), 'utf8');
    expect(svg).toMatch(/<svg\b[^>]*\bviewBox="0 0 160 96"/);
  }
});

it('does not declare an approved official release or a rollout date', () => {
  const manifest = new URL('../src/catalog/starter/release.json', import.meta.url);

  expect(JSON.parse(readFileSync(manifest, 'utf8'))).toEqual({
    status: 'unapproved',
    version: 1,
    reference: null,
    autoFromUtc: null,
    approval: null,
  });
});
