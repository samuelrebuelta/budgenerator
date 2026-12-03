import type { StarterChapter } from '../version.js';

export const PLA = {
  id: 'pladur-techos',
  code: 'PLA#',
  name: 'Pladur y techos',
  items: [
    {
      code: 'PLA010',
      summary: 'Tabique de placa de yeso laminado con una placa por cara',
      unit: 'm2',
      price: 42,
      cost: 29,
      longText:
        'Perfilería de 48 mm y una placa estándar de 12,5 mm por cara; incluye tratamiento básico de juntas, sin relleno aislante ni pintura.',
      measurement: 'Superficie neta por una cara, deducidos huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA020',
      summary: 'Tabique de placa de yeso laminado con doble placa por cara',
      unit: 'm2',
      price: 63,
      cost: 46,
      longText:
        'Perfilería de 70 mm con dos placas estándar de 12,5 mm por cara y juntas tratadas; sin relleno aislante ni pintura.',
      measurement: 'Superficie neta por una cara, deducidos huecos; alternativa a PLA010.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA030',
      summary: 'Tabique de placa de yeso con cara hidrófuga',
      unit: 'm2',
      price: 51,
      cost: 36,
      longText:
        'Una placa hidrófuga en la cara húmeda y una estándar en la seca, sobre perfilería de 48 mm; incluye juntas, sin aislamiento ni impermeabilización.',
      measurement: 'Superficie neta por una cara, deducidos huecos; no sumar otro tabique base.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA040',
      summary: 'Tabique de placa de yeso de alta dureza',
      unit: 'm2',
      price: 58,
      cost: 42,
      longText:
        'Una placa de alta dureza por cara, subestructura metálica y juntas básicas; sin relleno ni pintura.',
      measurement: 'Superficie neta por una cara, deducidos huecos; no sumar otro tabique base.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA050',
      summary: 'Tabique acústico seco con lana mineral incluida',
      unit: 'm2',
      price: 88,
      cost: 65,
      longText:
        'Doble placa por cara sobre perfilería de 70 mm, lana mineral de 60 mm, banda de desacople y juntas. No añadir relleno aislante ni banda de desacople por separado. Sin pintura ni ensayo acústico.',
      measurement:
        'Superficie neta de tabique por una cara, deducidos huecos; no añadir relleno ni banda aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA060',
      summary: 'Trasdosado directo con placa de yeso laminado',
      unit: 'm2',
      price: 32,
      cost: 22,
      longText:
        'Placa estándar adherida sobre muro firme compatible con el sistema; incluye juntas, sin aislamiento ni regularización previa.',
      measurement: 'Superficie neta de placa colocada en pared.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA070',
      summary: 'Trasdosado autoportante de placa de yeso laminado',
      unit: 'm2',
      price: 44,
      cost: 31,
      longText:
        'Estructura desacoplada del muro, una placa estándar de 12,5 mm y juntas básicas; sin relleno aislante, banda adicional ni pintura.',
      measurement: 'Superficie neta de placa colocada, deducidos huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA080',
      summary: 'Trasdosado autoportante con placa hidrófuga',
      unit: 'm2',
      price: 50,
      cost: 36,
      longText:
        'Subestructura, una placa hidrófuga de 12,5 mm y juntas básicas; sin relleno, membrana ni alicatado.',
      measurement: 'Superficie neta trasdosada; alternativa a PLA070 en esa cara.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA090',
      summary: 'Techo continuo suspendido de placa de yeso',
      unit: 'm2',
      price: 46,
      cost: 33,
      longText:
        'Cuelgues, perfilería y placa estándar de 12,5 mm con juntas tratadas; sin aislamiento, trampillas ni pintura.',
      measurement: 'Proyección horizontal neta del techo, deducidos huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA100',
      summary: 'Techo continuo suspendido con placa hidrófuga',
      unit: 'm2',
      price: 53,
      cost: 38,
      longText:
        'Cuelgues, perfilería y placa hidrófuga de 12,5 mm con juntas tratadas; sin aislamiento ni pintura.',
      measurement: 'Proyección horizontal neta; alternativa a PLA090 en ese paño.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA110',
      summary: 'Techo registrable modular de fibra mineral',
      unit: 'm2',
      price: 52,
      cost: 37,
      longText:
        'Perfilería vista y placas de 600 × 600 mm, con perímetro ordinario; sin relleno ni luminarias.',
      measurement: 'Proyección horizontal neta del techo modular instalado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA120',
      summary: 'Techo registrable modular de bandeja metálica',
      unit: 'm2',
      price: 69,
      cost: 51,
      longText:
        'Perfilería vista y bandejas metálicas lisas de 600 × 600 mm con remate perimetral; sin aislamiento ni luminarias.',
      measurement: 'Proyección horizontal neta de bandejas colocadas; alternativa a PLA110.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA130',
      summary: 'Paño suspendido de placa de yeso inclinada',
      unit: 'm2',
      price: 59,
      cost: 42,
      longText:
        'Subestructura y placa estándar en plano inclinado bajo escalera, con juntas básicas; sin relleno ni pintura.',
      measurement: 'Superficie real inclinada de placa, no su proyección horizontal.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA140',
      summary: 'Cajón recto de placa de yeso para conducto',
      unit: 'ml',
      price: 49,
      cost: 35,
      longText:
        'Envolvente de dos caras de hasta 30 × 30 cm, con estructura y juntas; sin conducto, aislamiento ni registro.',
      measurement: 'Longitud de cajón por el eje; excluir caras incluidas en techo general.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA150',
      summary: 'Foseado lineal de placa de yeso para luz indirecta',
      unit: 'ml',
      price: 58,
      cost: 41,
      longText:
        'Formación de garganta recta de hasta 20 × 20 cm, estructura y juntas; sin perfil LED, cableado ni pintura.',
      measurement: 'Longitud de garganta ejecutada medida por el eje.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA160',
      summary: 'Tabica vertical de cambio de nivel en techo',
      unit: 'ml',
      price: 27,
      cost: 18.5,
      longText:
        'Frente plano vertical de hasta 30 cm de alto, con soporte y juntas; no incluye cajón ni garganta.',
      measurement:
        'Longitud real del frente terminado; no medir si ya pertenece al cajón o foseado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA170',
      summary: 'Trampilla registrable en techo continuo',
      unit: 'ud',
      price: 86,
      cost: 61,
      longText:
        'Suministro y montaje de registro de 300 × 300 mm con marco, refuerzo local y apertura comprobada; sin pintar.',
      measurement: 'Una trampilla instalada; no sumar recorte ni comprobación aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA180',
      summary: 'Refuerzo oculto para carga ligera en tabiquería seca',
      unit: 'ud',
      price: 34,
      cost: 22,
      longText:
        'Colocación de respaldo entre montantes para una fijación prevista; sin mueble y sin certificar cargas estructurales.',
      measurement: 'Un respaldo instalado e identificado antes del cierre.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA190',
      summary: 'Hueco circular en placa para empotrable',
      unit: 'ud',
      price: 9.8,
      cost: 6.4,
      longText:
        'Recorte de hasta 110 mm sobre techo continuo sin cortar perfiles; sin luminaria, conexionado ni comprobación eléctrica.',
      measurement: 'Un hueco ejecutado; excluir recortes ya incluidos en la instalación eléctrica.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA200',
      summary: 'Perfil de esquina vista en placa de yeso',
      unit: 'ml',
      price: 8.7,
      cost: 5.6,
      longText:
        'Guardavivos adicional con pasta de fijación en arista exterior; no incluye juntas ordinarias de paño ni pintura.',
      measurement:
        'Longitud de aristas rematadas; no sumar si el remate está incluido en el sistema.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA210',
      summary: 'Acabado superficial fino sobre placa con juntas tratadas',
      unit: 'm2',
      price: 8.4,
      cost: 5.5,
      longText:
        'Capa continua fina sobre placa con juntas básicas secas; sin refuerzo de juntas, imprimación ni pintura.',
      measurement:
        'Superficie neta con acabado continuo; alternativa al alisado de pintura sobre la misma base.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA220',
      summary: 'Reparación lineal de junta abierta en placa existente',
      unit: 'ml',
      price: 13.7,
      cost: 9.6,
      longText:
        'Retirada de cinta suelta y reposición localizada sobre placas estables; sin sustituir placas ni corregir movimiento del soporte.',
      measurement: 'Longitud de junta efectivamente reparada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA230',
      summary: 'Reposición localizada de placa de yeso en pared existente',
      unit: 'ud',
      price: 49,
      cost: 34,
      longText:
        'Parche de hasta 0,25 m² sobre subestructura aprovechable, con fijación y juntas perimetrales; sin pintura.',
      measurement: 'Un parche terminado; no sumar juntas de su perímetro aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PLA240',
      summary: 'Comprobación de estructura seca antes del cierre',
      unit: 'ud',
      price: 35,
      cost: 22,
      longText:
        'Inspección visual con registro de perfilería, respaldos y pasos en un paño continuo; no sustituye ensayo ni certificación.',
      measurement: 'Un paño de hasta 15 m² inspeccionado y documentado.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
