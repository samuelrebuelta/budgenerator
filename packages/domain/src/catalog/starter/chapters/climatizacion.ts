import type { StarterChapter } from '../version.js';

export const CLI = {
  id: 'climatizacion',
  code: 'CLI#',
  name: 'Climatización',
  items: [
    {
      code: 'CLI010',
      summary: 'Retirada de equipo split existente',
      unit: 'ud',
      price: 128,
      cost: 91,
      longText:
        'Desconexión, recuperación del refrigerante cuando proceda y desmontaje del conjunto; sin transporte a gestor ni reposición de acabados.',
      measurement: 'Por conjunto interior y exterior retirado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI020',
      summary: 'Suministro de split aire-aire de hasta 3,5 kW',
      unit: 'ud',
      price: 548,
      cost: 409,
      longText:
        'Conjunto de unidad interior mural, exterior y mando; sin montaje, redes ni arranque.',
      measurement: 'Por conjunto suministrado; potencia frigorífica nominal de hasta 3,5 kW.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI030',
      summary: 'Suministro de split aire-aire de más de 3,5 y hasta 5,5 kW',
      unit: 'ud',
      price: 835,
      cost: 622,
      longText: 'Conjunto mural interior y exterior con mando; sin montaje, redes ni arranque.',
      measurement:
        'Por conjunto suministrado; banda de potencia frigorífica nominal de más de 3,5 y hasta 5,5 kW.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI040',
      summary: 'Montaje de split mural con conexiones preparadas',
      unit: 'ud',
      price: 231,
      cost: 162,
      longText:
        'Fijación de unidades y enlace a extremos preparados; equipo, soportes exteriores, trazados, alimentación y arranque aparte.',
      measurement: 'Por pareja de unidades montada, sin volver a contar el equipo exterior.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI050',
      summary: 'Línea frigorífica aislada para split mural',
      unit: 'ml',
      price: 33,
      cost: 22.4,
      longText:
        'Par de tubos de cobre con aislamiento y fijación; sin instalación eléctrica, canaleta vista ni prueba.',
      measurement: 'Por metro de trazado a eje del par; no sumar tubos ni aislamiento.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI060',
      summary: 'Desagüe de condensados de climatización por gravedad',
      unit: 'ml',
      price: 14.8,
      cost: 9.3,
      longText:
        'Tubo y fijaciones para recorrido exclusivamente por gravedad hasta receptor preparado; sin bomba, tubería impulsada ni adaptación del saneamiento.',
      measurement: 'Por longitud real a eje del tramo que trabaja por gravedad.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI070',
      summary: 'Bomba compacta de condensados',
      unit: 'ud',
      price: 115,
      cost: 79,
      longText:
        'Suministro y montaje de bomba de equipo interior; sin tubería de descarga bombeada hasta el receptor, adecuación del receptor ni alimentación nueva.',
      measurement: 'Por bomba instalada; no medir su descarga como tramo por gravedad.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI080',
      summary: 'Soporte exterior con apoyos antivibratorios',
      unit: 'ud',
      price: 77,
      cost: 49,
      longText:
        'Suministro y fijación del juego de soportes a base estable; sin refuerzo del soporte de obra.',
      measurement: 'Por juego instalado para una unidad exterior.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI090',
      summary: 'Prueba de estanqueidad y vacío del circuito frigorífico',
      unit: 'ud',
      price: 108,
      cost: 76,
      longText:
        'Comprobación de las líneas montadas y vacío previo al arranque; sin corrección de fugas, carga adicional ni arranque.',
      measurement: 'Por circuito frigorífico ensayado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI100',
      summary: 'Puesta en marcha de equipo aire-aire',
      unit: 'ud',
      price: 92,
      cost: 62,
      longText:
        'Arranque, ajuste de mando y comprobación funcional con circuito previamente ensayado; sin certificación ni trabajos correctivos.',
      measurement: 'Por conjunto arrancado; no repetir si el montaje contratado ya lo incluye.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI110',
      summary: 'Suministro de conjunto aire-aire por conductos de hasta 7 kW',
      unit: 'ud',
      price: 1575,
      cost: 1170,
      longText:
        'Incluye unidad interior, exterior y mando; no incluye red de aire, montaje ni arranque.',
      measurement: 'Por conjunto suministrado; potencia frigorífica nominal de hasta 7 kW.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI120',
      summary: 'Montaje de conjunto aire-aire por conductos',
      unit: 'ud',
      price: 384,
      cost: 270,
      longText:
        'Suspensión de interior, colocación de exterior y conexión a extremos preparados; sin líneas, soportes exteriores independientes ni arranque.',
      measurement: 'Por conjunto interior y exterior montado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI130',
      summary: 'Conducto de climatización preaislado de hasta 500 mm de lado mayor',
      unit: 'ml',
      price: 66,
      cost: 47,
      longText:
        'Suministro y montaje de tramos rectos preaislados; sin terminales, accesorios especiales ni segunda capa de aislamiento.',
      measurement: 'Por eje de cada tramo instalado dentro de la banda indicada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI140',
      summary: 'Terminal de impulsión o retorno de climatización',
      unit: 'ud',
      price: 58,
      cost: 37,
      longText:
        'Rejilla con marco y fijación al extremo preparado; sin plénum, conducto ni equilibrado general.',
      measurement: 'Por terminal instalado; no usar para bocas de renovación de aire.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI150',
      summary: 'Suministro de bomba de calor aire-agua de más de 5 y hasta 9 kW',
      unit: 'ud',
      price: 3580,
      cost: 2735,
      longText:
        'Equipo de aerotermia para circuito hidrónico; no incluye depósito, emisores, instalación ni arranque.',
      measurement:
        'Por equipo suministrado; banda según potencia térmica nominal declarada en el proyecto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI160',
      summary: 'Montaje de bomba de calor aire-agua',
      unit: 'ud',
      price: 675,
      cost: 484,
      longText:
        'Colocación y conexión a tomas hidráulicas y eléctricas preparadas; sin equipo, trazados, adecuación eléctrica ni puesta en marcha.',
      measurement: 'Por equipo montado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI170',
      summary: 'Tubería aislada de ida y retorno para climatización hidrónica',
      unit: 'ml',
      price: 57,
      cost: 39,
      longText:
        'Suministro y montaje de par de tubos y aislamiento; sin generador, emisores ni pruebas de circuito.',
      measurement: 'Por longitud a eje del par; no duplicar por tubo ni por aislamiento.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI180',
      summary: 'Circuito emisor de suelo radiante de agua',
      unit: 'm2',
      price: 51,
      cost: 36,
      longText:
        'Suministro y tendido de tubo sobre panel aislante propio; colector, recrecido, prueba hidráulica y pavimento aparte.',
      measurement:
        'Por superficie efectivamente equipada; excluir huecos, muebles fijos y zonas sin tubo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI190',
      summary: 'Colector de suelo radiante de hasta seis circuitos',
      unit: 'ud',
      price: 266,
      cost: 184,
      longText:
        'Suministro y montaje de colector con caudalímetros y armario; sin automatización ni prueba de la instalación.',
      measurement: 'Por colector instalado, no por salida.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI200',
      summary: 'Prueba hidráulica de circuito de climatización',
      unit: 'ud',
      price: 122,
      cost: 84,
      longText:
        'Ensayo previo al cierre y registro interno de observaciones; no incluye reparaciones ni puesta en servicio.',
      measurement:
        'Por circuito o grupo de circuitos ensayado en una sola operación, según delimitación previa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI210',
      summary: 'Puesta en marcha de sistema aire-agua',
      unit: 'ud',
      price: 192,
      cost: 134,
      longText:
        'Arranque y ajustes iniciales con redes probadas; excluye ensayo hidráulico previo, reparaciones y certificación.',
      measurement: 'Por sistema independiente efectivamente arrancado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CLI220',
      summary: 'Tubería de descarga bombeada de condensados de climatización',
      unit: 'ml',
      price: 17.6,
      cost: 11.4,
      longText:
        'Suministro y montaje de tubería compatible desde la salida de la bomba hasta receptor preparado; sin bomba, tramos por gravedad ni adaptación del receptor.',
      measurement:
        'Por longitud real a eje desde la salida de la bomba hasta su entrega, sin repetir tramos de CLI060.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
