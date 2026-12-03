import type { StarterChapter } from '../version.js';

export const PAM = {
  id: 'pavimentos-madera',
  code: 'PAM#',
  name: 'Pavimentos de madera',
  items: [
    {
      code: 'PAM010',
      summary: 'Colocación de tarima flotante multicapa',
      unit: 'm2',
      price: 51.65,
      cost: 37.25,
      longText: 'Tarima y manta acústica sobre suelo nivelado; sin rodapié.',
      measurement:
        'Superficie neta revestida en planta; descontar zonas sin tarima y no añadir merma a la medición.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'PAM020',
      summary: 'Colocación de rodapié de madera',
      unit: 'ml',
      price: 10.85,
      cost: 6.7,
      longText: 'Incluye suministro, ingletes y fijación perimetral.',
      measurement:
        'Longitud neta de rodapié instalado a pie de paramento, descontando puertas y otros tramos sin rodapié.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'PAM030',
      summary: 'Levantado de tarima o laminado flotante',
      unit: 'm2',
      price: 13,
      cost: 9,
      longText:
        'Levantado del pavimento flotante y de su manta con acopio en obra; sin rodapié, reparación del soporte ni transporte.',
      measurement:
        'Superficie neta levantada en planta; no sumar demolición de pavimento cerámico para la misma capa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM040',
      summary: 'Levantado de parquet encolado',
      unit: 'm2',
      price: 21,
      cost: 15,
      longText:
        'Retirada de la capa de parquet adherida y acopio; sin retirar rodapié, fresar adhesivo residual ni nivelar el soporte.',
      measurement:
        'Superficie neta de parquet adherido levantado, sin contabilizar capa de solera.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM060',
      summary: 'Suministro de suelo laminado interior',
      unit: 'm2',
      price: 22,
      cost: 16,
      longText:
        'Lamas laminadas de clic, con manta incorporada si el producto especificado la trae. No incluye manta independiente, perfiles, rodapié ni montaje. La cantidad entregada ya incluye la merma de despiece: no añadirla de nuevo ni trasladarla al montaje.',
      measurement: 'Superficie entregada según contenido de los paquetes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM070',
      summary: 'Montaje flotante de suelo laminado',
      unit: 'm2',
      price: 15,
      cost: 10,
      longText:
        'Colocación de lamas de suministro separado sobre soporte apto, con manta ya colocada o incorporada a las lamas; incluye cortes y junta perimetral, no manta independiente, perfiles ni rodapié. El montaje se mide sin merma ni sobrantes. Si las lamas llevan manta incorporada, no sumar una manta independiente.',
      measurement: 'Superficie neta de laminado colocado en planta, sin merma ni sobrantes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM080',
      summary: 'Suministro y montaje de manta bajo laminado',
      unit: 'm2',
      price: 6,
      cost: 4,
      longText:
        'Manta compatible sobre soporte limpio y nivelado, con tratamiento de juntas; sin nivelación, barrera de vapor independiente ni suelo. No añadir si la manta va incorporada a las lamas o incluida en el alcance de la colocación de tarima flotante multicapa.',
      measurement: 'Superficie neta cubierta.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM090',
      summary: 'Parquet de madera encolado preacabado',
      unit: 'm2',
      price: 74,
      cost: 53,
      longText:
        'Suministro y encolado de parquet preacabado sobre soporte preparado y compatible; sin manta, rodapié ni barnizado de obra.',
      measurement:
        'Superficie neta de parquet colocado en planta, sin holguras perimetrales ni merma adicional.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM100',
      summary: 'Perfil de transición entre pavimentos',
      unit: 'ml',
      price: 19,
      cost: 13,
      longText:
        'Suministro y fijación de perfil en junta prevista de encuentro; sin recortar puertas ni reparar pavimentos.',
      measurement: 'Longitud neta de perfil instalado en el encuentro, medida por su eje.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM110',
      summary: 'Control de humedad de soporte antes de instalar',
      unit: 'ud',
      price: 39,
      cost: 26,
      longText:
        'Lecturas de humedad del soporte y anotación del resultado por zona homogénea pactada; sin secado, barrera ni instalación.',
      measurement:
        'Una unidad por zona homogénea verificada según plan de control, no por lectura individual.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM130',
      summary: 'Reposición localizada de tablillas de parquet',
      unit: 'm2',
      price: 54,
      cost: 38,
      longText:
        'Retirada puntual de tablillas dañadas y suministro y encolado de reposición compatible; sin lijar o barnizar el conjunto.',
      measurement:
        'Superficie neta de las zonas repuestas, no toda la estancia; no sumar levantado general en esas zonas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PAM140',
      summary: 'Lijado y barnizado de parquet existente',
      unit: 'm2',
      price: 28,
      cost: 19,
      longText:
        'Lijado, aspirado y acabado protector sobre madera recuperable; sin sustituir tablillas ni rodapié.',
      measurement:
        'Superficie neta de parquet lijada y acabada en planta; no multiplicar por manos ni por pasadas.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
