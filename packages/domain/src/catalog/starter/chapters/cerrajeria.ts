import type { StarterChapter } from '../version.js';

export const CER = {
  id: 'cerrajeria',
  code: 'CER#',
  name: 'Cerrajería',
  items: [
    {
      code: 'CER010',
      summary: 'Desmontaje de barandilla metálica existente',
      unit: 'ml',
      price: 23,
      cost: 16,
      longText:
        'Desmontaje por tramos y acopio en obra; sin transporte, reparación de soporte ni protección provisional de borde.',
      measurement: 'Longitud de barandilla retirada siguiendo su eje, incluidos tramos inclinados.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER020',
      summary: 'Suministro de barandilla metálica para borde',
      unit: 'ml',
      price: 119,
      cost: 86,
      longText:
        'Fabricación y entrega de tramos de barandilla con acabado de taller y postes, según geometría y prestaciones especificadas; sin montaje ni adecuar soporte.',
      measurement:
        'Longitud por eje según despiece aprobado, incluidos tramos inclinados; no medir postes o huecos internos aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER030',
      summary: 'Montaje de barandilla metálica sobre soporte apto',
      unit: 'ml',
      price: 48,
      cost: 33,
      longText:
        'Colocación y fijación de tramos de suministro separado con anclajes previstos en el diseño; sin reparar base ni ejecutar protección provisional.',
      measurement:
        'Longitud por eje de barandilla fijada, incluidos tramos inclinados; no añadir fijaciones ya incluidas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER040',
      summary: 'Pasamanos mural metálico',
      unit: 'ml',
      price: 54,
      cost: 38,
      longText:
        'Suministro y fijación de asidero independiente con soportes sobre pared apta; no incluye barandilla ni refuerzo del paramento.',
      measurement:
        'Longitud por eje del pasamanos instalado; no sumar si se trata del remate superior incluido en una barandilla.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER050',
      summary: 'Desmontaje de reja fija',
      unit: 'ud',
      price: 41,
      cost: 28,
      longText:
        'Retirada de reja y acopio en obra; sin transporte, reparar fachada ni instalar sustitución.',
      measurement:
        'Una unidad por hueco del que se retira una reja fija, sin contar sus barras o paños.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER060',
      summary: 'Suministro de reja metálica fija',
      unit: 'm2',
      price: 128,
      cost: 92,
      longText:
        'Fabricación y entrega de reja con marco y acabado de taller, según despiece; sin fijaciones ni montaje.',
      measurement:
        'Superficie rectangular exterior del marco; para formas no rectangulares, área proyectada del contorno real.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER070',
      summary: 'Montaje de reja fija de suministro separado',
      unit: 'ud',
      price: 77,
      cost: 52,
      longText:
        'Presentación, nivelado y fijación de una reja de hasta 2 m² sobre soporte apto, con fijaciones; sin suministrar reja ni reparar paramento.',
      measurement: 'Una unidad por reja colocada, dentro de la superficie exterior indicada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER080',
      summary: 'Desmontaje de puerta metálica auxiliar',
      unit: 'ud',
      price: 65,
      cost: 45,
      longText:
        'Retirada de hoja y marco y acopio en obra; no incluye transporte, obra civil ni protección temporal del hueco.',
      measurement:
        'Una unidad por hueco liberado de hoja y marco; no sumar retirada de cerradura de esa misma puerta.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER090',
      summary: 'Suministro de puerta metálica de cuarto auxiliar',
      unit: 'ud',
      price: 309,
      cost: 221,
      longText:
        'Hoja, marco, bisagras y cierre básico de una puerta de servicio de una hoja; no incluye montaje ni prestaciones certificadas especiales.',
      measurement: 'Una unidad por conjunto de hoja y marco entregado para un hueco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER100',
      summary: 'Montaje de puerta metálica auxiliar',
      unit: 'ud',
      price: 116,
      cost: 77,
      longText:
        'Fijación y ajuste sobre hueco apto de hoja, marco y cierre de suministro separado; sin modificar fábrica ni añadir cerradura especial.',
      measurement:
        'Una unidad por puerta auxiliar montada y operativa; no medir por separado el reglaje inicial.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER110',
      summary: 'Reposición de cilindro en cerradura existente',
      unit: 'ud',
      price: 57,
      cost: 39,
      longText:
        'Extracción y reposición de cilindro compatible con juego de llaves; se conserva el cuerpo de cerradura y sus herrajes.',
      measurement: 'Una unidad por cilindro cambiado, no por llave ni por lado practicable.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER120',
      summary: 'Reposición completa de cerradura de seguridad',
      unit: 'ud',
      price: 149,
      cost: 104,
      longText:
        'Retirada y reposición del cuerpo de cerradura, cilindro y llaves en alojamiento compatible; sin nueva puerta ni adaptar el hueco.',
      measurement:
        'Una unidad por conjunto sustituido; no sumar reposición de cilindro en ese mismo conjunto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER130',
      summary: 'Reparación localizada de herraje metálico',
      unit: 'h',
      price: 44,
      cost: 31,
      longText:
        'Mano de obra para corregir encaje o fijación de herraje existente no incluido en otro montaje; excluye recambios y reparación de elementos estructurales.',
      measurement:
        'Horas efectivas registradas en el parte de trabajo; no sumar reglajes incluidos en otra partida del mismo elemento.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'CER140',
      summary: 'Comprobación documentada de fijaciones de cerrajería',
      unit: 'ud',
      price: 36,
      cost: 26,
      longText:
        'Inspección visual y funcional con registro de un elemento instalado según alcance acordado; sin prueba de carga, certificación ni reparaciones.',
      measurement:
        'Una unidad por tramo continuo de barandilla o por hueco inspeccionado con registro; no repetir una comprobación ya contratada.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
