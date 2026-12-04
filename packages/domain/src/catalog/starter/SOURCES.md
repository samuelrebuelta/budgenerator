# BG-015 — Procedencia del catálogo base

## Piloto demo · edición 1 (29-11-2026)

`demo-synthetic-v1` identifica todas las partidas de `demoCatalog.ts`. BudGenerator redactó la muestra para pruebas: tanto el precio de venta como el coste interno son importes sintéticos en euros por unidad, sin IVA, **no** derivados de rangos públicos ni de un margen fijo. La fecha es la de edición de la demo, no una referencia de mercado. Los importes no se deben usar para presupuestar.

| Perfil demo           | Capítulos de la muestra                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Reformas integrales   | `demoliciones`, `albanileria`, `electricidad`, `carpinteria-madera`, `pavimentos-madera`, `suelos-alicatados`, `pintura` |
| Electricidad          | `electricidad`                                                                                                           |
| Carpintería de madera | `carpinteria-madera`, `pavimentos-madera`                                                                                |

Los capítulos compartidos referencian los mismos IDs y códigos, no copias. Por ejemplo, la roza (`ALB030`), la canalización (`ELE040`) y el punto de luz (`ELE010`) tienen alcances distintos. En el piloto v1 solo los tres perfiles de `demoCatalog.ts` tienen partidas e ilustración en el asistente.

## Candidata demo v2 · revisión 29-11-2026 (sin activar)

`demoCatalogV2.ts` y `chapters/` están separados de la demo v1. Solo se conectan al asistente web con la activación explícita de v2 en un entorno demo local. Los importes son **sintéticos de prueba**, en euros por unidad sin IVA, y no deben usarse para presupuestar. El precio y el coste no provienen de rangos públicos ni de un margen fijo. La referencia ISO `2026-11-29` es la fecha de revisión editorial, no una fecha de mercado. Los 20 códigos heredados conservan todos los campos v1, incluido `demo-synthetic-v1`; solo se añade en v2 el criterio de medición revisado. Las 407 partidas nuevas usan `demo-synthetic-v2`.

| Entrega editorial revisada                | Partidas recibidas | Integradas |
| ----------------------------------------- | -----------------: | ---------: |
| `bg015-v2-electricidad-carpinterias.json` |                101 |        100 |
| `bg015-demo-v2-agua-estancias.json`       |                 79 |         79 |
| `bg015-demo-v2-obra.json`                 |                125 |        125 |
| `bg015-v2-contenido-clima-exterior.json`  |                124 |        123 |
| **Total**                                 |            **429** |    **427** |

- **Adhesivo:** se retira `PAM120` sin renumerar. Carpintería de madera selecciona `SUA030` para restos de adhesivo en base mineral. Se mantiene `PAM030` para desmontar tarima o laminado flotante, que es otro trabajo.
- **Salida AC:** se retira `SOL210` sin renumerar. `SOL100` excluye la verificación eléctrica del circuito de salida, que se valora aparte solo si se ejecuta y no está incluida. `ELE300` sigue siendo el concepto compartido de comprobaciones documentadas; no se cita en el alcance exportable. `SOL130` conserva las pruebas DC, `SOL140` el arranque y `ELE320` la certificación sin ensayos. Energía solar selecciona fotovoltaica; la térmica `SOL150`–`SOL190` solo entra en Reformas integrales.
- **Bajas y alcance:** siguen fuera `DEM060`, `PAM050`, `COC010` y `BAN210`. Se conservan `DEM080`, `DEM150` y `ALB110` como códigos reutilizables; `DEM160` y `BAN030` son alternativas para una misma bañera, no acumulables. Los límites de merma y manta (`PAM060/070/080`) y las alternativas de pintura (`PIN080/090`) se trasladan al alcance BC3 (`longText`); `measurement` describe cómo medir y no se exporta como `~M`. No se cambiaron precios ni costes de los JSON revisados.
- **Referencias cruzadas:** se revisaron las 427 descripciones y se sustituyeron las referencias literales por alcances en 62 partidas nuevas de 15 capítulos. El código de origen puede cambiar al fusionar con «Mi catálogo» y un texto BC3 `~T` no se reasigna con él. Solo se modificó `longText` de esas partidas: no se cambiaron códigos, importes, mediciones editoriales ni datos v1.

### Recuento de la propuesta por oficio

Resultado de ejecutar `buildStarterCatalog` con cada oficio por separado, sin exclusiones y con ajuste del 0 %. Las filas no se suman porque comparten códigos.

| Oficio                         | Capítulos | Partidas |
| ------------------------------ | --------: | -------: |
| Reformas integrales            |        23 |      427 |
| Albañilería                    |         3 |       34 |
| Electricidad                   |         1 |       34 |
| Fontanería                     |         2 |       38 |
| Carpintería de madera          |         4 |       36 |
| Carpintería metálica y PVC     |         1 |       18 |
| Pintura                        |         2 |       20 |
| Pladur y techos                |         3 |       37 |
| Climatización                  |         2 |       34 |
| Cocinas                        |         9 |      106 |
| Baños                          |        10 |      116 |
| Suelos y alicatados            |         3 |       31 |
| Cubiertas e impermeabilización |         2 |       25 |
| Energía solar                  |         2 |       21 |
| Cerrajería                     |         1 |       14 |
| Jardinería y exteriores        |         2 |       35 |
| **Unión sin duplicados**       |    **23** |  **427** |

La unión de los 16 oficios es idéntica a Reformas integrales. A ajuste 0 %, el contenido ocupa 177 708 bytes en un bloque (límite actual: 900 000 bytes por bloque). La revisión de una reimportación respeta precios a cero o personalizados y no guarda cambios hasta confirmar.

## Contraste exploratorio de fuentes públicas · 29-11-2026

| Fuente y alcance publicado                                                                                                                                                                                                                                                                                        | IVA en las cifras citadas                                                                           | Límite para D1                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Habitissimo, reforma integral de vivienda](https://www.habitissimo.es/presupuestos/reforma-integral-vivienda), Luis Rodenas, actualizado el 16-09-2026. Destaca 650–900 €/m² y detalla rangos que varían según las calidades. Dice basarse en información de particulares y profesionales revisada por expertos. | No indicado para ese rango; la guía explica aparte los tipos que pueden aplicar.                    | Las cifras se refieren a una obra de vivienda, no al rendimiento ni al coste interno de una partida. No se publica una muestra de importes con la que reproducir una media nacional. |
| [Habitissimo, electricistas](https://www.habitissimo.es/presupuestos/electricistas), Luis Rodenas, actualizado el 03-11-2026. Publica 15–75 €/h y trata aparte desplazamientos y urgencias.                                                                                                                       | No indicado para ese rango.                                                                         | Tarifa horaria anunciada al cliente, no coste laboral ni precio por punto/ud instalada.                                                                                              |
| [Habitissimo, cambiar puertas interiores](https://www.habitissimo.es/presupuestos/cambiar-puertas-interior), Luis Rodenas, actualizado el 16-09-2026. Destaca 150–2.000 €/ud con distintas configuraciones y materiales.                                                                                          | No indicado para ese rango.                                                                         | Una unidad aparente no basta: tipo de puerta, acabados, retirada e instalación cambian el alcance.                                                                                   |
| [Cronoshare, reforma integral](https://www.cronoshare.com/cuanto-cuesta/reforma-integral), Celia Arroyo, guía 2026. Ejemplo de piso de 100 m² por 43.350 € aprox. más licencia; lista tarifas horarias de carpintería y de electricidad (esta última con materiales aparte).                                      | Incluido en ese ejemplo de piso y en la calculadora; no indicado para las tarifas horarias citadas. | El ejemplo y las tarifas de venta no acreditan un coste interno ni una media nacional representativa. Un precio de obra completa no se puede trasladar a una partida.                |

Estas guías para España permiten contrastar precios anunciados u observados y detectar extremos; no son series de costes profesionales ni acreditan por sí solas «España, media nacional, sin IVA». En la mayoría de los rangos consultados el IVA no se indica. En ese caso se registra «no indicado»: no se divide automáticamente por 1,21 ni se trata el importe como neto. Tampoco se transforma un precio de obra completa en €/unidad sin alcance y medición verificables. No se copiaron partidas ni se usaron los importes de estas guías en la demo.

## Edición oficial · no aprobada

`release.json` declara `unapproved`, sin referencia de mercado, aprobación ni fecha de activación. No hay dataset oficial candidato en esta entrega. Antes de someter una edición a revisión:

- Registrar por `sourceId` la URL, autor, fecha de consulta y vigencia, cobertura y muestra, unidad, alcance (materiales, mano de obra y desplazamiento), IVA, rango y criterio independiente para precio y coste. Vincular cada código de partida con la evidencia; dejarlo pendiente si falta alcance verificable, tratamiento fiscal o fuente defendible del coste.
- Redactar las partidas sin copiar bases con licencia ni estimar el coste aplicando un margen arbitrario al precio de venta. Si no se puede defender una media nacional, acordar con el propietario un alcance y un aviso alternativos antes de la aprobación.
- Presentar los 16 oficios, las partidas y los rangos auditables. Registrar la edición revisada, la aprobación explícita de precio, coste, alcance, fecha y fuentes, y las correcciones. El piloto no acredita D1 ni la cobertura completa.
