import type { StarterChapter } from '../version.js';

export const ALB = {
  id: 'albanileria',
  code: 'ALB#',
  name: 'Albañilería',
  items: [
    {
      code: 'ALB010',
      summary: 'Tabique interior de ladrillo hueco',
      unit: 'm2',
      price: 42.8,
      cost: 28.9,
      longText: 'Suministro y colocación; sin enlucidos ni pintura.',
      measurement: 'Superficie neta del tabique ejecutado por una sola cara, deducidos huecos.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'ALB020',
      summary: 'Recrecido de mortero para nivelación de suelo',
      unit: 'm2',
      price: 21.75,
      cost: 15.1,
      longText: 'Regularización de hasta 30 mm; no incluye pavimento.',
      measurement: 'Superficie neta en planta regularizada dentro del espesor incluido.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'ALB030',
      summary: 'Apertura y tapado de roza en tabique cerámico',
      unit: 'ml',
      price: 12.37,
      cost: 8.01,
      longText: 'Sin conducto, cableado ni pintura.',
      measurement: 'Longitud de trazado terminado, medida por su eje y contada una sola vez.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'ALB040',
      summary: 'Tabique interior de bloque de hormigón hueco de 10 cm',
      unit: 'm2',
      price: 49,
      cost: 35,
      longText:
        'Suministro y colocación de bloque de 10 cm en partición no portante; sin revestimiento ni instalaciones.',
      measurement: 'Superficie neta del tabique acabado de fábrica, deducidos huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB050',
      summary: 'Recibido de premarco de puerta en fábrica',
      unit: 'ud',
      price: 39,
      cost: 26,
      longText:
        'Aplomado y fijación con mortero de premarco aportado por terceros, en hueco preparado; sin puerta ni tapajuntas.',
      measurement: 'Un premarco recibido; no sumar si la carpintería ya incluye recibido.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB060',
      summary: 'Apertura de roza en tabique cerámico',
      unit: 'ml',
      price: 7.2,
      cost: 4.9,
      longText:
        'Solo apertura para instalaciones en tabique no portante; sin conducto, tapado ni gestión externa.',
      measurement: 'Longitud abierta por el eje; alternativa parcial a ALB030.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB070',
      summary: 'Tapado de roza en tabique cerámico',
      unit: 'ml',
      price: 6.4,
      cost: 4.25,
      longText:
        'Solo cierre con mortero tras comprobar la instalación; sin apertura, conducto ni acabado de pintura.',
      measurement: 'Longitud cerrada por el eje; alternativa parcial a ALB030.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB080',
      summary: 'Enfoscado base de mortero en pared interior',
      unit: 'm2',
      price: 17.8,
      cost: 12.1,
      longText:
        'Tendido de mortero de hasta 15 mm en soporte mineral firme; deja base para acabado posterior, sin alicatado ni pintura.',
      measurement: 'Superficie neta enfoscada, deducidos huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB090',
      summary: 'Guarnecido y enlucido de yeso en pared interior',
      unit: 'm2',
      price: 20.2,
      cost: 13.5,
      longText:
        'Acabado de yeso de hasta 15 mm en pared seca compatible, con terminación fina; sin pintura.',
      measurement:
        'Superficie neta acabada, deducidos huecos; no sumar enfoscado si no se ejecuta otra capa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB100',
      summary: 'Enlucido fino de yeso sobre guarnecido existente',
      unit: 'm2',
      price: 9.4,
      cost: 6.3,
      longText:
        'Capa fina de hasta 3 mm sobre guarnecido estable; sin guarnecido nuevo ni pintura.',
      measurement: 'Superficie neta enlucida; no sumar al guarnecido con enlucido incluido.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB110',
      summary: 'Formación de pendientes de ducha con mortero',
      unit: 'm2',
      price: 32,
      cost: 23,
      longText:
        'Formación de una capa de mortero con pendiente hacia desagüe definido en una base de ducha de obra. No incluye sumidero, membrana ni revestimiento. No sumar recrecido o nivelación por la misma capa.',
      measurement:
        'Proyección horizontal neta de la huella de ducha con pendiente; medir la capa una sola vez.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB120',
      summary: 'Recrecido de mortero de más de 30 y hasta 60 mm',
      unit: 'm2',
      price: 31.8,
      cost: 23.4,
      longText:
        'Recrecido interior sobre soporte firme, sin aislamiento, acabado ni pavimento. No sumar un recrecido de nivelación, formación de pendientes de ducha ni un nivelador para la misma capa.',
      measurement:
        'Superficie neta en planta en el intervalo de más de 30 y hasta 60 mm; medir esa capa una sola vez.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB130',
      summary: 'Reposición localizada de fábrica cerámica',
      unit: 'm2',
      price: 51,
      cost: 37,
      longText:
        'Reposición no estructural de piezas de ladrillo deterioradas en paño existente; sin demolición previa ni revestimiento.',
      measurement: 'Superficie neta de fábrica nueva, medida por una cara.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB140',
      summary: 'Cegado de antiguo hueco de paso con fábrica cerámica',
      unit: 'm2',
      price: 55,
      cost: 39.6,
      longText:
        'Cierre completo con ladrillo y encuentros con jambas existentes; sin revestir ni retirar carpintería.',
      measurement: 'Superficie neta del hueco macizado; no sumar tabique nuevo en esa área.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB150',
      summary: 'Dintel de hueco en partición cerámica no portante',
      unit: 'ud',
      price: 68,
      cost: 47,
      longText:
        'Suministro y recibido de dintel prefabricado para paso de hasta 1 m de luz en partición no portante; sin demoler ni revestir jambas.',
      measurement: 'Un dintel instalado en su hueco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB160',
      summary: 'Remate mineral de jambas y dintel de paso',
      unit: 'ml',
      price: 14.8,
      cost: 10.3,
      longText:
        'Regularización con mortero de retornos de hasta 25 cm de ancho; sin premarco, tapajuntas ni pintura.',
      measurement: 'Longitud desarrollada de jambas y dintel rematados.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB170',
      summary: 'Media caña de mortero en encuentro suelo-pared',
      unit: 'ml',
      price: 11.7,
      cost: 7.9,
      longText:
        'Formación de media caña mineral antes de impermeabilizar; excluye la membrana y sus bandas.',
      measurement: 'Longitud por el eje de la media caña terminada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB180',
      summary: 'Solera interior no estructural de hormigón de 80 a 120 mm',
      unit: 'm3',
      price: 181,
      cost: 133,
      longText:
        'Vertido y regleado sobre base preparada; sin demoler, reforzar estructuras ni aplicar acabado de pavimento.',
      measurement: 'Volumen realmente colocado: área neta por espesor real.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB190',
      summary: 'Resane de desconchados profundos en soporte mineral',
      unit: 'm2',
      price: 24,
      cost: 17,
      longText:
        'Reposición de mortero hasta 30 mm tras retirar material suelto; no incluye picado previo, alisado de pintura ni tratamiento de fisuras activas.',
      measurement: 'Área neta efectivamente resanada; no medir todo el paramento.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ALB200',
      summary: 'Planeidad de soporte con regla',
      unit: 'ud',
      price: 21,
      cost: 13.5,
      longText:
        'Control por estancia hasta 25 m², con registro de desviaciones respecto a la tolerancia acordada; sin regularización ni ensayo de humedad.',
      measurement: 'Una estancia comprobada; no sumar a controles ya incluidos.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
