import { formatFixed, parseDecimal } from '../construction-document/decimal.js';
import { APP_FIEBDC_VERSION, APP_PROGRAM } from '../construction-document/factory.js';
import { isChapterNode, isRootCode, walkNodes } from '../construction-document/invariants.js';
import {
  calculateConstructionTotals,
  createRateResolver,
  DEFAULT_IVA_RATE,
} from '../construction-document/math.js';
import { measurementLinesTotal } from '../construction-document/measurement.js';
import {
  preparePublicPrices,
  PRICE_PROVENANCE_MESSAGE,
  sameMoneySettings,
  type PriceReviewReceipt,
  type PriceReviewScope,
} from '../construction-document/priceColumns.js';
import {
  hasSupportedSettingsColumns,
  readSettingsColumnMetadata,
  selectSettingsColumns,
} from '../construction-document/settingsColumns.js';
import type {
  ConstructionDocument,
  FiebdcConcept,
  FiebdcNode,
} from '../construction-document/types.js';
import { encodeWindows1252, inspectWindows1252 } from '../lib/charset.js';

export interface Bc3ExportResult {
  bytes: Uint8Array;
  /** Information that could not be written as-is; shown to the user before downloading. */
  warnings: string[];
}

export interface Bc3ExportOptions {
  now?: Date;
  /** Required when using a receipt; identifies the local account/document/revision. */
  scope?: PriceReviewScope;
  review?: PriceReviewReceipt;
}

/**
 * FIEBDC has no escape sequences: `~`, `|` and `\` are reserved. Text fields replace them
 * with visually similar characters and the export reports it.
 */
function cleanField(value: string, replaced: Set<string>, allowNewlines = false): string {
  let text = value.replace(/[~|\\]/g, (character) => {
    replaced.add(character);
    return character === '~' ? '-' : '/';
  });
  text = allowNewlines ? text.replace(/\r?\n/g, '\r\n') : text.replace(/[\r\n]+/g, ' ');
  return text;
}

function ddmmyyyy(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}${pad(date.getMonth() + 1)}${date.getFullYear()}`;
}

function formatBc3(original: ConstructionDocument, options: Bc3ExportOptions) {
  if (original.extensions.some(({ raw }) => /~[VCK]\|/i.test(raw)))
    throw new Error(PRICE_PROVENANCE_MESSAGE);
  const document = preparePublicPrices(
    original,
    { channel: 'bc3', scope: options.scope },
    options.review,
  );
  const warnings: string[] = [];
  const replaced = new Set<string>();
  const f = (value: string | undefined) => cleanField(value ?? '', replaced);
  const totals = calculateConstructionTotals(document);
  if (!totals.valid) throw new Error(totals.issues[0]?.message ?? 'El documento no es válido.');
  const { rate } = createRateResolver(document);
  const work = document.kind !== 'catalog';
  const header = document.header;
  const publicLabels = header.priceLabels;
  // A copied or sparse concept may use a different local layout. BC3 only has one ~V
  // layout for the whole file, so keep the verified PVP without relabelling alternatives.
  const mixedLayouts = Object.values(document.concepts).some((concept) =>
    concept.prices.some(
      (_price, index) => (concept.priceLabels?.[index] ?? '') !== (publicLabels[index] ?? ''),
    ),
  );
  if (mixedLayouts)
    warnings.push(
      'Los rótulos de precios no son comunes a todo el documento. Solo se exporta el precio de venta de cada concepto.',
    );
  const root = document.concepts[document.rootConceptId]!;
  const rootCode = isRootCode(root.code) ? root.code : `${root.code}##`;
  const codeOf = (concept: FiebdcConcept) => (concept.id === root.id ? rootCode : concept.code);
  const lines: string[] = [];

  const version = /^FIEBDC-3\/\d{2,4}$/i.test(header.version) ? header.version : APP_FIEBDC_VERSION;
  const title = work
    ? document.business.address || header.title
    : document.business.name || header.title;
  lines.push(
    `~V|${f(header.owner)}|${version}\\${ddmmyyyy(options.now ?? new Date())}|${APP_PROGRAM}|${[
      title,
      ...(mixedLayouts ? [] : publicLabels),
    ]
      .map(f)
      .join('\\')}|ANSI|${f(header.comment)}|${work ? 2 : 1}|||${f(header.baseUrl)}|`,
  );

  const { decimals, percentages, currency } = document.settings;
  const percentage = (value: string | null | undefined) =>
    typeof value === 'string' && parseDecimal(value) !== null ? value.trim() : '';
  const coefficients = [
    percentages?.indirect,
    percentages?.general,
    percentages?.profit,
    percentages?.discount,
  ].map((value) => percentage(value) || '0');
  if (coefficients.some((value) => Number(value) !== 0))
    warnings.push(
      'El programa receptor puede aplicar los porcentajes de ~K (CI, GG, BI o baja). BudGenerator los conserva como metadatos y no los incluye en sus cálculos.',
    );

  let vat = percentage(percentages?.vat);
  const declaredVat = parseDecimal(vat);
  if (declaredVat !== null && (declaredVat < 0 || declaredVat > 100)) vat = '';
  if (work) {
    const storedRate = document.business.ivaRate;
    const rate = storedRate ?? DEFAULT_IVA_RATE;
    if (!Number.isFinite(rate) || rate < 0 || rate > 1)
      throw new Error('El IVA del documento no es un porcentaje válido entre 0 y 100.');
    if (storedRate == null) warnings.push('El documento no indica IVA; se exporta el 10 %.');
    if (!vat || declaredVat === null || declaredVat / 100 !== rate)
      vat = String(Number((rate * 100).toPrecision(15)));
  }
  const percentageField = [...coefficients, vat, ''].join('\\');
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/i.test(currency))
    throw new Error('No se puede identificar de forma fiable la divisa del documento.');
  if (Object.values(decimals).some((value) => !Number.isInteger(value) || value < 0 || value > 8))
    throw new Error('El documento contiene una precisión de ~K no compatible.');
  const rawSettings = document.settings.sourceRecord;
  // If prices collapse to one generic column, retain the corresponding public
  // coefficient group and other supported fields, never an unrelated column.
  const validSource =
    typeof rawSettings === 'string' &&
    /^~K\|[^~]*\|$/.test(rawSettings) &&
    hasSupportedSettingsColumns(rawSettings) &&
    sameMoneySettings(document.settings, readSettingsColumnMetadata(rawSettings));
  const source = validSource
    ? (mixedLayouts ? selectSettingsColumns(rawSettings, [0]) : rawSettings).split('|')
    : undefined;
  if (source && source.length >= 3) {
    source[2] = percentageField;
    lines.push(source.join('|').replace(/\|?$/, '|'));
  } else {
    if (rawSettings)
      warnings.push(
        'No se pudo conservar el formato original de ~K; se exportan los decimales y la divisa efectivos del documento.',
      );
    const modern = [
      decimals.yield,
      decimals.amount,
      '',
      decimals.yield,
      decimals.yield,
      '',
      decimals.price,
      decimals.amount,
      decimals.price,
      2,
      2,
      decimals.quantity,
      decimals.quantity,
      decimals.price,
      currency,
      '',
    ].join('\\');
    lines.push(
      `~K|2\\2\\${decimals.quantity}\\${decimals.yield}\\${decimals.amount}\\2\\${decimals.price}\\2\\${currency}\\|${percentageField}|${modern}|`,
    );
  }

  // Root and chapters carry computed amounts; composed concepts keep their declared price.
  const structuralPrice = new Map<string, number>();
  structuralPrice.set(root.id, totals.raw);
  walkNodes(document.tree, (node) => {
    const concept = document.concepts[node.conceptId];
    if (isChapterNode(node, concept))
      structuralPrice.set(node.conceptId, totals.nodes.get(node.id)?.rawAmount ?? 0);
  });
  for (const concept of Object.values(document.concepts)) {
    const prices = concept.prices.slice(0, mixedLayouts ? 1 : undefined);
    const dates = concept.dates.slice(0, mixedLayouts ? 1 : undefined);
    if (structuralPrice.has(concept.id))
      prices[0] = formatFixed(structuralPrice.get(concept.id)!, decimals.amount);
    else if (concept.decomposition.length && (parseDecimal(prices[0], 0) ?? 0) <= 0)
      prices[0] = formatFixed(rate(concept.id), decimals.price);
    const codes = [codeOf(concept), ...(concept.synonyms ?? [])].map(f).join('\\');
    lines.push(
      `~C|${codes}|${f(concept.unit)}|${f(concept.id === root.id ? title || concept.summary : concept.summary)}|${prices.map(f).join('\\')}${prices.length ? '\\' : ''}|${dates.map(f).join('\\')}${dates.length ? '\\' : ''}|${f(concept.type)}|`,
    );
  }

  const decompositionRecord = (
    parent: FiebdcConcept,
    entries: { code: string; factor: string; yield: string; masks?: string[] }[],
  ) => {
    if (!entries.length) return;
    const quadruple = entries.some((entry) => entry.masks?.length);
    const body = entries
      .map((entry) =>
        [
          f(entry.code),
          entry.factor,
          entry.yield,
          ...(quadruple ? [(entry.masks ?? []).map(f).join(';')] : []),
        ].join('\\'),
      )
      .join('\\');
    lines.push(
      quadruple ? `~D|${f(codeOf(parent))}||${body}\\|` : `~D|${f(codeOf(parent))}|${body}\\|`,
    );
  };
  const measurementTotal = (node: FiebdcNode) => {
    const measurement = node.measurement;
    if (!measurement) return null;
    return (
      parseDecimal(measurement.total) ??
      (measurement.lines.length ? measurementLinesTotal(measurement) : null)
    );
  };
  const structureLines = (nodes: FiebdcNode[]) =>
    nodes.map((node) => {
      const concept = document.concepts[node.conceptId]!;
      const chapter = isChapterNode(node, concept);
      if (chapter) return { code: codeOf(concept), factor: '1', yield: '1', hasMeasurement: false };
      // También las partidas medidas: su rendimiento es la medición y el factor la
      // multiplica. Aplanarlo aquí dejaba el ~D y el ~M contradiciéndose y perdía el
      // factor al volver a importar.
      return {
        code: codeOf(concept),
        factor: node.factor || '1',
        yield: node.quantity || '0',
        hasMeasurement: measurementTotal(node) !== null,
      };
    });
  decompositionRecord(root, structureLines(document.tree));
  const chapters = new Map<
    string,
    { concept: FiebdcConcept; entries: ReturnType<typeof structureLines> }
  >();
  walkNodes(document.tree, (node) => {
    const concept = document.concepts[node.conceptId]!;
    if (!isChapterNode(node, concept)) return;
    const entries = structureLines(node.children);
    const previous = chapters.get(concept.id);
    if (!previous) {
      chapters.set(concept.id, { concept, entries });
      return;
    }
    const incompatible = () =>
      new Error(`El capítulo ${concept.code} aparece dos veces con contenido distinto.`);
    if (entries.length !== previous.entries.length) throw incompatible();
    entries.forEach((entry, i) => {
      const base = previous.entries[i]!;
      if (
        base.code !== entry.code ||
        base.factor !== entry.factor ||
        (!base.hasMeasurement && !entry.hasMeasurement && base.yield !== entry.yield)
      )
        throw incompatible();
      // FIEBDC has one ~D per chapter code. A ~M can replace its yield for an
      // occurrence, but the common yield must agree for all unmeasured occurrences.
      if (!entry.hasMeasurement) previous.entries[i] = entry;
    });
  });
  for (const { concept, entries } of chapters.values()) decompositionRecord(concept, entries);
  for (const concept of Object.values(document.concepts))
    if (concept.decomposition.length && !structuralPrice.has(concept.id))
      decompositionRecord(
        concept,
        concept.decomposition.map((line) => ({
          code: codeOf(document.concepts[line.conceptId]!),
          factor: line.factor,
          yield: line.yield,
          ...(line.percentageCodes ? { masks: line.percentageCodes } : {}),
        })),
      );

  for (const concept of Object.values(document.concepts))
    if (concept.text)
      lines.push(`~T|${f(codeOf(concept))}|${cleanField(concept.text, replaced, true)}|`);

  const measurementRecords = (nodes: FiebdcNode[], parent: FiebdcConcept, path: number[]) =>
    nodes.forEach((node, index) => {
      const concept = document.concepts[node.conceptId]!;
      const position = [...path, index + 1];
      if (isChapterNode(node, concept)) {
        measurementRecords(node.children, concept, position);
        return;
      }
      const measurement = node.measurement;
      if (!measurement || (!measurement.lines.length && parseDecimal(measurement.total) === null))
        return;
      const values = measurement.lines
        .map((line) =>
          [
            line.type,
            f(
              [line.comment, ...(line.bimIds ?? []).map((id) => `#${id}`)]
                .filter(Boolean)
                .join(' '),
            ),
            line.units ?? '',
            line.length ?? '',
            line.width ?? '',
            line.height ?? '',
          ].join('\\'),
        )
        .join('\\');
      // Only a declared total goes in this field. Otherwise the reader must apply
      // the ~D factor to the exact sum of the lines before rounding (BG-016).
      const total = parseDecimal(measurement.total) !== null ? f(measurement.total) : '';
      lines.push(
        `~M|${f(codeOf(parent))}\\${f(codeOf(concept))}|${position.join('\\')}\\|${total}|${values}${measurement.lines.length ? '\\' : ''}|${f(measurement.label)}|`,
      );
    });
  measurementRecords(document.tree, root, []);

  for (const record of document.extensions)
    lines.push(record.raw.replace(/\r?\n/g, '\r\n').replace(/\|?$/, '|'));

  if (replaced.size)
    warnings.push(
      `Los caracteres reservados de FIEBDC (${[...replaced].join(' ')}) se han sustituido por «/» o «-».`,
    );
  if (work) {
    const excluded = [
      document.business.clientName && 'cliente',
      document.business.budgetNumber && 'número de presupuesto',
      document.business.adjustment &&
        document.business.adjustment.multiplier !== 1 &&
        'ajuste de precios',
    ].filter(Boolean);
    if (excluded.length)
      warnings.push(
        `FIEBDC no tiene campos equivalentes para: ${excluded.join(', ')}. No se incluyen en el archivo; los importes se exportan sin ajuste.`,
      );
  }
  if (
    Object.values(document.concepts).some(
      (concept) => concept.cost !== undefined || concept.privatePrices?.length,
    )
  )
    warnings.push('Los costes internos son privados y no se exportan.');

  return { text: `${lines.join('\r\n')}\r\n\u001a`, warnings };
}

function appendAnsiWarning(warnings: string[], replaced: string[]) {
  if (replaced.length)
    warnings.push(
      `Algunos caracteres no existen en ANSI y se han sustituido por «?»: ${replaced.slice(0, 10).join(' ')}`,
    );
}

/** Computes the exact export warnings without materializing file bytes. */
export function inspectBc3Export(document: ConstructionDocument, options: Bc3ExportOptions = {}) {
  const { text, warnings } = formatBc3(document, options);
  appendAnsiWarning(warnings, inspectWindows1252(text));
  return warnings;
}

/** Writes the canonical document as FIEBDC-3 (ANSI, CRLF, EOF 0x1A). */
export function serializeBc3(
  document: ConstructionDocument,
  options: Bc3ExportOptions = {},
): Bc3ExportResult {
  const { text, warnings } = formatBc3(document, options);
  const { bytes, replaced } = encodeWindows1252(text);
  appendAnsiWarning(warnings, replaced);
  return { bytes, warnings };
}

/** File name safe for every platform. */
export function bc3FileName(name: string) {
  const base =
    name
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .replace(/[^A-Za-z0-9 _.-]+/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 80) || 'documento';
  return `${base}.bc3`;
}
