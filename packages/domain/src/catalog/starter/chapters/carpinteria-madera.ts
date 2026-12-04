import type { StarterChapter } from '../version.js';

export const MAD = {
  id: 'carpinteria-madera',
  code: 'MAD#',
  name: 'Carpintería de madera',
  items: [
    {
      code: 'MAD010',
      summary: 'Puerta de paso abatible de madera lacada',
      unit: 'ud',
      price: 278.5,
      cost: 193.65,
      longText: 'Hoja, cerco, tapajuntas y herrajes básicos sobre premarco existente.',
      measurement:
        'Una unidad por hueco equipado con una puerta abatible completa sobre premarco existente.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'MAD020',
      summary: 'Armario empotrado con frente abatible',
      unit: 'ml',
      price: 490,
      cost: 338.4,
      longText: 'Medición por ancho de frente; altura hasta 2,40 m, balda y barra, sin cajonera.',
      measurement:
        'Ancho de frente ejecutado, medido en horizontal; altura hasta 2,40 m, sin multiplicar por el número de hojas.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'MAD030',
      summary: 'Colocación de balda de madera a medida',
      unit: 'ud',
      price: 57.8,
      cost: 34.2,
      longText: 'Balda independiente de hasta 1 m de ancho, con soportes y fijación.',
      measurement: 'Una unidad por balda independiente colocada, de ancho no superior a 1 m.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'MAD040',
      summary: 'Desmontaje de puerta interior existente',
      unit: 'ud',
      price: 32,
      cost: 21,
      longText:
        'Retirada de hoja, cerco y tapajuntas, conservando el premarco si está apto, con acopio en obra; sin transporte ni reparación del hueco.',
      measurement: 'Una unidad por hueco del que se retira la puerta completa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD050',
      summary: 'Suministro de premarco para puerta interior',
      unit: 'ud',
      price: 44,
      cost: 32,
      longText:
        'Premarco compatible con la puerta y el espesor de tabique previsto; no incluye montaje ni recibido de albañilería.',
      measurement: 'Una unidad por premarco entregado y asignado a un hueco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD060',
      summary: 'Montaje de premarco en hueco preparado',
      unit: 'ud',
      price: 37,
      cost: 25,
      longText:
        'Colocación y aplomado de premarco de suministro separado en hueco apto para fijación en seco; sin modificar el hueco ni ejecutar recibido húmedo.',
      measurement:
        'Una unidad por premarco colocado y aplomado; no sumar recibido de albañilería para la misma modalidad de fijación.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD070',
      summary: 'Suministro de conjunto de puerta abatible interior',
      unit: 'ud',
      price: 202,
      cost: 150,
      longText:
        'Hoja lacada, cerco, tapajuntas y herrajes básicos compatibles; entrega sin colocación ni premarco.',
      measurement:
        'Una unidad por conjunto entregado para un hueco; alternativa de despiece a MAD010 en ese hueco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD080',
      summary: 'Montaje de conjunto de puerta abatible interior',
      unit: 'ud',
      price: 92,
      cost: 64,
      longText:
        'Montaje de hoja, cerco, tapajuntas y herrajes aportados, con ajuste sobre premarco preparado; sin suministro del conjunto.',
      measurement:
        'Una unidad por puerta completa montada; no añadir a MAD010 para el mismo hueco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD090',
      summary: 'Puerta corredera exterior a tabique',
      unit: 'ud',
      price: 343,
      cost: 245,
      longText:
        'Suministro y montaje de hoja, guía vista, topes y tirador sobre soporte apto; no incluye cajón empotrado, refuerzo ni obra civil.',
      measurement: 'Una unidad por hueco equipado con hoja y guía exterior.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD100',
      summary: 'Montaje de hoja corredera en cajón existente',
      unit: 'ud',
      price: 91,
      cost: 63,
      longText:
        'Colocación y ajuste de hoja, carros y tirador aportados en cajón compatible preparado; sin abrir tabique ni sustituir el cajón.',
      measurement:
        'Una unidad por hoja instalada en cajón existente; no sumar guía exterior para esa hoja.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD110',
      summary: 'Ajuste de hoja de paso existente',
      unit: 'ud',
      price: 29,
      cost: 19,
      longText:
        'Reajuste de bisagras y cierre de la hoja conservada, sin sustituir piezas ni recortar el canto inferior.',
      measurement: 'Una unidad por hoja ajustada sin desmontaje integral del conjunto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD120',
      summary: 'Recorte inferior de hoja de paso',
      unit: 'ud',
      price: 45,
      cost: 30,
      longText:
        'Descolgado, corte admisible, sellado del canto y recolgado con ajuste de la hoja; sin cambiar herrajes ni puerta.',
      measurement:
        'Una unidad por hoja recortada; no sumar ajuste general por la misma intervención.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD130',
      summary: 'Sustitución de bisagras de hoja de paso',
      unit: 'ud',
      price: 49,
      cost: 32,
      longText:
        'Retirada y reposición de un juego compatible de bisagras con ajuste de hoja; no incluye reparar cerco ni cambiar manilla.',
      measurement:
        'Una unidad por juego completo de la misma hoja; no añadir ajuste general de esa hoja por el mismo trabajo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD140',
      summary: 'Sustitución de manilla y picaporte de interior',
      unit: 'ud',
      price: 41,
      cost: 27,
      longText:
        'Retirada y reposición del juego interior de manillas y picaporte compatible; sin cerradura de seguridad ni reparación del cajeado.',
      measurement:
        'Una unidad por juego instalado en una hoja conservada; no añadir herrajes incluidos en una puerta completa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD150',
      summary: 'Desmontaje de armario empotrado',
      unit: 'ml',
      price: 46,
      cost: 32,
      longText:
        'Desmontaje de frente y equipamiento interior y acopio en obra; sin demoler fábrica ni transportar residuos.',
      measurement:
        'Ancho de frente retirado en horizontal, una sola vez por tramo; no duplicar desmontaje por hoja o balda.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD160',
      summary: 'Frente abatible para armario existente',
      unit: 'ml',
      price: 231,
      cost: 161,
      longText:
        'Suministro y montaje de frente, marco, bisagras y tiradores sobre hueco preparado hasta 2,40 m de altura; sin equipamiento interior.',
      measurement:
        'Ancho instalado del frente en horizontal, sin usar la suma de anchos de las hojas; no añadir al armario completo en el mismo tramo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD170',
      summary: 'Interior modular de armario sin frente',
      unit: 'ml',
      price: 253,
      cost: 176,
      longText:
        'Suministro y montaje de módulos interiores con divisiones, una balda y una barra por módulo hasta 2,40 m de altura; sin frente ni cajonera.',
      measurement: 'Ancho horizontal de módulos equipados; no añadir a MAD020 en el mismo tramo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD180',
      summary: 'Cajonera interior para armario',
      unit: 'ud',
      price: 118,
      cost: 81,
      longText:
        'Suministro y montaje de módulo de tres cajones con guías en espacio compatible; no incluye el resto del interior.',
      measurement:
        'Una unidad por módulo de tres cajones instalado; puede añadirse si el armario no la trae incluida.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD190',
      summary: 'Sustitución de herraje de puerta de armario',
      unit: 'ud',
      price: 30,
      cost: 19,
      longText:
        'Reposición de un par de bisagras compatibles con reglaje de la hoja conservada; sin cambiar frente, tiradores ni interiores.',
      measurement:
        'Una unidad por hoja reparada con el par de bisagras nuevo; no añadir a un frente nuevo en esa hoja.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD200',
      summary: 'Revestimiento interior con friso de madera',
      unit: 'm2',
      price: 62,
      cost: 44,
      longText:
        'Suministro y montaje de friso fijado sobre subestructura existente apta; sin subestructura, nivelación ni barnizado posterior.',
      measurement: 'Superficie neta de pared revestida, descontando huecos y cortes sin friso.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD210',
      summary: 'Lijado y acabado de puerta de madera conservada',
      unit: 'ud',
      price: 83,
      cost: 57,
      longText:
        'Lijado y aplicación de acabado en las dos caras y cantos accesibles de una hoja apta; sin cerco, reparación de golpes ni cambio de herrajes.',
      measurement:
        'Una unidad por hoja tratada; no sumar otra partida de acabado para las mismas caras y cantos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MAD220',
      summary: 'Forrado de peldaño con huella de madera',
      unit: 'ud',
      price: 96,
      cost: 67,
      longText:
        'Suministro y fijación de huella a medida sobre peldaño estable preparado; sin contrahuella, barandilla ni modificación de la escalera.',
      measurement:
        'Una unidad por huella revestida; no medir su superficie como pavimento ni repetir su canto como perfil.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
