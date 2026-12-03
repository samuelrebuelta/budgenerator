import { formatDecimal, money } from '../construction-document/decimal.js';
import { createConcept, createEmptyDocument } from '../construction-document/factory.js';
import { calculateConstructionTotals } from '../construction-document/math.js';
import { contentOf, encodeContent, MAX_CONTENT_BYTES } from '../construction-document/storage.js';
import type { ConstructionDocument, FiebdcNode } from '../construction-document/types.js';
import { inspectLegacyBudgetSource, legacyMoney, type LegacyBudgetView } from './legacy.js';

// Every encoded occurrence uses at least one byte: reserve at least a full document's worth of IDs.
const MAX_LEGACY_NODE_SUFFIX = Number.MAX_SAFE_INTEGER - MAX_CONTENT_BYTES;

type SourceIssue = Extract<
  ReturnType<typeof inspectLegacyBudgetSource>['result'],
  { status: 'unreadable' }
>['issue'];
type BlockCode =
  | 'unsupported-field'
  | 'incompatible-state'
  | 'invalid-id'
  | 'invalid-date'
  | 'text-limit'
  | 'unsupported-precision'
  | 'unsafe-cents'
  | 'monetary-mismatch'
  | 'unrepresentable-content';
type ConversionIssue = SourceIssue | Readonly<{ code: BlockCode; path: string }>;

export type LegacyBudgetConversionResult =
  | {
      status: 'candidate';
      id: string;
      createdAt: string;
      ivaOrigin: 'absent' | 'explicit';
      document: ConstructionDocument;
    }
  | { status: 'blocked'; issue: ConversionIssue };

class BlockedConversion extends Error {
  readonly issue: ConversionIssue;

  constructor(code: BlockCode, path: string) {
    super(code);
    this.issue = { code, path };
  }
}

function block(code: BlockCode, path: string): never {
  throw new BlockedConversion(code, path);
}

function validId(id: string) {
  return /^[\w-]{1,128}$/.test(id) && !/^__.*__$/.test(id) && id !== '_root';
}

function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 100) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function timestamp(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    ) &&
    calendarDate(value.slice(0, 10)) &&
    Number.isFinite(Date.parse(value))
  );
}

function validateMetadata(budget: LegacyBudgetView, snapshotId: string) {
  if (!validId(snapshotId) || snapshotId === 'new' || budget.id !== snapshotId)
    block('invalid-id', '$.id');
  for (const key of ['acceptedAt', 'projectId', 'sourceLeadId'] as const)
    if (budget[key] !== undefined) block('incompatible-state', `$.${key}`);
  if (budget.catalogId !== undefined) block('unsupported-field', '$.catalogId');
  if (!timestamp(budget.createdAt)) block('invalid-date', '$.createdAt');
  if (budget.info.date !== '' && !calendarDate(budget.info.date))
    block('invalid-date', '$.info.date');
  for (const [key, limit] of [
    ['clientName', 200],
    ['address', 300],
    ['budgetNumber', 40],
  ] as const)
    if (budget.info[key].length > limit) block('text-limit', `$.info.${key}`);
  if (Math.round(budget.effectiveIvaRate * 100) / 100 !== budget.effectiveIvaRate)
    block('unsupported-precision', '$.ivaRate');
  const adjustment = budget.adjustment;
  if (adjustment) {
    if (adjustment.reason.length > 300) block('text-limit', '$.adjustment.reason');
    const percent = Math.round((adjustment.multiplier - 1) * 100);
    // Keep the historical value, including the binary result of the UI's 1 + percent / 100.
    if (
      adjustment.multiplier !== (100 + percent) / 100 &&
      adjustment.multiplier !== 1 + percent / 100
    )
      block('unsupported-precision', '$.adjustment.multiplier');
  }
}

function decimal(value: number, path: string) {
  if (value > 1e12 || Object.is(value, -0)) return block('unsupported-precision', path);
  const encoded = formatDecimal(value, 6);
  if (Number(encoded) !== value) return block('unsupported-precision', path);
  return encoded;
}

function makeDocument(budget: LegacyBudgetView): ConstructionDocument {
  const document = createEmptyDocument('budget', {
    ...budget.info,
    ivaRate: budget.effectiveIvaRate,
    ...(budget.adjustment ? { adjustment: { ...budget.adjustment } } : {}),
  });
  const ids = new Set<string>();
  let conceptCount = 0;
  let lineCount = 0;
  function node(id: string, conceptId: string, quantity: string, path: string): FiebdcNode {
    const allocated = /^n(\d+)$/.exec(id);
    if (!validId(id) || ids.has(id) || (allocated && Number(allocated[1]) > MAX_LEGACY_NODE_SUFFIX))
      block('invalid-id', `${path}.id`);
    ids.add(id);
    return { id, conceptId, factor: '', quantity, children: [] };
  }
  document.tree = budget.chapters.map((chapter, i) => {
    const path = `$.chapters[${i}]`;
    const id = `c${++conceptCount}`;
    document.concepts[id] = createConcept(id, `C${i + 1}#`, {
      summary: chapter.name,
      ...(chapter.catalogPartId !== undefined
        ? { source: { catalogChapterId: chapter.catalogPartId } }
        : {}),
    });
    const parent = node(chapter.id, id, '1', path);
    parent.children = chapter.lines.map((line, j) => {
      const linePath = `${path}.lines[${j}]`;
      const conceptId = `c${++conceptCount}`;
      document.concepts[conceptId] = createConcept(conceptId, `P${++lineCount}`, {
        summary: line.description,
        unit: line.unit,
        prices: [decimal(line.price, `${linePath}.price`)],
        ...(line.cost !== undefined ? { cost: decimal(line.cost, `${linePath}.cost`) } : {}),
        ...(line.catalogConceptId !== undefined
          ? { source: { catalogConceptId: line.catalogConceptId } }
          : {}),
      });
      return node(line.id, conceptId, decimal(line.quantity, `${linePath}.quantity`), linePath);
    });
    return parent;
  });
  return document;
}

/** Values are already rounded by their respective engines; never round away a discrepancy. */
function cents(value: number, path: string) {
  const result = Math.round(value * 100);
  if (
    !Number.isSafeInteger(result) ||
    result / 100 !== value ||
    (result - 1) / 100 === value ||
    (result + 1) / 100 === value
  )
    return block('unsafe-cents', path);
  return result;
}

function compare(historical: number, canonical: number, path: string) {
  if (cents(historical, path) !== cents(canonical, path)) block('monetary-mismatch', path);
}

function compareAmounts(budget: LegacyBudgetView, document: ConstructionDocument) {
  const totals = calculateConstructionTotals(document);
  if (!totals.valid) block('unrepresentable-content', '$.totals');
  let totalCost = 0;
  for (const [i, chapter] of budget.chapters.entries()) {
    const path = `$.chapters[${i}]`;
    let raw = 0;
    let cost = 0;
    for (const [j, line] of chapter.lines.entries()) {
      const linePath = `${path}.lines[${j}]`;
      const actual = totals.nodes.get(line.id);
      const concept = actual && document.concepts[actual.conceptId];
      if (
        !actual ||
        !concept ||
        actual.chapter ||
        actual.quantity !== line.quantity ||
        actual.unitPrice !== line.price ||
        (line.cost === undefined
          ? Object.hasOwn(concept, 'cost')
          : concept.cost === undefined || Number(concept.cost) !== line.cost)
      )
        block('unrepresentable-content', linePath);

      const rawPrice = legacyMoney(line.price);
      const rawAmount = legacyMoney(line.quantity * rawPrice);
      const costAmount = legacyMoney(line.quantity * (line.cost ?? 0));
      compare(rawPrice, money(actual.unitPrice), `${linePath}.rawUnitPrice`);
      compare(line.unitPrice, actual.adjustedUnitPrice, `${linePath}.unitPrice`);
      compare(rawAmount, actual.rawAmount, `${linePath}.rawAmount`);
      compare(line.amount, actual.amount, `${linePath}.amount`);
      if (line.cost !== undefined)
        compare(legacyMoney(line.cost), money(Number(concept.cost)), `${linePath}.unitCost`);
      compare(costAmount, actual.cost, `${linePath}.costAmount`);
      raw += rawAmount;
      cost += costAmount;
    }
    const actual = totals.nodes.get(chapter.id);
    if (!actual?.chapter) block('unrepresentable-content', path);
    compare(legacyMoney(raw), actual.rawAmount, `${path}.rawAmount`);
    compare(chapter.amount, actual.amount, `${path}.amount`);
    compare(legacyMoney(cost), actual.cost, `${path}.cost`);
    totalCost += cost;
  }
  if (budget.effectiveIvaRate !== document.business.ivaRate)
    block('unrepresentable-content', '$.ivaRate');
  for (const key of ['raw', 'discount', 'subtotal', 'iva', 'total'] as const)
    compare(budget.totals[key], totals[key], `$.totals.${key}`);
  compare(legacyMoney(totalCost), totals.cost, '$.totals.cost');
}

/** Evaluates content only: no eligibility, links, editing, sequence number or persistence. */
export function evaluateLegacyBudgetConversion(
  source: unknown,
  snapshotId: string,
): LegacyBudgetConversionResult {
  let inspected: ReturnType<typeof inspectLegacyBudgetSource>;
  try {
    inspected = inspectLegacyBudgetSource(source);
  } catch {
    return { status: 'blocked', issue: { code: 'invalid-field', path: '$' } };
  }
  const { result, unsupportedPath } = inspected;
  if (result.status === 'unreadable') return { status: 'blocked', issue: result.issue };
  const { budget } = result;
  try {
    if (unsupportedPath !== undefined) block('unsupported-field', unsupportedPath);
    validateMetadata(budget, snapshotId);
    const document = makeDocument(budget);
    compareAmounts(budget, document);
    // Prove it fits the current content-storage contract, without performing any I/O.
    encodeContent(contentOf(document));
    return {
      status: 'candidate',
      id: budget.id,
      createdAt: budget.createdAt,
      ivaOrigin: budget.ivaRate === undefined ? 'absent' : 'explicit',
      document,
    };
  } catch (error) {
    return {
      status: 'blocked',
      issue:
        error instanceof BlockedConversion
          ? error.issue
          : { code: 'unrepresentable-content', path: '$' },
    };
  }
}
