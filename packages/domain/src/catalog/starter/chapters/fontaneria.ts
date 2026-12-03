import type { StarterChapter } from '../version.js';

export const FON = {
  id: 'fontaneria',
  code: 'FON#',
  name: 'Fontanería',
  items: [
    {
      code: 'FON010',
      summary: 'Tendido interior multicapa Ø16',
      unit: 'ml',
      price: 17.4,
      cost: 11.9,
      longText:
        'Suministro y montaje de tubería para ramal de agua fría (AF) o caliente (ACS), con fijaciones y uniones intermedias. Sin llaves, terminales ni rozas. Ø exterior de referencia; alternativa al multicapa de Ø20 o al cobre de Ø15 para el mismo tramo.',
      measurement:
        'Longitud por eje de cada tubo instalado; medir AF y ACS por separado, sin sumar accesorios.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON020',
      summary: 'Tendido interior multicapa Ø20',
      unit: 'ml',
      price: 21.9,
      cost: 15.1,
      longText:
        'Suministro y montaje de tubería para tramo de distribución AF o ACS, con fijaciones y uniones intermedias. Sin llaves, terminales ni rozas. Ø exterior de referencia; no sumar multicapa de Ø16 ni cobre de Ø15 en el mismo tramo.',
      measurement:
        'Longitud por eje de cada tubo instalado; medir AF y ACS por separado, sin sumar accesorios.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON030',
      summary: 'Tendido interior de cobre Ø15',
      unit: 'ml',
      price: 24.6,
      cost: 17.8,
      longText:
        'Suministro y montaje de tubo de cobre para ramal AF o ACS, con fijaciones y uniones intermedias. Sin llaves, terminales ni apertura o tapado de rozas. Ø exterior de referencia; elegir este material o multicapa por tramo.',
      measurement:
        'Longitud por eje de cada tubo instalado; medir AF y ACS por separado, sin sumar accesorios.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON040',
      summary: 'Aislamiento de conducción de ACS',
      unit: 'ml',
      price: 5.8,
      cost: 3.8,
      longText:
        'Colocación de coquilla flexible sobre tubo accesible, con espesor y diámetro interior por definir. Añadir solo a tubería cuyo aislamiento no esté ya presupuestado.',
      measurement: 'Longitud de tubo efectivamente aislado por eje, sin solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON050',
      summary: 'Llave de sector de agua interior',
      unit: 'ud',
      price: 34,
      cost: 22,
      longText:
        'Suministro e instalación de llave de bola accesible, con unión a tubería. Rosca 1/2 o 3/4 pulgadas solo como referencia. No sustituye una llave terminal ni incluye armario.',
      measurement: 'Una por línea y punto de corte; separar AF y ACS si cada una lleva llave.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON060',
      summary: 'Terminal empotrado sin llave',
      unit: 'ud',
      price: 18.5,
      cost: 12.1,
      longText:
        'Colocación de codo mural roscado y tapón provisional en el extremo de una red nueva. No incluye tubo, llave terminal ni grifería. Valorar una llave terminal aparte solo si se instala sobre este terminal.',
      measurement: 'Un terminal por salida; una pareja AF/ACS son dos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON070',
      summary: 'Llave terminal para lavabo o fregadero',
      unit: 'ud',
      price: 16.4,
      cost: 10.8,
      longText:
        'Suministro y colocación de llave de escuadra sobre terminal roscado acabado. No incluye el codo mural del terminal empotrado, latiguillos ni conexión del grifo.',
      measurement: 'Una por salida equipada; normalmente dos para un mezclador AF/ACS.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON080',
      summary: 'Llave terminal simple para cisterna',
      unit: 'ud',
      price: 18.3,
      cost: 12.3,
      longText:
        'Suministro y colocación de llave compatible con alimentación de cisterna, sobre terminal disponible. Elegir esta llave o la llave de escuadra para lavabo o fregadero en la misma salida, nunca ambas.',
      measurement: 'Una por salida de cisterna con llave instalada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON090',
      summary: 'Llave de toma para lavavajillas',
      unit: 'ud',
      price: 23.4,
      cost: 15.5,
      longText:
        'Suministro y colocación sobre toma existente o terminal empotrado preparado de llave con rosca de aparato (3/4 pulgadas orientativa). Sin manguera ni conexión a máquina.',
      measurement: 'Una por toma de lavavajillas equipada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON100',
      summary: 'Montaje y conexión de grifo de lavabo o fregadero',
      unit: 'ud',
      price: 47,
      cost: 31,
      longText:
        'Fijación de un grifo aportado por separado y unión a llaves con sus latiguillos suministrados con el grifo. Comprobación local de uniones. Sin suministro del grifo, drenaje, hueco en encimera ni llaves.',
      measurement: 'Un grifo montado y conectado, aunque tenga dos alimentaciones.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON110',
      summary: 'Montaje y conexión de mezclador exterior de ducha',
      unit: 'ud',
      price: 59,
      cost: 39,
      longText:
        'Fijación de mezclador exterior y accesorios del conjunto aportado, conexión a dos terminales disponibles y comprobación local. No incluye suministro del mezclador exterior, obra ni desagüe. Alternativa al montaje y conexión de mezclador empotrado en la misma ducha.',
      measurement: 'Un conjunto exterior montado y conectado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON120',
      summary: 'Montaje y conexión de mezclador empotrado de ducha',
      unit: 'ud',
      price: 101,
      cost: 69,
      longText:
        'Colocación de cuerpo y mando aportados, unión a acometidas próximas y comprobación previa al cierre. Sin suministro, rozas ni tubería medida por longitud. No añadir el montaje de mezclador exterior ni medir como terminales empotrados las dos entradas directas al cuerpo.',
      measurement: 'Un conjunto empotrado con cuerpo y mando instalados.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON130',
      summary: 'Conexión de agua a cisterna instalada',
      unit: 'ud',
      price: 28,
      cost: 18,
      longText:
        'Une la llave terminal a la cisterna ya fijada mediante latiguillo incluido y comprueba el llenado. Sin montaje del inodoro, llave ni conexión a saneamiento.',
      measurement: 'Una alimentación de cisterna conectada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON140',
      summary: 'Conexión de agua a lavavajillas instalado',
      unit: 'ud',
      price: 29,
      cost: 19,
      longText:
        'Acople de la manguera de entrada aportada con la máquina a llave existente. Sin equipamiento, montaje de mueble, conexión eléctrica, llave ni conexión de la manguera de descarga.',
      measurement: 'Una alimentación de aparato conectada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON150',
      summary: 'Suministro de termo eléctrico compacto',
      unit: 'ud',
      price: 264,
      cost: 192,
      longText:
        'Equipo eléctrico acumulador de unos 50 L con accesorios incluidos de fábrica. El grupo de seguridad se cuenta en el suministro del termo solo si viene de fábrica; en ese caso, valorar el montaje y la conexión del grupo aportado, sin volver a presupuestar su suministro. Sin colocación, conexiones, línea eléctrica ni retirada previa.',
      measurement: 'Un equipo entregado, con capacidad y emplazamiento indicados.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON160',
      summary: 'Colocación de termo eléctrico compacto',
      unit: 'ud',
      price: 88,
      cost: 59,
      longText:
        'Fijación mecánica de equipo aportado sobre soporte preparado y apto para la carga. Sin suministro del equipo, retirada ni conexiones de ningún tipo.',
      measurement: 'Un equipo fijado, con soporte y acceso verificados por quien ejecuta.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON170',
      summary: 'Conexión hidráulica de termo con suministro de grupo',
      unit: 'ud',
      price: 108,
      cost: 76,
      longText:
        'Enlace de entrada y salida a tomas próximas mediante uniones cortas, suministro y montaje de grupo de seguridad compatible y comprobación local. Solo si no se aporta el grupo con el termo o por separado; alternativa a la conexión hidráulica con grupo aportado. Sin línea eléctrica ni conducción de descarga del grupo.',
      measurement: 'Un conjunto hidráulico conectado por termo, no dos por sus tomas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON180',
      summary: 'Retirada de termo eléctrico existente',
      unit: 'ud',
      price: 63,
      cost: 43,
      longText:
        'Desconexión con suministros aislados, vaciado, desmontaje y acopio en obra. No incluye transporte, gestión de RAEE ni instalación de equipo nuevo.',
      measurement: 'Un equipo retirado y acopiado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON190',
      summary: 'Prueba de estanqueidad de la red de agua',
      unit: 'ud',
      price: 105,
      cost: 72,
      longText:
        'Ensayo hidráulico de un circuito nuevo o reformado y aislable, con uniones vistas y extremos obturados, antes de tapar. Presión, duración y criterio de aceptación se fijan para la instalación; se deja registro de observaciones. No incluye reparación, repetición ni certificación.',
      measurement:
        'Una por circuito aislado y ensayado; no por toma, ni por visita de comprobación de grifería.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'FON200',
      summary: 'Conexión hidráulica de termo con grupo aportado',
      unit: 'ud',
      price: 83,
      cost: 57,
      longText:
        'Enlace de entrada y salida a tomas próximas mediante uniones cortas, montaje del grupo de seguridad compatible ya suministrado (si ya está montado, solo conexionado) y comprobación local. No incluye suministro del grupo, línea eléctrica ni conducción de descarga del grupo. No sumar la conexión hidráulica con suministro de grupo para el mismo termo.',
      measurement: 'Un conjunto hidráulico conectado por termo, no dos por sus tomas.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
