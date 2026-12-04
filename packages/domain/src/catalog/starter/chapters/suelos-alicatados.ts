import type { StarterChapter } from '../version.js';

export const SUA = {
  id: 'suelos-alicatados',
  code: 'SUA#',
  name: 'Suelos y alicatados',
  items: [
    {
      code: 'SUA010',
      summary: 'Solado interior de gres porcelánico',
      unit: 'm2',
      price: 44.65,
      cost: 31.7,
      longText: 'Baldosa hasta 60 × 60 cm, adhesivo y rejuntado sobre base preparada.',
      measurement:
        'Superficie neta de pavimento ejecutado en planta, sin sumar recortes ni rodapiés.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'SUA020',
      summary: 'Alicatado cerámico de pared interior',
      unit: 'm2',
      price: 40.2,
      cost: 28.85,
      longText: 'Piezas hasta 30 × 60 cm, adhesivo y rejuntado; sin regularizar el soporte.',
      measurement: 'Superficie neta de pared revestida, deducidos huecos y sin contar recortes.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'SUA030',
      summary: 'Retirada de restos de adhesivo en base mineral',
      unit: 'm2',
      price: 9.3,
      cost: 6.5,
      longText:
        'Raspado mecánico de adhesivo residual tras levantar revestimiento, con aspirado; excluye picado de recrecido y gestión externa.',
      measurement: 'Superficie de base efectivamente decapada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA040',
      summary: 'Autonivelante fino de 3 a 10 mm bajo pavimento',
      unit: 'm2',
      price: 15.9,
      cost: 11.1,
      longText:
        'Imprimación y vertido de una capa fina sobre base apta. Sin recrecido ni pavimento; no duplicar con recrecido por la misma corrección de nivel ni aplicar para corregir pendientes intencionadas.',
      measurement:
        'Superficie neta en planta nivelada, excluyendo zonas con pendiente intencionada y sin duplicar la misma capa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA050',
      summary: 'Puente de adherencia sobre revestimiento cerámico conservado',
      unit: 'm2',
      price: 6.4,
      cost: 4.1,
      longText:
        'Imprimación compatible sobre baldosa conservada, estable y limpia; sin nivelación ni alicatado. No sumar si el adhesivo o el sistema ya contempla la misma imprimación.',
      measurement: 'Superficie neta imprimada, medida una sola vez.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA060',
      summary: 'Solado interior de porcelánico de 75 × 75 a 90 × 90 cm',
      unit: 'm2',
      price: 65,
      cost: 47,
      longText:
        'Baldosa de gran formato, adhesivo, colocación y rejuntado sobre soporte preparado; sin nivelación del soporte ni rodapié.',
      measurement: 'Área neta ejecutada en planta; alternativa a SUA010 en el mismo paño.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA070',
      summary: 'Solado cerámico antideslizante en baño',
      unit: 'm2',
      price: 54,
      cost: 39,
      longText:
        'Suministro de piezas de hasta 30 × 30 cm aptas para el uso previsto, adhesivo y junta; sin crear pendientes ni impermeabilizar.',
      measurement: 'Proyección horizontal neta revestida; no medir a la vez como solado estándar.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA080',
      summary: 'Colocación de gres porcelánico aportado por el cliente',
      unit: 'm2',
      price: 29.7,
      cost: 21.2,
      longText:
        'Mano de obra, adhesivo y junta para baldosa de hasta 60 × 60 cm aportada; base preparada. No incluye baldosa.',
      measurement: 'Superficie neta en planta; alternativa a SUA010, no complemento.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA090',
      summary: 'Alicatado con mosaico cerámico en malla',
      unit: 'm2',
      price: 61,
      cost: 44,
      longText:
        'Mosaico con teselas de hasta 5 × 5 cm, adhesivo y junta sobre base preparada; sin membrana ni regularización.',
      measurement: 'Superficie neta de muro con mosaico, deducidos huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA100',
      summary: 'Colocación de azulejo aportado por el cliente',
      unit: 'm2',
      price: 27.4,
      cost: 19.6,
      longText:
        'Mano de obra, adhesivo y junta para pieza de hasta 30 × 60 cm aportada, sobre pared preparada; excluye azulejo.',
      measurement: 'Superficie neta de pared revestida; alternativa a SUA020, no complemento.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA110',
      summary: 'Pavimento vinílico en loseta encolada',
      unit: 'm2',
      price: 39.6,
      cost: 28.5,
      longText:
        'Suministro de loseta vinílica y adhesivo sobre base seca y lisa; sin alisado, perfiles ni rodapié.',
      measurement: 'Área neta colocada, sin sumar piezas de ajuste.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA120',
      summary: 'Pavimento continuo de microcemento decorativo',
      unit: 'm2',
      price: 79.5,
      cost: 58.4,
      longText:
        'Sistema multicapa interior con imprimación, malla y sellado protector sobre base estable; sin regularización ni impermeabilización de zonas húmedas.',
      measurement:
        'Superficie neta acabada en planta; no sumar imprimación o sellador del sistema aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA130',
      summary: 'Rodapié cerámico de hasta 10 cm',
      unit: 'ml',
      price: 13.2,
      cost: 8.7,
      longText:
        'Suministro y pegado de rodapié cerámico, cortes y rejuntado incluidos; sin reparar pared.',
      measurement: 'Longitud instalada por su eje; descontar huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA140',
      summary: 'Perfil de transición en cambio de pavimento',
      unit: 'ml',
      price: 17.8,
      cost: 12,
      longText:
        'Perfil interior de aluminio para pavimentos de cota similar, con fijaciones; sin relleno de juntas de movimiento.',
      measurement: 'Longitud real de perfil instalado en el umbral.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA150',
      summary: 'Perfil de terminación visto en borde de alicatado',
      unit: 'ml',
      price: 13.9,
      cost: 9.3,
      longText:
        'Perfil de remate en canto de cerámica de pared, con adhesión integrada en el encuentro; sin tapar juntas de movimiento.',
      measurement:
        'Longitud de borde rematado; no sumar si el perfil ya se incluyó en el alicatado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA160',
      summary: 'Remate cerámico de peldaño interior',
      unit: 'ud',
      price: 56,
      cost: 40,
      longText:
        'Suministro y colocación de pieza de huella con borde de hasta 1 m de ancho, con junta; sin contrahuella ni regularizar soporte.',
      measurement: 'Una huella revestida; no contar su área como solado adicional.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA170',
      summary: 'Sellado elástico de encuentro cerámico húmedo',
      unit: 'ml',
      price: 8.4,
      cost: 5.6,
      longText:
        'Cordón sanitario en encuentro limpio entre revestimiento y aparato o en cambio de plano. Sin retirar cordón viejo; no sustituye a la impermeabilización. No sumar un cordón incluido en la instalación del aparato o en otro remate.',
      measurement: 'Longitud continua sellada; excluir el cordón incluido en otra partida.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA180',
      summary: 'Rejuntado de restauración en revestimiento cerámico',
      unit: 'm2',
      price: 14.4,
      cost: 10.2,
      longText:
        'Retirada superficial de junta deteriorada y reposición en piezas firmes; sin cambiar baldosas ni corregir filtraciones.',
      measurement: 'Superficie neta del paño rejuntado; no sumar al rejuntado de colocación nueva.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA190',
      summary: 'Reposición puntual de baldosa cerámica interior',
      unit: 'ud',
      price: 25.8,
      cost: 17.9,
      longText:
        'Retirada puntual de pieza dañada, colocación de recambio aportado y junta local; sin reparar soporte flojo ni transporte externo.',
      measurement: 'Una baldosa repuesta; no sumar picado o rejuntado en esa pieza.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA200',
      summary: 'Taladro puntual en azulejo para paso de instalaciones',
      unit: 'ud',
      price: 11.4,
      cost: 7.5,
      longText:
        'Perforación hasta 55 mm en pieza cerámica colocada; excluye perforación del soporte, sellado y recortes incluidos en el alicatado nuevo.',
      measurement: 'Un paso perforado solamente en la capa cerámica.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA210',
      summary: 'Control de humedad residual antes de revestir',
      unit: 'ud',
      price: 51,
      cost: 32,
      longText:
        'Medición puntual de humedad residual del recrecido por carburo, previa verificación de que el método es aplicable al soporte y al revestimiento; registrar el resultado y el límite de referencia. No incluye secado ni regularización y no acredita toda la superficie.',
      measurement:
        'Un punto de medida y registro en recrecido existente (ud); valorar el número de puntos definidos para la intervención, sin extrapolar un punto al conjunto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SUA220',
      summary: 'Control de juntas y cejas en pavimento terminado',
      unit: 'ud',
      price: 28,
      cost: 17,
      longText:
        'Inspección de juntas y medición de cejas según criterio acordado; sin sustituir ni reparar piezas.',
      measurement: 'Una estancia de hasta 25 m² inspeccionada y con resultado registrado.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
