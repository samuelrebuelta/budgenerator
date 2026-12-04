import {
  bareCode,
  createAllocator,
  createConcept,
  createEmptyDocument,
  isKnownUnit,
  ROOT_CODES,
  type ConstructionDocument,
  type FiebdcNode,
} from '../../construction-document/index.js';
import { manualPrices } from '../../construction-document/operations.js';
import { money } from '../../lib/budgetMath.js';
import { normalizeCatalogText } from '../../lib/text.js';
import type { StarterDataset, StarterItem } from './version.js';

export interface StarterSelection {
  tradeIds: readonly string[];
  excludedChapterIds: readonly string[];
  excludedItemCodes: readonly string[];
  priceAdjustment: number;
}

type StarterReviewItem = Pick<StarterItem, 'code' | 'summary' | 'unit' | 'price' | 'cost'>;

export interface StarterReviewChapter {
  id: string;
  name: string;
  /** All candidates, including excluded items, so the review can re-enable them. */
  items: readonly StarterReviewItem[];
  /** Range of included items only (null when the chapter will not be imported). */
  priceRange: readonly [number, number] | null;
}

export interface StarterProposal {
  document: ConstructionDocument;
  chapters: readonly StarterReviewChapter[];
  itemCount: number;
}

function indexEdition(dataset: StarterDataset) {
  const chapters = new Map(dataset.chapters.map((chapter) => [chapter.id, chapter]));
  const tradeIds = new Set(dataset.trades.map(({ id }) => id));
  if (
    chapters.size !== dataset.chapters.length ||
    tradeIds.size !== dataset.trades.length ||
    (dataset.kind === 'official' && tradeIds.size !== 16)
  )
    throw new Error('La edición del catálogo no tiene una taxonomía válida.');

  const codes = new Set([bareCode(ROOT_CODES.catalog)]);
  const claimCode = (code: string) => {
    const key = bareCode(code);
    if (codes.has(key)) throw new Error(`El código ${code} se repite en el catálogo base.`);
    codes.add(key);
  };

  for (const chapter of dataset.chapters) {
    if (
      !chapter.id.trim() ||
      !chapter.name.trim() ||
      !/^[A-Z0-9_-]+#$/.test(chapter.code) ||
      !chapter.items.length
    )
      throw new Error(`El capítulo ${chapter.id} no es válido en el catálogo base.`);
    claimCode(chapter.code);
    const descriptions = new Set<string>();
    for (const item of chapter.items) {
      const description = normalizeCatalogText(item.summary);
      const key = `${description}|${item.unit}`;
      if (
        !/^[A-Z0-9_-]+$/.test(item.code) ||
        !description ||
        descriptions.has(key) ||
        !isKnownUnit(item.unit) ||
        !Number.isFinite(item.price) ||
        !Number.isFinite(item.cost) ||
        item.price <= 0 ||
        item.cost <= 0 ||
        item.cost > item.price ||
        !item.sourceIds.length ||
        item.sourceIds.some((source) => !source.trim())
      )
        throw new Error(`La partida ${item.code} no es válida en el catálogo base.`);
      claimCode(item.code);
      descriptions.add(key);
    }
  }
  for (const trade of dataset.trades) {
    const membership = new Set(trade.chapterIds);
    if (
      !trade.id.trim() ||
      !membership.size ||
      membership.size !== trade.chapterIds.length ||
      trade.chapterIds.some((id) => !chapters.has(id))
    )
      throw new Error(`El oficio ${trade.id} no tiene capítulos válidos en el catálogo base.`);
    for (const [id, allowed] of Object.entries(trade.itemCodesByChapter ?? {})) {
      if (!membership.has(id))
        throw new Error(`El capítulo ${id} no pertenece al oficio ${trade.id}.`);
      if (allowed === undefined) continue;
      const chapterCodes = new Set(chapters.get(id)!.items.map(({ code }) => code));
      if (
        !Array.isArray(allowed) ||
        new Set(allowed).size !== allowed.length ||
        allowed.some((code) => !chapterCodes.has(code))
      )
        throw new Error(
          `La selección de partidas del capítulo ${id} del oficio ${trade.id} no es válida.`,
        );
    }
  }
  return tradeIds;
}

/** Resolves the edition-ordered union; exclusions never create candidates. */
export function resolveStarterSelection(
  { tradeIds, excludedChapterIds, excludedItemCodes }: Omit<StarterSelection, 'priceAdjustment'>,
  dataset: StarterDataset,
) {
  const availableTrades = indexEdition(dataset);
  if (tradeIds.some((id) => !availableTrades.has(id)))
    throw new Error('Elige al menos un oficio disponible en esta edición.');

  const selected = new Set(tradeIds);
  const codesByChapter = new Map<string, Set<string> | null>();
  for (const trade of dataset.trades) {
    if (!selected.has(trade.id)) continue;
    for (const id of trade.chapterIds) {
      const previous = codesByChapter.get(id);
      if (previous === null) continue;
      const allowlist = trade.itemCodesByChapter;
      const allowed = allowlist && Object.hasOwn(allowlist, id) ? allowlist[id] : undefined;
      if (allowed === undefined) {
        codesByChapter.set(id, null);
      } else {
        const codes = previous ?? new Set<string>();
        for (const code of allowed) codes.add(code);
        codesByChapter.set(id, codes);
      }
    }
  }

  const excludedChapters = new Set(excludedChapterIds);
  const excludedItems = new Set(excludedItemCodes);
  return dataset.chapters.flatMap((chapter) => {
    const allowed = codesByChapter.get(chapter.id);
    if (allowed === undefined) return [];
    const chapterExcluded = excludedChapters.has(chapter.id);
    const items = chapter.items
      .filter(({ code }) => allowed === null || allowed.has(code))
      .map((item) => ({ item, included: !chapterExcluded && !excludedItems.has(item.code) }));
    return items.length ? [{ chapter, items }] : [];
  });
}

/** Proposes a catalog without mutating the edition, selection or account catalog. */
export function buildStarterCatalog(
  selection: StarterSelection,
  dataset: StarterDataset,
): StarterProposal {
  const { priceAdjustment } = selection;
  if (priceAdjustment < -20 || priceAdjustment > 30 || priceAdjustment % 5 !== 0)
    throw new Error('Elige un ajuste entre −20 % y +30 % en pasos de 5 %.');

  if (!selection.tradeIds.length)
    throw new Error('Elige al menos un oficio disponible en esta edición.');
  const resolved = resolveStarterSelection(selection, dataset);
  const multiplier = (100 + priceAdjustment) / 100;
  const document = createEmptyDocument('catalog', { name: 'Catálogo base' });
  const allocator = createAllocator(document);
  const occurrence = (code: string, patch: Parameters<typeof createConcept>[2]): FiebdcNode => {
    const concept = createConcept(allocator.conceptId(), code, patch);
    document.concepts[concept.id] = concept;
    return {
      id: allocator.nodeId(),
      conceptId: concept.id,
      factor: '',
      quantity: '1',
      children: [],
    };
  };

  const chapters: StarterReviewChapter[] = [];
  let itemCount = 0;
  for (const { chapter, items: candidates } of resolved) {
    const items: StarterReviewItem[] = [];
    const included: { item: StarterReviewItem; text: string | undefined }[] = [];
    for (const { item: source, included: isIncluded } of candidates) {
      const { code, summary, unit } = source;
      const price = money(source.price * multiplier);
      const cost = money(source.cost * multiplier);
      if (!Number.isFinite(price) || !Number.isFinite(cost) || price <= 0 || cost <= 0)
        throw new Error(`La partida ${code} no tiene importes ajustados válidos.`);
      const item = { code, summary, unit, price, cost };
      items.push(item);
      if (isIncluded) included.push({ item, text: source.longText });
    }
    const prices = included.map(({ item }) => item.price);
    chapters.push({
      id: chapter.id,
      name: chapter.name,
      items,
      priceRange: prices.length ? [Math.min(...prices), Math.max(...prices)] : null,
    });
    if (!included.length) continue;

    const node = occurrence(chapter.code, { summary: chapter.name });
    node.children = included.map(({ item, text }) =>
      occurrence(item.code, {
        summary: item.summary,
        unit: item.unit,
        // The edition explicitly supplies the sale price separately from its private cost.
        ...manualPrices([String(item.price)], [], document.settings),
        cost: String(item.cost),
        ...(text ? { text } : {}),
      }),
    );
    document.tree.push(node);
    itemCount += included.length;
  }
  return { document, chapters, itemCount };
}
