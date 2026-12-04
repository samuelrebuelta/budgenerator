import type { StarterChapter } from '../version.js';

export const CUB = {
  id: 'cubiertas-impermeabilizacion',
  code: 'CUB#',
  name: 'Cubiertas e impermeabilización',
  items: [
    {
      code: 'CUB010',
      summary: 'Levantado de cobertura de teja',
      unit: 'm2',
      price: 18.9,
      cost: 12.8,
      longText:
        'Retirada de teja y acopio en obra; sin desmontar estructura o lámina inferior ni transportar residuos.',
      measurement: 'Por superficie desarrollada del faldón realmente levantada, neta de huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB020',
      summary: 'Retirada de lámina impermeable de una capa en cubierta plana',
      unit: 'm2',
      price: 14.2,
      cost: 9.6,
      longText:
        'Retirada y acopio de una sola capa impermeable de cubierta plana; no cubre el levantado de un sistema bicapa completo, pavimento, aislamiento, soporte ni transporte.',
      measurement:
        'Por m² de paño efectivamente levantado, sin sumar solapes ni multiplicar por capas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB030',
      summary: 'Retirada de aislamiento de cubierta',
      unit: 'm2',
      price: 12.4,
      cost: 8.1,
      longText:
        'Levantado de placas sueltas o fijadas accesibles y acopio; sin tratamiento especial de residuos ni transporte.',
      measurement: 'Por superficie neta de aislamiento retirado; espesor según alcance acordado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB040',
      summary: 'Preparación superficial de soporte para impermeabilizar',
      unit: 'm2',
      price: 8.6,
      cost: 5.7,
      longText:
        'Barrido, raspado de restos sueltos y resanes menores; sin recrecido ni imprimación propia del sistema de lámina.',
      measurement:
        'Por superficie neta preparada; solo si la preparación no está incluida en la aplicación.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB050',
      summary: 'Recrecido de pendientes de cubierta de hasta 60 mm medios',
      unit: 'm2',
      price: 25.6,
      cost: 17.8,
      longText:
        'Suministro y extendido de mortero para formar pendientes; no incluye lámina ni acabado de tránsito.',
      measurement: 'Por superficie neta ejecutada en planta; espesor medio máximo de 60 mm.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB060',
      summary: 'Impermeabilización horizontal con lámina bituminosa bicapa',
      unit: 'm2',
      price: 38.9,
      cost: 27.5,
      longText:
        'Suministro y colocación de imprimación y ambas láminas; sin petos, pasantes, aislamiento ni protección superior.',
      measurement:
        'Por superficie horizontal neta del sistema terminado, sin multiplicar por capas ni sumar solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB070',
      summary: 'Impermeabilización líquida de terraza en paños horizontales',
      unit: 'm2',
      price: 34.2,
      cost: 22.9,
      longText:
        'Aplicación de sistema líquido con imprimación y refuerzos generales del paño; sin petos, sumideros ni acabado transitable independiente.',
      measurement:
        'Por superficie neta impermeabilizada; alternativa a la lámina en el mismo paño.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB080',
      summary: 'Remonte impermeable en peto de hasta 30 cm',
      unit: 'ml',
      price: 19.7,
      cost: 13.2,
      longText:
        'Banda de encuentro y remate superior compatible con el sistema del paño; no incluye albardilla.',
      measurement:
        'Por longitud de encuentro ejecutada dentro de la altura indicada; no sumar su superficie al paño horizontal.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB090',
      summary: 'Sellado de pasante o resellado de sumidero conservado',
      unit: 'ud',
      price: 55,
      cost: 36,
      longText:
        'Manguito o pieza compatible con refuerzo local para sellar un pasante, o resellado local de la unión a la membrana de un sumidero que se conserva. Sin instalar el elemento pasante, sustituir el sumidero ni repetir la unión a la membrana ya incluida al instalar un sumidero nuevo.',
      measurement:
        'Por unión efectivamente sellada; no medir también en CUB180 para esa misma unión.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB100',
      summary: 'Aislamiento independiente de cubierta plana de 80 mm',
      unit: 'm2',
      price: 29.5,
      cost: 20.2,
      longText:
        'Suministro y colocación de placas resistentes a humedad; sin membrana ni acabado, no aplicable a paneles o sistemas que ya aportan esta capa.',
      measurement: 'Por superficie neta cubierta por las placas, sin recortes ni desperdicio.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB110',
      summary: 'Protección de grava para cubierta plana',
      unit: 'm2',
      price: 17.3,
      cost: 12.4,
      longText:
        'Suministro y extendido de grava con capa separadora; sin lámina, aislamiento ni elevación extraordinaria.',
      measurement:
        'Por superficie neta protegida; alternativa a pavimento sobre apoyos en el mismo paño.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB120',
      summary: 'Pavimento de cubierta sobre soportes regulables',
      unit: 'm2',
      price: 75,
      cost: 54,
      longText:
        'Suministro y colocación de piezas y pedestales sobre soporte preparado; sin aislamiento, lámina ni pendientes.',
      measurement:
        'Por superficie neta de acabado colocado; no incluir juntas abiertas como partidas separadas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB130',
      summary: 'Lámina bajo teja de faldón inclinado',
      unit: 'm2',
      price: 18.3,
      cost: 12.6,
      longText:
        'Suministro y tendido de lámina secundaria sobre base preparada; no incluye nueva teja, rastreles ni aislamiento.',
      measurement: 'Por superficie inclinada neta revestida; solapes incluidos en la unidad.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB140',
      summary: 'Cobertura de teja cerámica sobre rastreles',
      unit: 'm2',
      price: 61,
      cost: 42,
      longText:
        'Suministro y colocación de tejas y rastreles; sin desmontaje, lámina inferior, aislamiento ni remates lineales.',
      measurement: 'Por superficie desarrollada neta del faldón cubierto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB150',
      summary: 'Cobertura inclinada con panel aislado de 40 mm',
      unit: 'm2',
      price: 76,
      cost: 56,
      longText:
        'Suministro y fijación de panel sobre apoyos existentes; incluye el núcleo aislante, sin estructura ni remates lineales.',
      measurement:
        'Por superficie desarrollada neta de panel instalado; no sumar una partida por su núcleo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB160',
      summary: 'Remate metálico de borde de cubierta',
      unit: 'ml',
      price: 29.4,
      cost: 20.7,
      longText:
        'Suministro y fijación de perfil de borde; sin reconstruir soporte, impermeabilizar peto ni incluir sellados de fachada.',
      measurement: 'Por longitud visible instalada, sin duplicar encuentros o solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB170',
      summary: 'Remate de cumbrera para cobertura de teja',
      unit: 'ml',
      price: 38,
      cost: 26,
      longText:
        'Colocación de piezas y cierre compatible sobre cobertura nueva o existente; no incluye tejas ordinarias del faldón.',
      measurement: 'Por eje de cumbrera terminada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB180',
      summary: 'Sumidero de cubierta con unión a impermeabilización',
      unit: 'ud',
      price: 107,
      cost: 75,
      longText:
        'Suministro, colocación y unión local a la membrana de sumidero nuevo, hasta salida preparada. Sin retirada del sumidero anterior, tubería aguas abajo ni resellado de sumidero conservado; no valorar aparte el sellado de la unión a la membrana ya incluida.',
      measurement: 'Por sumidero nuevo instalado, con su unión a la membrana contada una sola vez.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB190',
      summary: 'Canalón exterior de cubierta',
      unit: 'ml',
      price: 39,
      cost: 28.5,
      longText:
        'Suministro y montaje de canalón con soportes y juntas; sin bajante ni red de suelo.',
      measurement: 'Por longitud útil instalada medida a eje del canalón.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB200',
      summary: 'Bajante pluvial exterior desde cubierta',
      unit: 'ml',
      price: 31,
      cost: 21.7,
      longText:
        'Suministro y montaje de conducción vertical, fijaciones y uniones hasta punto preparado; sin colector enterrado ni evacuación interior.',
      measurement: 'Por longitud a eje de la bajante exterior instalada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB210',
      summary: 'Prueba de estanqueidad de paño impermeabilizado',
      unit: 'ud',
      price: 146,
      cost: 103,
      longText:
        'Comprobación controlada de un sector delimitado con método compatible con el soporte y registro de incidencias; sin reparación ni certificación.',
      measurement: 'Por sector ensayado, no por cada punto observado ni por cada día.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CUB220',
      summary: 'Retirada de impermeabilización bicapa completa en cubierta plana',
      unit: 'm2',
      price: 22.4,
      cost: 15.2,
      longText:
        'Levantado de las dos láminas del sistema y acopio en obra; sin retirar pavimento, aislamiento o soporte, ni incluir transporte. Alternativa a retirar solo una capa impermeable en el mismo paño.',
      measurement:
        'Por m² efectivo de sistema bicapa retirado, medido una vez por paño, sin sumar capas ni solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
