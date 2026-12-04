import type { StarterChapter } from '../version.js';

export const EVA = {
  id: 'evacuacion-interior',
  code: 'EVA#',
  name: 'Evacuación interior',
  items: [
    {
      code: 'EVA010',
      summary: 'Ramal de desagüe PVC-U Ø40',
      unit: 'ml',
      price: 19.4,
      cost: 13.2,
      longText:
        'Suministro y montaje de conducción interior por gravedad con piezas ordinarias. Diámetro exterior orientativo; no incluye aparatos, sifones ni conexión al colector existente. Elegir un solo diámetro por tramo.',
      measurement:
        'Longitud por eje entre extremos del tramo; sin sumar piezas ni conexiones terminales.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA020',
      summary: 'Ramal de desagüe PVC-U Ø50',
      unit: 'ml',
      price: 23.1,
      cost: 15.8,
      longText:
        'Suministro y montaje de conducción interior por gravedad con piezas ordinarias. Diámetro exterior orientativo; no incluye aparatos, sifones ni conexión al colector existente. Alternativa al ramal de PVC-U de Ø40 o Ø110 para el mismo tramo.',
      measurement:
        'Longitud por eje entre extremos del tramo; sin sumar piezas ni conexiones terminales.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA030',
      summary: 'Ramal de desagüe PVC-U Ø110',
      unit: 'ml',
      price: 36.9,
      cost: 25.1,
      longText:
        'Suministro y montaje de ramal interior de mayor sección con piezas ordinarias, sin manguito terminal de inodoro ni injerto al colector existente. Ø exterior orientativo; no sumar con otro diámetro para ese tramo.',
      measurement:
        'Longitud por eje entre extremos del tramo; sin sumar piezas ni conexiones terminales.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA040',
      summary: 'Sustitución parcial de bajante interior Ø110',
      unit: 'ml',
      price: 61.7,
      cost: 43.2,
      longText:
        'Desmontaje de tramo accesible y colocación de tramo vertical PVC-U con sujeción y uniones de empalme a la bajante saneada. Diámetro orientativo. Sin obras de acceso ni transporte de residuos. No medir como ramal el mismo tramo vertical.',
      measurement: 'Longitud por eje de bajante sustituida; excluir derivaciones laterales.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA050',
      summary: 'Injerto de ramal a conducción existente',
      unit: 'ud',
      price: 72,
      cost: 49,
      longText:
        'Apertura e incorporación de una derivación compatible en punto accesible de una red existente. Sin longitud de ramal ni reconstrucción de acabados. No imputar piezas del injerto de nuevo como accesorios del ramal o empalmes de la sustitución parcial de la bajante.',
      measurement: 'Un entronque distinto ejecutado y accesible.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA060',
      summary: 'Conexión de lavabo con suministro de válvula y sifón',
      unit: 'ud',
      price: 48,
      cost: 32,
      longText:
        'Suministro y montaje de válvula y sifón vistos compatibles, unión corta al terminal disponible y comprobación local. Si se aporta el juego de válvula y sifón, valorar solo su montaje y conexión. Sin fijación del lavabo ni ramal.',
      measurement: 'Un lavabo conectado a la red de evacuación.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA070',
      summary: 'Conexión de fregadero con suministro de válvula y sifón',
      unit: 'ud',
      price: 57,
      cost: 39,
      longText:
        'Suministro y montaje de válvula y sifón simple, con derivación para lavavajillas solo si se especifica, unión corta y comprobación local. Sin fregadero, corte de encimera, montaje físico ni conexión de manguera. Si se aporta el juego de válvula y sifón, valorar solo su montaje y conexión.',
      measurement: 'Una cubeta simple conectada; las dobles requieren revisar alcance.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA080',
      summary: 'Conexión de inodoro con suministro de manguito',
      unit: 'ud',
      price: 51,
      cost: 34,
      longText:
        'Suministro de manguito compatible y ejecución de la unión a la espera de desagüe mientras se monta el inodoro. Sin anclaje del equipo, bastidor, acometida de cisterna ni ramal. Si se aporta el manguito, valorar solo su colocación y enlace; si el montaje contratado ya incluye el enlace, no valorarlo otra vez.',
      measurement: 'Una salida de inodoro conectada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA090',
      summary: 'Conexión de plato o bañera con suministro de juego de desagüe',
      unit: 'ud',
      price: 65,
      cost: 45,
      longText:
        'Suministro y montaje de válvula sifónica compatible para plato o conjunto de evacuación equivalente de bañera con rebosadero, y empalme a espera, coordinado antes del cierre. Si se aporta el juego, valorar solo su montaje y conexión. No sumar un sumidero lineal de ducha de obra en el mismo vertido.',
      measurement: 'Un plato o bañera conectado; anotar el tipo de aparato.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA100',
      summary: 'Conexión de descarga de lavavajillas',
      unit: 'ud',
      price: 24,
      cost: 16,
      longText:
        'Fijación de la manguera aportada con el equipo a una derivación preparada y prueba local de descarga. Sin nueva derivación, montaje físico ni conexión de la entrada de agua del lavavajillas.',
      measurement: 'Una descarga conectada por máquina.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA110',
      summary: 'Sumidero lineal para ducha de obra',
      unit: 'ud',
      price: 129,
      cost: 91,
      longText:
        'Suministro y montaje de canal con sifón, rejilla y unión a espera. Longitud de rejilla orientativa de 60 cm. No incluye pendiente, lámina ni encuentro estanco de la lámina con la brida. En esa ducha de obra sustituye al juego de evacuación de plato o bañera y su conexión, se suministre o se aporte el juego.',
      measurement: 'Un sumidero completo conectado, no la longitud de su rejilla.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA120',
      summary: 'Registro para limpieza de ramal',
      unit: 'ud',
      price: 42,
      cost: 28,
      longText:
        'Incorpora pieza registrable con tapón a un tramo accesible; sin trampilla de albañilería. No contar la pieza especial en el precio del ramal si se selecciona esta partida.',
      measurement: 'Un punto de acceso de limpieza ejecutado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA130',
      summary: 'Prueba de estanqueidad de la evacuación',
      unit: 'ud',
      price: 89,
      cost: 61,
      longText:
        'Comprobación de un tramo accesible, aislable y de evacuación por gravedad, antes de taparlo, con obturación temporal, agua e inspección de uniones. Definir altura de carga, duración y criterio aplicables antes del ensayo. Sin reparación, repetición ni certificación; no sustituye la prueba de estanqueidad de la red de agua ni la de la zona de ducha.',
      measurement:
        'Una por tramo o conjunto aislado y ensayado; no por aparato ni por descarga local.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA140',
      summary: 'Desatasco manual de ramal accesible',
      unit: 'h',
      price: 44,
      cost: 29,
      longText:
        'Solo mano de obra para limpiar un ramal existente desde un acceso practicable, sin desmontaje de equipos, CCTV ni sustitución. No imputar este tiempo si lo cubre otra partida cerrada.',
      measurement: 'Horas efectivas de un operario, registradas por intervención.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA150',
      summary: 'Conexión de lavabo con válvula y sifón aportados',
      unit: 'ud',
      price: 32,
      cost: 21,
      longText:
        'Montaje del juego aportado de válvula y sifón vistos, unión corta al terminal y comprobación local. Sin suministro del juego, fijación del lavabo ni ramal. No sumar la conexión con suministro de válvula y sifón para el mismo lavabo.',
      measurement: 'Un lavabo conectado a la red de evacuación.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA160',
      summary: 'Conexión de fregadero con válvula y sifón aportados',
      unit: 'ud',
      price: 36,
      cost: 24,
      longText:
        'Montaje del juego aportado de válvula y sifón simple, con derivación en el sifón aportado si se precisa, unión corta y comprobación local. Sin suministro del juego, montaje de cubeta, corte ni conexión de manguera. No sumar la conexión con suministro de válvula y sifón para el mismo fregadero.',
      measurement: 'Una cubeta simple conectada; las dobles requieren revisar alcance.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA170',
      summary: 'Conexión de inodoro con manguito aportado',
      unit: 'ud',
      price: 37,
      cost: 24,
      longText:
        'Colocación del manguito aportado y unión a la espera mientras se monta el inodoro. Sin suministro del manguito, anclaje del equipo, acometida de cisterna ni ramal. No sumar la conexión con suministro de manguito para el mismo inodoro.',
      measurement: 'Una salida de inodoro conectada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'EVA180',
      summary: 'Conexión de plato o bañera con juego de desagüe aportado',
      unit: 'ud',
      price: 42,
      cost: 29,
      longText:
        'Montaje del juego aportado y empalme a la espera antes del cierre: válvula sifónica de plato o juego de bañera con rebosadero. No incluye suministro del juego ni montaje del aparato. No sumar una conexión con suministro del juego de desagüe ni un sumidero lineal en el mismo vertido.',
      measurement: 'Un plato o bañera conectado; anotar el tipo de aparato.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
