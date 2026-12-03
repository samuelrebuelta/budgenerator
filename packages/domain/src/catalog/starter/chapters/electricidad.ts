import type { StarterChapter } from '../version.js';

export const ELE = {
  id: 'electricidad',
  code: 'ELE#',
  name: 'Electricidad',
  items: [
    {
      code: 'ELE010',
      summary: 'Punto de luz sencillo con interruptor',
      unit: 'ud',
      price: 47.2,
      cost: 29.6,
      longText: 'Cableado hasta 5 m por canalización existente y mecanismo; sin luminaria.',
      measurement:
        'Una unidad por punto de luz terminado con su interruptor; no medir aparte el cableado incluido, hasta 5 m por punto.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'ELE020',
      summary: 'Toma de corriente interior con tierra',
      unit: 'ud',
      price: 39.45,
      cost: 25.8,
      longText: 'Cableado hasta 5 m por canalización existente y mecanismo de 16 A.',
      measurement:
        'Una unidad por toma terminada; no medir aparte el cableado incluido, hasta 5 m por toma.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'ELE030',
      summary: 'Sustitución de cuadro eléctrico de vivienda',
      unit: 'ud',
      price: 438,
      cost: 312.4,
      longText: 'Armario y protecciones para cinco circuitos existentes; sin circuitos nuevos.',
      measurement:
        'Una unidad por cuadro de vivienda sustituido que atiende a los cinco circuitos existentes incluidos.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'ELE040',
      summary: 'Canalización empotrada para cableado eléctrico',
      unit: 'ml',
      price: 8.9,
      cost: 5.85,
      longText: 'Tubo corrugado sobre roza preparada; no incluye cableado ni obra civil.',
      measurement:
        'Longitud de tubo colocado, medida por su eje; no medir rozas ni conductores en esta partida.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'ELE050',
      summary: 'Colocación de luminaria suministrada por el cliente',
      unit: 'ud',
      price: 31,
      cost: 18.45,
      longText: 'Fijación y conexión sobre punto de luz preparado; sin modificar el circuito.',
      measurement:
        'Una unidad por luminaria del cliente colocada y conectada en un punto preparado.',
      sourceIds: ['demo-synthetic-v1'],
    },
    {
      code: 'ELE060',
      summary: 'Retirada de mecanismo eléctrico existente',
      unit: 'ud',
      price: 12,
      cost: 8,
      longText:
        'Desconexión segura, desmontaje de tecla o base y acopio en obra; sin sustituir el mecanismo ni retirar conductores del recorrido.',
      measurement: 'Una unidad por mecanismo retirado, no por caja ni por tecla.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE070',
      summary: 'Retirada de cableado en canalización recuperable',
      unit: 'ml',
      price: 5.2,
      cost: 3.8,
      longText:
        'Extracción de conductores fuera de servicio y acopio en obra; sin desmontar tubo ni cerrar rozas.',
      measurement: 'Longitud de cada circuito retirado por su recorrido, no por cada conductor.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE080',
      summary: 'Canaleta eléctrica vista',
      unit: 'ml',
      price: 12.8,
      cost: 8,
      longText:
        'Suministro y fijación de canaleta con tapa y uniones; no incluye conductores, mecanismos ni acabados de pared.',
      measurement:
        'Longitud neta por eje de canaleta colocada, sin multiplicar por los circuitos alojados.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE090',
      summary: 'Caja de derivación en hueco preparado',
      unit: 'ud',
      price: 19,
      cost: 12,
      longText:
        'Suministro y montaje de caja registrable con tapa; las conexiones del circuito y la apertura del hueco no están incluidas.',
      measurement: 'Una unidad por caja instalada en un hueco ya preparado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE100',
      summary: 'Tendido general de conductores de circuito interior',
      unit: 'ml',
      price: 9.3,
      cost: 6.2,
      longText:
        'Suministro y tendido del conjunto de conductores por canalización apta; sin canalización, empalmes de derivación, conexiones a aparatos ni tramos incluidos en una partida de punto o circuito dedicado.',
      measurement:
        'Longitud por eje del recorrido de cada conjunto instalado, no por hilo; medir solo tramos no incluidos en otras partidas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE110',
      summary: 'Exceso de tendido en punto de luz o toma',
      unit: 'ml',
      price: 7.5,
      cost: 4.7,
      longText:
        'Suministro y tendido por canalización apta del tramo adicional de un punto de luz sencillo con interruptor o de una toma de corriente interior con tierra; no incluye canalización ni el tendido general del circuito.',
      measurement:
        'Por cada punto elegible medir únicamente longitud real del ramal menos 5 m, si resulta positiva; no sumar ELE100 para ese tramo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE120',
      summary: 'Cuadro eléctrico de vivienda en obra nueva',
      unit: 'ud',
      price: 410,
      cost: 286,
      longText:
        'Suministro y montaje de envolvente y protecciones para cinco circuitos con extremos preparados; sin desmontaje, tendido, pruebas documentadas ni certificado.',
      measurement:
        'Una unidad por cuadro nuevo instalado; no sumar ELE030 ni protección ya incluida.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE130',
      summary: 'Protección automática añadida a cuadro existente',
      unit: 'ud',
      price: 52,
      cost: 33,
      longText:
        'Suministro y montaje de magnetotérmico para una salida en cuadro compatible con espacio libre; no incluye circuito ni modificación del armario.',
      measurement:
        'Una unidad por protección nueva fuera de los cuadros o conjuntos presupuestados.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE140',
      summary: 'Protección diferencial de reposición',
      unit: 'ud',
      price: 86,
      cost: 56,
      longText:
        'Retirada de un diferencial y suministro y montaje de otro compatible en cuadro existente; sin nuevas salidas ni cambio de armario.',
      measurement:
        'Una unidad por diferencial sustituido de forma aislada; no sumar al cuadro completo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE150',
      summary: 'Circuito dedicado de potencia hasta 10 m',
      unit: 'ud',
      price: 151,
      cost: 106,
      longText:
        'Suministro y tendido de conductores por canalización preparada desde el cuadro hasta el punto de equipo, con conexión en el cuadro y extremo de salida identificado, protegido y listo para su conexión. Sin base, conexión al receptor, protección ni canalización.',
      measurement:
        'Una unidad por circuito de hasta 10 m de trazado; no añadir ELE100, toma ELE020 ni ELE110 por el mismo recorrido. Para más longitud, desglosar.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE160',
      summary: 'Base de toma dedicada de potencia en salida preparada',
      unit: 'ud',
      price: 42,
      cost: 27,
      longText:
        'Suministro, montaje y conexión de una base específica compatible con el receptor en una salida ya preparada; sin caja, tendido, protección ni conexión del receptor.',
      measurement:
        'Una unidad por base suministrada, montada y conectada, solo si esa base no figura en otra partida.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE170',
      summary: 'Sustitución de base de toma de 16 A',
      unit: 'ud',
      price: 25,
      cost: 15,
      longText:
        'Retirada y reposición de base en caja con conductores y tierra aptos; sin ampliar ramal ni sustituir caja.',
      measurement:
        'Una unidad por base sustituida; no sumar retirada ELE060 ni toma nueva ELE020 en ese punto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE180',
      summary: 'Sustitución de interruptor sencillo',
      unit: 'ud',
      price: 23,
      cost: 14,
      longText:
        'Retirada y reposición del mecanismo en caja y cableado aptos; sin crear punto de luz ni modificar tendido.',
      measurement:
        'Una unidad por mecanismo sustituido; no sumar ELE060 ni ELE010 en ese mismo mando.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE190',
      summary: 'Mecanismos de mando conmutado',
      unit: 'ud',
      price: 54,
      cost: 36,
      longText:
        'Suministro y montaje del par de conmutadores en cajas y cableado preparados; sin luminaria, conductores ni caja.',
      measurement:
        'Una unidad por pareja operativa que gobierna el mismo punto; no valorar un punto con interruptor sencillo para ese mando.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE200',
      summary: 'Salida de luz sin mecanismo de mando',
      unit: 'ud',
      price: 20,
      cost: 13,
      longText:
        'Remate de conductores preparados en salida de luz con borne protegido; sin tendido, mando ni luminaria.',
      measurement:
        'Una unidad por salida preparada rematada; no añadir si ya está incluida en el punto de luz contratado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE210',
      summary: 'Suministro de luminaria interior de superficie',
      unit: 'ud',
      price: 48,
      cost: 35,
      longText:
        'Entrega de luminaria de techo de superficie con fuente integrada, sin fijación ni conexión.',
      measurement:
        'Una unidad por luminaria suministrada; su montaje, si se contrata, se presupuesta aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE220',
      summary: 'Interruptor sencillo nuevo en caja preparada',
      unit: 'ud',
      price: 26,
      cost: 17,
      longText:
        'Suministro y montaje de un interruptor sencillo con conexión a conductores preparados; no incluye caja, tendido ni salida de luz.',
      measurement:
        'Una unidad por mando sencillo instalado; no añadir al interruptor ya incluido en ELE010 para el mismo punto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE230',
      summary: 'Montaje de foco empotrable aportado',
      unit: 'ud',
      price: 34,
      cost: 22,
      longText:
        'Montaje y conexión del foco en abertura ya practicada y con alimentación preparada; sin foco, corte de techo ni cableado de circuito.',
      measurement:
        'Una unidad por foco empotrado conectado y colocado; alternativa a ELE050, no acumulable para el mismo foco.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE240',
      summary: 'Suministro y montaje de tramo lineal LED',
      unit: 'ml',
      price: 47,
      cost: 31,
      longText:
        'Tira, perfil y difusor fijados sobre soporte preparado, incluida la unión entre tramos; sin fuente de alimentación ni nuevo circuito.',
      measurement:
        'Longitud de perfil efectivamente equipado con tira; no medir huecos ni distancia a la fuente.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE250',
      summary: 'Fuente de alimentación para tramo LED',
      unit: 'ud',
      price: 44,
      cost: 29,
      longText:
        'Suministro y conexión de fuente compatible en espacio accesible, con entrada y salida preparadas; no incluye tira ni canalización.',
      measurement: 'Una unidad por fuente instalada, aunque alimente más de un tramo compatible.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE260',
      summary: 'Detector de presencia sobre punto preparado',
      unit: 'ud',
      price: 58,
      cost: 37,
      longText:
        'Suministro, fijación y ajuste de detector para un mando independiente; sin tendido ni carga controlada.',
      measurement:
        'Una unidad por detector instalado y ajustado; no sumar un interruptor para ese mismo mando si lo reemplaza.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE270',
      summary: 'Conductor principal de puesta a tierra',
      unit: 'ml',
      price: 12.4,
      cost: 8.3,
      longText:
        'Suministro y tendido entre terminal principal y punto de conexión previsto, por paso preparado; no incluye electrodo ni conductores de protección de los circuitos.',
      measurement:
        'Longitud por eje del conductor principal instalado; solo si el alcance prevé tramo nuevo o sustitución.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE280',
      summary: 'Electrodo de puesta a tierra',
      unit: 'ud',
      price: 99,
      cost: 67,
      longText:
        'Suministro y montaje de un electrodo en emplazamiento accesible previsto, con conexión al borne inmediato; sin excavación, arqueta, conductor principal ni medición.',
      measurement:
        'Una unidad por electrodo realmente instalado; no añadir por defecto si la puesta a tierra existente es utilizable.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE290',
      summary: 'Unión equipotencial suplementaria',
      unit: 'ud',
      price: 36,
      cost: 24,
      longText:
        'Suministro y conexión de un enlace entre elementos definidos en proyecto por recorrido accesible; sin modificar la red general de tierra.',
      measurement:
        'Una unidad por enlace ejecutado entre dos puntos identificados; solo donde se haya previsto.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE300',
      summary: 'Comprobaciones documentadas de circuitos',
      unit: 'ud',
      price: 38,
      cost: 27,
      longText:
        'Verificaciones del circuito y registro de resultados por instalador habilitado cuando proceda; sin reparar defectos, medir electrodos ni emitir certificado.',
      measurement:
        'Una unidad por circuito verificado con resultado registrado; no sumar si la comprobación documentada del mismo circuito ya está incluida.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE310',
      summary: 'Medición documentada de puesta a tierra',
      unit: 'ud',
      price: 78,
      cost: 54,
      longText:
        'Comprobación de resistencia de la puesta a tierra con informe del resultado; sin suministro o reparación de electrodo ni certificado.',
      measurement:
        'Una unidad por sistema de tierra medido, solo si se encarga o resulta necesario verificarlo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE320',
      summary: 'Emisión de certificado de instalación eléctrica',
      unit: 'ud',
      price: 110,
      cost: 75,
      longText:
        'Documentación y emisión por instalador habilitado cuando corresponda y se disponga de verificaciones satisfactorias; sin ensayos, subsanaciones ni tasas.',
      measurement:
        'Una unidad por instalación certificada; no presupuestar automáticamente en una reparación puntual.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE330',
      summary: 'Base de toma interior de 16 A en caja preparada',
      unit: 'ud',
      price: 31,
      cost: 20,
      longText:
        'Suministro, montaje y conexión de una base de 16 A con tierra sobre caja y conductores ya preparados; no incluye caja, tendido ni empalmes de derivación.',
      measurement:
        'Una unidad por base instalada y conectada; no sumar para la misma toma si se valora ELE020 o ELE170.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'ELE340',
      summary: 'Empalmes de derivación en caja registrable',
      unit: 'ud',
      price: 18,
      cost: 12,
      longText:
        'Suministro de conectores y ejecución de los empalmes de un circuito en caja registrable con conductores preparados. Sin caja, tendido ni conexiones a mecanismos o a cuadro.',
      measurement:
        'Una unidad por circuito empalmado en cada caja, no por conductor ni conector. Solo medir si los empalmes hacen falta y no están incluidos en otra partida.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
