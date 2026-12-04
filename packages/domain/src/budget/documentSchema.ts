import { parseDecimal } from '../construction-document/decimal.js';
import {
  CONSTRUCTION_SCHEMA_VERSION,
  type ConstructionDocument,
} from '../construction-document/types.js';

function isObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

type Check = (value: unknown) => boolean;
type Fields = Record<string, Check>;

function shape(
  value: unknown,
  required: Fields,
  optional?: Fields,
): value is Record<string, unknown> {
  return (
    isObject(value) &&
    Object.entries(required).every(
      ([key, check]) => Object.hasOwn(value, key) && check(value[key]),
    ) &&
    Object.keys(value).every(
      (key) =>
        Object.hasOwn(required, key) ||
        (!!optional && Object.hasOwn(optional, key) && optional[key]!(value[key])),
    )
  );
}

const text = (value: unknown): value is string => typeof value === 'string';
const shortText =
  (max: number): Check =>
  (value) =>
    text(value) && value.length <= max;
const nonemptyText: Check = (value) => text(value) && value.length > 0;
const list =
  (item: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(item);
const stringList = list(text);
const decimal: Check = (value) => text(value) && (!value.trim() || parseDecimal(value) !== null);
const decimalList = list(decimal);
const bounded =
  (min: number, max: number): Check =>
  (value) =>
    typeof value === 'number' && value >= min && value <= max;
const precision: Check = (value) => Number.isSafeInteger(value) && bounded(0, 8)(value);
const decimals: Check = (value) =>
  shape(value, { quantity: precision, yield: precision, price: precision, amount: precision });
const cost: Check = (value) => text(value) && (parseDecimal(value) ?? -1) >= 0;

const measurementLine: Check = (value) =>
  shape(
    value,
    { type: (type) => type === '' || type === '1' || type === '2' || type === '3', comment: text },
    { bimIds: stringList, units: decimal, length: decimal, width: decimal, height: decimal },
  );
const measurement: Check = (value) =>
  shape(value, { lines: list(measurementLine) }, { position: text, total: decimal, label: text });

const decompositionLine: Check = (value) =>
  shape(
    value,
    { conceptId: nonemptyText, factor: decimal, yield: decimal },
    { percentageCodes: stringList },
  );
const privatePrice: Check = (value) =>
  shape(value, { label: text, price: decimal }, { date: text });
const priceEvidence: Check = (value) =>
  shape(
    value,
    {
      origin: (origin) => origin === 'bc3' || origin === 'manual',
      prices: decimalList,
      labels: stringList,
      monetary: (money) => shape(money, { currency: text, decimals }),
    },
    {
      column: (column) => typeof column === 'number' && Number.isSafeInteger(column) && column >= 0,
    },
  );
const concept: Check = (value) =>
  shape(
    value,
    {
      id: nonemptyText,
      code: text,
      unit: text,
      summary: text,
      type: text,
      prices: decimalList,
      dates: stringList,
      decomposition: list(decompositionLine),
    },
    {
      synonyms: stringList,
      priceLabels: stringList,
      priceEvidence,
      text,
      cost,
      privatePrices: list(privatePrice),
      source: (source) => shape(source, {}, { catalogConceptId: text, catalogChapterId: text }),
    },
  );

function isDraftNode(value: unknown): boolean {
  return shape(
    value,
    {
      id: nonemptyText,
      conceptId: nonemptyText,
      factor: decimal,
      quantity: decimal,
      children: list(isDraftNode),
    },
    { measurement },
  );
}

const header: Check = (value) =>
  shape(
    value,
    {
      owner: text,
      version: text,
      program: text,
      title: text,
      charset: text,
      comment: text,
      priceLabels: stringList,
      informationType: (type) => type === 1 || type === 2,
    },
    { versionDate: text, baseUrl: text },
  );
const settings: Check = (value) =>
  shape(
    value,
    {
      currency: text,
      decimals,
      percentages: (percentages) =>
        shape(percentages, {
          indirect: decimal,
          general: decimal,
          profit: decimal,
          discount: decimal,
          vat: decimal,
        }),
    },
    { sourceRecord: text },
  );
const business: Check = (value) =>
  shape(
    value,
    {
      // The writer truncates name and trims budgetNumber before building the root.
      name: text,
      clientName: shortText(200),
      address: shortText(300),
      date: shortText(40),
      budgetNumber: (number) => text(number) && number.trim().length <= 40,
      ivaRate: bounded(0, 1),
    },
    { adjustment: (value) => shape(value, { multiplier: bounded(0, 11), reason: shortText(300) }) },
  );

export function isBudgetDocument(value: unknown): value is ConstructionDocument {
  return (
    shape(value, {
      schemaVersion: (version) => version === CONSTRUCTION_SCHEMA_VERSION,
      kind: (kind) => kind === 'budget',
      rootConceptId: nonemptyText,
      concepts: (concepts) => isObject(concepts) && Object.values(concepts).every(concept),
      tree: list(isDraftNode),
      extensions: list((entry) => shape(entry, { type: text, raw: text })),
      header,
      settings,
      business,
    }) &&
    typeof value.rootConceptId === 'string' &&
    isObject(value.concepts) &&
    Object.hasOwn(value.concepts, value.rootConceptId)
  );
}

/** Strict owner-only wire document, detached from the transport object. */
export function decodeBudgetDocument(value: unknown): ConstructionDocument | null {
  try {
    if (!isBudgetDocument(value)) return null;
    const detached: unknown = JSON.parse(JSON.stringify(value));
    return isBudgetDocument(detached) ? detached : null;
  } catch {
    return null;
  }
}
