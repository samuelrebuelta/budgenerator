import { utf8ByteLength } from '../construction-document/storage.js';

/** Read-only projection of a pre-BC3 budget. Not an editable budget or a public snapshot. */
export type LegacyBudgetView = Readonly<{
  id: string;
  info: Readonly<{ clientName: string; address: string; date: string; budgetNumber: string }>;
  createdAt: string;
  acceptedAt?: string;
  projectId?: string;
  sourceLeadId?: string;
  catalogId?: string;
  adjustment?: Readonly<{ multiplier: number; reason: string }>;
  /** Absent in the payload is distinct from an explicitly stored zero. */
  ivaRate?: number;
  effectiveIvaRate: number;
  chapters: readonly LegacyBudgetChapter[];
  totals: Readonly<{ raw: number; subtotal: number; iva: number; total: number; discount: number }>;
}>;

type LegacyBudgetChapter = Readonly<{
  id: string;
  name: string;
  catalogPartId?: string;
  amount: number;
  lines: readonly LegacyBudgetLine[];
}>;

type LegacyBudgetLine = Readonly<{
  id: string;
  catalogConceptId?: string;
  description: string;
  quantity: number;
  unit: string;
  price: number;
  cost?: number;
  unitPrice: number;
  amount: number;
}>;

type LegacyBudgetIssue = Readonly<
  | {
      code:
        'invalid-json' | 'unsupported-format' | 'invalid-field' | 'invalid-amount' | 'input-limit';
      path: string;
    }
  | { code: 'conflicting-aliases'; path: string; otherPath: string }
>;

export type LegacyBudgetReadResult =
  | { status: 'readable'; budget: LegacyBudgetView }
  | { status: 'unreadable'; issue: LegacyBudgetIssue };

type JsonObject = Record<string, unknown>;
type InspectFields = (source: JsonObject, path: string, known: readonly string[]) => void;

// Exclusive root fields of StoredRoot, BudgetRecord, ConstructionContent or their envelopes.
const canonicalMarkers = [
  'schemaVersion',
  'revision',
  'kind',
  'document',
  'chunkCount',
  'contentRevision',
  'updatedAt',
  'number',
  'legacyConversion',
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
] as const;
const chapterAliases = ['workItems', 'sections'] as const;
const MAX_INPUT_BYTES = 2_000_000;
const MAX_FIELD_BYTES = 65_536;
const MAX_OBJECT_FIELDS = 256;
const MAX_INPUT_NODES = 100_000;
const MAX_INPUT_DEPTH = 32;

/** A canonical field wins over embedded historical aliases, even with a null value. */
export function findCanonicalBudgetMarker(input: unknown) {
  return isObject(input) ? canonicalMarkers.find((key) => Object.hasOwn(input, key)) : undefined;
}

/** Cheap routing guard for a decoded root; never grants access or establishes that it is readable. */
export function canAttemptLegacyBudgetRead(input: unknown): boolean {
  try {
    return (
      isObject(input) &&
      !findCanonicalBudgetMarker(input) &&
      chapterAliases.some((key) => Object.hasOwn(input, key))
    );
  } catch {
    return false;
  }
}

class LegacyReadError extends Error {
  readonly issue: LegacyBudgetIssue;

  constructor(issue: LegacyBudgetIssue) {
    super(issue.code);
    this.issue = issue;
  }
}

function invalidField(path: string): never {
  throw new LegacyReadError({ code: 'invalid-field', path });
}

function inputLimit(): never {
  throw new LegacyReadError({ code: 'input-limit', path: '$' });
}

function isObject(value: unknown): value is JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Copy only bounded JSON data before comparing aliases, including ignored fields and repeated references. */
function boundedInput(root: JsonObject): JsonObject {
  let bytesLeft = MAX_INPUT_BYTES;
  let nodesLeft = MAX_INPUT_NODES;
  function countText(value: string) {
    const limit = Math.min(MAX_FIELD_BYTES, bytesLeft);
    if (value.length > limit) inputLimit();
    const bytes = utf8ByteLength(value);
    if (bytes > limit) inputLimit();
    bytesLeft -= bytes;
  }
  function readOwnValue(value: object, key: string | number): unknown {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field || !Object.hasOwn(field, 'value')) return invalidField('$');
    return field.value as unknown;
  }
  function visit(value: unknown, depth: number): unknown {
    if (--nodesLeft < 0 || depth > MAX_INPUT_DEPTH) inputLimit();
    if (typeof value === 'string') {
      countText(value);
    } else if (Array.isArray(value)) {
      const length = readOwnValue(value, 'length');
      if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0)
        return invalidField('$');
      if (length > nodesLeft) inputLimit();
      const entries: unknown[] = [];
      for (let i = 0; i < length; i++) entries.push(visit(readOwnValue(value, i), depth + 1));
      return entries;
    } else if (isObject(value)) {
      const fields = Object.create(null) as JsonObject;
      let count = 0;
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        if (++count > MAX_OBJECT_FIELDS) inputLimit();
        countText(key);
        fields[key] = visit(readOwnValue(value, key), depth + 1);
      }
      return fields;
    } else if (value !== null && typeof value !== 'boolean' && typeof value !== 'number') {
      invalidField('$');
    }
    return value;
  }
  return object(visit(root, 0), '$');
}

function object(value: unknown, path: string): JsonObject {
  return isObject(value) ? value : invalidField(path);
}

function text(value: unknown, path: string): string {
  return typeof value === 'string' ? value : invalidField(path);
}

function identifier(value: unknown, path: string): string {
  const id = text(value, path);
  return id.trim() ? id : invalidField(path);
}

function optionalText<K extends string>(
  source: JsonObject,
  path: string,
  keys: readonly K[],
  omitNull = false,
) {
  const fields: Partial<Record<K, string>> = {};
  for (const key of keys) {
    if (!Object.hasOwn(source, key) || (omitNull && source[key] === null)) continue;
    fields[key] = text(source[key], `${path}.${key}`);
  }
  return fields;
}

function numeric(value: unknown, path: string, max = Infinity): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max
    ? value
    : invalidField(path);
}

function sameJson(left: unknown, right: unknown): boolean {
  const pending: [unknown, unknown][] = [[left, right]];
  for (const [a, b] of pending) {
    if (a === b) continue;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) pending.push([a[i], b[i]]);
    } else if (isObject(a) && isObject(b)) {
      const keys = Object.keys(a);
      if (keys.length !== Object.keys(b).length) return false;
      for (const key of keys) {
        if (!Object.hasOwn(b, key)) return false;
        pending.push([a[key], b[key]]);
      }
    } else {
      return false;
    }
  }
  return true;
}

function readArray(source: JsonObject, parent: string, aliases: readonly [string, ...string[]]) {
  // The old serializer takes the first non-nullish value, including an explicit empty array.
  const present = aliases.filter((key) => Object.hasOwn(source, key) && source[key] != null);
  const [selected, ...others] = present;
  const path = `${parent}.${selected ?? aliases[0]}`;
  const entries = selected === undefined ? undefined : source[selected];
  if (!Array.isArray(entries)) return invalidField(path);
  for (const key of others) {
    if (!sameJson(entries, source[key])) {
      throw new LegacyReadError({
        code: 'conflicting-aliases',
        path,
        otherPath: `${parent}.${key}`,
      });
    }
  }
  return { path, entries: entries as unknown[] };
}

// Freeze the rounding at 3ce0260, not the current BC3 rounding (8.5 × 9.79 was 83.21).
export const legacyMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

function checkAmounts(path: string, values: readonly number[]) {
  if (!values.every(Number.isFinite)) throw new LegacyReadError({ code: 'invalid-amount', path });
}

function readChapter(input: unknown, path: string, multiplier: number, inspect?: InspectFields) {
  const chapter = object(input, path);
  inspect?.(chapter, path, ['id', 'name', 'catalogPartId', 'tasks', 'concepts', 'rows']);
  const id = identifier(chapter.id, `${path}.id`);
  const name = text(chapter.name, `${path}.name`);
  const aliases = readArray(chapter, path, ['tasks', 'concepts', 'rows']);
  let base = 0;
  let adjusted = 0;
  const lines = Array.from(aliases.entries, (entry, index): LegacyBudgetLine => {
    const linePath = `${aliases.path}[${index}]`;
    const line = object(entry, linePath);
    inspect?.(line, linePath, [
      'id',
      'description',
      'quantity',
      'unit',
      'price',
      'cost',
      'catalogConceptId',
    ]);
    const quantity = numeric(line.quantity, `${linePath}.quantity`);
    const price = numeric(line.price, `${linePath}.price`);
    const baseAmount = legacyMoney(quantity * legacyMoney(price));
    const unitPrice = legacyMoney(price * Math.max(1, multiplier));
    const amount = legacyMoney(quantity * unitPrice);
    checkAmounts(linePath, [baseAmount, unitPrice, amount]);
    base += baseAmount;
    adjusted += amount;
    return {
      id: identifier(line.id, `${linePath}.id`),
      description: text(line.description, `${linePath}.description`),
      unit: text(line.unit, `${linePath}.unit`),
      quantity,
      price,
      unitPrice,
      amount,
      ...(Object.hasOwn(line, 'cost') ? { cost: numeric(line.cost, `${linePath}.cost`) } : {}),
      ...optionalText(line, linePath, ['catalogConceptId']),
    };
  });
  const raw = legacyMoney(base);
  const amount = legacyMoney(adjusted);
  checkAmounts(path, [raw, amount]);
  return {
    raw,
    chapter: { id, name, amount, lines, ...optionalText(chapter, path, ['catalogPartId']) },
  };
}

function readBudget(input: unknown, inspect?: InspectFields): LegacyBudgetView {
  const source = object(input, '$');
  const marker = findCanonicalBudgetMarker(source);
  if (marker) throw new LegacyReadError({ code: 'unsupported-format', path: `$.${marker}` });
  const root = boundedInput(source);
  const info = object(root.info, '$.info');
  inspect?.(root, '$', [
    'id',
    'info',
    'createdAt',
    'acceptedAt',
    'projectId',
    'sourceLeadId',
    'catalogId',
    'adjustment',
    'ivaRate',
    ...chapterAliases,
  ]);
  inspect?.(info, '$.info', ['clientName', 'address', 'date', 'budgetNumber']);
  const adjustmentSource = Object.hasOwn(root, 'adjustment')
    ? object(root.adjustment, '$.adjustment')
    : undefined;
  const adjustment = adjustmentSource && {
    multiplier: numeric(adjustmentSource.multiplier, '$.adjustment.multiplier', 11),
    reason: text(adjustmentSource.reason, '$.adjustment.reason'),
  };
  if (adjustmentSource) inspect?.(adjustmentSource, '$.adjustment', ['multiplier', 'reason']);
  const ivaRate = Object.hasOwn(root, 'ivaRate')
    ? numeric(root.ivaRate, '$.ivaRate', 1)
    : undefined;
  const effectiveIvaRate = ivaRate ?? 0.1;
  const multiplier = adjustment?.multiplier ?? 1;
  const aliases = readArray(root, '$', chapterAliases);
  let base = 0;
  let adjusted = 0;
  const chapters = Array.from(aliases.entries, (entry, index) => {
    const { chapter, raw } = readChapter(entry, `${aliases.path}[${index}]`, multiplier, inspect);
    base += raw;
    adjusted += chapter.amount;
    return chapter;
  });
  const raw = legacyMoney(base);
  const subtotal = multiplier < 1 ? legacyMoney(raw * multiplier) : legacyMoney(adjusted);
  const iva = legacyMoney(subtotal * effectiveIvaRate);
  const total = legacyMoney(subtotal + iva);
  const discount = legacyMoney(subtotal - raw);
  checkAmounts('$', [raw, subtotal, iva, total, discount]);
  return {
    id: identifier(root.id, '$.id'),
    info: {
      clientName: text(info.clientName, '$.info.clientName'),
      address: text(info.address, '$.info.address'),
      date: text(info.date, '$.info.date'),
      budgetNumber: text(info.budgetNumber, '$.info.budgetNumber'),
    },
    createdAt: text(root.createdAt, '$.createdAt'),
    // Missing historical metadata does not establish that the budget has no links.
    ...optionalText(root, '$', ['acceptedAt', 'projectId'], true),
    ...optionalText(root, '$', ['sourceLeadId', 'catalogId']),
    ...(adjustment ? { adjustment } : {}),
    ...(ivaRate !== undefined ? { ivaRate } : {}),
    effectiveIvaRate,
    chapters,
    totals: { raw, subtotal, iva, total, discount },
  };
}

function readDecodedBudget(value: unknown, inspect?: InspectFields): LegacyBudgetReadResult {
  try {
    return { status: 'readable', budget: readBudget(value, inspect) };
  } catch (error) {
    if (error instanceof LegacyReadError) return { status: 'unreadable', issue: error.issue };
    return { status: 'unreadable', issue: { code: 'invalid-field', path: '$' } };
  }
}

/** Internal conversion reader: tag ignored data, using the same bounded decode and historical math. */
export function inspectLegacyBudgetSource(input: unknown) {
  let unsupportedPath: string | undefined;
  const result = readDecodedBudget(input, (source, path, known) => {
    // The path names the enclosing object, never an unknown key supplied by the source.
    if (unsupportedPath === undefined && Object.keys(source).some((key) => !known.includes(key)))
      unsupportedPath = path;
  });
  return { result, unsupportedPath };
}

/** Accepts JSON text or a plain JSON value; never guesses totals for an incompatible payload. */
export function readLegacyBudget(input: unknown): LegacyBudgetReadResult {
  let value = input;
  if (typeof input === 'string') {
    if (input.length > MAX_INPUT_BYTES || utf8ByteLength(input) > MAX_INPUT_BYTES) {
      return { status: 'unreadable', issue: { code: 'input-limit', path: '$' } };
    }
    try {
      value = JSON.parse(input) as unknown;
    } catch {
      return { status: 'unreadable', issue: { code: 'invalid-json', path: '$' } };
    }
  }
  return readDecodedBudget(value);
}
