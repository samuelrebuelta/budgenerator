import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { buildSharedBudget, sharedBudgetView } from '@bg/domain/budget/publicBudget';
import { inspectBc3Export } from '@bg/domain/bc3/inspectExport';
import { assembleDocument, newRootFields, type StoredRoot } from '@bg/firebase-api/storedDocument';
import * as sharing from '@bg/domain/budget/publicBudget';
import * as priceReview from '@/entities/construction-document/model';
import { bc3FileName, parseBc3, serializeBc3 } from '@/entities/construction-document/bc3';
import {
  addItem,
  applyCatalogConcept,
  calculateConstructionTotals,
  copyConcept,
  createEmptyDocument,
  mergeIntoCatalog,
  projectCatalogParts,
  projectWorkItems,
  ROOT_CHAPTER_ID,
  updateCatalogConcept,
  updateItem,
  type ConstructionDocument,
} from '@/entities/construction-document/model';
import { decodeBytes, encodeWindows1252 } from '@/shared/lib/charset';
import { downloadPreparedBc3, prepareBc3Export } from '@/features/bc3-exchange/model/download';
import { sessionRevision, setSessionUid } from '@/shared/model/session';

const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/bc3/${name}`));
const ansi = (text: string) => encodeWindows1252(text).bytes;
const errors = (result: ReturnType<typeof parseBc3>) =>
  result.diagnostics.filter((item) => item.severity === 'error');
const codes = (result: ReturnType<typeof parseBc3>) => result.diagnostics.map((item) => item.code);
const legacyFixtures = JSON.parse(
  new TextDecoder().decode(fixture('legacy-price-provenance.json')),
) as Record<'singleCostCopy' | 'nestedCostCopy' | 'compactedDates', ConstructionDocument>;
const reviewFixtures = JSON.parse(
  new TextDecoder().decode(fixture('legacy-price-review.json')),
) as Record<'historicalMerge' | 'legacyGroupedSettings', ConstructionDocument>;

function minimalWork(body: string[], header = '~V|X|FIEBDC-3/2020|P|Obra|ANSI||2|') {
  return ansi([header, ...body].join('\r\n') + '\r\n\u001a');
}

function reimport(document: ConstructionDocument, target: 'catalog' | 'budget' | 'template') {
  const exported = serializeBc3(document, { now: new Date(2026, 1, 1) });
  const again = parseBc3(exported.bytes, { target, today: '2026-02-01' });
  return { exported, again };
}

describe('shared BC3 entry and pre-extraction parity', () => {
  const portableCodec = () => import('@bg/domain/bc3');
  const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
  // Recorded from the web codec before moving it. Each row hashes import, export
  // bytes, export warnings and reimport respectively, with both dates fixed.
  const baseline = JSON.parse(
    readFileSync('tests/fixtures/bc3/codec-pre-extraction.json', 'utf8'),
  ) as [string, 'catalog' | 'budget' | 'template', string, string, string, string][];

  it('exposes only the codec and keeps web functions as direct reexports', async () => {
    const domain = await portableCodec();
    expect(Object.keys(domain).sort()).toEqual(['bc3FileName', 'parseBc3', 'serializeBc3']);
    expect(domain.parseBc3).toBe(parseBc3);
    expect(domain.serializeBc3).toBe(serializeBc3);
    expect(domain.bc3FileName).toBe(bc3FileName);
    expect(domain.bc3FileName('  Constitución / № 2 🚧  ')).toBe('Constitucion-2.bc3');
    expect(domain.bc3FileName('🚧')).toBe('documento.bc3');
  });

  it.each(baseline)(
    'preserves the recorded bytes, warnings and reimport of %s',
    async (file, target, parsedHash, bytesHash, warningsHash, reimportedHash) => {
      const domain = await portableCodec();
      const options = { target, today: '2026-02-01' };
      const data = fixture(file);
      const parsed = domain.parseBc3(data, options);
      expect(parsed).toEqual(parseBc3(data, options));
      expect(hash(JSON.stringify(parsed))).toBe(parsedHash);
      const exportOptions = { now: new Date(2026, 1, 1) };
      const exported = domain.serializeBc3(parsed.document!, exportOptions);
      expect(hash(exported.bytes)).toBe(bytesHash);
      expect(hash(JSON.stringify(exported.warnings))).toBe(warningsHash);
      expect(hash(JSON.stringify(inspectBc3Export(parsed.document!, exportOptions)))).toBe(
        warningsHash,
      );
      expect([...exported.bytes.slice(-3)]).toEqual([0x0d, 0x0a, 0x1a]);
      expect(hash(JSON.stringify(domain.parseBc3(exported.bytes, options)))).toBe(reimportedHash);
    },
  );

  it('keeps diagnostics and the web size guard at exactly 40,000,000 bytes', async () => {
    const domain = await portableCodec();
    const data = new Uint8Array(40_000_001);
    data.set(ansi('~V|X|FIEBDC-3/2020|Prueba|Base|DESCONOCIDO||1|'));
    const options = { target: 'catalog' } as const;
    const tooLarge = domain.parseBc3(data, options);
    expect(tooLarge).toEqual(parseBc3(data, options));
    expect(errors(tooLarge)).toMatchObject([{ code: 'too-large' }]);
    expect(errors(domain.parseBc3(data.subarray(0, -1), options))).toMatchObject([
      { code: 'unsupported-character-set' },
    ]);
  });

  it('does not consume an ordinary EF-prefixed UTF-8 character as a BOM', () => {
    const body = ansi('~V|X|FIEBDC-3/2020|P|Base|UTF-8||1|\r\n~C|P|ud|Partida|1||0|');
    const input = Uint8Array.of(0xef, 0xa0, 0x80, ...body);
    const parsed = parseBc3(input, { target: 'catalog' });
    expect(errors(parsed)).toEqual([]);
    expect(parsed.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'invalid-record', severity: 'warning' }),
    );
  });

  it.each(
    [
      [0xef, 0xbb],
      [0xe0, 0x80, 0xaf],
      [0xed, 0xa0, 0x80],
      [0xf4, 0x90, 0x80, 0x80],
    ].map((prefix) => [prefix]),
  )('reports malformed UTF-8 before parsing records (%j)', async (prefix) => {
    const domain = await portableCodec();
    const body = ansi('~V|X|FIEBDC-3/2020|P|Base|UTF-8||1|\r\n~C|P|ud|Partida|1||0|');
    const input = Uint8Array.of(...prefix!, ...body);
    const options = { target: 'catalog' } as const;
    const parsed = domain.parseBc3(input, options);
    expect(parsed).toEqual(parseBc3(input, options));
    expect(parsed.document).toBeNull();
    expect(errors(parsed)).toMatchObject([{ code: 'unsupported-character-set' }]);
  });

  it('uses the same price review receipt on web and in the domain, bound to the exact export scope', async () => {
    const domain = await portableCodec();
    const document = addItem(createEmptyDocument('catalog'), ROOT_CHAPTER_ID, {
      description: 'Partida',
      price: 12.5,
      quantity: 1,
    }).document;
    const item = document.concepts[document.tree[0]!.conceptId]!;
    delete item.priceEvidence;
    const scope = {
      uid: 'synthetic',
      sessionRevision: 7,
      documentId: 'catalog',
      documentRevision: 3,
    };
    const plan = priceReview.inspectPriceReview(document, { channel: 'bc3', scope });
    expect(plan.required).toMatchObject([{ price: '12.5', currency: 'EUR' }]);
    expect(() => domain.serializeBc3(document)).toThrow(/revisa el precio/i);
    const review = priceReview.confirmPriceReview(plan, plan.required);
    const options = { scope, review, now: new Date(2026, 1, 1) };
    expect(domain.serializeBc3(document, options)).toEqual(serializeBc3(document, options));
    expect(() =>
      domain.serializeBc3(document, { ...options, scope: { ...scope, sessionRevision: 8 } }),
    ).toThrow(/revisa el precio/i);
  });

  it.each([[0xef, 0xbb, 0xbf], []].map((prefix) => [prefix]))(
    'reads declared UTF-8 or a complete BOM without web globals: %j',
    async (prefix) => {
      const domain = await portableCodec();
      const body = ansi(
        `~V|X|FIEBDC-3/2020|P|Base|${prefix!.length ? '' : 'UTF-8'}||1|\r\n~C|P|ud|`,
      );
      const suffix = ansi('|1||0|');
      vi.stubGlobal('TextDecoder', undefined);
      vi.stubGlobal('TextEncoder', undefined);
      vi.stubGlobal('File', undefined);
      vi.stubGlobal('Blob', undefined);
      vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(() => {
        throw new Error('No locale support');
      });
      try {
        const parsed = domain.parseBc3(Uint8Array.of(...prefix!, ...body, 0xc3, 0xb1, ...suffix), {
          target: 'catalog',
        });
        expect(errors(parsed)).toEqual([]);
        expect(parsed.document?.business.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const exported = domain.serializeBc3(parsed.document!);
        expect(decodeBytes(exported.bytes, 'ANSI')).toContain('~C|P|ud|ñ|1\\|');
      } finally {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
      }
    },
  );
});

describe('measurement occurrence paths (~M)', () => {
  const repeatedFile = fixture('mediciones-ocurrencias.bc3');
  const repeated = () => parseBc3(repeatedFile, { target: 'budget' });
  const measuredItems = (document: ConstructionDocument) =>
    document.tree.map((branch) => branch.children[0]!.children[0]!);

  it('associates totals 2 and 3 to the two branches of the same chapter (PEM 50)', () => {
    const result = repeated();
    expect(errors(result)).toEqual([]);
    expect(result.summary).toMatchObject({ declaredTotal: 50, computedTotal: 50 });
    expect(measuredItems(result.document!).map(({ quantity }) => quantity)).toEqual(['2', '3']);
    expect(measuredItems(result.document!).map(({ measurement }) => measurement?.total)).toEqual([
      '2',
      '3',
    ]);
    expect(codes(result)).toContain('measurement-mismatch'); // The 9 in the first measurement's lines does not win.
  });

  it.each(['', '1\\', '3\\1\\1\\', '1\\\\1\\', '0\\1\\1\\', '1\\1.0\\1\\'])(
    'rejects ambiguous, invalid or contradictory positions (%j)',
    (position) => {
      const source = decodeBytes(repeatedFile, 'ANSI').replace(
        '~M|CAP#\\P|1\\1\\1\\|',
        `~M|CAP#\\P|${position}|`,
      );
      const result = parseBc3(ansi(source), { target: 'budget' });
      expect(result.document).toBeNull();
      expect(errors(result).some(({ recordType }) => recordType === '~M')).toBe(true);
    },
  );

  it.each(['A#\\P', 'CAP#\\Q', 'INEXISTENTE\\P', 'R##\\CAP#\\P'])(
    'checks the complete relation, not just the occurrence indices (%s)',
    (relation) => {
      const source = decodeBytes(repeatedFile, 'ANSI').replace(
        '~M|CAP#\\P|1\\1\\1\\|',
        `~M|${relation}|1\\1\\1\\|`,
      );
      const result = parseBc3(ansi(source), { target: 'budget' });
      expect(result.document).toBeNull();
      expect(errors(result).some(({ recordType }) => recordType === '~M')).toBe(true);
    },
  );

  it('writes both current routes, including a declared total without breakdown, when branches move', () => {
    const document = repeated().document!;
    const moved = { ...document, tree: [...document.tree].reverse() };
    const { exported, again } = reimport(moved, 'budget');
    const text = decodeBytes(exported.bytes, 'ANSI');
    expect(text).toContain('~M|CAP#\\P|1\\1\\1\\|3||Medicion B|');
    expect(text).toContain('~M|CAP#\\P|2\\1\\1\\|2|\\Bruto\\9');
    expect(text.match(/~D\|CAP#\|/g)).toHaveLength(1);
    expect(errors(again)).toEqual([]);
    expect(again.summary.computedTotal).toBe(50);
    expect(measuredItems(again.document!)).toMatchObject([
      { measurement: { total: '3', lines: [] } },
      { measurement: { total: '2', lines: [{ units: '9' }] } },
    ]);
  });

  it('uses the unmeasured occurrence as the shared ~D yield when only one occurrence has ~M', () => {
    const source = decodeBytes(repeatedFile, 'ANSI').replace(/^~M\|CAP#\\P\|2.*\n/m, '');
    const document = parseBc3(ansi(source), { target: 'budget' }).document!;
    const { exported, again } = reimport(document, 'budget');
    expect(decodeBytes(exported.bytes, 'ANSI')).toContain('~D|CAP#|P\\1\\1\\|');
    expect(measuredItems(again.document!).map(({ quantity }) => quantity)).toEqual(['2', '1']);
    expect(again.summary.computedTotal).toBe(30);
  });

  it('does not merge incompatible factors into one shared ~D', () => {
    const document = repeated().document!;
    measuredItems(document)[0]!.factor = '1.3';
    expect(() => serializeBc3(document)).toThrow(/capítulo CAP# aparece dos veces/i);
  });

  const legacy = () => decodeBytes(fixture('mediciones-legacy-abreviada.bc3'), 'ANSI');

  it.each([
    ['CAP#\\P', '2\\'],
    ['CAP#\\P', ''],
    ['P', ''],
    ['P', '1\\2\\'],
  ])('accepts a legacy form with one compatible occurrence (%s / %j)', (relation, path) => {
    const source = legacy().replace('~M|CAP#\\P|2\\|', `~M|${relation}|${path}|`);
    const result = parseBc3(ansi(source), { target: 'budget' });
    expect(errors(result)).toEqual([]);
    expect(result.summary.computedTotal).toBe(40.6); // round(3.125 × 1.3, 2) × 10
    expect(result.document!.tree[0]!.children[1]).toMatchObject({
      factor: '1.3',
      measurement: { total: '3.125', lines: [] },
    });
    const { exported, again } = reimport(result.document!, 'budget');
    const text = decodeBytes(exported.bytes, 'ANSI');
    expect(text).toContain('P\\1.3\\3.125\\');
    expect(text).toContain('~M|CAP#\\P|1\\2\\|3.125||Medicion legacy|');
    expect(again.summary.computedTotal).toBe(40.6);
  });

  it('does not turn a contradictory full path into a legacy abbreviated one', () => {
    const result = parseBc3(ansi(legacy().replace('~M|CAP#\\P|2\\|', '~M|CAP#\\P|2\\2\\|')), {
      target: 'budget',
    });
    expect(result.document).toBeNull();
    expect(errors(result).some(({ recordType }) => recordType === '~M')).toBe(true);
  });

  it('does not reuse a suffix when the explicit path points to another item', () => {
    const source = legacy().replace('~D|R##|CAP#\\1\\1\\|', '~D|R##|CAP#\\1\\1\\Q\\1\\1\\|');
    const result = parseBc3(ansi(source), { target: 'budget' });
    expect(result.document).toBeNull();
    expect(errors(result).some(({ recordType }) => recordType === '~M')).toBe(true);
  });

  it('does not reapply a total-only measurement after explicitly editing its quantity', () => {
    const document = parseBc3(ansi(legacy()), { target: 'budget' }).document!;
    const item = document.tree[0]!.children[1]!;
    expect(item.measurement?.total).toBe('3.125');
    const edited = updateItem(document, item.id, { quantity: 5 });
    const { exported, again } = reimport(edited, 'budget');
    expect(decodeBytes(exported.bytes, 'ANSI')).not.toContain('~M|');
    expect(again.summary.computedTotal).toBe(65);
  });

  const catalogMeasurement = (structure: 'D' | 'Y', record: string) =>
    parseBc3(
      minimalWork(
        [
          '~C|R##||Base|||0|',
          '~C|P|ud|Partida de la estructura|10||0|',
          '~C|Q|ud|Partida suelta|20||0|',
          `~${structure}|R##|P\\1\\1\\|`,
          record,
        ],
        '~V|X|FIEBDC-3/2020|Prueba|Base con partidas sueltas|ANSI||1|',
      ),
      { target: 'catalog' },
    );

  it.each(['D', 'Y'] as const)(
    'keeps catalog measurements on the supplied ~%s tree and still attaches loose concepts',
    (structure) => {
      const result = catalogMeasurement(structure, '~M|R##\\P|1\\|2||Medicion|');
      expect(errors(result)).toEqual([]);
      expect(result.document!.tree).toMatchObject([
        { quantity: '2', measurement: { total: '2' } },
        { quantity: '1' },
      ]);
      expect(result.document!.tree[1]!.measurement).toBeUndefined();
    },
  );

  it.each(['~M|R##\\Q|2\\|3||Inexistente|', '~M|Q||3||Sin posicion|'])(
    'rejects a catalog measurement for an orphan even if the app later adds it: %s',
    (record) => {
      const result = catalogMeasurement('D', record);
      expect(result.document).toBeNull();
      expect(errors(result)).toContainEqual(
        expect.objectContaining({ code: 'invalid-structure', recordType: '~M' }),
      );
    },
  );

  it('does not manufacture a rounded declared total when the ~M contains only evaluable lines', () => {
    const result = parseBc3(fixture('medicion-sin-total-declarado.bc3'), { target: 'budget' });
    expect(errors(result)).toEqual([]);
    expect(result.summary.computedTotal).toBe(247);
    const { exported, again } = reimport(result.document!, 'budget');
    expect(again.summary.computedTotal).toBe(247); // round(1.234 × 2, 2) × 100
    expect(again.document!.tree[0]!.measurement?.total).toBeUndefined();
    const text = decodeBytes(exported.bytes, 'ANSI');
    expect(text).toContain('~M|R##\\P|1\\||\\Bruto\\1.234');
    expect(text).toContain('~D|R##|P\\2\\');
  });

  it.each(['0', ''])(
    'counts declared zero, not empty measurements, in the preview without changing editor flags (%j)',
    (total) => {
      const result = parseBc3(
        minimalWork([
          '~C|R##||Obra|||0|',
          '~C|P|ud|Partida|10||0|',
          '~D|R##|P\\1\\1\\|',
          `~M|R##\\P|1\\|${total}||Sin desglose|`,
        ]),
        { target: 'budget' },
      );
      expect(errors(result)).toEqual([]);
      expect(result.summary.measuredItems).toBe(total === '0' ? 1 : 0);
      expect(projectWorkItems(result.document!)[0]!.tasks[0]).toMatchObject({
        measured: false,
        quantity: total === '0' ? 0 : 1,
      });
      expect(result.document!.extensions).toEqual([]);
      const text = decodeBytes(serializeBc3(result.document!).bytes, 'ANSI');
      if (total === '0') expect(text).toContain('~M|R##\\P|1\\|0||Sin desglose|');
      else expect(text).not.toContain('~M|');
    },
  );
});

describe('charset tables', () => {
  it('maps every high byte of the DOS code pages', () => {
    const bytes = Uint8Array.from({ length: 128 }, (_, index) => index + 128);
    expect([...decodeBytes(bytes, '850')]).toHaveLength(128);
    expect([...decodeBytes(bytes, '437')]).toHaveLength(128);
    expect(decodeBytes(Uint8Array.from([0xa4, 0xa5, 0x82, 0xfd, 0xa7]), '850')).toBe('ñÑé²º');
    expect(decodeBytes(Uint8Array.from([0xa4, 0xa0, 0xe1]), '437')).toBe('ñáß');
    expect(decodeBytes(Uint8Array.from([0xb5, 0xd6, 0xe0]), '850')).toBe('ÁÍÓ');
  });

  it('reports characters that ANSI cannot represent', () => {
    const { bytes, replaced } = encodeWindows1252('m² € — ≥ 漢');
    expect(replaced).toEqual(['≥', '漢']);
    expect(decodeBytes(bytes, 'ANSI')).toBe('m² € — ? ?');
  });
});

describe('BC3 IVA and coefficient records (~K)', () => {
  const classic = '2\\2\\2\\3\\2\\2\\2\\2\\EUR\\';
  const work = (k?: string, informationType = 2) =>
    minimalWork(
      [
        ...(k === undefined ? [] : [k]),
        '~C|R##||Obra|100||0|',
        '~C|P|ud|Partida|100||0|',
        '~D|R##|P\\1\\1\\|',
      ],
      `~V|X|FIEBDC-3/2020|Prueba|Obra|ANSI||${informationType}|`,
    );

  it.each(['budget', 'template'] as const)(
    'preserves explicit zero in a %s through JSON and BC3 without altering BG-016',
    (target) => {
      const result = parseBc3(fixture('obra-iva-cero-k2024.bc3'), { target });
      expect(errors(result)).toEqual([]);
      expect(codes(result)).toEqual(
        expect.arrayContaining(['global-percentages', 'measurement-mismatch', 'price-mismatch']),
      );
      expect(codes(result)).not.toContain('default-vat');
      const original = result.document!;
      const chunks = priceReview.encodeContent(priceReview.contentOf(original));
      const root = JSON.parse(
        JSON.stringify({
          ...newRootFields('synthetic', original, '2026-02-01T00:00:00.000Z'),
          contentRevision: 1,
          chunkCount: chunks.length,
        }),
      ) as StoredRoot;
      const document = assembleDocument(root, priceReview.decodeContent(chunks));
      expect(document.business.ivaRate).toBe(0);
      expect(document.settings).toMatchObject({
        currency: 'USD',
        decimals: { quantity: 3, yield: 3, amount: 3, price: 3 },
        percentages: { indirect: '4', general: '13', profit: '6', discount: '-5', vat: '0' },
      });
      expect(calculateConstructionTotals(document)).toMatchObject({
        raw: 246.8,
        iva: 0,
        total: 246.8,
      });
      const { exported, again } = reimport(document, target);
      const text = decodeBytes(exported.bytes, 'ANSI');
      expect(text).toContain(
        '~K|2\\2\\3\\3\\3\\2\\3\\2\\USD\\|4\\13\\6\\-5\\0\\|3\\3\\\\4\\3\\\\3\\3\\2\\2\\2\\3\\4\\3\\USD\\|7|',
      );
      expect(text).not.toMatch(/JPY|COSTE|987654|765432/);
      expect(text).toContain('~D|R##|P\\2\\1.234\\|');
      expect(text).toContain('~M|R##\\P|1\\|1.234|');
      expect(exported.warnings.join(' ')).toMatch(/programa receptor.*aplicar/i);
      expect(errors(again)).toEqual([]);
      expect(again.document?.business.ivaRate).toBe(0);
      expect(calculateConstructionTotals(again.document!)).toMatchObject({
        raw: 246.8,
        iva: 0,
        total: 246.8,
      });
    },
  );

  it.each(['0', '10', '21', '100', '0.000035'])(
    'does not default an explicitly declared valid IVA of %s %%',
    (vat) => {
      const result = parseBc3(work(`~K|${classic}|0\\0\\0\\0\\${vat}\\|`), { target: 'budget' });
      expect(errors(result)).toEqual([]);
      expect(codes(result)).not.toContain('default-vat');
      expect(result.document?.business.ivaRate).toBe(Number(vat) / 100);
      const { again, exported } = reimport(result.document!, 'budget');
      expect(decodeBytes(exported.bytes, 'ANSI')).toContain(`|0\\0\\0\\0\\${vat}\\|`);
      expect(again.document?.business.ivaRate).toBe(Number(vat) / 100);
    },
  );

  it.each([undefined, '~K|||||', `~K|${classic}|0\\0\\0\\0\\\\|`])(
    'defaults to 10 only for absent or empty IVA (%j)',
    (record) => {
      const result = parseBc3(work(record), { target: 'budget' });
      expect(errors(result)).toEqual([]);
      expect(codes(result)).toContain('default-vat');
      expect(result.document?.business.ivaRate).toBe(0.1);
      expect(result.document?.settings.percentages.vat).toBe('');
      const { again } = reimport(result.document!, 'budget');
      expect(again.document?.business.ivaRate).toBe(0.1);
      expect(codes(again)).not.toContain('default-vat');
    },
  );

  it.each(['-0.01', '100.0001', 'null', 'n/a', 'Infinity', '1e500'])(
    'blocks invalid present IVA %j on a work file, even when imported into catalog',
    (vat) => {
      for (const target of ['budget', 'catalog'] as const) {
        const result = parseBc3(work(`~K|${classic}|0\\0\\0\\0\\${vat}\\|`), { target });
        expect(result.document).toBeNull();
        expect(errors(result)).toContainEqual(
          expect.objectContaining({ code: 'invalid-vat', recordType: '~K' }),
        );
        expect(codes(result)).not.toContain('default-vat');
      }
    },
  );

  it('does not silently reinterpret an unsupported catalog currency group as EUR', () => {
    const result = parseBc3(work('~K|2\\3\\CHF\\|0\\0\\0\\0\\0\\|', 1), { target: 'catalog' });
    expect(result.document).toBeNull();
    expect(errors(result)).toContainEqual(
      expect.objectContaining({ code: 'invalid-settings', recordType: '~K' }),
    );
  });

  it('keeps catalog currency and warns about invalid input IVA metadata without applying it', () => {
    const result = parseBc3(work('~K|2\\2\\2\\3\\2\\2\\2\\2\\CHF\\|0\\0\\0\\0\\101\\|', 1), {
      target: 'catalog',
    });
    expect(errors(result)).toEqual([]);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'invalid-vat', severity: 'warning' }),
    );
    const { again, exported } = reimport(result.document!, 'catalog');
    expect(decodeBytes(exported.bytes, 'ANSI')).not.toContain('101');
    expect(again.document?.settings).toMatchObject({ currency: 'CHF', percentages: { vat: '' } });
  });

  it('does not interpret a truncated ~K before other records as an absent IVA', () => {
    const result = parseBc3(work(`~K|${classic}|0\\0\\0\\0\\0`), { target: 'budget' });
    expect(result.document).toBeNull();
    expect(errors(result).some(({ recordType }) => recordType === '~K')).toBe(true);
  });

  it('writes the effective IVA rather than an old percentage when the budget was edited', () => {
    const result = parseBc3(fixture('obra-iva-cero-k2024.bc3'), { target: 'budget' });
    const edited = {
      ...result.document!,
      business: { ...result.document!.business, ivaRate: 0.21 },
    };
    const { again, exported } = reimport(edited, 'budget');
    expect(errors(again)).toEqual([]);
    expect(again.document?.business.ivaRate).toBe(0.21);
    expect(decodeBytes(exported.bytes, 'ANSI')).toContain('|4\\13\\6\\-5\\21\\|');
  });

  it('uses the same 10% legacy fallback for a JSON null and never turns a JSON zero into 10%', () => {
    const canonical = parseBc3(work(), { target: 'budget' }).document!;
    const withRate = (ivaRate: number | null) =>
      JSON.parse(
        JSON.stringify({
          ...canonical,
          settings: { ...canonical.settings, sourceRecord: null },
          business: { ...canonical.business, ivaRate },
        }),
      ) as ConstructionDocument;
    const absent = reimport(withRate(null), 'budget');
    expect(absent.exported.warnings.join(' ')).toMatch(/IVA.*10 %/);
    expect(absent.again.document?.business.ivaRate).toBe(0.1);
    const zero = reimport(withRate(0), 'budget');
    expect(zero.again.document?.business.ivaRate).toBe(0);
    const text = decodeBytes(zero.exported.bytes, 'ANSI');
    expect(text).toContain(
      `~K|${classic}|0\\0\\0\\0\\0\\|3\\2\\\\3\\3\\\\2\\2\\2\\2\\2\\2\\2\\2\\EUR\\|`,
    );
  });

  it('uses the selected public coefficient group even if its modeled decimals match another group', () => {
    const source = minimalWork(
      [
        `~K|${classic}2\\6\\2\\3\\2\\2\\2\\2\\EUR\\|0\\0\\0\\0\\0\\||4|`,
        '~C|R##||Obra|100||0|',
        '~C|P|ud|Partida|\\100||0|',
        '~D|R##|P\\1\\1\\|',
      ],
      '~V|X|FIEBDC-3/2020|Prueba|Obra\\VENTA\\TARIFA|ANSI||2|',
    );
    const result = parseBc3(source, { target: 'budget' });
    expect(errors(result)).toEqual([]);
    const { exported, again } = reimport(result.document!, 'budget');
    expect(decodeBytes(exported.bytes, 'ANSI')).toContain(
      '~K|2\\6\\2\\3\\2\\2\\2\\2\\EUR\\|0\\0\\0\\0\\0\\||4|',
    );
    expect(again.summary.computedTotal).toBe(100);
    expect(again.document?.business.ivaRate).toBe(0);
  });

  it('preserves a signed precision ceiling and uses its magnitude as the effective DEC', () => {
    const modern = '3\\2\\\\3\\3\\\\2\\2\\2\\2\\2\\2\\2\\-3\\USD\\';
    const result = parseBc3(work(`~K||0\\0\\0\\0\\0\\|${modern}|`), { target: 'budget' });
    expect(errors(result)).toEqual([]);
    expect(result.document?.settings).toMatchObject({ currency: 'USD', decimals: { price: 3 } });
    const { exported } = reimport(result.document!, 'budget');
    expect(decodeBytes(exported.bytes, 'ANSI')).toContain(`|${modern}|`);
  });

  it('rejects a sixth nonempty coefficient rather than guessing which is the IVA', () => {
    const result = parseBc3(work(`~K|${classic}|0\\0\\0\\0\\0\\21\\|`), { target: 'budget' });
    expect(result.document).toBeNull();
    expect(errors(result)).toContainEqual(
      expect.objectContaining({ code: 'invalid-settings', recordType: '~K' }),
    );
  });

  it('does not silently fall back to two decimals when an explicit precision is unsupported', () => {
    const result = parseBc3(work('~K|2\\2\\9\\3\\2\\2\\2\\2\\CHF\\|0\\0\\0\\0\\0\\|'), {
      target: 'budget',
    });
    expect(result.document).toBeNull();
    expect(errors(result)).toContainEqual(
      expect.objectContaining({ code: 'invalid-settings', recordType: '~K' }),
    );
  });

  it('keeps classic nine-field indexes with an empty first field after removing the private group', () => {
    const withFirstField = (first: string) => {
      const source = minimalWork(
        [
          `~K|2\\2\\2\\3\\2\\2\\2\\2\\JPY\\${first}\\6\\3\\4\\5\\7\\8\\2\\USD\\|0\\0\\0\\0\\0\\|`,
          '~C|R##||Obra|987654.32\\1605||0|',
          '~C|P|ud|Partida|765432.10\\1000||0|',
          '~D|R##|P\\2\\0.8027\\|',
        ],
        '~V|X|FIEBDC-3/2020|Prueba|Obra\\COSTE\\VENTA|ANSI||2|',
      );
      return parseBc3(source, { target: 'budget' });
    };
    for (const first of ['', '2']) {
      const result = withFirstField(first);
      expect(errors(result)).toEqual([]);
      expect(result.document?.settings).toMatchObject({
        currency: 'USD',
        decimals: { quantity: 3, yield: 4, price: 8, amount: 5 },
      });
      expect(result.summary).toMatchObject({ computedTotal: 1605, declaredTotal: 1605 });
      const { exported, again } = reimport(result.document!, 'budget');
      expect(decodeBytes(exported.bytes, 'ANSI')).toContain(
        `~K|${first}\\6\\3\\4\\5\\7\\8\\2\\USD\\|`,
      );
      expect(decodeBytes(exported.bytes, 'ANSI')).not.toMatch(/JPY|COSTE|987654|765432/);
      expect(again.summary.computedTotal).toBe(1605);
    }
  });

  it.each([
    ['987654.32\\200\\100', 100, false],
    ['987654.32\\200\\101', 101, true],
    ['987654.32\\200', null, false],
    ['987654.32\\200\\\\300', null, false],
    ['987654.32', null, false],
    ['', null, false],
  ] as const)(
    'compares PEM only in the active USD column of the root vector %j',
    (rootPrices, declaredTotal, mismatch) => {
      const usd = '2\\2\\2\\3\\2\\2\\2\\2\\USD\\';
      const source = minimalWork(
        [
          `~K|2\\2\\2\\3\\2\\2\\2\\2\\JPY\\${classic}${usd}${classic}|0\\0\\0\\0\\0\\|`,
          `~C|R##||Obra|${rootPrices}||0|`,
          '~C|P|ud|Partida|765432.10\\\\100||0|',
          '~D|R##|P\\1\\1\\|',
        ],
        '~V|X|FIEBDC-3/2024|Prueba|Obra\\COSTE\\EUR\\USD\\OTRA EUR|ANSI||2|',
      );
      const result = parseBc3(source, { target: 'budget' });
      expect(errors(result)).toEqual([]);
      expect(result.document?.settings.currency).toBe('USD');
      expect(result.summary).toMatchObject({ computedTotal: 100, declaredTotal });
      expect(codes(result).includes('total-mismatch')).toBe(mismatch);
      if (mismatch)
        expect(result.diagnostics.find(({ code }) => code === 'total-mismatch')?.message).toContain(
          '(101)',
        );
      const { exported } = reimport(result.document!, 'budget');
      expect(JSON.stringify(result.diagnostics)).not.toMatch(/987654|765432/);
      expect(decodeBytes(exported.bytes, 'ANSI')).not.toMatch(/JPY|COSTE|987654|765432/);
    },
  );

  it('does not assume a comparable root total when items mix alternative price columns in the same currency', () => {
    const source = minimalWork(
      [
        `~K|${classic}|0\\0\\0\\0\\0\\|`,
        '~C|R##||Obra|100\\50||0|',
        '~C|P|ud|Una partida|100||0|',
        '~C|Q|ud|Otra partida|\\50||0|',
        '~D|R##|P\\1\\1\\Q\\1\\1\\|',
      ],
      '~V|X|FIEBDC-3/2020|Prueba|Obra\\VENTA\\TARIFA|ANSI||2|',
    );
    const result = parseBc3(source, { target: 'budget' });
    expect(errors(result)).toEqual([]);
    expect(result.summary).toMatchObject({ computedTotal: 150, declaredTotal: null });
    expect(codes(result)).not.toContain('total-mismatch');
  });
});

describe('price base import (ANSI)', () => {
  const result = parseBc3(fixture('base-precios-ansi.bc3'), { target: 'catalog' });
  const document = result.document!;

  it('reads header, prices, synonyms, texts and extensions', () => {
    expect(errors(result)).toEqual([]);
    expect(codes(result)).toEqual(expect.arrayContaining(['multiple-prices', 'extension-records']));
    expect(document.kind).toBe('catalog');
    expect(document.header).toMatchObject({
      version: 'FIEBDC-3/2020',
      versionDate: '15012026',
      priceLabels: ['VENTA'],
      charset: 'ANSI',
    });
    const labour = Object.values(document.concepts).find((concept) => concept.code === 'MO001')!;
    expect(labour).toMatchObject({
      synonyms: ['OF1'],
      unit: 'h',
      prices: ['22.00'],
      cost: '20.00',
    });
    const tile = Object.values(document.concepts).find((concept) => concept.code === 'MT001')!;
    expect(tile.summary).toBe('Azulejo cerámico 30×60 cm «blanco»');
    expect(tile.unit).toBe('m²');
    const wall = Object.values(document.concepts).find((concept) => concept.code === 'E02ALI')!;
    expect(wall.text).toBe(
      'Alicatado con azulejo cerámico, recibido con adhesivo.\nIncluye rejuntado y limpieza.',
    );
    expect(document.extensions).toEqual([{ type: '~X', raw: '~X|E02ALI|PESO\\12.5\\|' }]);
  });

  it('builds chapters, keeps decompositions and computes percentage lines', () => {
    const parts = projectCatalogParts(document);
    expect(parts.map((part) => part.name)).toEqual([
      'Partidas sin capítulo',
      'Albañilería',
      'Revestimientos y acabados',
    ]);
    const masonry = parts[1]!.concepts;
    expect(masonry.map((item) => [item.code, item.basePrice, item.composed])).toEqual([
      ['E01DEM', 9.79, true],
      ['E03TAB', 31.4, false],
    ]);
    expect(parts[2]!.concepts.find((item) => item.code === 'E02ALI')!.basePrice).toBe(39.07);
    expect(result.summary).toMatchObject({ chapters: 2, items: 5, composedConcepts: 2 });
  });

  it('exports only selected catalog attributes with the allocated concept code', () => {
    const target = structuredClone(document);
    target.extensions = [];
    const existing = Object.values(target.concepts).find(({ code }) => code === 'E02ALI')!;
    existing.summary = 'Otra partida con el mismo código';
    const include = (chapter: string) => chapter === 'Revestimientos y acabados';
    const { document: merged } = mergeIntoCatalog(target, document, include);
    const imported = Object.values(merged.concepts).find(
      ({ id, summary }) =>
        id !== existing.id && summary === document.concepts[existing.id]!.summary,
    )!;
    expect(imported.code).not.toBe(existing.code);
    expect(merged.extensions).toEqual([{ type: '~X', raw: `~X|${imported.code}|PESO\\12.5\\|` }]);
    expect(mergeIntoCatalog(merged, document, include).document.extensions).toEqual(
      merged.extensions,
    );
    expect(reimport(merged, 'catalog').again.document?.extensions).toEqual(merged.extensions);
    expect(
      mergeIntoCatalog(createEmptyDocument('catalog'), document, () => false).document.extensions,
    ).toEqual([]);
  });

  it('round-trips export → import keeping codes, order, prices and extensions', () => {
    const { exported, again } = reimport(document, 'catalog');
    expect(errors(again)).toEqual([]);
    const text = decodeBytes(exported.bytes, 'ANSI');
    expect(text.endsWith('\r\n\u001a')).toBe(true);
    expect(text).toContain('~C|MO001\\OF1|h|Oficial 1ª|22.00\\|01012026\\|1|');
    expect(text).toContain('~D|E01DEM||MO002\\1\\0.40\\\\MO001\\1\\0.10\\\\%MA\\1\\1\\MO\\|');
    expect(text).toContain('~X|E02ALI|PESO\\12.5\\|');
    const strip = (doc: ConstructionDocument) =>
      Object.values(doc.concepts).map((concept) => [
        concept.code,
        concept.unit,
        concept.summary,
        concept.decomposition.length,
        concept.text ?? '',
      ]);
    expect(strip(again.document!)).toEqual(strip(document));
    const publicParts = (doc: ConstructionDocument) =>
      projectCatalogParts(doc).map((part) => ({
        ...part,
        concepts: part.concepts.map(({ code, basePrice }) => ({ code, basePrice })),
      }));
    expect(publicParts(again.document!)).toEqual(publicParts(document));
    expect(again.document!.extensions).toEqual(document.extensions);
  });
});

describe('BC3 public price columns', () => {
  const item = (document: ConstructionDocument) =>
    Object.values(document.concepts).find(({ code }) => code === 'P1')!;

  it.each([
    [
      1,
      'catalog',
      ' cOsTo \\VENTA\\TARIFA',
      '987654.32\\12.50\\15',
      '01012026\\02022026\\03032026',
    ],
    [2, 'budget', 'VENTA\\ coste \\TARIFA', '12.50\\987654.32\\15', '02022026\\01012026\\03032026'],
  ] as const)(
    'separates prices and dates in type %i before calculating totals',
    (type, target, labels, prices, dates) => {
      const bytes = minimalWork(
        ['~C|R##||Obra|||0|', `~C|P1|ud|Partida|${prices}\\|${dates}\\|0|`, '~D|R##|P1\\1\\2\\|'],
        `~V|X|FIEBDC-3/2020|P|Obra\\${labels}|ANSI||${type}|`,
      );
      const result = parseBc3(bytes, { target });
      expect(errors(result)).toEqual([]);
      const document = result.document!;
      expect(item(document)).toMatchObject({
        prices: ['12.50', '15'],
        dates: ['02022026', '03032026'],
        cost: '987654.32',
      });
      expect(document.header.priceLabels).toEqual(['VENTA', 'TARIFA']);
      expect(calculateConstructionTotals(document).raw).toBe(25);
      const original = structuredClone(document);
      const exported = serializeBc3(document);
      const text = decodeBytes(exported.bytes, 'ANSI');
      expect(text).toContain('~C|P1|ud|Partida|12.50\\15\\|02022026\\03032026\\|0|');
      expect(text).not.toMatch(/cost[eo]|987654\.32|01012026/i);
      expect(JSON.stringify([...result.diagnostics, ...exported.warnings])).not.toContain(
        '987654.32',
      );
      expect(document).toEqual(original);
    },
  );

  it.each([
    ['COSTE\\VENTA', '0\\0', ['0'], '0'],
    ['VENTA\\COSTO', '25\\25', ['25'], '25'],
    ['COSTE', '987654.32', [], '987654.32'],
  ] as const)(
    'keeps explicit zero, verified equal and absent PVP distinct (%s)',
    (labels, prices, publicPrices, cost) => {
      const result = parseBc3(
        minimalWork(
          ['~C|R##||Obra|||0|', `~C|P1|ud|Partida|${prices}||0|`, '~D|R##|P1\\1\\1\\|'],
          `~V|X|FIEBDC-3/2020|P|Obra\\${labels}|ANSI||2|`,
        ),
        { target: 'budget' },
      );
      expect(errors(result)).toEqual([]);
      expect(item(result.document!)).toMatchObject({ prices: publicPrices, cost });
      const { exported, again } = reimport(result.document!, 'budget');
      expect(decodeBytes(exported.bytes, 'ANSI')).not.toMatch(/cost[eo]|987654\.32/i);
      expect(item(again.document!).prices).toEqual(publicPrices);
    },
  );

  it.each([
    ['COSTE\\COSTO', '987654.32\\987654.31'],
    ['', '987654.32\\25'],
    ['COSTE', '987654.32\\25'],
    ['COSTE\\VENTA', '987654.32privado\\25'],
  ])('blocks ambiguous or invalid input without echoing private data (%s)', (labels, prices) => {
    const result = parseBc3(
      minimalWork(
        [`~C|P1|ud|Partida|${prices}||0|`],
        `~V|X|FIEBDC-3/2020|P|Obra${labels ? `\\${labels}` : ''}|ANSI||1|`,
      ),
      { target: 'catalog' },
    );
    expect(result.document).toBeNull();
    expect(errors(result)).not.toHaveLength(0);
    expect(JSON.stringify(result)).not.toContain('987654');
  });

  it('requires reimport or explicit editing for legacy vectors, even when labelled', () => {
    const result = parseBc3(
      minimalWork(['~C|R##||Obra|||0|', '~C|P1|ud|Partida|12.50||0|', '~D|R##|P1\\1\\2\\|']),
      { target: 'budget' },
    );
    const document = result.document!;
    document.header.priceLabels = ['COSTE', 'VENTA'];
    delete item(document).priceLabels;
    delete item(document).priceEvidence;
    Object.assign(item(document), { prices: ['987654.32', '12.50'], cost: '987654.32' });
    expect(() => prepareBc3Export(document, 'Obra')).toThrow(/revisa el precio o reimporta/i);
    const edited = updateItem(document, document.tree[0]!.id, { price: 12.5 });
    const text = decodeBytes(prepareBc3Export(edited, 'Obra').bytes, 'ANSI');
    expect(text).toContain('~C|R##||Obra|25.00\\|');
    expect(text).not.toMatch(/cost[eo]|987654\.32/i);
    document.header.priceLabels = [];
    expect(() => prepareBc3Export(document, 'Obra')).toThrow(/revisa el precio o reimporta/i);
  });

  it('keeps only the corresponding ~K decimal and currency groups without changing IVA', () => {
    const costGroup = '2\\2\\2\\3\\2\\2\\2\\2\\JPY\\';
    const saleGroup = '2\\2\\2\\3\\2\\2\\2\\2\\EUR\\';
    const altGroup = '2\\2\\2\\3\\2\\2\\2\\2\\USD\\';
    const modernCost = '3\\2\\3\\3\\2\\2\\2\\2\\2\\2\\2\\2\\JPY\\';
    const modernSale = '3\\2\\3\\3\\2\\2\\2\\2\\2\\2\\2\\2\\EUR\\';
    const modernAlt = '3\\2\\3\\3\\2\\2\\2\\2\\2\\2\\2\\2\\USD\\';
    const result = parseBc3(
      minimalWork(
        [
          `~K|${costGroup}${saleGroup}${altGroup}|0\\0\\0\\0\\21\\|${modernCost}${modernSale}${modernAlt}|`,
          '~C|R##||Obra|||0|',
          '~C|P1|ud|Partida|987654.32\\12.50\\15||0|',
          '~D|R##|P1\\1\\2\\|',
        ],
        '~V|X|FIEBDC-3/2020|P|Obra\\COSTE\\VENTA\\TARIFA|ANSI||2|',
      ),
      { target: 'budget' },
    );
    expect(errors(result)).toEqual([]);
    const { exported, again } = reimport(result.document!, 'budget');
    const text = decodeBytes(exported.bytes, 'ANSI');
    expect(text).toContain(
      `~K|${saleGroup}${altGroup}|0\\0\\0\\0\\21\\|${modernSale}${modernAlt}|`,
    );
    expect(text).not.toContain('JPY');
    expect(result.document?.settings.currency).toBe('EUR');
    expect(again.document?.settings.currency).toBe('EUR');
    expect(again.document?.business.ivaRate).toBe(0.21);
  });

  it('does not infer an omitted sale price from a trailing private one', () => {
    const result = parseBc3(
      minimalWork(
        ['~C|R##||Obra|||0|', '~C|P1|ud|Partida|987654.32|||', '~D|R##|P1\\1\\2\\|'],
        '~V|X|FIEBDC-3/2020|P|Obra\\COSTE\\VENTA|ANSI||2|',
      ),
      { target: 'budget' },
    );
    expect(errors(result)).toEqual([]);
    expect(item(result.document!)).toMatchObject({ prices: [], cost: '987654.32' });
    expect(result.summary.computedTotal).toBe(0);
    expect(decodeBytes(serializeBc3(result.document!).bytes, 'ANSI')).not.toContain('987654.32');
  });

  it('preserves multiple identified private columns internally when there is a verified PVP', () => {
    const result = parseBc3(
      minimalWork(
        ['~C|P1|ud|Partida|987654.32\\12.50\\987654.31|01012026\\02022026\\03032026|0|'],
        '~V|X|FIEBDC-3/2020|P|Base\\COSTE\\VENTA\\COSTO|ANSI||1|',
      ),
      { target: 'catalog' },
    );
    expect(errors(result)).toEqual([]);
    expect(item(result.document!)).toMatchObject({
      prices: ['12.50'],
      dates: ['02022026'],
      privatePrices: [
        { label: 'COSTE', price: '987654.32', date: '01012026' },
        { label: 'COSTO', price: '987654.31', date: '03032026' },
      ],
    });
    expect(item(result.document!).cost).toBeUndefined();
    expect(decodeBytes(serializeBc3(result.document!).bytes, 'ANSI')).not.toMatch(
      /cost[eo]|987654/i,
    );
  });

  it('does not move the remaining date to another price slot', () => {
    const result = parseBc3(
      minimalWork(
        ['~C|P1|ud|Partida|12.50\\987654.32\\18|02022026\\01012026\\\\|0|'],
        '~V|X|FIEBDC-3/2020|P|Base\\VENTA\\COSTE\\TARIFA|ANSI||1|',
      ),
      { target: 'catalog' },
    );
    expect(errors(result)).toEqual([]);
    expect(item(result.document!).dates).toEqual(['02022026', '']);
    expect(decodeBytes(serializeBc3(result.document!).bytes, 'ANSI')).toContain(
      '12.50\\18\\|02022026\\\\|',
    );
  });

  it('can export a verified PVP without exporting a later unlabelled value', () => {
    const result = parseBc3(
      minimalWork(
        ['~C|P1|ud|Partida|12.50\\987654.32||0|'],
        '~V|X|FIEBDC-3/2020|P|Base\\VENTA|ANSI||1|',
      ),
      { target: 'catalog' },
    );
    expect(errors(result)).toEqual([]);
    expect(item(result.document!).prices).toEqual(['12.50']);
    const text = decodeBytes(serializeBc3(result.document!).bytes, 'ANSI');
    expect(text).toContain('~C|P1|ud|Partida|12.50\\|');
    expect(text).not.toContain('987654.32');
  });

  it('cannot bypass price separation via an opaque lower-case structural record', () => {
    const result = parseBc3(
      minimalWork(
        ['~c|P1|ud|Partida|987654.32\\12.50||0|'],
        '~V|X|FIEBDC-3/2020|P|Base\\COSTE\\VENTA|ANSI||1|',
      ),
      { target: 'catalog' },
    );
    expect(result.document).toBeNull();
    expect(JSON.stringify(result.diagnostics)).not.toContain('987654');
    const legacy = createEmptyDocument('catalog');
    legacy.extensions.push({ type: '~c', raw: '~c|P1|ud|Partida|987654.32\\12.50||0|' });
    expect(() => prepareBc3Export(legacy, 'Base')).toThrow(/reimporta/i);
  });

  it('never emits the original private values after copying or merging a decomposed item', () => {
    const { document } = parseBc3(
      minimalWork(
        [
          '~C|P1|ud|Partida|321987.65\\12.50||0|',
          '~C|COMP|ud|Componente|987654.32\\5||0|',
          '~D|P1|COMP\\1\\1\\COMP\\1\\2\\|',
        ],
        '~V|X|FIEBDC-3/2020|P|Base\\COSTE\\VENTA|ANSI||1|',
      ),
      { target: 'catalog' },
    );
    const source = document!;
    const target = createEmptyDocument('catalog');
    for (const result of [
      copyConcept(target, source, item(source).id),
      mergeIntoCatalog(target, source),
    ]) {
      const text = decodeBytes(serializeBc3(result.document).bytes, 'ANSI');
      expect(text).not.toMatch(/cost[eo]|321987|987654/i);
      expect(text.match(/~C\|COMP\|/g)).toHaveLength(1);
      expect(text).toContain('~C|COMP|ud|Componente|5\\|');
      expect(text).toContain('~D|P1|COMP\\1\\1\\COMP\\1\\2\\|');
    }
  });

  it('keeps canonical currency, decimals, total and IVA 21 when mixed price layouts are reduced to one', () => {
    const result = parseBc3(
      minimalWork(
        [
          '~K|2\\2\\3\\3\\3\\2\\3\\2\\USD\\|0\\0\\0\\0\\21\\|',
          '~C|R##||Obra|||0|',
          '~C|P1|ud|Partida|1.51\\2||0|',
          '~D|R##|P1\\2\\0.502\\|',
        ],
        '~V|X|FIEBDC-3/2020|P|Obra\\VENTA\\TARIFA|ANSI||2|',
      ),
      { target: 'budget' },
    );
    expect(errors(result)).toEqual([]);
    expect(result.summary.computedTotal).toBe(1.52);
    const { document } = addItem(result.document!, ROOT_CHAPTER_ID, {
      description: 'Partida local',
      quantity: 1,
      price: 0,
    });
    const { exported, again } = reimport(document, 'budget');
    const text = decodeBytes(exported.bytes, 'ANSI');
    expect(exported.warnings.join(' ')).toMatch(/rótulos de precios no son comunes/);
    expect(text).toContain('~K|2\\2\\3\\3\\3\\2\\3\\2\\USD\\|0\\0\\0\\0\\21\\|');
    expect(text).toContain('~C|R##||Obra|1.520\\|');
    expect(text).not.toContain('Obra\\VENTA');
    expect(again.document?.settings).toMatchObject({
      currency: 'USD',
      decimals: { quantity: 3, amount: 3, price: 3, yield: 3 },
    });
    expect(again.document?.business.ivaRate).toBe(0.21);
    expect(again.summary.computedTotal).toBe(1.52);
  });
});

describe('persisted BC3 price provenance from 44b7b13', () => {
  const company = { name: 'Estudio', cif: '', address: '', phone: '', email: '' };
  const recordFor = (document: ConstructionDocument) => ({
    id: 'legacy',
    revision: 1,
    number: 1,
    createdAt: '2026-02-01T00:00:00Z',
    updatedAt: '2026-02-01T00:00:00Z',
    document,
  });
  const publish = (document: ConstructionDocument) =>
    buildSharedBudget(
      {
        id: 'legacy',
        revision: 1,
        number: 1,
        createdAt: '2026-02-01T00:00:00Z',
        updatedAt: '2026-02-01T00:00:00Z',
        document,
      },
      company,
      'synthetic-owner',
      0,
    );
  const byCode = (document: ConstructionDocument, code: string) =>
    Object.values(document.concepts).find((concept) => concept.code === code)!;

  it('does not turn a single historical price with no evidence into an accredited copy', () => {
    const source = reviewFixtures.historicalMerge;
    const original = structuredClone(source);
    const concept = byCode(source, 'P0001');
    expect(source).toMatchObject({
      schemaVersion: 1,
      kind: 'catalog',
      rootConceptId: 'c0',
      header: {
        program: 'BudGenerator',
        version: 'FIEBDC-3/2020',
        informationType: 1,
        priceLabels: [],
      },
    });
    expect(concept.prices).toEqual(['987654.32']);
    for (const field of ['cost', 'source', 'priceLabels'])
      expect(concept).not.toHaveProperty(field);
    const target = createEmptyDocument('budget');
    const { document, nodeId } = addItem(target, ROOT_CHAPTER_ID, {
      description: 'Partida',
      quantity: 1,
    });
    const error = /^(?!.*987654).*revisa el precio o reimporta/i;
    expect(() => copyConcept(document, source, concept.id)).toThrow(error);
    expect(() => applyCatalogConcept(document, nodeId, source, concept.id)).toThrow(error);
    expect(() => mergeIntoCatalog(createEmptyDocument('catalog'), source)).toThrow(error);
    expect(source).toEqual(original);
  });

  it('allows transfer after re-entering the PVP explicitly, without publishing the historical amount', () => {
    const source = reviewFixtures.historicalMerge;
    const id = byCode(source, 'P0001').id;
    const confirmed = updateCatalogConcept(source, id, { price: 12.5 });
    const target = createEmptyDocument('budget', { clientName: 'Cliente sintético' });
    const { document, nodeId } = addItem(target, ROOT_CHAPTER_ID, {
      description: 'Partida',
      quantity: 1,
    });
    const copied = applyCatalogConcept(document, nodeId, confirmed, id);
    expect(decodeBytes(serializeBc3(copied).bytes, 'ANSI')).not.toContain('987654.32');
    expect(sharedBudgetView(publish(copied)).workItems[0]!.tasks[0]!.price).toBe(12.5);
  });

  it('accredits a newly read single unlabelled BC3 price at the source, not at copy time', () => {
    const source = parseBc3(
      minimalWork(['~C|ITEM|ud|Partida|25||0|'], '~V|X|FIEBDC-3/2020|P|Base|ANSI||1|'),
      { target: 'catalog' },
    ).document!;
    const concept = byCode(source, 'ITEM');
    expect(concept.priceLabels).toEqual([]);
    const copy = copyConcept(createEmptyDocument('budget'), source, concept.id);
    expect(copy.document.concepts[copy.conceptId]!.prices).toEqual(['25']);
  });

  it.each([false, true])(
    'uses the public legacy K group before BC3 and DTO arithmetic (mixed=%s)',
    (mixed) => {
      const original = structuredClone(reviewFixtures.legacyGroupedSettings);
      expect(original.settings).toMatchObject({
        currency: 'JPY',
        decimals: { quantity: 0, amount: 0, price: 0, yield: 0 },
      });
      const readAgain = reimportGroupedOriginal(original);
      const canonical = { ...original, concepts: readAgain.concepts };
      const document = mixed
        ? {
            ...addItem(readAgain, ROOT_CHAPTER_ID, {
              description: 'Partida local',
              quantity: 1,
              price: 0,
            }).document,
            header: original.header,
            settings: original.settings,
          }
        : canonical;
      const { exported, again } = reimport(document, 'budget');
      const text = decodeBytes(exported.bytes, 'ANSI');
      expect(text).toContain('~K|2\\2\\3\\3\\3\\2\\3\\2\\USD\\|0\\0\\0\\0\\21\\|');
      expect(text).toContain('~C|R##||Obra|1.520\\|');
      expect(text).not.toMatch(/JPY|987654\.32|432187\.65/);
      expect(again.document?.settings).toMatchObject({
        currency: 'USD',
        decimals: { quantity: 3, amount: 3, price: 3, yield: 3 },
      });
      expect(again.document?.business.ivaRate).toBe(0.21);
      expect(again.summary.computedTotal).toBe(1.52);
      const shared = publish(document);
      expect(shared.content).not.toMatch(/JPY|987654\.32|432187\.65/);
      expect(JSON.parse(shared.content).settings).toMatchObject({
        currency: 'USD',
        decimals: { quantity: 3, amount: 3, price: 3, yield: 3 },
      });
      expect(shared.budget.ivaRate).toBe(0.21);
      expect(sharedBudgetView(shared).workItems[0]!.tasks[0]).toMatchObject({
        price: 1.51,
        quantity: 1.004,
      });
      expect(original).toEqual(reviewFixtures.legacyGroupedSettings);
    },
  );

  it('uses the public legacy measurement precision for share eligibility', () => {
    const document = structuredClone(reviewFixtures.legacyGroupedSettings);
    document.concepts = reimportGroupedOriginal(document).concepts;
    document.tree[0]!.quantity = '0.2';
    expect(sharedBudgetView(publish(document)).workItems[0]!.tasks[0]).toMatchObject({
      quantity: 0.4,
      price: 1.51,
    });
  });

  function reimportGroupedOriginal(original: ConstructionDocument) {
    const read = parseBc3(
      minimalWork(
        [
          original.settings.sourceRecord!,
          '~C|R##||Obra|||0|',
          '~C|P1|ud|Partida|987654.32||0|',
          '~C|LEAF|ud|Material|432187.65\\1.51||0|',
          '~D|R##|P1\\2\\0.502\\|',
          '~D|P1|LEAF\\1\\1\\|',
        ],
        '~V|X|FIEBDC-3/2020|P|Obra\\COSTE\\VENTA|ANSI||2|',
      ),
      { target: 'budget' },
    );
    read.document!.business = original.business;
    return read.document!;
  }

  it('records the actual markers and price shapes emitted by the original reader and copy', () => {
    const { singleCostCopy, nestedCostCopy } = legacyFixtures;
    expect(byCode(singleCostCopy, 'ITEM')).toMatchObject({
      prices: ['987654.32'],
      source: { catalogConceptId: 'c1' },
    });
    expect(byCode(singleCostCopy, 'ITEM')).not.toHaveProperty('cost');
    expect(byCode(singleCostCopy, 'ITEM')).not.toHaveProperty('priceLabels');
    expect(nestedCostCopy.header.priceLabels).toEqual(['VENTA']);
    const root = byCode(nestedCostCopy, 'ITEM');
    const middle = byCode(nestedCostCopy, 'COMP');
    const leaf = byCode(nestedCostCopy, 'LEAF');
    expect(root).toMatchObject({
      prices: [],
      source: { catalogConceptId: 'c3' },
      decomposition: [{ conceptId: middle.id }],
    });
    expect(middle).toMatchObject({ prices: [], decomposition: [{ conceptId: leaf.id }] });
    expect(leaf).toMatchObject({ prices: ['432187.65', '12.50'], cost: '432187.65' });
    expect(middle).not.toHaveProperty('source');
    expect(leaf).not.toHaveProperty('source');
    expect(leaf).not.toHaveProperty('priceLabels');
  });

  it.each(['singleCostCopy', 'nestedCostCopy'] as const)(
    'rejects BC3 bytes for %s without disclosing any private amount',
    (key) => {
      const original = structuredClone(legacyFixtures[key]);
      expect(() => prepareBc3Export(legacyFixtures[key], 'Obra')).toThrow(
        /^(?!.*(?:987654|432187|864375|1728750)).*revisa el precio o reimporta/i,
      );
      expect(legacyFixtures[key]).toEqual(original);
    },
  );

  it.each(['singleCostCopy', 'nestedCostCopy'] as const)(
    'rejects the public DTO for %s without disclosing any private amount',
    (key) => {
      expect(() => publish(legacyFixtures[key])).toThrow(
        /^(?!.*(?:987654|432187|864375|1728750)).*revisa el precio o reimporta/i,
      );
    },
  );

  it('does not certify a historical descendant by copying it directly into a new document', () => {
    const source = legacyFixtures.nestedCostCopy;
    const target = createEmptyDocument('budget');
    expect(() => copyConcept(target, source, byCode(source, 'LEAF').id)).toThrow(
      /revisa el precio o reimporta/i,
    );
    expect(() => mergeIntoCatalog(createEmptyDocument('catalog'), source)).toThrow(
      /revisa el precio o reimporta/i,
    );
  });

  it('blocks a legacy vector and does not restore compacted dates on explicit edit', () => {
    const document = legacyFixtures.compactedDates;
    const original = structuredClone(document);
    const concept = byCode(document, 'ITEM');
    expect(concept.prices).toEqual(['12.50', '987654.32']);
    expect(concept.dates).toEqual(['01012026', '02022026']);
    expect(() => serializeBc3(document)).toThrow(/revisa el precio/i);
    const edited = updateItem(document, document.tree[0]!.id, { price: 12.5 });
    const text = decodeBytes(serializeBc3(edited).bytes, 'ANSI');
    expect(text).toContain('~C|ITEM|ud|Partida|12.5\\||0|');
    expect(text).not.toMatch(/01012026|02022026|987654\.32/);
    expect(document).toEqual(original);
  });

  it('blocks indistinguishable legacy single prices in both channels without exact review', () => {
    const document = structuredClone(legacyFixtures.compactedDates);
    const concept = byCode(document, 'ITEM');
    document.header.priceLabels = [];
    document.business.clientName = 'Cliente sintético';
    concept.prices = ['12.50'];
    concept.dates = [];
    expect(() => serializeBc3(document)).toThrow(/revisa el precio/i);
    expect(() => publish(document)).toThrow(/revisa el precio/i);
    expect(() => serializeBc3(reviewFixtures.historicalMerge)).toThrow(
      /^(?!.*987654).*revisa el precio/i,
    );
  });

  it.each(['concept', 'header'] as const)(
    'does not trust an added legacy %s label in either output',
    (label) => {
      const document = unreviewedDocument('987654.32');
      if (label === 'concept') byCode(document, 'ITEM').priceLabels = [];
      else document.header.priceLabels = ['VENTA'];
      expect(() => serializeBc3(document)).toThrow(/^(?!.*987654).*revisa el precio/i);
      expect(() => publish(document)).toThrow(/^(?!.*987654).*revisa el precio/i);
    },
  );

  it('uses the USD group when the first declared PVP in EUR is empty', () => {
    const source = sparseCurrencyWork(false);
    expect(source.document?.settings.currency).toBe('USD');
    expect(source.summary.computedTotal).toBe(1.52);
    expect(byCode(source.document!, 'ITEM').priceEvidence).toMatchObject({
      column: 1,
      prices: ['1.51'],
      monetary: { currency: 'USD' },
    });
    expect(reimport(source.document!, 'budget').again.document?.settings.currency).toBe('USD');
    source.document!.business.clientName = 'Cliente sintético';
    expect(JSON.parse(publish(source.document!).content).settings.currency).toBe('USD');
  });

  it('keeps only evidence written by the reader across schema v1 storage and binds it to the original prices', () => {
    const imported = sparseCurrencyWork(false).document!;
    const content = priceReview.decodeContent(
      priceReview.encodeContent(priceReview.contentOf(imported)),
    );
    const document = {
      ...imported,
      ...content,
      business: { ...imported.business, clientName: 'Cliente sintético' },
    };
    const item = byCode(document, 'ITEM');
    item.priceLabels = ['COSTE'];
    expect(decodeBytes(serializeBc3(document).bytes, 'ANSI')).toContain('1.51');
    expect(publish(document).content).not.toContain('priceEvidence');
    item.prices[0] = '987654.32';
    expect(() => serializeBc3(document)).toThrow(/^(?!.*987654).*revisa el precio/i);
    expect(() => publish(document)).toThrow(/^(?!.*987654).*revisa el precio/i);
  });

  it('blocks monetary columns with incompatible active currencies', () => {
    const source = sparseCurrencyWork(true);
    expect(source.document).toBeNull();
    expect(JSON.stringify(source.diagnostics)).not.toContain('987654');
  });

  it.each([13, 14])(
    'reads DEC from the %i-field group selected by the occupied USD column',
    (width) => {
      const result = modernCurrencyWork(width, false);
      expect(errors(result)).toEqual([]);
      expect(result.document?.settings).toMatchObject({ currency: 'USD', decimals: { price: 3 } });
      const exported = reimport(result.document!, 'budget');
      expect(exported.again.document?.settings).toMatchObject({
        currency: 'USD',
        decimals: { price: 3 },
      });
      expect(result.document?.business.ivaRate).toBe(0.21);
    },
  );

  it('blocks differing DEC values even when both active ~K groups use EUR', () => {
    const result = modernCurrencyWork(13, true);
    expect(result.document).toBeNull();
    expect(
      errors(result)
        .map(({ message }) => message)
        .join(' '),
    ).toMatch(/precisiones incompatibles/i);
    expect(JSON.stringify(result.diagnostics)).not.toContain('987654');
  });

  function modernCurrencyWork(width: number, contradictory: boolean) {
    const group = (dec: number, currency: string) =>
      [3, 2, 3, 3, 2, 2, 2, 2, 2, 2, 2, ...(width === 14 ? [2] : []), dec, currency].join('\\') +
      '\\';
    return parseBc3(
      minimalWork(
        [
          `~K||0\\0\\0\\0\\21\\|${group(2, 'EUR')}${group(3, contradictory ? 'EUR' : 'USD')}|`,
          '~C|R##||Obra|||0|',
          '~C|ITEM|ud|Partida|\\1.512||0|',
          ...(contradictory ? ['~C|OTHER|ud|Otra|987654.32||0|'] : []),
          contradictory ? '~D|R##|ITEM\\1\\1\\OTHER\\1\\1\\|' : '~D|R##|ITEM\\1\\1\\|',
        ],
        '~V|X|FIEBDC-3/2020|P|Obra\\VENTA\\TARIFA|ANSI||2|',
      ),
      { target: 'budget' },
    );
  }

  it('rejects BC3 preparation after A→B→A even with the original selected document', () => {
    setSessionUid('alice');
    const document = unreviewedDocument();
    const scope = {
      uid: 'alice',
      sessionRevision: sessionRevision(),
      documentId: 'legacy',
      documentRevision: 1,
    };
    const plan = priceReview.inspectPriceReview(document, { channel: 'bc3', scope });
    const review = priceReview.confirmPriceReview(plan, plan.required);
    try {
      const prepared = prepareBc3Export(document, 'Obra', { scope, review });
      expect(prepared.bytes.length).toBeGreaterThan(0);
      byCode(document, 'ITEM').prices[0] = '99';
      expect(() => downloadPreparedBc3(prepared, document)).toThrow(/revisa el precio/i);
      byCode(document, 'ITEM').prices[0] = '12.50';
      setSessionUid('bob');
      setSessionUid('alice');
      expect(() => prepareBc3Export(document, 'Obra', { scope, review })).toThrow(/sesi[oó]n/i);
      expect(() => downloadPreparedBc3(prepared, document)).toThrow(/sesi[oó]n/i);
      expect(() =>
        prepareBc3Export(document, 'Obra', {
          scope: { ...scope, sessionRevision: sessionRevision() },
          review,
        }),
      ).toThrow(/revisa el precio/i);
    } finally {
      setSessionUid(null);
    }
  });

  function sparseCurrencyWork(mixed: boolean) {
    return parseBc3(
      minimalWork(
        [
          '~K|2\\2\\2\\3\\2\\2\\2\\2\\EUR\\2\\2\\3\\3\\3\\2\\3\\2\\USD\\|0\\0\\0\\0\\21\\|',
          '~C|R##||Obra|||0|',
          '~C|ITEM|ud|Partida|\\1.51||0|',
          ...(mixed ? ['~C|OTHER|ud|Otra|987654.32||0|'] : []),
          mixed ? '~D|R##|ITEM\\2\\0.502\\OTHER\\1\\1\\|' : '~D|R##|ITEM\\2\\0.502\\|',
        ],
        '~V|X|FIEBDC-3/2020|P|Obra\\VENTA EUR\\VENTA USD|ANSI||2|',
      ),
      { target: 'budget' },
    );
  }

  const unreviewedDocument = (price = '12.50') => {
    const document = structuredClone(legacyFixtures.compactedDates);
    document.header.priceLabels = [];
    document.business.clientName = 'Cliente sintético';
    Object.assign(byCode(document, 'ITEM'), { prices: [price], dates: [] });
    return document;
  };
  const bc3Review = {
    channel: 'bc3',
    scope: { uid: 'alice', sessionRevision: 1, documentId: 'legacy', documentRevision: 1 },
  } as const;
  const reviewError = /revisa el precio/i;

  it('only authorizes the exact original price in the chosen channel and does not rewrite it', () => {
    const document = unreviewedDocument();
    const original = structuredClone(document);
    const id = byCode(document, 'ITEM').id;
    const record = recordFor(document);
    const plan = priceReview.inspectPriceReview(document, bc3Review);
    expect(plan).toMatchObject({
      required: [{ conceptId: id, price: '12.50', currency: 'EUR' }],
      blocked: [],
    });
    expect(() =>
      priceReview.confirmPriceReview(plan, [{ ...plan.required[0]!, price: '12.5' }]),
    ).toThrow(reviewError);
    expect(() =>
      priceReview.confirmPriceReview(plan, [{ ...plan.required[0]!, currency: 'USD' }]),
    ).toThrow(reviewError);
    expect(() => priceReview.confirmPriceReview(plan, [])).toThrow(reviewError);
    const exportReceipt = priceReview.confirmPriceReview(plan, plan.required);
    expect(
      decodeBytes(
        serializeBc3(document, { scope: bc3Review.scope, review: exportReceipt }).bytes,
        'ANSI',
      ),
    ).toContain('~C|ITEM|ud|Partida|12.50\\||0|');
    expect(() => buildSharedBudget(record, company, 'alice', 0, exportReceipt)).toThrow(
      reviewError,
    );
    const linkPlan = priceReview.inspectPriceReview(
      document,
      sharing.publicBudgetReviewContext(record, 'alice'),
    );
    const linkReceipt = priceReview.confirmPriceReview(linkPlan, linkPlan.required);
    const shared = buildSharedBudget(record, company, 'alice', 0, linkReceipt);
    expect(sharedBudgetView(shared).workItems[0]!.tasks[0]!.price).toBe(12.5);
    expect(() =>
      buildSharedBudget({ ...record, revision: 2 }, company, 'alice', 0, linkReceipt),
    ).toThrow(reviewError);
    expect(() => buildSharedBudget(record, company, 'bob', 0, linkReceipt)).toThrow(reviewError);
    expect(() => serializeBc3(document, { scope: bc3Review.scope, review: linkReceipt })).toThrow(
      reviewError,
    );
    expect(document).toEqual(original);
  });

  it.each(['price', 'layout', 'currency', 'scope', 'document', 'tree'] as const)(
    'rejects a stale receipt after changing %s',
    (change) => {
      let document = unreviewedDocument();
      const plan = priceReview.inspectPriceReview(document, bc3Review);
      const review = priceReview.confirmPriceReview(plan, plan.required);
      let scope = { ...bc3Review.scope, documentRevision: 1 as number };
      if (change === 'price') byCode(document, 'ITEM').prices[0] = '25';
      if (change === 'layout') document.header.priceLabels = ['VENTA'];
      if (change === 'currency') document.settings.currency = 'USD';
      if (change === 'scope') scope = { ...scope, documentRevision: 2 };
      if (change === 'document') document = structuredClone(document);
      if (change === 'tree') document.tree[0]!.quantity = '3';
      expect(() => serializeBc3(document, { scope, review })).toThrow(reviewError);
    },
  );

  it('lists deep missing evidence but cannot approve an ambiguous, copied or private-only price as PVP', () => {
    const source = structuredClone(legacyFixtures.nestedCostCopy);
    const root = byCode(source, 'ITEM');
    const leaf = byCode(source, 'LEAF');
    const copied = priceReview.inspectPriceReview(source, bc3Review);
    expect(copied.blocked).toEqual([{ conceptId: leaf.id }]);
    expect(copied.required).toEqual([]);
    expect(JSON.stringify(copied)).not.toContain('432187');
    expect(() => priceReview.confirmPriceReview(copied, [])).toThrow(reviewError);
    delete root.source;
    source.header.priceLabels = [];
    delete leaf.cost;
    leaf.prices = ['12.50'];
    expect(priceReview.inspectPriceReview(source, bc3Review).required).toEqual([
      { conceptId: leaf.id, price: '12.50', currency: 'EUR' },
    ]);
    leaf.prices.push('432187.65');
    const ambiguous = priceReview.inspectPriceReview(source, bc3Review);
    expect(ambiguous.blocked).toEqual([{ conceptId: leaf.id }]);
    expect(() => priceReview.confirmPriceReview(ambiguous, [])).toThrow(reviewError);
    source.header.priceLabels = ['COSTE'];
    leaf.prices = ['432187.65'];
    const privateOnly = priceReview.inspectPriceReview(source, bc3Review);
    expect(privateOnly.required).toEqual([]);
    expect(() =>
      priceReview.confirmPriceReview(privateOnly, [
        { conceptId: leaf.id, price: '432187.65', currency: 'EUR' },
      ]),
    ).toThrow(reviewError);
    expect(decodeBytes(serializeBc3(source).bytes, 'ANSI')).not.toContain('432187.65');
  });

  it('requires explicit evidence for zero and equal amounts, and preserves them from genuine inputs', () => {
    const legacy = unreviewedDocument('0');
    const legacyPlan = priceReview.inspectPriceReview(legacy, bc3Review);
    expect(legacyPlan.required[0]?.price).toBe('0');
    expect(() => serializeBc3(legacy)).toThrow(reviewError);
    const documented = addItem(
      createEmptyDocument('budget', { clientName: 'Cliente sintético' }),
      ROOT_CHAPTER_ID,
      { description: 'Partida', price: 12.5, cost: 12.5, quantity: 1 },
    ).document;
    expect(priceReview.inspectPriceReview(documented, bc3Review).required).toEqual([]);
    expect(sharedBudgetView(publish(documented)).workItems[0]!.tasks[0]!.price).toBe(12.5);
  });

  it('distinguishes an explicitly entered zero from a new item without a price', () => {
    const seed = createEmptyDocument('budget');
    const missing = addItem(seed, ROOT_CHAPTER_ID, {
      description: 'Partida',
      quantity: 1,
    }).document;
    const zero = addItem(seed, ROOT_CHAPTER_ID, {
      description: 'Partida',
      quantity: 1,
      price: 0,
    }).document;
    expect(byCode(missing, 'P0001').prices).toEqual([]);
    expect(byCode(missing, 'P0001').priceLabels).toBeUndefined();
    expect(byCode(zero, 'P0001')).toMatchObject({ prices: ['0'], priceLabels: [] });
    expect(decodeBytes(serializeBc3(zero).bytes, 'ANSI')).toContain('~C|P0001|m2|Partida|0\\|');
  });

  it('exports and publishes a new tagged copy when every priced level has its own verified provenance', () => {
    const source = parseBc3(
      minimalWork(
        [
          '~C|CAT##||Base|||0|',
          '~C|CAP#||Capitulo|||0|',
          '~C|ITEM|ud|Partida|||0|',
          '~C|COMP|ud|Componente|||0|',
          '~C|LEAF|ud|Material|432187.65\\12.50||0|',
          '~D|CAT##|CAP#\\1\\1\\|',
          '~D|CAP#|ITEM\\1\\1\\|',
          '~D|ITEM|COMP\\1\\1\\|',
          '~D|COMP|LEAF\\1\\2\\|',
        ],
        '~V|X|FIEBDC-3/2020|P|Base\\COSTE\\VENTA|ANSI||1|',
      ),
      { target: 'catalog' },
    ).document!;
    const { document: target } = parseBc3(
      minimalWork(['~C|R##||Obra|||0|', '~C|OLD|ud|Marcador|1||0|', '~D|R##|OLD\\1\\2\\|']),
      { target: 'budget' },
    );
    target!.business.clientName = 'Cliente sintético';
    const document = applyCatalogConcept(
      target!,
      target!.tree[0]!.id,
      source,
      byCode(source, 'ITEM').id,
    );
    expect(byCode(document, 'ITEM').source?.catalogConceptId).toBe(byCode(source, 'ITEM').id);
    expect(byCode(document, 'LEAF')).toMatchObject({
      priceLabels: ['VENTA'],
      prices: ['12.50'],
      cost: '432187.65',
    });
    const text = decodeBytes(serializeBc3(document).bytes, 'ANSI');
    expect(text).toContain('~C|R##||Obra|50.00\\|');
    expect(text).not.toMatch(/cost[eo]|432187|864375/i);
    const shared = publish(document);
    expect(shared.content).not.toMatch(/cost[eo]|432187|864375/i);
    expect(sharedBudgetView(shared).workItems[0]!.tasks[0]!.price).toBe(25);
  });
});

describe('work import (code page 850)', () => {
  const result = parseBc3(fixture('obra-mediciones-850.bc3'), {
    target: 'budget',
    today: '2026-02-01',
  });
  const document = result.document!;

  it('decodes 850 text and accepts the file with explicit warnings', () => {
    expect(errors(result)).toEqual([]);
    expect(codes(result)).toEqual(
      expect.arrayContaining(['global-percentages', 'extension-records']),
    );
    expect(document.kind).toBe('budget');
    expect(document.business).toMatchObject({ address: 'Reforma de vivienda', ivaRate: 0.21 });
    const waste = Object.values(document.concepts).find((concept) => concept.code === 'E03GES')!;
    expect(waste.summary).toBe('Gestión de residuos (contenedor 5 m³)');
  });

  it('keeps nested chapters, root items and measurement lines; totals match to the cent', () => {
    const workItems = projectWorkItems(document);
    expect(workItems.map((item) => [item.name, item.depth, item.tasks.length])).toEqual([
      ['Partidas sin capítulo', 0, 1],
      ['Demoliciones', 0, 0],
      ['Baño principal', 1, 1],
      ['Revestimientos', 0, 2],
    ]);
    const bath = workItems[2]!.tasks[0]!;
    expect(bath).toMatchObject({ quantity: 8.5, price: 9.79, measured: true, composed: true });
    const walls = workItems[3]!.tasks[0]!;
    expect(walls).toMatchObject({ quantity: 12.3, price: 39.07, measured: true });
    expect(workItems[3]!.tasks[1]).toMatchObject({ quantity: 2, measured: false, shared: true });
    const totals = calculateConstructionTotals(document);
    expect(totals.raw).toBe(651.36);
    expect(result.summary).toMatchObject({ declaredTotal: 651.36, computedTotal: 651.36 });
    expect(totals.iva).toBe(136.79);
    expect(totals.total).toBe(788.15);
  });

  it('round-trips export → import with the same structure, measurements and total', () => {
    const { exported, again } = reimport(document, 'budget');
    expect(errors(again)).toEqual([]);
    const text = decodeBytes(exported.bytes, 'ANSI');
    expect(text).toContain('~K|\\2\\2\\3\\2\\2\\2\\2\\EUR\\|0\\13\\6\\0\\21\\|');
    expect(text).toContain('~C|OBRA##||Reforma de vivienda|651.36\\||0|');
    expect(text).toContain('~M|02#\\E02ALI|2\\1\\|12.3|3\\a*b*d\\2\\2.5\\\\2.46\\||');
    expect(projectWorkItems(again.document!)).toEqual(projectWorkItems(document));
    expect(calculateConstructionTotals(again.document!).raw).toBe(651.36);
    const third = reimport(again.document!, 'budget');
    expect(third.exported.bytes).toEqual(exported.bytes);
  });

  it('imports the same work as a template', () => {
    const template = parseBc3(fixture('obra-mediciones-850.bc3'), { target: 'template' });
    expect(template.document?.kind).toBe('template');
  });
});

describe('rejections and diagnostics', () => {
  it('rejects certifications and database updates', () => {
    const cert = parseBc3(fixture('certificacion.bc3'), { target: 'budget' });
    expect(cert.document).toBeNull();
    expect(errors(cert)[0]).toMatchObject({ code: 'unsupported-information-type' });
    const update = parseBc3(ansi('~V|X|FIEBDC-3/2020|P|T|ANSI||4|\r\n'), { target: 'catalog' });
    expect(errors(update)[0]!.message).toContain('actualización');
  });

  it('rejects empty, truncated, headerless and unknown charset files', () => {
    expect(errors(parseBc3(new Uint8Array(), { target: 'catalog' }))[0]!.code).toBe('empty-file');
    const bytes = fixture('obra-mediciones-850.bc3');
    const truncated = parseBc3(bytes.subarray(0, 700), { target: 'budget' });
    expect(truncated.document).toBeNull();
    expect(codes(truncated)).toContain('truncated-file');
    expect(codes(parseBc3(ansi('~C|A||x|1||0|\r\n'), { target: 'catalog' }))).toContain(
      'missing-header',
    );
    expect(
      codes(parseBc3(ansi('~V|X|FIEBDC-3/2020|P|T|KOI8|x|1|\r\n'), { target: 'catalog' })),
    ).toContain('unsupported-character-set');
  });

  it('refuses a price base as a budget', () => {
    const result = parseBc3(fixture('base-precios-ansi.bc3'), { target: 'budget' });
    expect(errors(result)[0]!.code).toBe('kind-mismatch');
  });

  it('avisa, sin bloquear, cuando el total declarado no cuadra con sus partidas', () => {
    const bytes = minimalWork([
      '~C|R##||Obra|100.00||0|',
      '~C|C1#||Cap|||0|',
      '~C|P1|m2|Partida|10.00||0|',
      '~D|R##|C1#\\1\\1\\|',
      '~D|C1#|P1\\1\\3\\|',
    ]);
    const result = parseBc3(bytes, { target: 'budget' });
    // BG-016: se importa con los precios del archivo y el desfase queda como aviso.
    expect(result.document).not.toBeNull();
    expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(result.diagnostics.find((item) => item.code === 'total-mismatch')?.severity).toBe(
      'warning',
    );
    expect(result.summary).toMatchObject({ declaredTotal: 100, computedTotal: 30 });
  });

  it('usa el precio declarado de una partida en vez de recalcular su descomposición', () => {
    const bytes = minimalWork([
      '~C|R##||Obra|||0|',
      '~C|C1#||Cap|||0|',
      '~C|MO|h|Oficial|20.00||1|',
      // El archivo declara 9.03 aunque su descomposición sume 10.00.
      '~C|P1|m2|Partida|9.03||0|',
      '~D|R##|C1#\\1\\1\\|',
      '~D|C1#|P1\\1\\1\\|',
      '~D|P1|MO\\1\\0.5\\|',
    ]);
    const result = parseBc3(bytes, { target: 'budget' });
    expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(result.summary.computedTotal).toBe(9.03);
    expect(codes(result)).toContain('price-mismatch');
  });

  it('blocks unknown references, invalid numbers, duplicates and structural records', () => {
    const result = parseBc3(
      minimalWork([
        '~C|R##||Obra|||0|',
        '~C|C1#||Cap|||0|',
        '~C|C1#||Repetido|||0|',
        '~C|P1|m2|Partida|abc||0|',
        '~D|R##|C1#\\1\\1\\|',
        '~D|C1#|P1\\1\\2\\FALTA\\1\\1\\|',
        '~B|P1|P2|',
      ]),
      { target: 'budget' },
    );
    expect(result.document).toBeNull();
    expect(codes(result)).toEqual(
      expect.arrayContaining([
        'duplicate-concept',
        'invalid-number',
        'unknown-concept-reference',
        'unsupported-record',
      ]),
    );
  });

  it('multiplica la medición por el factor del ~D y lo conserva al exportar', () => {
    // Caso real: 1,3 de esponjamiento sobre los m³ de tierras medidos.
    const bytes = minimalWork([
      '~C|R##||Obra|||0|',
      '~C|C1#||Cap|||0|',
      '~C|P1|m3|Transporte de tierras|10.00||0|',
      '~D|R##|C1#\\1\\1\\|',
      '~D|C1#|P1\\1.3\\100\\|',
      '~M|C1#\\P1|1\\1\\|100|\\Desmonte\\1\\100\\\\\\|',
    ]);
    const result = parseBc3(bytes, { target: 'budget' });
    expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    // 1,3 × 100 m³ × 10 €
    expect(result.summary.computedTotal).toBe(1300);
    const exported = serializeBc3(result.document!, { today: '2026-02-01' });
    expect(new TextDecoder('windows-1252').decode(exported.bytes)).toContain('P1\\1.3\\100\\');
    // Y al volver a importarlo sigue valiendo lo mismo.
    const again = parseBc3(exported.bytes, { target: 'budget', today: '2026-02-01' });
    expect(again.summary.computedTotal).toBe(1300);
  });

  it('avisa y usa la medición declarada cuando sus líneas no suman lo mismo', () => {
    const result = parseBc3(
      minimalWork([
        '~C|R##||Obra|||0|',
        '~C|C1#||Cap|||0|',
        '~C|P1|m2|Partida|10||0|',
        '~D|R##|C1#\\1\\1\\|',
        '~D|C1#|P1\\1\\6\\|',
        '~M|C1#\\P1|1\\1\\|6|\\a\\2\\3\\\\\\\\b\\2\\\\\\\\|',
      ]),
      { target: 'budget' },
    );
    // BG-016: la medición declarada (6) manda sobre la suma de sus líneas (10).
    expect(codes(result)).toContain('measurement-mismatch');
    expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(result.document).not.toBeNull();
    expect(result.summary.computedTotal).toBe(60);
  });

  it('blocks chapters multiplied by a yield', () => {
    const result = parseBc3(
      minimalWork([
        '~C|R##||Obra|||0|',
        '~C|C1#||Cap|||0|',
        '~C|P1|m2|Partida|10||0|',
        '~D|R##|C1#\\1\\2\\|',
        '~D|C1#|P1\\1\\1\\|',
      ]),
      { target: 'budget' },
    );
    expect(codes(result)).toContain('invalid-structure');
  });

  it('accepts UTF-8 with BOM, 437 text and records split over CRLF lines', () => {
    const body = '~V|X|FIEBDC-3/2020|P|Año|UTF-8||1|\r\n~C|A|ud|Caña|1.5||0|\r\n';
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(body)]);
    const utf = parseBc3(bom, { target: 'catalog' });
    expect(errors(utf)).toEqual([]);
    expect(utf.document!.header.title).toBe('Año');
    const dos = new Uint8Array([
      ...ansi('~V|X|FIEBDC-3/98|P|Ba'),
      0xa4,
      ...ansi('o|437||1|\r\n~C|A|ud|Peque'),
      0xa4,
      ...ansi('o\r\n tabique|2||0|\r\n\u001agarbage'),
    ]);
    const parsed = parseBc3(dos, { target: 'catalog' });
    expect(errors(parsed)).toEqual([]);
    expect(parsed.document!.header.title).toBe('Baño');
    expect(Object.values(parsed.document!.concepts).map((concept) => concept.summary)).toContain(
      'Pequeño tabique',
    );
  });
});

describe('export of app documents', () => {
  it('sanitizes reserved characters and warns about non-FIEBDC data', () => {
    const result = parseBc3(fixture('obra-mediciones-850.bc3'), { target: 'budget' });
    const document = result.document!;
    const concept = Object.values(document.concepts).find((item) => item.code === 'E03GES')!;
    concept.summary = 'Contenedor | 5 m³ ~ grande \\ 漢';
    concept.cost = '50';
    document.business.clientName = 'Ana';
    const { bytes, warnings } = serializeBc3(document);
    expect(warnings.join(' ')).toMatch(/reservados/);
    expect(warnings.join(' ')).toMatch(/cliente/);
    expect(warnings.join(' ')).toMatch(/costes internos/);
    expect(warnings.join(' ')).toMatch(/ANSI/);
    const again = parseBc3(bytes, { target: 'budget' });
    expect(errors(again)).toEqual([]);
    expect(
      Object.values(again.document!.concepts).find((item) => item.code === 'E03GES')!.summary,
    ).toBe('Contenedor / 5 m³ - grande / ?');
    expect(Object.values(again.document!.concepts).some((item) => item.cost !== undefined)).toBe(
      false,
    );
  });
});
