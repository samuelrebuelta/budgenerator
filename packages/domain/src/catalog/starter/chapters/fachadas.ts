import type { StarterChapter } from '../version.js';

export const FAC = {
  id: 'fachadas',
  code: 'FAC#',
  name: 'Fachadas',
  items: [
    {
      code: 'FAC010',
      summary: 'Picado y acopio de revestimiento exterior suelto',
      unit: 'm2',
      price: 18.5,
      cost: 12.7,
      longText:
        'Retirada controlada de capa no estructural y acopio en obra; sin reconstrucción, transporte ni medios generales de acceso.',
      measurement: 'Por área neta picada, no por paño completo si la intervención es parcial.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC020',
      summary: 'Limpieza de paramento antes de rehabilitar',
      unit: 'm2',
      price: 9.8,
      cost: 6.6,
      longText:
        'Limpieza superficial mediante método compatible con el soporte; sin picado, reparación ni capas de acabado.',
      measurement:
        'Por superficie neta limpiada; no sumar si el sistema aplicado ya incluye esa operación.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC030',
      summary: 'Reparación localizada de enfoscado de fachada',
      unit: 'm2',
      price: 35,
      cost: 24.2,
      longText:
        'Reposición de mortero sobre soporte saneado hasta 20 mm; sin retirada previa, terminación decorativa ni reparación estructural.',
      measurement:
        'Por superficie neta de parches repuestos; alternativa a enfoscado continuo en la misma superficie.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC040',
      summary: 'Enfoscado continuo de fachada hasta 15 mm',
      unit: 'm2',
      price: 27.7,
      cost: 18.8,
      longText:
        'Suministro y aplicación de capa continua sobre base firme; sin picado, pintura ni aislamiento exterior.',
      measurement: 'Por superficie neta revestida, descontando huecos y paños no tratados.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC050',
      summary: 'Reparación de fisura superficial no activa',
      unit: 'ml',
      price: 18.3,
      cost: 12.4,
      longText:
        'Saneado y relleno localizado de fisura no estructural; sin tratar juntas de movimiento ni pintar el paño.',
      measurement: 'Por longitud real de fisura tratada una vez.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC060',
      summary: 'Renovación de sellado de junta de movimiento',
      unit: 'ml',
      price: 22.6,
      cost: 15.7,
      longText:
        'Extracción de sellante anterior, limpieza y reposición con fondo de junta; sin reconstrucción de bordes ni ajuste estructural.',
      measurement:
        'Por longitud efectiva de junta renovada; no duplicar como reparación de fisura.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC070',
      summary: 'Sistema exterior SATE con placa aislante de 80 mm',
      unit: 'm2',
      price: 86,
      cost: 61.5,
      longText:
        'Suministro y colocación de placa, fijaciones, capa armada y acabado continuo del sistema; sin retirada previa ni medios generales de acceso.',
      measurement:
        'Por superficie neta del sistema instalado; no volver a medir sus capas, malla ni acabado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC080',
      summary: 'Remate SATE en jambas y dinteles de hueco',
      unit: 'ml',
      price: 25.2,
      cost: 17.8,
      longText:
        'Solución para retornos de hasta 25 cm no incluidos en el paño base; sin carpintería ni vierteaguas.',
      measurement:
        'Por longitud realmente forrada de jamba o dintel; excluir estos retornos de la partida medida por m².',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC090',
      summary: 'Acabado mineral de fachada sobre base preparada',
      unit: 'm2',
      price: 21.4,
      cost: 14.5,
      longText:
        'Imprimación y acabado mineral sobre enfoscado apto sin revestimiento de sistema; sin saneado, SATE ni pintura adicional.',
      measurement:
        'Por superficie neta acabada; no agregar encima del acabado ya incluido en el SATE.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC100',
      summary: 'Colocación de vierteaguas en hueco de fachada',
      unit: 'ml',
      price: 63,
      cost: 45.5,
      longText:
        'Suministro, colocación y sellado de pieza con goterón sobre base preparada; retirada de la pieza anterior y reparación de base aparte.',
      measurement: 'Por longitud de vierteaguas nuevo instalado, sin contar laterales dos veces.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC110',
      summary: 'Reparación superficial de cornisa de fachada',
      unit: 'ml',
      price: 59,
      cost: 41,
      longText:
        'Saneo local y reposición no estructural de perfil con mortero; sin andamio, impermeabilización superior ni intervención sobre armaduras.',
      measurement: 'Por longitud efectivamente reparada, no por cornisa completa.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FAC120',
      summary: 'Revisión visual de paño de fachada accesible',
      unit: 'h',
      price: 53,
      cost: 36,
      longText:
        'Inspección visual y relación de incidencias observables; sin ensayos destructivos, medios elevados ni dictamen o certificado.',
      measurement: 'Por hora de técnico dedicada a la revisión.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
