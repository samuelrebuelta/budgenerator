export interface StarterTrade {
  id: string;
  name: string;
  description: string;
  illustration: string;
  chapterIds: readonly string[];
  /** An omitted chapter entry selects the entire chapter; an empty list selects no items. */
  itemCodesByChapter?: Readonly<Partial<Record<string, readonly string[]>>>;
}

/** Planned residential coverage, not the list of selectable trades in any release. */
export const STARTER_TRADES: readonly StarterTrade[] = [
  {
    id: 'reformas-integrales',
    name: 'Reformas integrales',
    description: 'Obras de vivienda que coordinan varios oficios, de la demolición a los acabados.',
    illustration: 'reformas-integrales.svg',
    chapterIds: [
      'demoliciones',
      'albanileria',
      'pladur-techos',
      'aislamiento',
      'electricidad',
      'fontaneria',
      'climatizacion',
      'energia-solar',
      'carpinteria-madera',
      'carpinteria-metalica-pvc',
      'cerrajeria',
      'cocinas',
      'banos',
      'pavimentos-madera',
      'suelos-alicatados',
      'pintura',
      'cubiertas-impermeabilizacion',
      'jardineria-exteriores',
    ],
  },
  {
    id: 'albanileria',
    name: 'Albañilería',
    description: 'Tabiques, recrecidos y preparación de paramentos.',
    illustration: 'albanileria.svg',
    chapterIds: ['demoliciones', 'albanileria'],
  },
  {
    id: 'electricidad',
    name: 'Electricidad',
    description: 'Puntos de luz, tomas de corriente y cuadros eléctricos en viviendas.',
    illustration: 'electricidad.svg',
    chapterIds: ['electricidad'],
  },
  {
    id: 'fontaneria',
    name: 'Fontanería',
    description: 'Instalaciones de agua y evacuación, tomas y reparaciones.',
    illustration: 'fontaneria.svg',
    chapterIds: ['fontaneria'],
  },
  {
    id: 'carpinteria-madera',
    name: 'Carpintería de madera',
    description: 'Puertas de paso, armarios a medida y suelos de madera.',
    illustration: 'carpinteria-madera.svg',
    chapterIds: ['carpinteria-madera', 'pavimentos-madera'],
  },
  {
    id: 'carpinteria-metalica-pvc',
    name: 'Carpintería metálica y PVC',
    description: 'Ventanas, puertas y cerramientos de aluminio o PVC.',
    illustration: 'carpinteria-metalica-pvc.svg',
    chapterIds: ['carpinteria-metalica-pvc'],
  },
  {
    id: 'pintura',
    name: 'Pintura',
    description: 'Preparación y pintura de paredes, techos y otras superficies.',
    illustration: 'pintura.svg',
    chapterIds: ['pintura'],
  },
  {
    id: 'pladur-techos',
    name: 'Pladur y techos',
    description: 'Tabiquería seca, trasdosados, falsos techos y aislamiento interior.',
    illustration: 'pladur-techos.svg',
    chapterIds: ['pladur-techos', 'aislamiento'],
  },
  {
    id: 'climatizacion',
    name: 'Climatización',
    description: 'Aire acondicionado, ventilación y calefacción para viviendas.',
    illustration: 'climatizacion.svg',
    chapterIds: ['climatizacion'],
  },
  {
    id: 'cocinas',
    name: 'Cocinas',
    description: 'Mobiliario y encimeras, con instalaciones y revestimientos de cocina.',
    illustration: 'cocinas.svg',
    chapterIds: ['demoliciones', 'cocinas', 'electricidad', 'fontaneria', 'suelos-alicatados'],
  },
  {
    id: 'banos',
    name: 'Baños',
    description: 'Sanitarios, duchas y acabados, con renovación de instalaciones.',
    illustration: 'banos.svg',
    chapterIds: ['demoliciones', 'banos', 'electricidad', 'fontaneria', 'suelos-alicatados'],
  },
  {
    id: 'suelos-alicatados',
    name: 'Suelos y alicatados',
    description: 'Pavimentos, revestimientos cerámicos y remates.',
    illustration: 'suelos-alicatados.svg',
    chapterIds: ['suelos-alicatados', 'pavimentos-madera'],
  },
  {
    id: 'cubiertas-impermeabilizacion',
    name: 'Cubiertas e impermeabilización',
    description: 'Reparación de cubiertas, aislamiento y protección frente al agua.',
    illustration: 'cubiertas-impermeabilizacion.svg',
    chapterIds: ['cubiertas-impermeabilizacion', 'aislamiento'],
  },
  {
    id: 'energia-solar',
    name: 'Energía solar',
    description: 'Instalaciones fotovoltaicas de autoconsumo en viviendas.',
    illustration: 'energia-solar.svg',
    chapterIds: ['energia-solar', 'electricidad'],
  },
  {
    id: 'cerrajeria',
    name: 'Cerrajería',
    description: 'Cerraduras, rejas, barandillas y elementos metálicos de seguridad.',
    illustration: 'cerrajeria.svg',
    chapterIds: ['cerrajeria'],
  },
  {
    id: 'jardineria-exteriores',
    name: 'Jardinería y exteriores',
    description: 'Preparación de terrenos, plantación y riego en espacios exteriores.',
    illustration: 'jardineria-exteriores.svg',
    chapterIds: ['jardineria-exteriores'],
  },
];
