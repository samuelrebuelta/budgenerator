# BG-015 — Plan de ampliación editorial del catálogo por oficio

**Objetivo:** construir una edición residencial candidata de **23 capítulos, 350–450 partidas únicas y 16 oficios**, sin clonar partidas entre oficios. La [spec BG-015](../BG-015-setup-de-empresa.md) mantiene el alcance y la puerta de publicación.

## Tres oleadas

| Oleada                             | Oficios                                                                                                   | Entrega editorial                                                                                                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · Núcleo residencial (7)         | Reformas integrales, Albañilería, Electricidad, Fontanería, Pintura, Pladur y techos, Suelos y alicatados | Inventariar capítulos y códigos; redactar trabajos habituales desde demoliciones hasta acabados. Revisar una reforma completa y validar solapes y orden.                  |
| 2 · Estancias y carpinterías (5)   | Carpintería de madera, Carpintería metálica y PVC, Cocinas, Baños, Cerrajería                             | Reutilizar instalaciones y acabados con listas parciales específicas (p. ej., una cocina no necesita todo Electricidad). Contrastar alcances fronterizos con la oleada 1. |
| 3 · Instalaciones y exteriores (4) | Climatización, Cubiertas e impermeabilización, Energía solar, Jardinería y exteriores                     | Cerrar los capítulos especializados y revisar cobertura, códigos huérfanos y recorridos de los 16 oficios juntos.                                                         |

Partir de los 18 capítulos de la taxonomía existente. Revisar cinco posibles separaciones antes de fijar IDs: protecciones de obra (antes de desmontar), gestión de residuos (separada de la retirada), preparación de soportes (sin duplicar acabados), ventilación (independiente de calefacción y frío) y pruebas/puesta en servicio (solo si no están incluidas en otra partida). Contar códigos de partida únicos de toda la edición, no la suma de selecciones por oficio. No rellenar huecos para llegar a la cifra.

## Fuentes y puerta de aceptación

1. **Fuentes.** Partir del [registro de procedencia](../../../packages/domain/src/catalog/starter/SOURCES.md). Usar Habitissimo y Cronoshare como contraste de venta, no como prueba de media nacional ni de coste profesional. Para coste usar evidencia independiente: cotizaciones autorizadas de materiales, costes de mano de obra y rendimientos contrastados, o presupuestos desglosados anonimizados con permiso. No copiar bases propietarias ni obtener coste aplicando un margen al PVP.
2. **Revisión editorial.** Por código: resumen, unidad, `longText` con qué incluye/excluye, `measurement` cuando se necesite aclarar cómo medir, y `sourceIds` con fecha, territorio, alcance, unidad, IVA, rango y justificación de precio y coste. IVA no indicado no equivale a importe neto. Si falta evidencia, dejar la partida pendiente; no completar por inferencia ni promover un borrador de trabajo.
3. **Revisión técnica.** Exigir recuentos objetivo, cero IDs/códigos duplicados o referencias rotas, cobertura útil de los 16 oficios, prueba de uniones y exclusiones, ajuste de precio y coste, tamaño dentro del límite de chunks y roundtrip BC3 sin coste privado. Verificar de nuevo que la demo v1 y los catálogos importados no cambian.
4. **Aprobación.** El propietario revisa alcance, fuentes, fecha, precio y coste de la edición candidata antes de decidir si se puede publicar y con qué aviso. Si la evidencia no permite defender la referencia, se bloquea la edición hasta acordar otra. Este plan no cambia `release.json` ni autoriza despliegue.

## Primera entrega: contrato y verificación

- Resuelto: selección parcial compartida por constructor y store, y criterio editorial de medición opcional separado del alcance. La demo v1 conserva sus tres perfiles, 20 códigos y sus importes. No se incorporan partidas nuevas, cambios de UI, dependencias, cambios de persistencia ni de activación.
- RED: 9 pruebas de dominio/store fallaron por tratar los capítulos como completos o no rechazar referencias inválidas; la prueba BC3 adicional falló al exportar partidas ajenas a la selección.
- GREEN: `pnpm test packages/domain/tests/starterCatalog.test.ts packages/app-core/tests/setupStore.test.ts tests/starterCatalogBc3.test.ts` (77/77). `pnpm test` (573 aprobadas, 4 omitidas). `pnpm lint`, `pnpm format:check`, `pnpm exec tsc -b`, `pnpm --filter @bg/domain typecheck`, `pnpm --filter @bg/app-core typecheck`, `pnpm build` y `pnpm docs:check` finalizaron correctamente.

## Segunda entrega: candidata demo v2, sin activar

- 23 capítulos, 427 partidas únicas y 16 oficios. El [registro de procedencia y recuento por oficio](../../../packages/domain/src/catalog/starter/SOURCES.md#candidata-demo-v2--revisión-29-11-2026-sin-activar) recoge los cuatro JSON revisados, las dos bajas por solape y los límites incorporados al alcance BC3. Los 20 códigos heredados preservan todos los campos v1; la candidata no se conecta a ningún cliente ni cambia la puerta de publicación.
- RED: la edición v2 no existía; con v1 como sustituto provisional, fallaron 20 pruebas de contenido, selección y BC3. GREEN: `pnpm test packages/domain/tests/starterCatalogV2.test.ts tests/starterCatalogBc3.test.ts packages/app-core/tests/setupStore.test.ts` (59/59). La revisión en memoria confirma 29 incorporaciones y 5 coincidencias para Electricidad sobre v1; al consultar precios a cero o personalizados no se escribe el catálogo.
- Suite completa `pnpm test`: 596 aprobadas, 4 omitidas. Lint, formato, tipos (`tsc -b`, `@bg/domain` y `@bg/app-core`), build y documentación verificados. No se ejecutó despliegue ni se modificaron reglas, UI, catálogos importados o configuración de activación.

## Revisión posfusión: los alcances no dependen de códigos de origen

- RED: de 29 pruebas de candidata y BC3, fallaron 3. La fusión conservó el `ELE300` del usuario y reasignó las comprobaciones de v2 a `P0001`, pero `SOL100` seguía citando `ELE300` tras exportar e importar. El barrido de los 427 `longText` detectó 62 textos con el mismo riesgo.
- Se cambiaron solo esos 62 `longText` de 15 capítulos; la comparación con el estado anterior confirmó que códigos, precios, costes, fuentes y criterios de medición no cambiaron. La candidata sigue en 427 partidas; los 20 registros v1 quedan intactos.
- La regresión importa un BC3 tipo 1 de usuario, guarda y recupera su contenido canónico en memoria y lo fusiona con la propuesta completa. Con fecha fija `2026-12-01`, el archivo de salida contiene `~V` de tipo 1 y vuelve a importar 428 partidas (427 candidatas con sus códigos efectivos, precios, unidades y textos, más la partida de usuario). Cambiar solo el coste interno de `P0001` no cambia ningún byte. No salen costes, origen interno, metadatos de negocio de prueba ni medición o procedencia editorial. Esto verifica esta exportación, no el tratamiento general de metadatos de BC3 arbitrarios; el parser y el serializador no cambian. Las reimportaciones preservan partidas existentes con precio/coste `0/0`, `0/45,67` y precio personalizado.
- GREEN: `pnpm test packages/domain/tests/starterCatalogV2.test.ts tests/starterCatalogBc3.test.ts packages/app-core/tests/setupStore.test.ts` (61/61); `pnpm test` (598 aprobadas, 4 omitidas). Lint, formato, tipos (`tsc -b`, `@bg/domain`, `@bg/app-core`), build y documentación correctos.

## Preview web aislado tras la revisión

- La edición v2 se conecta al asistente web solo con activación explícita de build en puertos locales. La demo predeterminada sigue en v1 y la puerta de publicación oficial no cambia. Véase la [guía del preview](bg-015-demo-v2-preview.md).
- RED de configuración: 6 fallos (edición ignorada en build o antes de inicializar Firebase). RED de navegador: v2 mostraba los 16 oficios, pero aún no se podía buscar. GREEN: 604 pruebas unitarias aprobadas, 4 omitidas; los 4 recorridos reales v2 pasaron en Auth y Firestore aislados. El alta en 320, 390 y 1440 px importa 21 partidas de Energía solar y permite usarlas en el primer presupuesto; la revisión de un borrador v1 importa 29 partidas de Electricidad sin sobrescribir las tarifas existentes, y la repetición no escribe.
- La captura inicial de 320 px reveló que el pie fijo tapaba el nombre del oficio al recibir foco. La comprobación de geometría falló antes del ajuste y pasó después a 320 y 390 px: la ficha enfocada queda entera sobre el pie. El aviso de precios sigue visible en la revisión y en el resumen. Las 17 pruebas de reglas de setup pasaron en el emulador aislado.
