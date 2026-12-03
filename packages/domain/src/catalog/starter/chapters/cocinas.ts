import type { StarterChapter } from '../version.js';

export const COC = {
  id: 'cocinas',
  code: 'COC#',
  name: 'Cocinas',
  items: [
    {
      code: 'COC020',
      summary: 'Retirada de encimera existente',
      unit: 'ml',
      price: 24,
      cost: 16,
      longText:
        'Separación del tablero, desmontaje y acopio después de retirar equipos empotrados. Sin desmontar muebles ni transportar residuos.',
      measurement: 'Longitud frontal neta de encimera retirada; sin sumar copete ni huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC030',
      summary: 'Retirada de fregadero y grifo existentes',
      unit: 'ud',
      price: 52,
      cost: 35,
      longText:
        'Desconexión con tomas aisladas, desmontaje de una cubeta con su grifo y acopio. Sin desmontar tablero ni transportar residuos; no sumar otra retirada de grifo en ese mismo conjunto.',
      measurement: 'Un conjunto retirado por posición de fregadero.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC040',
      summary: 'Retirada de electrodoméstico integrado',
      unit: 'ud',
      price: 49,
      cost: 33,
      longText:
        'Desacoplamiento de mangueras accesibles de entrada de agua y descarga, si existen, con toma cerrada y descarga fuera de servicio. Desanclaje, extracción y acopio en obra del aparato con la alimentación eléctrica ya desconectada por otros; esa desconexión está fuera del alcance. Sin gas ni gestión de RAEE.',
      measurement: 'Un aparato retirado; no se incluye en el recuento de muebles.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC050',
      summary: 'Suministro de módulos bajos de cocina',
      unit: 'ml',
      price: 224,
      cost: 162,
      longText:
        'Módulos base de unos 60 cm de fondo, frentes y herrajes usuales. Sin encimera, columna, electrodomésticos ni montaje.',
      measurement:
        'Longitud frontal neta de módulos entregados, sin huecos libres ni doble cómputo en encuentros.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC060',
      summary: 'Suministro de módulos altos de cocina',
      unit: 'ml',
      price: 173,
      cost: 125,
      longText:
        'Módulos suspendidos de unos 35 cm de fondo con frentes y herrajes. No incluye montaje, columna ni campana.',
      measurement: 'Longitud frontal neta de la fila alta; descontar los huecos sin módulo.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC070',
      summary: 'Montaje de módulos de cocina',
      unit: 'ml',
      price: 62,
      cost: 42,
      longText:
        'Armado, nivelación y fijación de módulos aportados sobre paramentos aptos. Sin suministro, encimera ni equipos. Medir solo muebles efectivamente montados.',
      measurement: 'Longitud frontal instalada; sumar la fila alta y la baja una vez cada una.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC080',
      summary: 'Suministro de encimera laminada',
      unit: 'ml',
      price: 79,
      cost: 54,
      longText:
        'Tablero laminado de fondo orientativo de 60 cm, entregado sin mecanizados de equipos ni montaje. Alternativa al suministro de encimera de cuarzo compacto para el mismo tramo.',
      measurement:
        'Longitud acabada por frente, con fondo indicado; no descontar huecos interiores de equipos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC090',
      summary: 'Suministro de encimera de cuarzo compacto',
      unit: 'ml',
      price: 191,
      cost: 138,
      longText:
        'Tablero de cuarzo compacto de fondo orientativo de 60 cm, acabado de canto recto, sin mecanizados de equipos ni colocación. Alternativa al suministro de encimera laminada para el mismo tramo.',
      measurement:
        'Longitud acabada por frente, con fondo indicado; no descontar huecos interiores de equipos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC100',
      summary: 'Colocación de encimera aportada',
      unit: 'ml',
      price: 56,
      cost: 38,
      longText:
        'Presentación, fijación y junta de paneles ya dimensionados y mecanizados sobre muebles nivelados. Sin suministro, mecanizado, copete, fijación de aparatos ni conexiones.',
      measurement: 'Longitud de tablero colocado por su frente, sin sumar juntas ni huecos.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC110',
      summary: 'Mecanizado de hueco para fregadero',
      unit: 'ud',
      price: 61,
      cost: 42,
      longText:
        'Replanteo por plantilla y corte en taller del hueco físico de encastre de un fregadero, con tratamiento del canto acorde al material. La demo presupone hueco recto simple; revisar material y geometría. Omitir si el tablero ya se suministra cortado.',
      measurement:
        'Un hueco físico terminado por cada corte de encastre, con independencia del número de cubetas que aloje; no se mide por dimensión de corte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC120',
      summary: 'Mecanizado de hueco para placa',
      unit: 'ud',
      price: 59,
      cost: 40,
      longText:
        'Replanteo por plantilla y corte en taller para placa de encastre, con tratamiento del canto del hueco acorde al material. No incluye instalación de la placa ni toma eléctrica. Omitir si el corte ya está incluido.',
      measurement: 'Un hueco terminado por placa; distinto del de fregadero si ambos existen.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC130',
      summary: 'Copete sobre encimera',
      unit: 'ml',
      price: 20,
      cost: 13,
      longText:
        'Suministro y montaje de perfil de remate entre tablero y pared. No sumar en un tramo resuelto con junta del frente ya incluida en otro lote.',
      measurement: 'Longitud vista instalada; no sumar piezas de rincón aparte.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC140',
      summary: 'Suministro de fregadero de una cubeta',
      unit: 'ud',
      price: 106,
      cost: 71,
      longText:
        'Cubeta de acero inoxidable de encastre con fijaciones del fabricante, sin grifo ni juego de válvula y sifón. No incluye el corte ni montaje.',
      measurement: 'Una cubeta completa entregada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC150',
      summary: 'Montaje de fregadero de encastre',
      unit: 'ud',
      price: 57,
      cost: 38,
      longText:
        'Asiento, fijación y sellado del fregadero sobre hueco preparado. No incluye mecanizado del hueco para el fregadero, grifo, válvula, sifón ni enlace al desagüe.',
      measurement: 'Una cubeta montada y sellada.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC160',
      summary: 'Suministro de grifo de fregadero',
      unit: 'ud',
      price: 86,
      cost: 59,
      longText:
        'Monomando de un orificio con latiguillos de serie. Sin perforación adicional ni montaje y conexión del grifo; prever orificio de fábrica en el fregadero para esta variante.',
      measurement: 'Un grifo completo entregado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC170',
      summary: 'Suministro de lavavajillas integrado',
      unit: 'ud',
      price: 395,
      cost: 292,
      longText:
        'Aparato eléctrico para hueco orientativo de 60 cm, con mangueras de serie. Sin frente del mueble, colocación ni conexiones.',
      measurement: 'Un lavavajillas entregado.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC180',
      summary: 'Colocación de electrodoméstico integrado',
      unit: 'ud',
      price: 71,
      cost: 49,
      longText:
        'Introducción, nivelación y fijación de un aparato aportado en hueco preparado; acople de frente compatible si se aporta. Sin suministro, cortes, conexión eléctrica ni conexiones de entrada de agua o de descarga del aparato, cuando las tenga.',
      measurement: 'Un aparato fijado, no una unidad por cada ajuste o frente.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC190',
      summary: 'Suministro de placa de inducción',
      unit: 'ud',
      price: 287,
      cost: 209,
      longText:
        'Placa eléctrica para hueco de mueble de anchura orientativa 60 cm. No incluye mecanizado del hueco para la placa, colocación del equipo ni alimentación eléctrica.',
      measurement: 'Una placa entregada, con formato y potencia del modelo por confirmar.',
      sourceIds: ['demo-synthetic-v2'],
    },
    {
      code: 'COC200',
      summary: 'Frente de encimera en panel liso',
      unit: 'm2',
      price: 66,
      cost: 46,
      longText:
        'Suministro y colocación de panel recortable en pared preparada, con remate inferior sellado. No sumar copete sobre encimera ni alicatado cerámico de pared interior en la misma junta o superficie ya cubierta por este sistema.',
      measurement: 'Superficie neta revestida de pared, descontando huecos y sin sumar solapes.',
      sourceIds: ['demo-synthetic-v2'],
    },
  ],
} satisfies StarterChapter;
