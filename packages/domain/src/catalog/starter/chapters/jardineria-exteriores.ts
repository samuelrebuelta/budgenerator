import type { StarterChapter } from '../version.js';

export const JAR = {
  id: 'jardineria-exteriores',
  code: 'JAR#',
  name: 'Jardinería y exteriores',
  items: [
    {
      code: 'JAR010',
      summary: 'Desbroce de superficie ajardinada',
      unit: 'm2',
      price: 4.4,
      cost: 3.15,
      longText:
        'Corte y recogida de vegetación baja con acopio; sin tala, destoconado ni transporte.',
      measurement: 'Por superficie realmente intervenida medida en planta.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR020',
      summary: 'Arranque de arbusto con cepellón',
      unit: 'ud',
      price: 31,
      cost: 21,
      longText:
        'Extracción y acopio de arbusto de hasta 1,5 m de altura; sin retirada de árboles ni traslado a gestor.',
      measurement: 'Por arbusto retirado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR030',
      summary: 'Carga y transporte de restos vegetales acopiados',
      unit: 'm3',
      price: 52,
      cost: 37,
      longText:
        'Retirada de restos vegetales separados y entrega en destino previsto; no incluye escombros ni tierras.',
      measurement: 'Por volumen suelto efectivamente cargado, sin repetir acopios intermedios.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR040',
      summary: 'Excavación de conformación de jardín',
      unit: 'm3',
      price: 28,
      cost: 19.8,
      longText:
        'Excavación de conformación hasta cota de subrasante, antes del aporte de tierra vegetal u otras capas, con acopio en parcela. Sin zanjas, aportes, perfilado fino independiente ni transporte fuera de obra.',
      measurement:
        'Por volumen excavado en banco entre terreno existente y subrasante ejecutada; no medir hasta la cota final con aportes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR050',
      summary: 'Perfilado de terreno para zona verde',
      unit: 'm2',
      price: 5.35,
      cost: 3.8,
      longText:
        'Afinado independiente de subrasante con material disponible, antes de los aportes; sin excavación de conformación, aporte, extendido ni nivelación de tierra vegetal.',
      measurement:
        'Por superficie neta afinada como operación independiente; no sumar si ese afinado está incluido en la preparación o el acabado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR060',
      summary: 'Aporte y extendido de tierra vegetal',
      unit: 'm3',
      price: 46,
      cost: 33,
      longText:
        'Suministro, extendido y nivelación de la capa aportada de tierra vegetal sobre subrasante preparada; sin excavación o afinado independiente de esa subrasante, césped ni riego.',
      measurement:
        'Por volumen de capa extendida, a partir de superficie neta y espesor medio ejecutado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR070',
      summary: 'Plantación de árbol joven con tutor',
      unit: 'ud',
      price: 169,
      cost: 115,
      longText:
        'Árbol con cepellón de hasta 40 cm, apertura de hoyo, tutor y primer riego manual; sin sistema de riego.',
      measurement: 'Por árbol plantado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR080',
      summary: 'Plantación de arbusto en contenedor de hasta 5 L',
      unit: 'ud',
      price: 24.8,
      cost: 16.4,
      longText:
        'Suministro de arbusto, plantación y primer riego manual; sin acolchado ni riego permanente.',
      measurement: 'Por planta colocada fuera de tramos medidos como seto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR090',
      summary: 'Formación de seto en línea de tres plantas por metro',
      unit: 'ml',
      price: 48,
      cost: 33,
      longText:
        'Suministro y plantación de tres ejemplares por metro y primer riego manual; sin goteo ni acolchado.',
      measurement: 'Por eje neto de seto plantado; no contar de nuevo los ejemplares por unidad.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR100',
      summary: 'Siembra de césped natural',
      unit: 'm2',
      price: 8.6,
      cost: 5.6,
      longText:
        'Semilla, reparto y asentado sobre terreno preparado; sin tierra vegetal, riego ni mantenimiento posterior.',
      measurement: 'Por superficie neta sembrada; alternativa al césped en rollos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR110',
      summary: 'Colocación de césped natural en rollos',
      unit: 'm2',
      price: 16.2,
      cost: 11.1,
      longText:
        'Suministro y colocación sobre terreno preparado; sin movimiento de tierras ni instalación de riego.',
      measurement: 'Por superficie neta cubierta, sin recortes ni desperdicio.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR120',
      summary: 'Colocación de césped artificial sobre base preparada',
      unit: 'm2',
      price: 32.8,
      cost: 22.6,
      longText:
        'Suministro y colocación con juntas y fijación perimetral; sin base granular, saneo ni drenaje enterrado.',
      measurement: 'Por superficie neta revestida; no medir la parte sobrante del rollo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR130',
      summary: 'Acolchado orgánico de parterre de 5 cm',
      unit: 'm2',
      price: 9.1,
      cost: 6.2,
      longText:
        'Suministro y extendido de capa orgánica; sin malla, plantación ni sistema de riego.',
      measurement:
        'Por superficie neta de parterre efectivamente cubierta con el espesor indicado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR140',
      summary: 'Poda de mantenimiento de arbustos accesibles',
      unit: 'h',
      price: 44,
      cost: 29,
      longText: 'Poda a nivel de suelo y acopio local; sin trabajos en altura, tala ni transporte.',
      measurement: 'Por hora de operario dedicada a la intervención.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR150',
      summary: 'Base granular compactada de jardín de 10 cm',
      unit: 'm2',
      price: 20.5,
      cost: 14.8,
      longText:
        'Suministro, extendido y compactación de árido en subrasante preparada; sin excavación, drenaje ni pavimento.',
      measurement: 'Por superficie neta de capa ejecutada con el espesor indicado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR160',
      summary: 'Adoquín exterior sobre cama de asiento',
      unit: 'm2',
      price: 54,
      cost: 38.5,
      longText:
        'Suministro de adoquín, cama de asiento, colocación y rejuntado; no incluye subbase granular ni bordillo.',
      measurement: 'Por superficie neta pavimentada, sin recortes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR170',
      summary: 'Sendero peatonal de grava de 5 cm',
      unit: 'm2',
      price: 24.5,
      cost: 16.9,
      longText:
        'Suministro de grava y separador y extendido sobre base preparada; sin bordillo ni drenaje enterrado.',
      measurement: 'Por superficie neta terminada de sendero con el espesor indicado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR180',
      summary: 'Borde de separación de jardín',
      unit: 'ml',
      price: 18.6,
      cost: 12.6,
      longText:
        'Suministro y colocación de pieza de borde en apoyo preparado; sin formar canaleta ni contener un desnivel estructural.',
      measurement: 'Por eje de borde colocado, descontando interrupciones.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR190',
      summary: 'Solera exterior peatonal de hormigón de 10 cm',
      unit: 'm2',
      price: 43,
      cost: 31.5,
      longText:
        'Suministro y ejecución de capa sobre base preparada con acabado sencillo; sin base granular ni revestimiento superior.',
      measurement:
        'Por superficie neta vertida a espesor indicado; no usar como partida estructural.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'JAR200',
      summary: 'Reposición puntual de planta de parterre',
      unit: 'ud',
      price: 20.7,
      cost: 13.9,
      longText:
        'Suministro y colocación de planta pequeña en hueco vacío; sin arranque previo, renovación general del suelo ni red de riego.',
      measurement: 'Por planta repuesta; alternativa a plantación nueva para la misma posición.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
