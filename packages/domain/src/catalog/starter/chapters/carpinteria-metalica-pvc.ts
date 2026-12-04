import type { StarterChapter } from '../version.js';

export const MET = {
  id: 'carpinteria-metalica-pvc',
  code: 'MET#',
  name: 'Carpintería metálica y PVC',
  items: [
    {
      code: 'MET010',
      summary: 'Desmontaje de ventana exterior existente',
      unit: 'ud',
      price: 58,
      cost: 40,
      longText:
        'Retirada de hojas y marco con acopio en obra, sin intervenir en dintel ni transportar residuos; persiana presupuestada aparte si se retira.',
      measurement:
        'Una unidad por hueco de ventana desmontado, no por hoja; no medir vidrios de esa misma ventana como retirada separada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET020',
      summary: 'Suministro de ventana abatible de PVC acristalada',
      unit: 'ud',
      price: 318,
      cost: 237,
      longText:
        'Conjunto de marco, hoja, herrajes y doble acristalamiento para hueco de hasta 1,50 m²; sin montaje, persiana ni accesorios.',
      measurement:
        'Una unidad por conjunto entregado dentro del tamaño indicado, medido por dimensiones exteriores del marco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET030',
      summary: 'Suministro de ventana de aluminio con rotura térmica',
      unit: 'ud',
      price: 386,
      cost: 280,
      longText:
        'Ventana practicable con marco, herrajes y doble acristalamiento para hueco de hasta 1,50 m²; sin montaje ni persiana.',
      measurement:
        'Una unidad por conjunto entregado dentro del tamaño indicado, medido por dimensiones exteriores del marco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET040',
      summary: 'Montaje de ventana acristalada en hueco preparado',
      unit: 'ud',
      price: 126,
      cost: 87,
      longText:
        'Colocación, calzado, fijación y sellado inicial del marco suministrado aparte; incluye ajuste de hoja, no suministro, vierteaguas ni acabado de albañilería.',
      measurement:
        'Una unidad por marco acristalado montado; no sumar renovación de sellado ni ajuste por la misma intervención.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET050',
      summary: 'Suministro de balconera corredera de aluminio',
      unit: 'ud',
      price: 610,
      cost: 463,
      longText:
        'Conjunto de dos hojas acristaladas, marco y guías para hueco de hasta 4 m²; sin colocación, persiana ni obra civil.',
      measurement:
        'Una unidad por conjunto entregado dentro del tamaño indicado, medido por dimensiones exteriores del marco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET060',
      summary: 'Montaje de balconera corredera en hueco preparado',
      unit: 'ud',
      price: 184,
      cost: 130,
      longText:
        'Fijación, sellado inicial del perímetro y ajuste de la balconera de suministro separado. No incluye la formación del umbral ni el desmontaje de la balconera previa, que se mide aparte si se necesita.',
      measurement:
        'Una unidad por conjunto montado; no añadir montaje de ventana ni sellado por el mismo marco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET070',
      summary: 'Desmontaje de persiana enrollable existente',
      unit: 'ud',
      price: 29,
      cost: 20,
      longText:
        'Retirada de paño y accionamiento manual con acopio en obra, conservando caja y guías; sin transporte ni retirada de ventana.',
      measurement:
        'Una unidad por persiana desmontada; si hay que quitar la caja, valorar esa actuación aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET080',
      summary: 'Persiana manual para cajón existente',
      unit: 'ud',
      price: 145,
      cost: 102,
      longText:
        'Suministro y montaje de paño y accionamiento manual sobre cajón y guías compatibles, hasta 2 m² de paño; sin cajón, motor ni desmontaje anterior.',
      measurement:
        'Una unidad por paño instalado dentro de la superficie indicada; no se suma a un módulo completo en el mismo hueco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET090',
      summary: 'Módulo aislado de persiana manual',
      unit: 'ud',
      price: 246,
      cost: 172,
      longText:
        'Cajón aislado, guías, paño de hasta 2 m² y accionamiento manual suministrados y montados sobre hueco compatible; sin desmontaje, alimentación ni remates de obra.',
      measurement: 'Una unidad por módulo completo instalado; no sumar MET080 en ese mismo hueco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET100',
      summary: 'Sustitución de cinta de persiana',
      unit: 'ud',
      price: 37,
      cost: 23,
      longText:
        'Retirada y reposición de cinta manual manteniendo paño, cajón y recogedor operativos; sin motorización ni cambio de paño.',
      measurement:
        'Una unidad por cinta reemplazada; no sumar en un accionamiento nuevo ni en persiana completa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET110',
      summary: 'Mosquitera enrollable en ventana',
      unit: 'ud',
      price: 88,
      cost: 62,
      longText:
        'Suministro y colocación de mosquitera con guías para hueco de hasta 1,50 m²; sin modificar la ventana ni sus sellados.',
      measurement:
        'Una unidad por mosquitera colocada dentro del tamaño indicado, medida en el hueco libre.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET120',
      summary: 'Reposición de doble acristalamiento en hoja existente',
      unit: 'm2',
      price: 101,
      cost: 73,
      longText:
        'Desmontaje y acopio del vidrio dañado y suministro y calzado de doble vidrio compatible, conservando hoja y marco; sin gestión de residuo ni modificar perfiles.',
      measurement:
        'Superficie por dimensiones de fabricación de cada unidad de vidrio repuesta; no añadir al suministro de ventanas ya acristaladas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET130',
      summary: 'Renovación de sellado en ventana conservada',
      unit: 'ml',
      price: 13,
      cost: 8.5,
      longText:
        'Retirada del sellante degradado y ejecución de junta compatible sobre perímetro accesible; sin desmontar carpintería ni reparar albañilería.',
      measurement:
        'Longitud real de junta saneada; interior y exterior se miden por separado solo si se interviene en las dos caras.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET140',
      summary: 'Ajuste de herraje de ventana practicable',
      unit: 'ud',
      price: 35,
      cost: 22,
      longText:
        'Regulación de hoja y comprobación de cierre, sin añadir ni sustituir herrajes ni cambiar juntas.',
      measurement:
        'Una unidad por hoja regulada; no sumar al montaje inicial ni a una reposición que ya incluya el reglaje.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET150',
      summary: 'Sustitución de junta de cierre de ventana',
      unit: 'ml',
      price: 9,
      cost: 6,
      longText:
        'Retirada de junta envejecida y colocación de junta compatible en ranura existente; sin sellar el perímetro entre marco y obra.',
      measurement:
        'Longitud neta de junta de cierre sustituida por cada perfil efectivamente equipado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET160',
      summary: 'Vierteaguas de aluminio para hueco de ventana',
      unit: 'ml',
      price: 43,
      cost: 29,
      longText:
        'Suministro y fijación de vierteaguas con goterón y remates laterales sobre soporte preparado; sin modificar el alféizar ni sellar el marco.',
      measurement:
        'Longitud instalada por el frente del hueco, incluidos los remates sin medirlos como partidas adicionales.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET170',
      summary: 'Comprobación funcional documentada de carpintería exterior',
      unit: 'ud',
      price: 24,
      cost: 18,
      longText:
        'Registro independiente de apertura, bloqueo y revisión visual de juntas y drenajes; sin ensayo de laboratorio ni corrección de defectos.',
      measurement:
        'Una unidad por hueco revisado con registro entregado; no confundir con el ajuste básico incluido en montaje.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'MET180',
      summary: 'Desmontaje de balconera corredera existente',
      unit: 'ud',
      price: 89,
      cost: 61,
      longText:
        'Retirada de hojas acristaladas, marco y guías con acopio en obra; sin retirar persiana, reparar umbral o paramentos ni transportar residuos.',
      measurement:
        'Una unidad por hueco del que se retira la balconera completa; no añadir desmontaje de ventana ni retirada de vidrios para ese mismo conjunto.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
