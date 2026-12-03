import type { StarterChapter } from '../version.js';

export const RIE = {
  id: 'riego-drenaje-jardin',
  code: 'RIE#',
  name: 'Riego y drenaje de jardín',
  items: [
    {
      code: 'RIE010',
      summary: 'Apertura y relleno de zanja para riego de jardín',
      unit: 'ml',
      price: 18.2,
      cost: 12.9,
      longText:
        'Zanja de hasta 40 cm de profundidad en terreno blando y relleno con material apto recuperado; sin tubería ni reposición de pavimento.',
      measurement: 'Por eje de zanja ejecutada; contar una sola vez si aloja varias líneas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE020',
      summary: 'Colector de alimentación de riego en polietileno hasta Ø32 mm',
      unit: 'ml',
      price: 10.9,
      cost: 6.95,
      longText:
        'Suministro y colocación de tubería ciega y uniones ordinarias en zanja abierta; sin zanja, goteros ni acometida de fontanería.',
      measurement: 'Por eje de tubería instalada entre punto de entrega y ramales.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE030',
      summary: 'Línea de goteo superficial de jardín',
      unit: 'ml',
      price: 5.9,
      cost: 3.65,
      longText:
        'Suministro y colocación de tubo con emisores integrados y fijaciones en superficie; sin colector, filtro ni programador.',
      measurement:
        'Por longitud real de cada línea emisora instalada; no medir por superficie ni duplicar goteros.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE040',
      summary: 'Difusor emergente sobre salida preparada',
      unit: 'ud',
      price: 38,
      cost: 25,
      longText:
        'Suministro y montaje de difusor y ajuste mecánico inicial; sin ramal, zanja ni prueba de zona.',
      measurement: 'Por difusor instalado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE050',
      summary: 'Conjunto de filtrado y regulación para goteo',
      unit: 'ud',
      price: 94,
      cost: 64,
      longText:
        'Suministro y montaje de filtro y reductor en cabecera de riego; sin programador ni acometida previa.',
      measurement: 'Por cabecera equipada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE060',
      summary: 'Electroválvula de sector de riego',
      unit: 'ud',
      price: 74,
      cost: 50,
      longText:
        'Suministro y montaje de válvula en colector preparado; sin arqueta, controlador ni línea de señal.',
      measurement: 'Por válvula instalada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE070',
      summary: 'Programador de riego de hasta seis zonas',
      unit: 'ud',
      price: 139,
      cost: 95,
      longText:
        'Suministro y montaje de programador en punto preparado; red eléctrica, señal y puesta en funcionamiento de la red aparte.',
      measurement: 'Por controlador instalado dentro de la banda; no por número de zonas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE080',
      summary: 'Puesta en servicio de zona de riego',
      unit: 'ud',
      price: 48,
      cost: 33,
      longText:
        'Apertura, purga, ajuste de funcionamiento y programación inicial de la zona; sin ensayo independiente de nuevas redes enterradas.',
      measurement: 'Por sector autónomo puesto en servicio, no por emisor.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE090',
      summary: 'Prueba de estanqueidad de alimentación de riego',
      unit: 'ud',
      price: 87,
      cost: 61,
      longText:
        'Comprobación antes de cerrar zanjas con registro interno; sin ajuste de emisores, programación ni reparación.',
      measurement: 'Por tramo hidráulicamente aislable ensayado en una operación.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE100',
      summary: 'Dren filtrante de jardín en zanja de hasta 50 cm',
      unit: 'ml',
      price: 52,
      cost: 36.8,
      longText:
        'Zanja, geotextil, árido y tubo perforado con relleno para captar agua del terreno; sin colector estanco, arqueta, punto de entrega, bombeo ni saneamiento interior.',
      measurement:
        'Por eje de dren filtrante ejecutado; no sumar su zanja, sus capas ni longitud de colector estanco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE110',
      summary: 'Canaleta con rejilla de patio a nivel del terreno',
      unit: 'ml',
      price: 67,
      cost: 47,
      longText:
        'Suministro, colocación y asiento de canaleta superficial exterior con salida para enlace; sin colector estanco, punto de entrega final, cubierta ni balcón.',
      measurement: 'Por longitud útil instalada de captación superficial.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE120',
      summary: 'Arqueta de registro para drenaje de jardín',
      unit: 'ud',
      price: 164,
      cost: 117,
      longText:
        'Suministro y colocación de arqueta con tapa accesible y bocas de conexión; sin colector estanco, punto final de entrega, bombeo ni saneamiento interior.',
      measurement: 'Por arqueta instalada, no por cada boca conectada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE130',
      summary: 'Comprobación de desagüe de red de jardín',
      unit: 'ud',
      price: 72,
      cost: 51,
      longText:
        'Comprobación funcional mediante aportación controlada y observación del recorrido completo desde captaciones hasta punto de entrega operativo. No incluye ejecutar colector o entrega, reparar, ensayar estanqueidad del colector, revisar saneamiento interior ni certificar.',
      measurement:
        'Por sector que se comprueba de extremo a extremo con entrega operativa, una vez por sector; no imputar por tramo o por punto observado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE140',
      summary: 'Colector estanco por gravedad para drenaje de jardín hasta Ø125 mm',
      unit: 'ml',
      price: 31.8,
      cost: 22.7,
      longText:
        'Suministro y colocación de tubo no perforado con juntas estancas en zanja preparada, entre captación o arqueta y punto de entrega. Sin zanja, dren filtrante, arquetas, pieza de entrega, bombeo, ensayos ni evacuación interior.',
      measurement:
        'Por longitud real a eje del colector estanco instalado; no contar tramos perforados ni el punto de entrega.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'RIE150',
      summary: 'Conexión final de drenaje de jardín a receptor autorizado y preparado',
      unit: 'ud',
      price: 112,
      cost: 78,
      longText:
        'Suministro y colocación de pieza terminal y conexión del colector a receptor exterior existente, autorizado, preparado y operativo. Sin metros de colector, construcción o autorización del receptor, bombeo, comprobación funcional ni saneamiento interior.',
      measurement:
        'Por punto final de entrega materialmente conectado; no contar cada captación o derivación aguas arriba.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
