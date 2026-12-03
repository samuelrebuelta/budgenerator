import type { StarterChapter } from '../version.js';

export const SOL = {
  id: 'energia-solar',
  code: 'SOL#',
  name: 'Energía solar',
  items: [
    {
      code: 'SOL010',
      summary: 'Desmontaje de módulo fotovoltaico existente',
      unit: 'ud',
      price: 60,
      cost: 41,
      longText:
        'Desconexión del módulo una vez aislado el campo, desmontaje y acopio; sin desmontar estructura ni transportar residuos.',
      measurement: 'Por módulo retirado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL020',
      summary: 'Suministro de módulo fotovoltaico de 400 a 500 Wp',
      unit: 'ud',
      price: 138,
      cost: 102,
      longText:
        'Módulo sin estructura, instalación eléctrica ni montaje; no equivale a un sistema completo.',
      measurement: 'Por módulo suministrado de 400 a 500 Wp de potencia pico nominal.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL030',
      summary: 'Montaje mecánico de módulo fotovoltaico',
      unit: 'ud',
      price: 66,
      cost: 45,
      longText:
        'Izado ordinario y fijación mecánica en estructura preparada; sin módulo, estructura, interconexión eléctrica entre módulos, preparación de extremos DC, tendidos ni arranque.',
      measurement: 'Por módulo fijado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL040',
      summary: 'Soporte fotovoltaico sobre cubierta inclinada',
      unit: 'ud',
      price: 78,
      cost: 54,
      longText:
        'Suministro y montaje de la parte proporcional de perfiles, anclajes y fijaciones a soporte apto; sin módulo ni restitución de impermeabilización.',
      measurement:
        'Por plaza de módulo habilitada; no usar el soporte de cubierta plana para la misma plaza.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL050',
      summary: 'Soporte fotovoltaico lastrado de cubierta plana',
      unit: 'ud',
      price: 117,
      cost: 83,
      longText:
        'Suministro y montaje de la parte proporcional de soporte, lastre y protección de contacto; verificación estructural y reparación de cubierta aparte.',
      measurement: 'Por plaza de módulo habilitada en solución lastrada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL060',
      summary: 'Tendido solar de corriente continua hasta 6 mm² por polo',
      unit: 'ml',
      price: 16.5,
      cost: 11.9,
      longText:
        'Suministro y tendido del par DC del ramal entre campo y equipo o caja en trazado preparado; sin canalización nueva, interconexión entre módulos, preparación de extremos o conectores, conexionado al equipo ni ensayo.',
      measurement: 'Por metro de recorrido del par instalado, sin multiplicar por polos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL070',
      summary: 'Caja de protecciones de corriente continua fotovoltaica',
      unit: 'ud',
      price: 226,
      cost: 158,
      longText:
        'Suministro y montaje de caja identificada según diseño; sin duplicar protecciones ya integradas que cubran el mismo circuito.',
      measurement: 'Por caja adicional efectivamente instalada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL080',
      summary: 'Suministro de inversor monofásico de 3 a 5 kW',
      unit: 'ud',
      price: 895,
      cost: 655,
      longText:
        'Inversor de conexión a red, sin batería, protecciones externas, montaje ni puesta en marcha.',
      measurement: 'Por equipo suministrado de 3 a 5 kW de potencia activa nominal en alterna.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL090',
      summary: 'Montaje de inversor fotovoltaico',
      unit: 'ud',
      price: 163,
      cost: 112,
      longText:
        'Fijación del inversor y conexión de conductores AC y DC ya tendidos y preparados; sin equipo, tendidos, preparación de extremos DC, interconexión de módulos, cuadro, verificaciones eléctricas ni puesta en marcha.',
      measurement: 'Por inversor instalado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL100',
      summary: 'Tendido de salida AC específico del inversor hasta 6 mm² por conductor',
      unit: 'ml',
      price: 18.2,
      cost: 12.5,
      longText:
        'Suministro y tendido de conductores entre inversor y punto AC preparado; sin canalización nueva, protecciones, adaptación de cuadro, conexión al inversor ni verificación eléctrica de salida. La verificación eléctrica del circuito de salida se valora aparte solo si se ejecuta y no está incluida.',
      measurement:
        'Por eje del tendido dedicado instalado; no volver a medirlo como cableado general ni como verificación AC.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL110',
      summary: 'Suministro de batería compatible de más de 4 y hasta 6 kWh útiles',
      unit: 'ud',
      price: 2220,
      cost: 1725,
      longText:
        'Almacenamiento estacionario compatible con el equipo definido; sin montaje, inversor adicional ni puesta en marcha.',
      measurement: 'Por unidad de batería suministrada; banda según energía útil declarada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL120',
      summary: 'Montaje de batería fotovoltaica',
      unit: 'ud',
      price: 246,
      cost: 172,
      longText:
        'Fijación y conexión de batería a interfaces preparadas; sin equipo, inversor ni programación de estrategia de carga.',
      measurement: 'Por unidad montada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL130',
      summary: 'Pruebas eléctricas del campo fotovoltaico en corriente continua',
      unit: 'ud',
      price: 171,
      cost: 123,
      longText:
        'Ensayos previos solo en corriente continua del campo fotovoltaico: continuidad, polaridad y aislamiento según diseño. Sin montaje, interconexión, verificación de salida AC, arranque ni documentación oficial.',
      measurement:
        'Por campo DC asociado a un inversor, incluidos sus ramales en una misma operación de ensayo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL140',
      summary: 'Puesta en marcha de autoconsumo fotovoltaico',
      unit: 'ud',
      price: 156,
      cost: 106,
      longText:
        'Configuración inicial, arranque y comprobación de lectura local con el campo DC ya ensayado y la salida AC ya verificada; no incluye repetir ensayos, alta administrativa ni monitorización externa.',
      measurement: 'Por sistema con un inversor arrancado; no volver a medir las pruebas previas.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL150',
      summary: 'Suministro de captador solar térmico de hasta 2,5 m² de apertura',
      unit: 'ud',
      price: 515,
      cost: 375,
      longText:
        'Captador plano suministrado sin estructura, montaje, circuito hidráulico, acumulación ni puesta en marcha.',
      measurement:
        'Por captador suministrado con superficie de apertura de hasta 2,5 m²; no medir por superficie de cubierta.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL160',
      summary: 'Montaje de captador solar térmico plano',
      unit: 'ud',
      price: 147,
      cost: 109,
      longText:
        'Fijación y conexión de captador a apoyo y extremos preparados; equipo, estructura, tuberías, ensayo y arranque aparte.',
      measurement: 'Por captador instalado y conectado, no por superficie del captador.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL170',
      summary: 'Tubería solar térmica aislada de ida y retorno',
      unit: 'ml',
      price: 49,
      cost: 35,
      longText:
        'Suministro e instalación del par aislado del circuito primario; sin acumulador, bomba, ensayos ni arranque.',
      measurement: 'Por longitud a eje del trazado común, una vez por cada metro de par.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL180',
      summary: 'Prueba de estanqueidad de circuito solar térmico',
      unit: 'ud',
      price: 135,
      cost: 98,
      longText:
        'Ensayo del primario solar montado y anotación del resultado; no incluye reparación, arranque ni certificación.',
      measurement: 'Por circuito primario independiente ensayado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL190',
      summary: 'Puesta en marcha de circuito solar térmico preparado',
      unit: 'ud',
      price: 185,
      cost: 130,
      longText:
        'Arranque y comprobación funcional con acumulación, bombeo y control preparados y primario ya ensayado, lleno y purgado. Sin ensayo previo, llenado, purga, aerotermia ni certificación.',
      measurement: 'Por circuito solar térmico independiente puesto en servicio.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'SOL200',
      summary: 'Interconexión de módulos y preparación de extremos DC por ramal',
      unit: 'ud',
      price: 92,
      cost: 65,
      longText:
        'Interconexión eléctrica de módulos con sus latiguillos y preparación de los extremos del par DC ya tendido, con conectores compatibles según diseño. Sin fijación mecánica, tendido del par, conexión final al inversor ni ensayos.',
      measurement:
        'Por ramal interconectado con extremos preparados; no medir si ya lo cubre otra partida.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
