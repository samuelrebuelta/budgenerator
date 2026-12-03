import type { StarterChapter } from '../version.js';

export const PRE = {
  id: 'previos-auxiliares',
  code: 'PRE#',
  name: 'Previos y auxiliares',
  items: [
    {
      code: 'PRE010',
      summary: 'Levantamiento de medidas de reforma',
      unit: 'ud',
      price: 48,
      cost: 29,
      longText:
        'Toma de cotas y croquis de una estancia de hasta 25 m²; sin proyecto ni replanteo de instalación. Para estancias de mayor superficie, valoración específica.',
      measurement:
        'Una estancia de hasta 25 m² documentada; no fraccionar una estancia mayor en varias unidades.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE020',
      summary: 'Protección temporal de pavimento conservado',
      unit: 'm2',
      price: 5.4,
      cost: 3.3,
      longText:
        'Colocación y retirada de cartón protector y film en pavimento conservado, en zona de obra o de paso. Solo protege suelo; no repetir una superficie ni un elemento protegido en otra partida.',
      measurement:
        'Superficie de suelo cubierta en zona de obra o de paso, medida una sola vez, sin solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE030',
      summary: 'Protección temporal de mobiliario fijo',
      unit: 'm2',
      price: 4.7,
      cost: 2.8,
      longText:
        'Cubre frentes y encimeras de mobiliario fijo conservado con lámina y cinta aptas; sin mover muebles. No incluye suelo ni mobiliario móvil; no sumar protección ya incluida.',
      measurement:
        'Superficie desarrollada de mobiliario fijo protegida una sola vez, sin solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE040',
      summary: 'Barrera antipolvo con paso practicable',
      unit: 'ud',
      price: 46,
      cost: 29,
      longText:
        'Pantalla temporal de film en hueco de hasta 1,20 × 2,50 m, con cierre practicable; montaje y retirada.',
      measurement: 'Un hueco protegido, sin repetir por cada oficio.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE050',
      summary: 'Señalización temporal de paso interior',
      unit: 'ud',
      price: 24,
      cost: 13,
      longText:
        'Delimitación de un acceso de obra mediante avisos y balizas reutilizables; sin vallado exterior.',
      measurement: 'Un acceso señalizado durante la intervención.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE060',
      summary: 'Despeje interior de mobiliario móvil',
      unit: 'h',
      price: 22,
      cost: 14,
      longText:
        'Traslado y retorno de muebles dentro de la vivienda; sin desmontaje, embalaje ni transporte exterior.',
      measurement: 'Horas efectivas de un operario, sin incluir esperas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE070',
      summary: 'Protección temporal de mobiliario móvil sin traslado',
      unit: 'ud',
      price: 26,
      cost: 15,
      longText:
        'Envoltorio temporal de una unidad de mobiliario móvil que permanece en la zona de obra; excluye traslado, mobiliario fijo y pavimento. No sumar si la protección ya está incluida.',
      measurement: 'Una unidad móvil completamente protegida, contada una sola vez.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE080',
      summary: 'Alquiler diario de torre móvil interior',
      unit: 'ud',
      price: 54,
      cost: 35,
      longText:
        'Alquiler por jornada de una torre móvil para acceso interior. No incluye transporte de ida y vuelta, montaje, desmontaje ni operario; valorar por separado si proceden y no están incluidos. No sumar si el acceso lo aporta otra partida.',
      measurement:
        'Una torre por jornada de alquiler, sin repetir la misma jornada por cada oficio.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE090',
      summary: 'Limpieza fina de entrega',
      unit: 'm2',
      price: 6.2,
      cost: 4.2,
      longText:
        'Aspirado y limpieza superficial al finalizar; sin escombros, restos adheridos ni retirada de protecciones.',
      measurement: 'Superficie de suelo de las estancias limpiadas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PRE100',
      summary: 'Registro fotográfico previo de zonas conservadas',
      unit: 'ud',
      price: 32,
      cost: 19,
      longText:
        'Inventario visual de acabados conservados y desperfectos visibles de una estancia; sin peritaje ni toma de cotas.',
      measurement: 'Una estancia con registro entregado.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
