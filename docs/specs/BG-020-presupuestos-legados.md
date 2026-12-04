# BG-020 — Consulta de presupuestos anteriores a BC3

Estado: parcial

Fecha: 2026-11-29.

## Objetivo

Recuperar la consulta de presupuestos privados anteriores a BC3 sin reescribirlos, alterar su importe histórico ni afectar a la cuota. BC3 sigue siendo el único modelo editable.

## Alcance y exclusiones

- **Primer bloque (dominio):** `readLegacyBudget(input: unknown): LegacyBudgetReadResult`, en [`@bg/domain/budget/legacy`](../../packages/domain/src/budget/legacy.ts), interpreta texto JSON o un valor JSON ya decodificado. Devuelve `readable` con una proyección `LegacyBudgetView` de solo lectura, o `unreadable` con `issue.code`, `issue.path` y, si hay conflicto de alias, `issue.otherPath`. No abre conexiones, no escribe, no interpreta permisos ni produce un `BudgetRecord` o un documento público.
- **Discriminación para la futura integración con BG-014:** `canAttemptLegacyBudgetRead(input: unknown): boolean` solo inspecciona una raíz ya decodificada: exige al menos un alias de capítulos propio y ningún marcador canónico propio. Un `true` permite intentar la lectura, no certifica que sea legible, un borrador, un documento sin vínculos ni un documento autorizado. No usarlo para enviar raíces sin reconocer al editor.
- **Adaptador de consulta:** módulo independiente [`@bg/firebase-api/legacyBudget`](../../packages/firebase-api/src/legacyBudget.ts). Solo lee la raíz privada o usa un snapshot ya obtenido. El repositorio de BG-014 lo consume por una entrada separada para el overlay DEMO; `fetchBudgets` conserva su contrato estricto.
- **Fase 1 (consulta, solo DEMO y pendiente de QA integrada):** web (escritorio y móvil) y app nativa ofrecen al titular una entrada identificada como anterior a BC3 y un detalle de solo lectura, con los mismos datos e importes del lector. Si el detalle es ilegible, se muestra un aviso, no un presupuesto vacío ni un importe de 0 €. La consulta no habilita edición, aceptación, conversión, publicación ni regeneración de documentos. El estado canónico y sus operaciones permanecen separados.
- **Presupuestos vinculados a Proyectos:** en Proyectos se conserva exclusivamente el resumen ya existente. No reconstruir detalle, partidas, progreso ni enlaces del proyecto a partir del legado; cualquier compatibilidad adicional necesita su propia spec.
- **Protección local de escritura:** el borrado y las actualizaciones ordinarias de `users/{uid}/budgets/{id}` exigen una raíz previa canónica válida. No cambia la lectura privada ni el borrado de cuenta por Admin SDK.
- Fuera de estos bloques: cambios al editor canónico ajenos a las guardas de consulta, Functions, enlaces públicos históricos, plantillas y catálogos legados. No se consultan, copian ni migran datos reales; no se crean plazas nuevas, no se consumen ni se liberan plazas existentes.

## Criterios de aceptación

- [x] Reproducir la precedencia de `mapBudgetFromFirestore` en `3ce0260`: `workItems ?? sections` y `tasks ?? concepts ?? rows`. Los alias nulos se saltan, uno vacío explícito sí cuenta y se conservan orden y valores de las listas. Dos alias no nulos solo se admiten si contienen el mismo JSON (el orden de claves no cuenta, el de listas sí). Si difieren, se informa del conflicto y no se devuelve un total. Si el alias preferente no es una lista, no se reemplaza por el siguiente. Sin ninguna lista legible no se aplica el `[]` implícito del lector histórico.
- [x] Validar campos necesarios y opcionales conocidos sin convertir cadenas en números ni valores incompatibles en cero; conservar IVA y coste ausentes como tales. Rechazar JSON inválido, entradas canónicas/versionadas, campos incompatibles y resultados monetarios no finitos con un diagnóstico sin contenido privado. Una lista explícitamente vacía sí puede tener total cero.
- [x] Omitir `acceptedAt` y `projectId` cuando son `null`, como la lectura histórica; si vienen informados deben ser cadenas. Esta omisión no prueba la ausencia de vínculos ni permite convertir.
- [x] Rechazar como `unsupported-format` cualquier raíz con un marcador exclusivo del formato canónico (p. ej., `revision`, `kind`, `document`, `schemaVersion`, `chunkCount`, `contentRevision`, metadatos de negocio aplanados o campos FIEBDC), incluso si su valor es nulo y también contiene alias históricos.
- [x] Acotar el trabajo antes de comparar alias: 2.000.000 bytes UTF-8 de JSON de entrada; para valores decodificados, 2.000.000 bytes de claves y cadenas en conjunto, hasta 65.536 bytes por clave o cadena, 256 campos por objeto, 100.000 valores y profundidad 32 desde la raíz. Los límites incluyen los campos ignorados y todos los alias. Un exceso devuelve `input-limit` en `$`, sin datos privados.
- [x] Reproducir el cálculo de `3ce0260`: redondear a céntimos el precio unitario y luego su producto por la cantidad; redondear la suma por capítulo. El recargo (`multiplicador > 1`) se aplica antes de redondear el precio unitario. El descuento (`multiplicador < 1`) deja intactos líneas y capítulos y se aplica sobre la suma base. `totals.discount` es la diferencia firmada entre subtotal y base, positiva en recargo. Sobre el subtotal se calcula el IVA y luego el total; si falta IVA se usa el 10 %, mientras que `ivaRate: 0` se conserva y no tributa. No sustituir esta aritmética por la de BC3.
- [ ] Integrar la consulta web y nativa con autorización del titular y aviso de datos ilegibles; mantener los importes históricos y el resumen existente de los proyectos vinculados.

## API para la integración y QA

- `fetchLegacyBudget({ sdk, database }, uid, id)` usa el UID de la sesión activa y `getDocFromServer` sobre `users/{uid}/budgets/{id}`. El SDK inyectado solo expone `doc` y `getDocFromServer`. No consulta caché, fragmentos ni colecciones públicas. El ID devuelto para una raíz existente es siempre `snapshot.id`, no un campo editable del contenido.
- `canonical`: hay un marcador de BC3. Delegar en el flujo canónico; **no** garantiza que el documento o su versión sean válidos. Si ese flujo falla, no volver a intentar como legado. `legacy-readable`: detalle privado de solo lectura. `legacy-unreadable`: raíz existente pero incompatible, en conflicto o sin datos (`no-details`); no hay importe. `missing`: únicamente cuando el servidor confirma `exists() === false`.
- Permisos, red y errores del SDK se propagan como rechazo `LegacyBudgetReadError`, con código seguro (`permission-denied`, `unauthenticated`, `unavailable`, `deadline-exceeded`, `invalid-path` o `read-failed`), sin causa ni mensajes internos. No sustituir un rechazo por `missing` ni por una lista vacía. Mantener la consulta ligada a la sesión que la inició.
- `summarizeLegacyBudgetSnapshot(snapshot)` recibe el snapshot ya autorizado del listado privado y no hace I/O. Devuelve `total` de raíces, contadores `canonical`, `legacyReadable` y `legacyUnreadable`, y `entries` en el mismo orden del snapshot. Una colección con solo canónicos o ilegibles no está vacía aunque el contador de legados legibles sea cero. En los legibles devuelve el resumen privado (cliente, fecha, número e importe); en los demás solo ID y estado, más diagnóstico si es ilegible. El overlay debe reutilizar las raíces canónicas del mismo snapshot para cargar fragmentos, no volver a consultar toda la colección. Para probar vacío real, usar una consulta completa confirmada, no una página ni un snapshot de caché vacío.
- No activar edición, aceptación, publicación, conversión ni borrado en los estados legados. El overlay no está listo para publicar hasta completar el rollout de protección.

## Protección de borrado y rollout

- **Antes:** el borrado ordinario solo requería titularidad y ausencia de aceptación/proyecto. Tras restringirlo a raíces válidas, aún se podía quitar un alias legado de una raíz mixta con los demás campos BC3 y un `content/0` válido: `validBudgetUpdate` validaba la forma final, no la previa. Un borrado posterior encontraba entonces una raíz aparentemente canónica.
- **Ahora, en local:** `validBudgetUpdate` y `validBudgetDelete` comparten la comprobación de la raíz previa: `validDocumentRoot` para BC3 `budget` y combinación válida de ordinal, acreditación y flujo. No se puede sanear una raíz mixta ni con un update aislado ni sustituyéndola y reescribiendo sus fragmentos en un lote. Para presupuestos positivos siguen vigentes las ramas de guardado, aceptación, retirada, conversión a proyecto y edición vinculada. Plantillas y catálogo no admiten la marca.
- **Borrado atómico:** conserva los bloqueos por aceptación y proyecto. Comprueba en el estado anterior el índice, forma y revisión de `content/0`, y en el posterior la ausencia de todos los fragmentos declarados. No interpreta el JSON FIEBDC ni consulta el contador. El caso máximo sigue siendo nueve accesos desde la regla de raíz para ocho fragmentos. No cambian los permisos directos de fragmentos, lecturas, cuota ni `deleteAccount` / `recursiveDelete` de Admin SDK.
- **Orden de salida:** revisar la protección y promover primero las Rules con el procedimiento autorizado del proyecto; después verificar consulta privada y borrado canónico en QA con datos sintéticos, y solo entonces publicar el overlay sin acciones para el legado. Si hay que retirar esta protección, desactivar primero el overlay; volver al contrato anterior reabre el borrado ordinario de raíces legadas. No se ha desplegado ni se han usado presupuestos reales para verificarla.

**Gate C5b — no publicar ni activar C5a por separado.** Estas Rules cambian el comportamiento aunque el overlay no esté presente: deniegan el borrado ordinario de legados/mixtos y el borrado aislado de una raíz canónica sin su contenido válido. Una publicación nueva exige una raíz ordinaria del titular y un enlace de solicitud nuevo exige reciprocidad. Los vínculos ya emitidos no se reescriben y la cuota no se recupera. Antes de promover Rules o activar la consulta, validar juntos el borrado canónico en lote, los clientes anteriores, la protección de vínculos y las denegaciones de Pagos en QA aislada. C5b porta solo los hunks de consulta de `ae0fc0c`; el editor, la conversión y las Rules de ese snapshot no se sustituyen.

## Overlay C5b DEMO (apagado por defecto)

- Web: `VITE_BG020_LEGACY_DEMO=true` solo con `VITE_USE_FIREBASE_EMULATORS=true`, proyecto exacto `demo-bg020-overlay`, sitio y endpoints de loopback. Expo: `EXPO_PUBLIC_BG020_LEGACY_DEMO=true` solo en development, con ese mismo proyecto nativo y los emuladores locales. No se configuran estas variables en producción.
- El listado consulta las raíces una vez desde servidor. Una raíz o contenido canónico inválido se aísla y se muestra **Lista de presupuestos incompleta**; se conservan los presupuestos válidos y los históricos se muestran aparte. Permisos, transporte o datos pendientes de servidor no se confunden con una lista vacía. BG015 no inicia el alta automática cuando el historial no está confirmado vacío.
- El enlace directo de un presupuesto guardado puede consultar aunque el listado no haya terminado, con identidad de sesión y, en Expo, D3 resueltos. Eso no abre el editor: si la raíz es canónica, se usa el flujo ordinario al tener el registro válido y la sesión lista. Una lectura histórica comprueba la cuenta antes y después del servidor, no guarda el detalle en disco ni reinterpreta una fecha civil imposible. El detalle de proyecto histórico sigue siendo un resumen; no hay conversión, copia, aceptación, publicación, borrado ni escritura desde el histórico.
- Para promoción, verificar primero Rules en un entorno dedicado, después probar lista y enlace directo con lector anterior, pérdida de red, cambio de cuenta, fecha imposible y raíz mixta. Solo entonces valorar publicar/activar el overlay. Los tests simulados no sustituyen esa verificación.

## Evaluación de paridad (dominio)

[`evaluateLegacyBudgetConversion(source, snapshotId)`](../../packages/domain/src/budget/legacyConversion.ts) recibe la raíz original ya decodificada, no la proyección de consulta. Devuelve `candidate` con `id`, `createdAt`, documento BC3 y `ivaOrigin` (`absent` o `explicit`), o `blocked` con diagnóstico de código y ruta sin datos del presupuesto. No certifica que sea un borrador elegible o que no existan vínculos; no habilita edición, no convierte datos y no asigna ordinal `number`, fecha de actualización ni revisión.

- Conserva ID del snapshot solo si coincide con el embebido; exige identificadores de hasta 128 caracteres ASCII alfanuméricos, `_` o `-`, sin colisiones ni nombres reservados (`new` como ID del presupuesto, `_root` y `__…__`). Conserva el orden y los IDs de las ocurrencias, los capítulos vacíos, las referencias de catálogo por nodo, las unidades y los textos exactos. El número visible se mantiene como texto independiente del ordinal, incluido vacío, `0` o `0007`.
- En capítulos y partidas, el asignador canónico usa el mayor sufijo de los IDs que encajan exactamente en `^n(\d+)$`, incluidos los ceros iniciales, y lo incrementa con aritmética `Number`. El evaluador bloquea los sufijos superiores a `Number.MAX_SAFE_INTEGER - MAX_CONTENT_BYTES` (`MAX_CONTENT_BYTES = 7.200.000`). Reserva así, desde el candidato, al menos tantos incrementos seguros como ocurrencias cabrían en un documento codificado: cada ocurrencia ocupa más de un byte. Los otros formatos no alimentan ese contador. La guarda no renombra IDs ni cambia el asignador global; no pretende cubrir un número ilimitado de altas y bajas posteriores.
- Conserva `createdAt` como timestamp ISO con zona explícita y fecha de negocio como día real `YYYY-MM-DD` o cadena vacía; no reinterpreta fechas ni recorta textos. Aplica límites canónicos de 200 para cliente, 300 para dirección y motivo, y 40 para el número visible. Cantidad, precio y coste deben sobrevivir sin cambios al formato de edición de hasta seis decimales y no superar `10¹²`. La tasa y el ajuste deben ser representables como porcentajes enteros; se copia el multiplicador original sin redondearlo.
- Reutiliza el lector acotado y su redondeo histórico. Rechaza raíz mixta, alias contradictorios y cualquier campo no reconocido en la raíz, datos de negocio, ajuste o estructura. `catalogId` de raíz no tiene equivalente en este bloque; si aparece, se bloquea. También se bloquean aceptación, proyecto o solicitud registrados. Los metadatos nulos de aceptación/proyecto y la ausencia de otros datos no demuestran que un presupuesto esté libre de vínculos.
- Compara por línea el precio unitario y el importe (base y aplicado), el coste unitario y el importe de coste sin ajuste ni IVA; por capítulo compara base, importe aplicado y coste. Compara además base, ajuste firmado, subtotal, tasa efectiva, cuota de IVA, total y coste total. Cada motor redondea por separado; solo se comparan céntimos enteros seguros, sin tolerancia ni compensación entre partidas. Ausencia de coste y coste cero siguen diferenciados en el concepto. Si falta IVA, el candidato BC3 usa la tasa efectiva histórica del 10 % y conserva la procedencia por separado; un cero explícito sigue siendo cero. El candidato debe pasar la codificación canónica de contenido, incluidos los límites de fragmentos.

## Gate 1: ordinal y acreditación privada

| Estado              | Contrato                                                                                                                                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Borrador local      | `revision: 0`, `number: 0`, sin acreditación. No se interpreta como una raíz persistida.                                                                                                                                                                             |
| Canónico ordinario  | `revision >= 1`, `number` entero positivo y sin `legacyConversion`. El alta sigue ligada al contador y al ID inexistente; no se añade una rama para sustituir documentos.                                                                                            |
| Canónico acreditado | `number: 0`, `revision == contentRevision >= 1`, 1–8 fragmentos y marca privada válida. No admite aceptación, proyecto ni solicitud de origen registrados. Solo los fixtures privilegiados introducen esta raíz en las pruebas; no existe un escritor de conversión. |

La marca cerrada es `{ version: 1, ivaOrigin: 'absent' }` o `{ version: 1, ivaOrigin: 'explicit', originalIvaRate }` con tasa entre 0 y 1, incluido 0. Vive en la raíz y en el registro privado, nunca en negocio, proyección, fragmentos o DTO público. La tasa vigente del presupuesto puede editarse sin alterar la procedencia. Cuando exista una operación inicial, deberá guardar 10 % para `absent` o la tasa original para `explicit`; no se exige esa igualdad en guardados posteriores. La marca acredita el contrato de almacenamiento, no la elegibilidad histórica.

- **Lectura:** el detalle y el listado validan la raíz antes de pedir fragmentos y usan el ID del snapshot. Rechazan combinaciones incoherentes (incluidas raíces mixtas o con marca nula/desconocida), sin reinterpretarlas como legado. El número visible se toma literalmente de `budgetNumber`, incluido `''`, `'0'`, `'0007'` y `'P-0042'`, sin derivarlo del ordinal. El lector de consulta ya considera la marca un marcador canónico incluso por sí sola.
- **Guardado de `0`:** solo parche de borrador, con `createdAt`, ordinal, acreditación y metadatos de flujo inmutables. La raíz exige `revision + 1`, `contentRevision == revision` y que `content/0` cambie de la revisión anterior a la nueva (dos accesos). La regla de la escritura obligatoria de `content/0` verifica también los otros siete slots: los declarados tienen forma, índice y revisión nuevos y los sobrantes no existen (hasta nueve accesos contando la raíz previa y posterior). Comprobar todos en la regla de raíz agotaba el límite de expresiones en el emulador; este reparto mantiene la prueba atómica sin saltarse un slot. El parche canónico existente no necesita reenviar la marca. Se deniegan aceptación y retirada de un cero y su uso como origen de proyecto.
- **Borrado de `0`:** raíz y fragmentos en lote; el estado anterior de `content/0` debe ser válido y después deben quedar vacíos los ocho slots. La regla de raíz usa hasta nueve accesos, sin lectura de cuenta ni de recibos. Ni guardado ni borrado devuelven plaza o cambian `lastCreatedBudgetId`.
- **Integración:** el lector canónico del overlay reutiliza `parseBudgetRoot` y deja el legado fuera del editor. En QA integrada queda verificar el listado por `createdAt` y la presentación del número visible. No introducir acreditaciones reales ni habilitar acciones: las guardas de Gate 2 se han verificado localmente, pero falta la elegibilidad autoritativa. Gate 3 debe aportar el escritor privilegiado, el recibo, el backup y la restauración. El contrato probado localmente no elimina la capacidad de un cliente antiguo de exportar contenido que ya leyó.

## Gate 2: guardas de vínculos y elegibilidad

- **Solicitudes:** un cambio de `budgetId` exige una raíz BC3 ordinaria del titular y un `sourceLeadId` recíproco, comprobados con `getAfter`. El alta conserva la idempotencia del mismo ID. Si la solicitud ya apunta a otra raíz, el repositorio comprueba su ausencia antes de consumir cuota y Rules usa `exists` sobre el estado anterior: borrar el destino anterior en el mismo lote no permite sustituirlo. Un vínculo anterior puede seguir leyéndose aunque no cumpla el contrato, y el titular conserva su permiso de borrar la solicitud. La anonimización privilegiada no elimina `budgetId`.
- **Presupuesto de accesos pendiente:** no se añade una comprobación recíproca adicional en la regla de alta de la raíz hasta validar el lote máximo y sus accesos en emulador. Se conserva la comprobación recíproca desde la solicitud.
- **Publicación:** la creación v3 exige que el `budget.id` declarado exista como raíz privada BC3 ordinaria del UID autenticado al final de la operación. Se conservan autenticación, verificación de correo, caducidad, lectura individual, revocación por propietario/admin y purga; no se revalidan raíces al leer enlaces ya emitidos. Se comprueba el destino declarado, no que el DTO de cliente corresponda a una revisión ni que no se hayan copiado datos bajo otro ID.
- **Límite:** estas Rules evitan crear nuevos vínculos por las rutas ordinarias hacia raíces legadas, mixtas, acreditadas con `0`, ajenas o que no existan al final del lote. No prueban el historial ni cambian la cuota.

### Contrato interno de elegibilidad (solo lectura)

[`evaluateLegacyBudgetEligibility(scope, ports)`](../../functions/src/budget/legacyEligibility.ts) no está registrado como callable ni conectado a Firestore. El futuro adaptador debe derivar el UID de autenticación de servidor, aceptar solo el segmento de ID y resolver la raíz en `users/{uid}/budgets/{id}`. El puerto acredita el ámbito y la versión opaca de ese snapshot; la versión se compara exactamente, no se toma del JSON de origen ni se reduce a una fecha de precisión inferior. La respuesta no devuelve UID, ID, versión, documento, evidencia, datos internos de errores ni token de confirmación.

- `blocked`: estado incompatible, contenido que no admite paridad, o vínculo comprobado. Una referencia directa (incluido `sourceLeadId`) bloquea sin dar por demostrada la reciprocidad. Un vínculo solo inverso también bloquea; no se necesita acuerdo entre ambos lados y un positivo confirmado prevalece sobre errores o cobertura parcial de los demás puertos.
- `unknown`: raíz no disponible o de esquema incompleto, ámbito/versión incoherentes, error, consulta truncada, cobertura no demostrada o historial sin acreditar. Cero resultados actuales no excluyen una aceptación retirada, una solicitud borrada o reasignada ni una publicación revocada o purgada; `acceptedAt: null` y un backup tampoco lo demuestran.
- `eligible`: solo se demuestra con un fixture de evidencia privilegiada, vigente y ligada al mismo UID/ID/versión, junto con paridad y las tres comprobaciones actuales completas sin vínculos. No hay fuente autoritativa real confirmada ni adaptador que pueda producir ese resultado. El resultado interno no autoriza la escritura ni permite confirmar.

Para integrar un adaptador deberán verificarse cobertura, índices y consistencia de las consultas exactas: `projects.sourceBudgetId` y `leads.budgetId` (incluidos los anonimizados) bajo el titular, y publicaciones por `ownerUid` y el identificador de presupuesto de cada esquema conocido. Los puertos solo pueden afirmar cobertura completa si tienen una visión consistente del ámbito y la versión leída; no se presuponen índices ni un historial completo. No se añaden consultas, scans, índices, Rules ni un mecanismo de acreditación en este bloque. Hasta tener una fuente privilegiada verificable, cualquier adaptador real debe conservar la decisión `unknown` sin habilitar confirmación cuando no detecte un bloqueo.

El evaluador interno importa el dominio directamente en C5a. La reexportación por `functions/src/domain.ts` queda pendiente; no se registra ninguna callable ni se incorpora un proveedor real de elegibilidad.

## Conversión posterior (persistencia no implementada)

Acción explícita del titular, con vista previa y confirmación, únicamente para borradores legibles y elegibles. Verificar de forma autoritativa el estado y la ausencia de vínculos en ambos sentidos (proyecto, solicitud, publicación o cualquier otro vínculo que impida convertir); que falte un campo en el JSON no demuestra la ausencia de un vínculo. Si se desconoce el estado, no se puede comprobar un vínculo o cambian los datos tras la vista previa, no convertir. Los aceptados, publicados o vinculados permanecen en consulta.

Reevaluar paridad y elegibilidad dentro de la operación autoritativa; el resultado de dominio no basta. No reutilizar el alta ni asignar `number: 0` sin acreditación privilegiada. Garantizar un backup privado recuperable del JSON íntegro. La operación debe ser transaccional e idempotente y comprobar la versión de origen: un reintento no debe crear otro presupuesto, otro backup ni modificar la numeración o el consumo de cuota. Definir restauración segura antes de habilitar edición. No ejecutar migraciones masivas ni convertir automáticamente al leer.

## Riesgos

- Priorizar un alias vacío sobre otro con partidas puede ocultar un documento existente, y aplicar el redondeo moderno puede cambiar importes. La respuesta sin total en caso de conflicto evita mostrar una reconstrucción engañosa.
- El lector no acredita titularidad, disponibilidad offline ni estado de vínculos; sus consumidores deberán verificarlos en la fase correspondiente. Los datos de consulta y backup son privados.

## Tests

- Unitarios: [`legacyBudget.test.ts`](../../packages/domain/tests/legacyBudget.test.ts), con [`legacyBudget.json`](../../packages/domain/tests/fixtures/legacyBudget.json), sintético y sin datos reales. Cubre alias, política de errores, IVA ausente/0, ajuste, redondeo histórico, vacíos explícitos y metadatos de vínculos.
- Paridad de conversión: [`legacyBudgetConversion.test.ts`](../../packages/domain/tests/legacyBudgetConversion.test.ts). Cubre `83,21 → 83,22` con el fixture intacto, diferencia solo de coste, diferencias opuestas con total idéntico, ajustes e IVA, diagnósticos sin datos privados y roundtrip con varios fragmentos.
- Verificación de paridad: RED con 25 aserciones fallidas antes de implementar el evaluador; otra prueba RED verificó que una excepción de entrada no podía escapar del diagnóstico sanitizado. GREEN: 89/89 focales (27 del evaluador y 62 del lector), 458 unitarias correctas y 4 omitidas por la suite; lint, formato, TypeScript y `docs:check` correctos. Sin build ni emuladores en este bloque de dominio.
- Guarda del asignador: RED reprodujo `duplicate-node-id` en la tercera alta tras aceptar el capítulo `n9007199254740990`. GREEN bloquea ese candidato y una partida con ceros iniciales fuera del límite; conserva los IDs en el límite permitido tras tres altas canónicas. Pasaron 103/103 focales y 461 unitarias (4 omitidas), lint, formato, TypeScript y `docs:check`.
- Gate 1: [`budgetConversionContract.test.ts`](../../packages/firebase-api/tests/budgetConversionContract.test.ts) y [`budgetConversionContract.rules.test.ts`](../../tests/budgetConversionContract.rules.test.ts). RED inicial: 21 fallos de contrato y 11 de Rules. GREEN: 483 unitarias correctas (22 del contrato, 4 omitidas en la suite) y 133/133 de Rules (20 de Gate 1) en `demo-bg020-gate1`, Firestore `59380`, websocket `59151`, hub `59412`, logging `59452`. Incluye los lotes 8→8 y 8→1, lotes parciales, `content/0` adelantado, denegación de forjas/aceptación/proyecto, aislamiento y cuota. Lint, formato, tipos y documentación correctos; no se ejecutó el build.
- Gate 2 (Rules de vínculos): [`legacyBudgetLinks.rules.test.ts`](../../tests/legacyBudgetLinks.rules.test.ts). RED: 17 casos reprodujeron permisos anteriores. GREEN: 155/155 de Rules (22 de este bloque) en `demo-bg020-gate2`, Firestore `60380`, websocket `60151`, hub `60412`, logging `60452`. Incluye `setDoc` de cliente antiguo, lotes, alta real desde solicitud, proyecto y publicación ordinarios, revocación y una anonimización sintética privilegiada que conserva el vínculo. No se ejecutó el servicio de retención ni se usaron datos reales.
- Gate 2 (contrato servidor): [`legacyBudgetEligibility.test.ts`](../../tests/legacyBudgetEligibility.test.ts). RED: 25 casos fallaron antes de implementar el contrato. GREEN: 55/55 focales (25 de elegibilidad, 30 de paridad) y 508 unitarias correctas (4 omitidas); tipos de Functions y workspace, lint, formato y documentación correctos. Verifica vínculos directos e inversos, cobertura incompleta, errores sanitizados, evidencia ligada al origen y caducidad; solo el fixture privilegiado explícito demuestra la rama positiva. Sin build ni emulador para este bloque de puertos.
- Adaptador: [pruebas con el puerto Firestore en memoria](../../packages/firebase-api/tests/legacyBudget.test.ts), sin servidor real. Cubren ruta privada e ID del snapshot, raíces legadas/canónicas/mixtas, conflictos, ausencia de datos, permisos y red simulados, diagnóstico sin datos en fallos, cero escrituras y listado sin nueva consulta.
- Rules locales: [`legacyBudgetDelete.rules.test.ts`](../../tests/legacyBudgetDelete.rules.test.ts) en `demo-bg020-rules` con Firestore en `127.0.0.1:58380` (websocket `59150`, hub `58412`, logging `58452`). RED: diez casos reprodujeron el permiso de borrado anterior; cinco más reprodujeron updates desde raíz mixta (aislado y en lote) o con metadatos inválidos. En los casos mixtos se comprueba que, tras denegar el update y el borrado, quedan intactas las revisiones de la raíz y de `content/0`. GREEN: `pnpm test:rules`, 113/113 (18 de BG-020). Los controles canónicos incluyen guardado y borrado de ocho fragmentos sin recuperar cuota; las suites existentes cubren aceptación, retirada, conversión y edición vinculada.
- Overlay C5b: [repositorio](../../packages/firebase-api/tests/budgetOverlay.test.ts), [fechas civiles e historial vacío](../../packages/app-core/tests/budgetConsultation.test.ts), [navegación nativa y confirmaciones](../../apps/mobile/tests/legacyBudgetOverlay.test.tsx) y [E2E web pendiente de QA](../../tests/e2e/legacy-budget.spec.ts). Usar solo datos sintéticos y emuladores `demo-`.
- Verificación de dominio y adaptador: `pnpm test` (431 pruebas correctas, 62 de dominio BG-020 y 13 del adaptador; 4 omitidas por la suite), `pnpm lint`, `pnpm format:check`, `pnpm exec tsc -b`, typecheck de Firebase API y de móvil, `pnpm build` y `pnpm docs:check` correctos. El comando de reproducción siguiente coincide con los valores esperados del fixture y confirma la omisión de metadatos nulos.

Para reproducir el contrato de serialización y el oráculo monetario, ejecutar desde la raíz con Node 24. Los dos módulos se cargan directamente desde Git y no importan la implementación nueva:

```bash
node --disable-warning=ExperimentalWarning --input-type=module <<'JS'
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const load = async (path) => {
  const ts = execFileSync('git', ['show', `3ce0260:${path}`], { encoding: 'utf8' });
  return import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(ts))}`);
};
const fixture = JSON.parse(readFileSync('packages/domain/tests/fixtures/legacyBudget.json', 'utf8'));
const { mapBudgetToFirestore, mapBudgetFromFirestore } = await load('src/entities/budget/model/serialization.ts');
const { unitPrice, taskAmount, workItemAmount, budgetTotals } = await load('src/shared/lib/budgetMath.ts');
const serialized = mapBudgetToFirestore(fixture);
if (JSON.stringify(serialized) !== JSON.stringify(fixture)) throw new Error('El fixture no coincide con la serialización histórica');
const nullable = mapBudgetFromFirestore({ ...serialized, acceptedAt: null, projectId: null });
if (Object.hasOwn(nullable, 'acceptedAt') || Object.hasOwn(nullable, 'projectId')) throw new Error('El lector histórico no omitió los metadatos nulos');
for (const [multiplier, ivaRate] of [[1], [0.875], [1.15, 0], [0]]) {
  const input = { ...serialized, adjustment: { multiplier, reason: '' }, ...(ivaRate === undefined ? {} : { ivaRate }) };
  const budget = mapBudgetFromFirestore(input);
  console.log({ multiplier, ivaRate, totals: budgetTotals(budget) });
  for (const chapter of budget.workItems) {
    console.log(chapter.id, workItemAmount(chapter, multiplier),
      chapter.tasks.map((task) => [unitPrice(task, multiplier), taskAmount(task, multiplier)]));
  }
}
JS
```

## Plan

- [x] Contrastar serialización y cálculo con `3ce0260`; añadir fixture y pruebas de dominio antes de implementar el lector.
- [x] Añadir adaptador privado de lectura y resumen de snapshots, sin modificar BG-014.
- [x] Endurecer localmente Rules de borrado y verificar contra emulador los límites y el lote canónico.
- [x] Exigir raíz válida antes de un update y reproducir en emulador el bloqueo del saneamiento ordinario.
- [ ] Promover la protección con el rollout autorizado antes de publicar la consulta.
- [ ] Integrar la consulta de fase 1 en web y móvil, con pruebas de permisos y de usuario.
- [x] Evaluar en dominio si el contenido admite un candidato BC3 sin pérdida, sin permisos de escritura ni ordinal.
- [x] Gate 1: validar localmente el contrato de ordinal, marca y Rules con datos sintéticos, sin operación real.
- [x] Gate 2: cerrar localmente las escrituras ordinarias de vínculos hacia legados, mixtos y ceros acreditados.
- [x] Gate 2: fijar el contrato interno de elegibilidad y comprobarlo mediante puertos en memoria.
- [ ] Gate 2: confirmar fuentes autoritativas, cobertura, índices y consistencia antes de integrar un adaptador real o exponer una previsualización.
- [ ] Gate 3: conversión explícita y restauración transaccionales, sin ampliar el alcance a Proyectos.
