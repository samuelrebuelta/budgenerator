import { UserFacingError } from '../lib/errors.js';
import { isDecimalText, parseDecimal } from './decimal.js';
import { isChapterNode, walkNodes } from './invariants.js';
import { readSettingsColumnMetadata, selectSettingsColumns } from './settingsColumns.js';
import type { ConstructionContent, FiebdcConcept } from './types.js';

export const PRICE_PROVENANCE_MESSAGE =
  'No se puede distinguir el precio de venta del coste interno. Revisa el precio o reimporta el archivo original.';

const isPrivateLabel = (label: string) => /^(coste|costo)$/i.test(label.trim());

export function publicColumnIndexes(labels: readonly string[]) {
  return labels.flatMap((label, index) => (label.trim() && !isPrivateLabel(label) ? [index] : []));
}

/** Selects prices by the source labels, never by comparing the amounts. */
export function separatePriceColumns(
  prices: string[],
  dates: string[],
  labels: string[],
): Pick<FiebdcConcept, 'prices' | 'dates' | 'cost' | 'privatePrices'> & {
  priceLabels: string[];
  publicColumn?: number;
} {
  const privatePrices: NonNullable<FiebdcConcept['privatePrices']> = [];
  const indexes: number[] = [];
  // Only a single, first, completely unlabelled price has the usual BC3 meaning.
  const singleUnlabelled = prices.length <= 1 && !labels.some((label) => label.trim());
  prices.forEach((value, index) => {
    const label = labels[index] ?? '';
    if (isPrivateLabel(label)) {
      const date = dates[index];
      if (value) privatePrices.push({ label, price: value, ...(date ? { date } : {}) });
    } else {
      if (!label.trim() && !singleUnlabelled) {
        if (value && !indexes.length) throw new UserFacingError(PRICE_PROVENANCE_MESSAGE);
        return;
      }
      if (value || indexes.length) indexes.push(index);
    }
  });
  if (!indexes.length && privatePrices.length > 1)
    throw new UserFacingError(PRICE_PROVENANCE_MESSAGE);
  const cost = privatePrices.length === 1 ? privatePrices[0]!.price : undefined;
  const publicDates = indexes.map((index) => dates[index] ?? '');
  return {
    prices: indexes.map((index) => prices[index]!),
    dates: publicDates.some(Boolean) ? publicDates : [],
    priceLabels: indexes.flatMap((index) => (index < labels.length ? [labels[index]!] : [])),
    ...(indexes.length ? { publicColumn: indexes[0]! } : {}),
    ...(cost !== undefined && (parseDecimal(cost) ?? -1) >= 0 ? { cost } : {}),
    ...(privatePrices.length ? { privatePrices } : {}),
  };
}

/** Old copies tagged only the selected concept, not its decomposition components. */
export function catalogCopiedConceptIds(content: ConstructionContent): Set<string> {
  const pending = Object.values(content.concepts)
    .filter((concept) => concept.source?.catalogConceptId)
    .map((concept) => concept.id);
  const copied = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (copied.has(id)) continue;
    copied.add(id);
    for (const line of content.concepts[id]?.decomposition ?? []) pending.push(line.conceptId);
  }
  return copied;
}

/** A historical catalog copy with no local labels cannot borrow its destination's header. */
export function verifiedConceptPrices(
  concept: FiebdcConcept,
  headerLabels: string[],
  requiresLocalEvidence: boolean,
): FiebdcConcept {
  const evidence = concept.priceEvidence;
  if (evidence) {
    if (
      (evidence.origin !== 'manual' &&
        (evidence.origin !== 'bc3' ||
          !Number.isSafeInteger(evidence.column) ||
          evidence.column! < 0)) ||
      !Array.isArray(evidence.prices) ||
      evidence.prices.length !== concept.prices.length ||
      !evidence.prices.every((price, i) => price === concept.prices[i]) ||
      !Array.isArray(evidence.labels) ||
      evidence.labels.some((label) => typeof label !== 'string' || isPrivateLabel(label)) ||
      typeof evidence.monetary?.currency !== 'string' ||
      !evidence.monetary.decimals
    )
      return reviewError();
    return { ...concept, priceLabels: [...evidence.labels] };
  }
  if (concept.prices.some((price) => price.trim()) && requiresLocalEvidence) return reviewError();
  const labels = headerLabels;

  // The old reader compacted dates and trimmed prices independently. Even identical lengths
  // do not certify which dates were public when the original layout contained private columns.
  const dates = labels.some(isPrivateLabel) ? [] : concept.dates;
  const prices = separatePriceColumns(concept.prices, dates, labels);
  delete prices.publicColumn;
  // Persisted labels from v1 are descriptive, not proof of the origin of a raw vector.
  if (prices.prices.length && (concept.prices.length !== 1 || concept.cost !== undefined))
    return reviewError();
  return { ...concept, ...prices, ...(concept.cost !== undefined ? { cost: concept.cost } : {}) };
}

export const PRICE_SETTINGS_MESSAGE =
  'Los precios de venta usan monedas o precisiones incompatibles. Revisa el archivo original.';

export function effectivePriceSettings(
  document: Pick<ConstructionContent, 'rootConceptId' | 'tree' | 'concepts' | 'settings'>,
) {
  const structural = new Set([document.rootConceptId]);
  walkNodes(document.tree, (node) => {
    if (isChapterNode(node, document.concepts[node.conceptId])) structural.add(node.conceptId);
  });
  let effective: Pick<ConstructionContent['settings'], 'currency' | 'decimals'> | undefined;
  for (const [id, concept] of Object.entries(document.concepts)) {
    if (!concept.prices[0] || structural.has(id)) continue;
    const metadata = concept.priceEvidence?.monetary ?? document.settings;
    if (effective && !sameMoneySettings(effective, metadata))
      throw new UserFacingError(PRICE_SETTINGS_MESSAGE);
    effective ??= metadata;
  }
  return effective ?? document.settings;
}

export function sameMoneySettings(
  a: Pick<ConstructionContent['settings'], 'currency' | 'decimals'>,
  b: Pick<ConstructionContent['settings'], 'currency' | 'decimals'>,
) {
  return (
    a.currency === b.currency &&
    a.decimals.amount === b.decimals.amount &&
    a.decimals.price === b.decimals.price &&
    a.decimals.quantity === b.decimals.quantity &&
    a.decimals.yield === b.decimals.yield
  );
}

export interface PriceReviewContext {
  readonly channel: 'bc3' | 'public-link';
  readonly scope?: PriceReviewScope;
}

export interface PriceReviewScope {
  readonly uid: string;
  readonly sessionRevision: number;
  readonly documentId: string;
  readonly documentRevision: number;
}

export interface PriceReviewEntry {
  readonly conceptId: string;
  readonly price: string;
  readonly currency: string;
}

/** Local UI data only. Do not log, persist or include in a public DTO. */
export interface PriceReviewPlan {
  readonly required: readonly PriceReviewEntry[];
  readonly blocked: readonly { readonly conceptId: string }[];
}

declare const priceReviewBrand: unique symbol;
export type PriceReviewReceipt = { readonly [priceReviewBrand]: true };

interface ReviewBinding {
  document: ConstructionContent;
  snapshot: string;
  channel: PriceReviewContext['channel'];
  scope: PriceReviewScope;
}

const pendingReviews = new WeakMap<PriceReviewPlan, ReviewBinding>();
const approvedReviews = new WeakMap<PriceReviewReceipt, ReviewBinding>();

function reviewError(): never {
  throw new UserFacingError(PRICE_PROVENANCE_MESSAGE);
}

function projectPrices<T extends ConstructionContent>(content: T) {
  const catalogCopies = catalogCopiedConceptIds(content);
  const { priceLabels } = content.header;
  const publicIndexes = publicColumnIndexes(priceLabels);
  const projected = publicIndexes.length !== priceLabels.length;
  const sourceRecord = content.settings.sourceRecord;
  const publicSettings =
    projected && sourceRecord && /^~K\|[^~]*$/.test(sourceRecord)
      ? selectSettingsColumns(sourceRecord, publicIndexes)
      : undefined;
  const settings = publicSettings
    ? {
        ...content.settings,
        ...readSettingsColumnMetadata(publicSettings),
        sourceRecord: publicSettings,
      }
    : content.settings;
  const required: PriceReviewEntry[] = [];
  const blocked: { conceptId: string }[] = [];
  const concepts: [string, FiebdcConcept][] = [];
  for (const [id, concept] of Object.entries(content.concepts)) {
    try {
      const verified = verifiedConceptPrices(concept, priceLabels, catalogCopies.has(id));
      const price = verified.prices[0];
      if (price && !isDecimalText(price)) reviewError();
      if (price && !concept.priceEvidence) {
        required.push({ conceptId: id, price, currency: settings.currency });
        // The temporary projection must not become evidence for a different channel.
        delete verified.priceLabels;
      }
      concepts.push([id, verified]);
    } catch (error) {
      if (!(error instanceof UserFacingError)) throw error;
      blocked.push({ conceptId: id });
    }
  }
  const document: T = {
    ...content,
    header: projected
      ? { ...content.header, priceLabels: publicIndexes.map((index) => priceLabels[index]!) }
      : content.header,
    settings,
    concepts: Object.fromEntries(concepts),
  };
  const monetary = effectivePriceSettings(document);
  if (!sameMoneySettings(settings, monetary)) {
    document.settings = { ...settings, currency: monetary.currency, decimals: monetary.decimals };
    delete document.settings.sourceRecord;
  }
  return { document, required, blocked };
}

export function inspectPriceReview(
  document: ConstructionContent,
  context: PriceReviewContext,
): PriceReviewPlan {
  const { required, blocked } = projectPrices(document);
  const plan = Object.freeze({
    required: Object.freeze(required.map((entry) => Object.freeze(entry))),
    blocked: Object.freeze(blocked.map((entry) => Object.freeze(entry))),
  });
  if (
    required.length &&
    !blocked.length &&
    context.scope?.uid &&
    context.scope.documentId &&
    Number.isSafeInteger(context.scope.sessionRevision) &&
    Number.isSafeInteger(context.scope.documentRevision)
  )
    pendingReviews.set(plan, {
      document,
      snapshot: JSON.stringify(document),
      channel: context.channel,
      scope: { ...context.scope },
    });
  return plan;
}

/** The owner confirms each existing exact lexeme and currency, not a bulk boolean. */
export function confirmPriceReview(
  plan: PriceReviewPlan,
  confirmed: readonly PriceReviewEntry[],
): PriceReviewReceipt {
  const binding = pendingReviews.get(plan);
  if (
    !binding ||
    !Array.isArray(confirmed) ||
    confirmed.length !== plan.required.length ||
    binding.snapshot !== JSON.stringify(binding.document)
  )
    return reviewError();
  const entries = new Map(confirmed.map((entry) => [entry?.conceptId, entry]));
  if (
    entries.size !== plan.required.length ||
    plan.required.some(({ conceptId, price, currency }) => {
      const entered = entries.get(conceptId);
      return entered?.price !== price || entered.currency !== currency;
    })
  )
    return reviewError();
  const receipt = Object.freeze({}) as PriceReviewReceipt;
  approvedReviews.set(receipt, binding);
  return receipt;
}

/** The only monetary projection for outbound BC3 and public snapshots. Never persists approval. */
export function preparePublicPrices<T extends ConstructionContent>(
  content: T,
  context: PriceReviewContext,
  receipt?: PriceReviewReceipt,
): T {
  const approved = receipt && approvedReviews.get(receipt);
  if (
    receipt !== undefined &&
    (!approved ||
      approved.document !== content ||
      approved.channel !== context.channel ||
      approved.scope.uid !== context.scope?.uid ||
      approved.scope.sessionRevision !== context.scope.sessionRevision ||
      approved.scope.documentId !== context.scope.documentId ||
      approved.scope.documentRevision !== context.scope.documentRevision ||
      approved.snapshot !== JSON.stringify(content))
  )
    return reviewError();
  const { document, required, blocked } = projectPrices(content);
  if (blocked.length || (required.length && !approved)) return reviewError();
  return document;
}
