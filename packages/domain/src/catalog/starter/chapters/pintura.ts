import type { StarterChapter } from '../version.js';

export const PIN = {
  id: 'pintura',
  code: 'PIN#',
  name: 'Pintura',
  items: [
    {
      code: 'PIN010',
      summary: 'Pintura plástica mate en paredes interiores',
      unit: 'm2',
      price: 10.95,
      cost: 7.3,
      longText: 'Dos manos sobre pared preparada; sin reparaciones del soporte.',
      measurement:
        'Superficie neta de pared pintada, descontados huecos; las dos manos se miden una vez.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'PIN020',
      summary: 'Pintura plástica mate en techos interiores',
      unit: 'm2',
      price: 13.4,
      cost: 9.65,
      longText: 'Dos manos sobre techo preparado de hasta 3 m de altura.',
      measurement: 'Superficie neta de techo pintada, sin multiplicar por el número de manos.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'PIN030',
      summary: 'Preparación ligera de pintura interior existente',
      unit: 'm2',
      price: 5.8,
      cost: 3.8,
      longText:
        'Matizado, lijado superficial y desempolvado sobre película firme; excluye decapado, alisado e imprimación.',
      measurement: 'Superficie neta trabajada; no sumar lijado incorporado a otra preparación.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN040',
      summary: 'Raspado de pintura descamada hasta borde firme',
      unit: 'm2',
      price: 8.4,
      cost: 5.8,
      longText:
        'Retirada manual localizada de película sin adherencia; no sanea el soporte mineral ni corrige la causa del desprendimiento.',
      measurement: 'Superficie neta efectivamente raspada, no todo el paño por defecto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN050',
      summary: 'Masillado localizado de marcas superficiales',
      unit: 'm2',
      price: 11,
      cost: 7.4,
      longText:
        'Relleno y lijado de marcas y pequeños golpes, hasta 2 mm de profundidad; sin reparar fisuras activas ni resanar mortero.',
      measurement:
        'Superficie neta de zonas masilladas; no sumar si está incluida en el alisado del paño.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN060',
      summary: 'Alisado de relieve ligero en pared estable',
      unit: 'm2',
      price: 18.3,
      cost: 13.1,
      longText:
        'Tendido de pasta y lijado para cubrir relieve superficial hasta 3 mm; sin decapado ni imprimación de pintura.',
      measurement:
        'Superficie neta alisada; alternativa a otros acabados continuos de preparación en esa área.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN070',
      summary: 'Imprimación fijadora sobre soporte mineral seco',
      unit: 'm2',
      price: 4.9,
      cost: 3.15,
      longText:
        'Una mano de fijador compatible sobre soporte seco, cohesivo y limpio; sin reparación ni pintura de terminación.',
      measurement: 'Superficie neta imprimada, una vez; no sumar si el acabado incluye fijador.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN080',
      summary: 'Pintura interior lavable en paredes',
      unit: 'm2',
      price: 15.2,
      cost: 10.5,
      longText:
        'Dos manos de acabado lavable sobre pared interior preparada. Sin preparar, sanear o imprimar el soporte ni proteger suelos o mobiliario. No impermeabiliza ni corrige humedades. Es una alternativa a la pintura plástica mate de paredes interiores en el mismo paño.',
      measurement: 'Superficie neta pintada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN090',
      summary: 'Acabado de pintura para techos de baño y cocina',
      unit: 'm2',
      price: 17.6,
      cost: 12.3,
      longText:
        'Dos manos de pintura interior apta para ambientes húmedos sobre techo seco y preparado. Sin preparar o imprimar el soporte ni proteger suelos o mobiliario. No resuelve condensación ni moho activo. Es una alternativa a la pintura plástica mate de techos interiores en ese techo.',
      measurement: 'Superficie neta pintada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN100',
      summary: 'Esmalte al agua en hoja lisa de puerta de madera',
      unit: 'ud',
      price: 74,
      cost: 52,
      longText:
        'Dos manos sobre hoja de hasta 0,85 × 2,10 m preparada, ambas caras y cantos. No incluye cerco, desmontaje, preparación o imprimación del soporte ni protección de elementos cercanos.',
      measurement: 'Una hoja completamente esmaltada, sin contar caras sueltas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN110',
      summary: 'Esmalte de acabado sobre superficie metálica interior',
      unit: 'm2',
      price: 19.7,
      cost: 13.8,
      longText:
        'Dos manos sobre metal limpio, preparado y compatible. Sin desoxidado, imprimación anticorrosiva ni protección de elementos cercanos.',
      measurement: 'Superficie desarrollada realmente pintada, sin huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN120',
      summary: 'Imprimación anticorrosiva en acero preparado',
      unit: 'm2',
      price: 10.5,
      cost: 7.4,
      longText:
        'Una mano de imprimación compatible sobre acero limpio de óxido y seco; no incluye desoxidado ni esmalte.',
      measurement: 'Superficie desarrollada de metal imprimada, sin huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN130',
      summary: 'Barniz incoloro en madera interior no transitable',
      unit: 'm2',
      price: 22.8,
      cost: 16.4,
      longText:
        'Dos manos sobre madera preparada con lijado entre manos. Sin decapado o preparación inicial, teñido, tratamiento de xilófagos ni protección de elementos cercanos.',
      measurement: 'Superficie desarrollada barnizada, sin multiplicar por manos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN140',
      summary: 'Colocación de papel pintado aportado por el cliente',
      unit: 'm2',
      price: 19.3,
      cost: 13.6,
      longText:
        'Adhesivo y colocación de papel aportado sobre pared preparada. No incluye el papel, retirada de revestimiento antiguo, preparación de la pared ni protección de suelos o mobiliario.',
      measurement: 'Superficie neta empapelada, sin añadir merma de corte por patrón.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'PIN150',
      summary: 'Imprimación bloqueadora de manchas secas',
      unit: 'm2',
      price: 7.9,
      cost: 5.15,
      longText:
        'Una mano localizada sobre manchas residuales secas tras corregir su origen; excluye saneamiento, tratamiento de moho y acabado.',
      measurement:
        'Superficie neta de manchas y sus márgenes realmente sellados; no sumar fijador si es la misma capa.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
