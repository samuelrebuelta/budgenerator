import type { StarterChapter } from '../version.js';

export const AIS = {
  id: 'aislamiento',
  code: 'AIS#',
  name: 'Aislamiento',
  items: [
    {
      code: 'AIS010',
      summary: 'Lana mineral de 45 mm en tabique seco',
      unit: 'm2',
      price: 12.8,
      cost: 8.6,
      longText:
        'Suministro y colocación entre montantes abiertos, sin perfilería ni placas; no añadir a tabiques con relleno incluido.',
      measurement:
        'Superficie neta de huecos entre montantes cubierta con lana, sin contar cortes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS020',
      summary: 'Lana mineral de 60 mm en trasdosado interior',
      unit: 'm2',
      price: 16.7,
      cost: 11.2,
      longText:
        'Suministro y colocación en cámara accesible antes del cierre, sin placa ni membrana; no añadir si el trasdosado lleva relleno.',
      measurement: 'Superficie neta con lana instalada, sin doblar por caras.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS030',
      summary: 'Lana mineral de 80 mm sobre falso techo',
      unit: 'm2',
      price: 19.3,
      cost: 13.7,
      longText:
        'Colocación de manta sin comprimir sobre soporte compatible y accesible; sin falso techo ni barrera de vapor.',
      measurement: 'Superficie neta horizontal de manta instalada, sin contar solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS040',
      summary: 'Panel rígido de lana mineral para intradós de forjado',
      unit: 'm2',
      price: 28.6,
      cost: 20.2,
      longText:
        'Panel de 60 mm y fijación sobre intradós accesible de local no calefactado; sin revestimiento de protección ni falso techo.',
      measurement: 'Superficie neta instalada en la cara inferior del forjado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS050',
      summary: 'Panel aislante resistente a compresión bajo recrecido',
      unit: 'm2',
      price: 21.5,
      cost: 15.2,
      longText:
        'Panel rígido de XPS de 40 mm colocado sobre base firme; sin recrecido, membrana ni lámina acústica.',
      measurement: 'Proyección horizontal neta realmente cubierta; una sola capa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS060',
      summary: 'Lámina antiimpacto bajo suelo flotante de recrecido',
      unit: 'm2',
      price: 11.8,
      cost: 7.9,
      longText:
        'Colocación de lámina resiliente bajo recrecido, con juntas encintadas; sin banda perimetral ni recrecido.',
      measurement: 'Superficie horizontal neta cubierta, sin contar solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS070',
      summary: 'Manta acústica independiente bajo tarima flotante',
      unit: 'm2',
      price: 6.9,
      cost: 4.4,
      longText:
        'Lámina resiliente de 2 mm colocada antes de la tarima; no incluye tarima ni nivelación. No sumar en la misma superficie a una tarima flotante multicapa con manta, a otra partida de manta bajo laminado ni a un pavimento que ya incluya manta.',
      measurement: 'Superficie horizontal neta cubierta, sin contar solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS080',
      summary: 'Banda resiliente perimetral de recrecido flotante',
      unit: 'ml',
      price: 3.8,
      cost: 2.4,
      longText:
        'Tira compresible de desacople en borde y elementos emergentes; sin lámina horizontal ni juntas de pavimento.',
      measurement: 'Longitud en contacto con elementos verticales, medida una sola vez.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS090',
      summary: 'Banda resiliente bajo perfilería de tabiquería seca',
      unit: 'ml',
      price: 4.2,
      cost: 2.55,
      longText:
        'Colocación de banda bajo canales de encuentro cuando el sistema no la incluye; no sustituye al sellado específico de la junta.',
      measurement: 'Longitud de canal con banda, midiendo cada contacto real.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS100',
      summary: 'Membrana de control de vapor en trasdosado',
      unit: 'm2',
      price: 13.6,
      cost: 9.4,
      longText:
        'Membrana continua y cintas de solape de acuerdo con la solución prevista; sin aislamiento ni sellado singular de pasos.',
      measurement:
        'Superficie neta cubierta, sin medir solapes; no instalar sin definir la solución higrotérmica.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS110',
      summary: 'Sellado de paso en membrana de estanqueidad al aire',
      unit: 'ud',
      price: 19.8,
      cost: 13.2,
      longText:
        'Manguito y cinta compatibles para un paso de hasta 75 mm; no es sellado cortafuego ni impermeabilización de ducha.',
      measurement: 'Una penetración sellada; excluir si ya figura en la partida de membrana.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS120',
      summary: 'Sellado lineal de infiltración en encuentro interior',
      unit: 'ml',
      price: 9.8,
      cost: 6.9,
      longText:
        'Cinta estanca en encuentro interior accesible de cerramiento con marco; sin desmontar ventana ni sustituir remate exterior. No sumar a la renovación del sellado de una ventana conservada ni a la instalación de carpintería si ya incluyen el sellado de esa junta.',
      measurement:
        'Longitud continua sellada; no sumar a una carpintería que incluya el mismo sellado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS130',
      summary: 'Retorno aislante de jamba interior de ventana',
      unit: 'ml',
      price: 21.6,
      cost: 15.5,
      longText:
        'Panel rígido de 20 mm en retorno de hasta 25 cm; sin pintar ni intervenir en carpintería, excluye área ya contada en el paño aislado.',
      measurement: 'Longitud desarrollada del retorno ejecutado por jamba o dintel.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS140',
      summary: 'Aislamiento suelto de lana sobre forjado de ático',
      unit: 'm2',
      price: 25.4,
      cost: 18.1,
      longText:
        'Manta mineral de 100 mm sobre forjado seco de ático accesible, sin pasarela, acabado ni impermeabilización.',
      measurement:
        'Superficie horizontal neta del forjado cubierta; no medir como aislamiento bajo cubierta.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS150',
      summary: 'Aislamiento entre cabios por intradós de cubierta inclinada',
      unit: 'm2',
      price: 30.9,
      cost: 22.4,
      longText:
        'Panel flexible mineral de 100 mm entre cabios accesibles; sin abrir cubierta, membranas, rastreles ni revestimiento interior.',
      measurement: 'Superficie inclinada neta entre cabios, sin contar madera ni huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'AIS160',
      summary: 'Inspección de continuidad del aislamiento antes de cerrar',
      unit: 'ud',
      price: 43,
      cost: 28,
      longText:
        'Control visual con fotos de espesores visibles, encuentros y discontinuidades en un paño; no incluye ensayo acústico o térmico.',
      measurement: 'Un paño de hasta 15 m² documentado, sin repetir una inspección integrada.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
