import { AIS } from './chapters/aislamiento.js';
import { ALB } from './chapters/albanileria.js';
import { BAN } from './chapters/banos.js';
import { MAD } from './chapters/carpinteria-madera.js';
import { MET } from './chapters/carpinteria-metalica-pvc.js';
import { CER } from './chapters/cerrajeria.js';
import { CLI } from './chapters/climatizacion.js';
import { COC } from './chapters/cocinas.js';
import { CUB } from './chapters/cubiertas-impermeabilizacion.js';
import { DEM } from './chapters/demoliciones.js';
import { ELE } from './chapters/electricidad.js';
import { SOL } from './chapters/energia-solar.js';
import { EVA } from './chapters/evacuacion-interior.js';
import { FAC } from './chapters/fachadas.js';
import { FON } from './chapters/fontaneria.js';
import { JAR } from './chapters/jardineria-exteriores.js';
import { PAM } from './chapters/pavimentos-madera.js';
import { PIN } from './chapters/pintura.js';
import { PLA } from './chapters/pladur-techos.js';
import { PRE } from './chapters/previos-auxiliares.js';
import { RIE } from './chapters/riego-drenaje-jardin.js';
import { SUA } from './chapters/suelos-alicatados.js';
import { VEN } from './chapters/ventilacion.js';
import { STARTER_TRADES } from './trades.js';
import type { StarterChapter, StarterDataset } from './version.js';

const chaptersByCode = {
  PRE,
  DEM,
  ALB,
  PLA,
  AIS,
  ELE,
  FON,
  EVA,
  CLI,
  VEN,
  SOL,
  MAD,
  MET,
  CER,
  COC,
  BAN,
  PAM,
  SUA,
  PIN,
  CUB,
  FAC,
  JAR,
  RIE,
} satisfies Record<string, StarterChapter>;
type ChapterPrefix = keyof typeof chaptersByCode;
const prefixes = Object.keys(chaptersByCode) as ChapterPrefix[];
const chapters = prefixes.map((prefix) => chaptersByCode[prefix]);

// For each trade: true selects a full chapter; a string lists the allowed code suffixes.
type TradeScope = Partial<Record<ChapterPrefix, true | string>>;
const roomPrep = '010 020 030 040 090 100';
const roomPaint = '010 020 030 050 070 080 090';
const roomElectrical =
  '010 020 040 050 060 070 080 090 100 110 170 180 200 210 220 230 300 330 340';
const roomWater = '010 020 030 040 050 060 070';

const scopes: Readonly<Record<string, TradeScope>> = {
  albanileria: {
    ALB: true,
    PRE: '020 040 050 080 090',
    DEM: '010 020 030 040 070 120 130 140 190',
  },
  electricidad: { ELE: true },
  fontaneria: { FON: true, EVA: true },
  'carpinteria-madera': { MAD: true, PAM: true, DEM: '080', SUA: '030' },
  'carpinteria-metalica-pvc': { MET: true },
  pintura: { PIN: true, PRE: '020 030 060 070 080' },
  'pladur-techos': {
    PLA: true,
    DEM: '090 100 110 170',
    AIS: '010 020 030 090 100 110 120 130 160',
  },
  climatizacion: { CLI: true, VEN: true },
  cocinas: {
    COC: true,
    PRE: roomPrep,
    DEM: '010 030 040 070 120 130 150 180',
    ALB: '020 030 060 070 080 120 190',
    ELE: `${roomElectrical} 130 150 160 240 250`,
    FON: `${roomWater} 090 100 140 190`,
    EVA: '010 020 050 070 100 120 130 160',
    SUA: '010 020 030 040 050 060 080 090 100 130 140 150 170 200 210 220',
    PIN: roomPaint,
  },
  banos: {
    BAN: true,
    PRE: roomPrep,
    DEM: '010 030 040 070 120 130 160',
    ALB: '020 030 060 070 080 110 120 170 190',
    ELE: `${roomElectrical} 290`,
    FON: `${roomWater} 080 100 110 120 130 190`,
    EVA: '010 020 030 050 060 080 090 110 120 130 150 170 180',
    SUA: '010 020 030 040 050 060 070 080 090 100 130 140 150 170 200 210 220',
    PIN: roomPaint,
    VEN: '010 020',
  },
  'suelos-alicatados': { SUA: true, DEM: '010 030 040 050 070 130', ALB: '020 120 200' },
  'cubiertas-impermeabilizacion': { CUB: true, AIS: '140 150 160' },
  'energia-solar': {
    SOL: '010 020 030 040 050 060 070 080 090 100 110 120 130 140 200',
    ELE: '130 270 280 300 310 320',
  },
  cerrajeria: { CER: true },
  'jardineria-exteriores': { JAR: true, RIE: true },
};

/** Review candidate, selectable only in an explicitly opted-in local web demo. */
export const DEMO_STARTER_DATASET_V2: StarterDataset = {
  kind: 'demo',
  version: 2,
  reference: '2026-11-29',
  chapters,
  trades: STARTER_TRADES.map((trade) => {
    if (trade.id === 'reformas-integrales')
      return { ...trade, chapterIds: chapters.map(({ id }) => id) };

    const scope = scopes[trade.id]!;
    const selected = prefixes.filter((prefix) => scope[prefix] !== undefined);
    const allowlists = selected.flatMap((prefix) => {
      const suffixes = scope[prefix];
      return typeof suffixes === 'string'
        ? [
            [
              chaptersByCode[prefix].id,
              suffixes.split(' ').map((suffix) => `${prefix}${suffix}`),
            ] as const,
          ]
        : [];
    });
    return {
      ...trade,
      chapterIds: selected.map((prefix) => chaptersByCode[prefix].id),
      ...(allowlists.length ? { itemCodesByChapter: Object.fromEntries(allowlists) } : {}),
    };
  }),
};
