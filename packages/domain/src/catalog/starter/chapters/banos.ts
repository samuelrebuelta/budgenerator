import type { StarterChapter } from '../version.js';

export const BAN = {
  id: 'banos',
  code: 'BAN#',
  name: 'Baños',
  items: [
    {
      code: 'BAN010',
      summary: 'Retirada de inodoro existente',
      unit: 'ud',
      price: 40,
      cost: 27,
      longText:
        'Desconexión segura, desmontaje y acopio en obra. Sin demolición de bastidor oculto ni transporte. No sumar si un desmontaje general ya lo cubre.',
      measurement: 'Un inodoro retirado; cisterna del propio conjunto incluida en el recuento.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN020',
      summary: 'Retirada de lavabo existente',
      unit: 'ud',
      price: 33,
      cost: 22,
      longText:
        'Desconexión de grifo y sifón, retirada de la pieza y acopio. No incluye desmontaje del mueble independiente ni transporte.',
      measurement: 'Un lavabo retirado con sus accesorios solidarios.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN030',
      summary: 'Retirada de bañera o plato existente',
      unit: 'ud',
      price: 76,
      cost: 51,
      longText:
        'Desconexión y levantado de un aparato accesible con acopio en obra, conservando el soporte. Sin picado de revestimiento, demolición, retirada o preparación de la base ni transporte. Para una bañera cuyas acometidas ya estén desconectadas, valorar solo el desmontaje y acopio del vaso; nunca sumar ambas retiradas para la misma bañera.',
      measurement: 'Un aparato retirado; no medir un plato y una bañera por la misma pieza.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN040',
      summary: 'Retirada de mampara existente',
      unit: 'ud',
      price: 43,
      cost: 28,
      longText:
        'Desmontaje controlado de perfiles y hojas con acopio en obra. No incluye entrega a gestor ni remates del soporte.',
      measurement: 'Un conjunto retirado, no una unidad por panel.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN050',
      summary: 'Suministro de inodoro de pie',
      unit: 'ud',
      price: 192,
      cost: 138,
      longText:
        'Conjunto de taza, cisterna y asiento para salida compatible, sin montaje, latiguillo ni manguito. Alternativa al suministro de inodoro suspendido con bastidor para la misma posición.',
      measurement: 'Un conjunto completo entregado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN060',
      summary: 'Montaje de inodoro de pie',
      unit: 'ud',
      price: 69,
      cost: 47,
      longText:
        'Presentación, nivelación y fijación del conjunto aportado. Coordinar la conexión de agua a la cisterna y el enlace a desagüe con manguito; no incluye ninguno de los dos. Alternativa al montaje de inodoro suspendido con bastidor.',
      measurement: 'Un conjunto fijado al soporte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN070',
      summary: 'Suministro de inodoro suspendido con bastidor',
      unit: 'ud',
      price: 363,
      cost: 259,
      longText:
        'Conjunto de taza, asiento, bastidor, cisterna oculta y pulsador; revisar compatibilidad de piezas. No incluye montaje ni conexiones. No sumar el suministro de un inodoro de pie en la misma posición.',
      measurement: 'Un conjunto entregado; sin contar el bastidor de nuevo como otra unidad.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN080',
      summary: 'Montaje de inodoro suspendido con bastidor',
      unit: 'ud',
      price: 159,
      cost: 111,
      longText:
        'Nivelación y fijación de bastidor y taza, y colocación de mando. Sin cierre de tabique ni conexiones de agua o desagüe. Si el conjunto aporta un manguito compatible, valorar solo su colocación y enlace a desagüe, no el suministro de otro manguito. Alternativa al montaje de inodoro de pie.',
      measurement: 'Un conjunto mecánico ejecutado, no una unidad por componente.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN090',
      summary: 'Suministro de lavabo sobre mueble',
      unit: 'ud',
      price: 111,
      cost: 77,
      longText:
        'Pieza cerámica para encimera o base compatible, sin mueble, grifo, válvula ni sifón.',
      measurement: 'Un lavabo entregado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN100',
      summary: 'Montaje de lavabo sobre mueble',
      unit: 'ud',
      price: 54,
      cost: 35,
      longText:
        'Asiento, fijación y sellado del lavabo sobre soporte preparado. No incluye mueble, mecanizado, grifo ni desagüe. No sumar si la colocación ya forma parte de un lote de mueble con lavabo.',
      measurement: 'Un lavabo fijado, no un cargo por cada punto de anclaje.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN110',
      summary: 'Suministro de grifo monomando de lavabo',
      unit: 'ud',
      price: 67,
      cost: 45,
      longText:
        'Grifo para un orificio, con latiguillos del conjunto. Sin montaje ni conexiones del grifo, que se valoran aparte.',
      measurement: 'Un grifo completo entregado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN120',
      summary: 'Suministro de plato prefabricado de ducha',
      unit: 'ud',
      price: 229,
      cost: 162,
      longText:
        'Plato de resina de formato orientativo 80 × 120 cm, sin válvula ni mampara. Alternativo a la ducha de obra con pendientes de mortero en la misma posición.',
      measurement: 'Un plato entregado; indicar dimensiones previstas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN130',
      summary: 'Montaje de plato prefabricado de ducha',
      unit: 'ud',
      price: 120,
      cost: 85,
      longText:
        'Asiento, nivelación del plato y sellado del borde sobre base apta, ya preparada. No incluye demolición, reconstrucción ni regularización del apoyo, ni el juego de evacuación o su enlace al desagüe, la pendiente del suelo de ducha de obra o la membrana bajo revestimiento. No sumar la formación de pendientes de ducha para la misma huella del plato.',
      measurement:
        'Un plato asentado; no medir también una base de pendientes de ducha de obra bajo él.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN140',
      summary: 'Suministro de mampara de ducha',
      unit: 'ud',
      price: 241,
      cost: 174,
      longText:
        'Conjunto de perfiles y hojas para hueco aproximado de 120 cm; verificar medidas y soporte antes del pedido. Sin montaje.',
      measurement: 'Una mampara completa entregada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN150',
      summary: 'Suministro de mezclador exterior de ducha',
      unit: 'ud',
      price: 94,
      cost: 64,
      longText:
        'Mezclador de superficie con ducha de mano y soporte del conjunto. Sin montaje ni conexión del mezclador exterior ni rozas. No usar para la variante de cuerpo empotrado.',
      measurement: 'Un conjunto completo entregado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN160',
      summary: 'Montaje de mampara de ducha',
      unit: 'ud',
      price: 103,
      cost: 69,
      longText:
        'Aplomado, fijación y sellado de mampara aportada sobre soportes terminados. Sin mampara ni impermeabilización de paramentos.',
      measurement: 'Un conjunto montado, incluyendo perfiles y hojas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN170',
      summary: 'Suministro de mueble de lavabo',
      unit: 'ud',
      price: 208,
      cost: 147,
      longText:
        'Módulo base de alrededor de 80 cm, con cajones y herrajes, sin lavabo, grifo ni accesorios hidráulicos.',
      measurement: 'Un módulo entregado, incluidos sus herrajes de serie.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN180',
      summary: 'Montaje de mueble de lavabo',
      unit: 'ud',
      price: 73,
      cost: 48,
      longText:
        'Nivelación y anclaje de módulo sobre paramento apto, sin colocación de lavabo ni modificaciones de instalaciones.',
      measurement: 'Un módulo fijado; no contar aparte cajones o puertas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN190',
      summary: 'Membrana bajo revestimiento en zona húmeda',
      unit: 'm2',
      price: 24.5,
      cost: 16.6,
      longText:
        'Suministro y colocación de sistema de membrana con bandas de esquina, solapes y encuentro compatible con la brida cuando exista. Sobre soporte listo. Sin recrecido, revestimiento ni prueba de estanqueidad de la zona de ducha.',
      measurement:
        'Superficie neta protegida de suelo y paredes, por sus planos reales; no contar bandas ni solapes aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN200',
      summary: 'Prueba de estanqueidad de la zona de ducha',
      unit: 'ud',
      price: 74,
      cost: 50,
      longText:
        'Comprobación previa al revestimiento de vaso impermeabilizado e inundable, con soporte y sistema ya curados y obturación compatible. Fijar nivel, plazo y criterio según solución y proyecto; observar juntas, pérdidas y recintos accesibles. Sin reparar ni certificar. No sustituye la prueba de estanqueidad de la red de evacuación.',
      measurement:
        'Una por vaso inundable ensayado; no aplicar como prueba de mero sellado de plato prefabricado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN220',
      summary: 'Suministro de bañera acrílica',
      unit: 'ud',
      price: 248,
      cost: 177,
      longText:
        'Vaso de unos 150 × 70 cm con soporte de serie, sin grifería ni juego de descarga. Variante de plato prefabricado o ducha de obra para el mismo hueco.',
      measurement: 'Una bañera entregada; anotar formato y tipo de apoyo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'BAN230',
      summary: 'Montaje de bañera acrílica',
      unit: 'ud',
      price: 135,
      cost: 93,
      longText:
        'Nivelación, fijación y sellado del vaso aportado sobre base preparada. Sin faldón de obra, grifería ni juego de evacuación o su enlace al desagüe. No sumar montaje de plato o base de ducha en el mismo hueco.',
      measurement: 'Una bañera instalada, sin contar soportes de serie por separado.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
