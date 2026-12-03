import type { StarterChapter } from '../version.js';

export const VEN = {
  id: 'ventilacion',
  code: 'VEN#',
  name: 'Ventilación',
  items: [
    {
      code: 'VEN010',
      summary: 'Desmontaje de extractor o unidad de ventilación existente',
      unit: 'ud',
      price: 64,
      cost: 41,
      longText:
        'Desconexión y acopio del equipo; sin desmontaje de red, transporte ni gestión de residuos.',
      measurement: 'Por equipo retirado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN020',
      summary: 'Extractor puntual de baño con antirretorno',
      unit: 'ud',
      price: 117,
      cost: 79,
      longText:
        'Suministro y montaje en hueco y toma existentes; sin perforación, nuevo conducto ni puesta en marcha del conjunto.',
      measurement: 'Por extractor instalado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN030',
      summary: 'Suministro de recuperador de calor de hasta 300 m³/h',
      unit: 'ud',
      price: 1130,
      cost: 847,
      longText:
        'Unidad para doble flujo con filtros iniciales; sin red, soportes, montaje ni ajuste de caudales.',
      measurement:
        'Por unidad suministrada; caudal nominal de hasta 300 m³/h según ficha del equipo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN040',
      summary: 'Montaje de recuperador de calor',
      unit: 'ud',
      price: 249,
      cost: 169,
      longText:
        'Suministro de soportes estándar de fijación y montaje del recuperador, con conexión a extremos de aire, toma eléctrica y punto de condensados ya preparados. Sin equipo, anclajes especiales, red, codos, transiciones, tendido de descarga de condensados ni puesta en marcha.',
      measurement: 'Por recuperador montado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN050',
      summary: 'Conducto de ventilación circular sin aislamiento hasta Ø160 mm',
      unit: 'ml',
      price: 31,
      cost: 20.5,
      longText:
        'Suministro y montaje de tramos rectos con uniones y fijaciones ordinarias; sin codos, transiciones, derivaciones, terminales ni aislamiento.',
      measurement: 'Por eje de tramos rectos instalados de hasta 160 mm de diámetro nominal.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN060',
      summary: 'Conducto de ventilación circular aislado hasta Ø160 mm',
      unit: 'ml',
      price: 48,
      cost: 33,
      longText:
        'Suministro y montaje de tramos rectos con aislamiento incorporado y fijaciones ordinarias; sin codos, transiciones, derivaciones ni terminales. No añadir aislamiento por separado para el mismo tramo.',
      measurement:
        'Por eje del tramo recto aislado instalado; no medir también como conducto no aislado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN070',
      summary: 'Derivación de ventilación circular hasta Ø160 mm',
      unit: 'ud',
      price: 34,
      cost: 23,
      longText:
        'Suministro y montaje de pieza de derivación; sin terminales ni tramos rectos asociados.',
      measurement: 'Por derivación colocada; excluir su longitud del conteo de tramos rectos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN080',
      summary: 'Boca interior de impulsión o extracción de aire',
      unit: 'ud',
      price: 42,
      cost: 27,
      longText:
        'Suministro y montaje de boca regulable en extremo preparado; caudal de servicio se ajusta aparte.',
      measurement: 'Por boca de renovación instalada, no por estancia.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN090',
      summary: 'Terminal exterior de toma o descarga de ventilación',
      unit: 'ud',
      price: 69,
      cost: 46,
      longText:
        'Suministro y montaje en paso preparado; sin conducto, perforación ni impermeabilización de la envolvente.',
      measurement: 'Por terminal exterior instalado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN100',
      summary: 'Limpieza accesible de conductos de ventilación',
      unit: 'ml',
      price: 12.3,
      cost: 8.7,
      longText:
        'Limpieza de red existente accesible; sin sustitución de conductos, filtros ni apertura y reposición de techos.',
      measurement: 'Por eje de conducto efectivamente limpiado, una sola vez por tramo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN110',
      summary: 'Puesta en marcha de equipo de ventilación',
      unit: 'ud',
      price: 81,
      cost: 53,
      longText:
        'Arranque y comprobación operativa del equipo montado; no incluye medición de caudales en bocas.',
      measurement: 'Por equipo arrancado; no repetir si ya se incluye en el montaje contratado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'VEN120',
      summary: 'Medición y ajuste de caudal en boca de ventilación',
      unit: 'ud',
      price: 26,
      cost: 17.5,
      longText:
        'Medición en terminal, ajuste y anotación del resultado; sin arranque de equipo, reparación ni certificación.',
      measurement: 'Por boca medida y ajustada; no por cada lectura de comprobación.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
