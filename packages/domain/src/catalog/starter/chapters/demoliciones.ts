import type { StarterChapter } from '../version.js';

export const DEM = {
  id: 'demoliciones',
  code: 'DEM#',
  name: 'Demoliciones',
  items: [
    {
      code: 'DEM010',
      summary: 'Retirada de pavimento cerámico interior',
      unit: 'm2',
      price: 18.6,
      cost: 12.35,
      longText: 'Levantado y acopio en obra; sin transporte a gestor.',
      measurement: 'Superficie neta de pavimento cerámico levantado, medida en planta.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'DEM020',
      summary: 'Demolición de tabique cerámico no portante',
      unit: 'm2',
      price: 26.4,
      cost: 19.8,
      longText: 'Demolición manual y acopio en obra; sin transporte a gestor.',
      measurement:
        'Longitud por altura del tabique demolido; deducir huecos y no contar ambas caras.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'DEM030',
      summary: 'Transporte y gestión de escombro cerámico',
      unit: 'm3',
      price: 69,
      cost: 53.5,
      longText: 'Retirada del escombro acopiado y entrega a gestor autorizado.',
      measurement:
        'Volumen suelto de escombro cerámico segregado entregado a gestor autorizado, sin huecos del recipiente; no repetir la retirada, el transporte ni la entrega del mismo volumen en otra partida.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'DEM040',
      summary: 'Retirada de alicatado de pared',
      unit: 'm2',
      price: 16.4,
      cost: 10.9,
      longText:
        'Picado de piezas cerámicas y acopio en obra; sin retirar enfoscado ni transportar a gestor.',
      measurement: 'Superficie neta de pared desalicatada, deducidos huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM050',
      summary: 'Levantado de pavimento vinílico adherido',
      unit: 'm2',
      price: 12.8,
      cost: 8.4,
      longText:
        'Retirada de revestimiento flexible y acopio en obra; sin decapado de adhesivo ni gestión externa.',
      measurement: 'Superficie neta levantada, medida en planta.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM070',
      summary: 'Retirada de rodapié cerámico',
      unit: 'ml',
      price: 5.2,
      cost: 3.6,
      longText: 'Picado de rodapié y acopio en obra; sin repaso de pared ni gestión externa.',
      measurement: 'Longitud retirada, descontados huecos y discontinuidades.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM080',
      summary: 'Retirada de rodapié de madera',
      unit: 'ml',
      price: 3.8,
      cost: 2.55,
      longText:
        'Desclavado o despegado de rodapié y acopio; sin repaso de pared ni gestión externa.',
      measurement: 'Longitud retirada, sin medir los cortes por separado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM090',
      summary: 'Desmontaje de tabique de placa de yeso laminado',
      unit: 'm2',
      price: 20.5,
      cost: 14.3,
      longText:
        'Retirada de ambas caras, perfilería y relleno no peligroso, con acopio segregado; excluye instalaciones y gestión externa.',
      measurement: 'Superficie neta del tabique, por una sola cara.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM100',
      summary: 'Desmontaje de falso techo continuo de placa de yeso',
      unit: 'm2',
      price: 17.2,
      cost: 11.9,
      longText:
        'Retirada de placas y subestructura con acopio; sin luminarias, conductos ni gestión externa.',
      measurement: 'Proyección horizontal neta del techo desmontado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM110',
      summary: 'Desmontaje de falso techo registrable',
      unit: 'm2',
      price: 13.7,
      cost: 9.3,
      longText:
        'Retirada de placas desmontables y perfilería con acopio; sin instalaciones ni gestión externa.',
      measurement: 'Proyección horizontal neta del techo desmontado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM120',
      summary: 'Picado de enfoscado deteriorado',
      unit: 'm2',
      price: 14.6,
      cost: 10.3,
      longText:
        'Retirada del enfoscado de mortero no adherido hasta soporte firme, con acopio; sin saneado estructural ni gestión externa.',
      measurement: 'Superficie realmente picada, por paños y sin huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM130',
      summary: 'Levantado de recrecido de mortero hasta 50 mm',
      unit: 'm2',
      price: 22.1,
      cost: 15.8,
      longText:
        'Retirada del recrecido no estructural y acopio; no incluye el pavimento superior, la solera ni la gestión externa.',
      measurement: 'Superficie neta de recrecido retirado, medida en planta.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM140',
      summary: 'Apertura de hueco de paso en tabique no portante',
      unit: 'ud',
      price: 71,
      cost: 49,
      longText:
        'Demolición localizada de hueco hasta 0,95 × 2,15 m en tabique cerámico no portante, con acopio; sin dintel, remates ni gestión externa.',
      measurement: 'Un hueco ejecutado; deducir su área de cualquier paño de demolición próximo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM150',
      summary: 'Desmontaje de muebles de cocina sin instalaciones',
      unit: 'ml',
      price: 28,
      cost: 19,
      longText:
        'Retirada y acopio de módulo alto o bajo; excluye encimera, electrodomésticos, desconexiones y gestión externa.',
      measurement: 'Longitud de frente desmontada; medir cada fila por separado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM160',
      summary: 'Retirada de bañera con acometidas desconectadas',
      unit: 'ud',
      price: 64,
      cost: 46,
      longText:
        'Desmontaje y acopio solo del vaso de una bañera previamente desconectada. Sin conexiones, demolición de faldón, retirada de base ni gestión externa. No sumar a la retirada con desconexión para el mismo aparato.',
      measurement:
        'Una bañera previamente desconectada, retirada y acopiada; una sola retirada por aparato.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM170',
      summary: 'Transporte y gestión de residuo de yeso laminado',
      unit: 'm3',
      price: 64,
      cost: 47,
      longText:
        'Carga de residuo de yeso laminado ya acopiado y segregado, transporte y entrega a gestor autorizado. No incluye desmontaje. No sumar otra carga, porte, contenedor de retirada o gestión del mismo volumen.',
      measurement:
        'Volumen suelto de yeso laminado segregado entregado, sin contabilizar el vacío del recipiente.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM180',
      summary: 'Transporte y gestión de residuos de madera segregada',
      unit: 'm3',
      price: 51,
      cost: 36,
      longText:
        'Carga de madera no peligrosa ya acopiada y segregada, transporte y entrega a gestor autorizado. No incluye desmontaje. No sumar otra carga, porte, contenedor de retirada o gestión del mismo volumen.',
      measurement:
        'Volumen suelto de madera segregada entregado, sin contabilizar el vacío del recipiente.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'DEM190',
      summary: 'Transporte y gestión de RCD mixto no peligroso',
      unit: 'm3',
      price: 87.8,
      cost: 65.9,
      longText:
        'Carga de mezcla residual no peligrosa de construcción y demolición ya acopiada, transporte y entrega a gestor autorizado que acepte ese flujo. Excluye residuos peligrosos y fracciones ya segregadas; no duplica carga, contenedor, porte ni gestión de ese volumen.',
      measurement:
        'Volumen suelto de mezcla residual entregada, sin vacío del recipiente y descontando fracciones medidas como flujos segregados.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
