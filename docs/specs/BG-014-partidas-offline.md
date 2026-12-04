# BG-014 — Marcar partidas sin red en móvil (D4)

Estado: implementado

Fecha: 2026-11-29. Plan asociado: [`plans/2026-11-14-bg-014-ejecucion.md`](plans/2026-11-14-bg-014-ejecucion.md).

## Objetivo

Permitir que quien está en obra marque o desmarque partidas aunque pierda conexión, sin perder los cambios al cerrar y volver a abrir la app.

## Alcance y exclusiones

- Incluye solo marcar/desmarcar una partida individual en Proyectos de la app nativa. Se aplica al instante en el detalle, la lista y el historial, con el indicador «Pendiente de sincronizar».
- «Completar capítulo», fechas manuales, ampliaciones, anulaciones, conversión, presupuestos y equipo siguen bloqueados sin red con el aviso BG-012. Las cuatro primeras acciones también esperan a que se sincronice el avance pendiente del mismo proyecto.
- La web conserva su `toggleTask` y el contrato BG-012; no cambian las reglas de Firestore.

## Criterios de aceptación

- [x] La cola `offline-task-ops:v1` se hidrata antes de abrir las rutas y vive en `userStorage(uid)`. Primero se verifica la escritura y después se publica en memoria. Cada partida conserva la última intención con una secuencia ascendente, independiente del reloj. Una cola ilegible se conserva y muestra un error.
- [x] La proyección pura aplica solo operaciones de partidas activas que existen, sin modificar la copia confirmada. Usa los cálculos de avance del dominio y devuelve las claves pendientes.
- [x] La cola envía de una en una por secuencia al hidratar, al encolar, al recuperar el enlace (NetInfo) o volver al primer plano (AppState). Si la sesión es válida y hay enlace, D4 puede intentar la transacción aunque Firebase figure no disponible. El enlace por sí solo no confirma la recuperación del servicio ni desbloquea las otras mutaciones. Los errores transitorios tienen reintentos acotados con espera creciente; al agotarlos, se ofrece «Reintentar sincronización» sin descartar los cambios.
- [x] `setTaskCompletion` lee el proyecto, presupuesto de origen y progreso en transacción. Lee las ampliaciones y anulaciones desde servidor y comprueba su coherencia con el último par `lastSupplementId`/`lastSupplementAction` dentro de la transacción. Devuelve el mapa completo de fechas, incluso si el booleano remoto ya coincide y no escribe nada. El cliente solo mezcla ese recibo con una estructura compatible. Si no coincide, revalida desde servidor y guarda el detalle de esa lectura sin reaplicar el recibo. Si no puede verificar el estado deseado y guardar la copia, mantiene la intención pendiente y muestra un error recuperable. Un toque más reciente se conserva.
- [x] Los conflictos definitivos por ausencia, anulación o permiso denegado con la sesión vigente retiran solo la intención rechazada y guardan un aviso visible. «Entendido» en el detalle o una confirmación posterior del mismo proyecto eliminan el aviso persistido. La ausencia invalida la copia del proyecto. Los fallos de red o del servicio conservan la intención.
- [x] Antes del envío se captura la revisión de sesión y de las publicaciones de ese proyecto. Si se publica una lectura o mutación entretanto, se revalida el detalle en servidor sin aplicar el recibo anterior; si vuelve a cambiar durante la revalidación, la intención sigue pendiente. Al completar todas las partidas activas, el avance es 100 % y el fin toma la fecha de la última partida activa, tanto en el servidor como en la proyección local. Un no-op conserva las fechas.
- [x] El historial móvil usa el importe total del proyecto confirmado o proyectado y la misma regla de porcentaje que el resumen, sin contar ampliaciones anuladas. La web conserva su ponderación anterior.
- [x] Al cerrar sesión voluntariamente se esperan hasta 1200 ms para sincronizar si hay red. Si quedan cambios, «Cancelar» los conserva y «Descartar y cerrar sesión» ejecuta el borrado D3. La pérdida de sesión o el cambio de cuenta invalidan los envíos anteriores; el cambio forzoso de cuenta borra los datos sin preguntar.

## Riesgos

- Si se pierde la respuesta tras escribir, el reintento no vuelve a alternar el estado. Las ediciones manuales remotas se preservan cuando el booleano ya coincide.
- El indicador representa una intención local, no una confirmación de servidor. Los avisos de conflicto explican cuando no se ha podido aplicar.

## Tests

- Unitarios: transacción, idempotencia, fecha remota, anulación, compactación, persistencia, orden y cambio de cuenta.
- Integración de app: arranque offline, detalle, lista e historial, reconexión y cierre de sesión con descarte o cancelación.
- Verificación automatizada: `pnpm test`, `pnpm --filter @bg/mobile test`, `pnpm --filter @bg/mobile typecheck`, `pnpm --filter @bg/firebase-api typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm docs:check` y `pnpm build`.
- Verificación de los ajustes de revisión: 172 pruebas móviles aprobadas (`pnpm --filter @bg/mobile test`), incluidas las de cierre con red y descarte de avisos; `pnpm --filter @bg/mobile typecheck`, `pnpm lint` y `pnpm format:check` correctos.
- Auditoría D4 (caché y confirmaciones): 388 pruebas Vitest aprobadas y 4 omitidas, 222 Jest aprobadas y 96 pruebas aprobadas contra Firestore emulado `demo-bg014-slice-b`. Typecheck raíz, de los tres paquetes afectados y de móvil, lint, formato y build correctos.
- Correcciones de revisión D4 (porcentaje, orden de publicación y fecha de fin): 394 pruebas Vitest aprobadas y 4 omitidas, 224 Jest aprobadas y 96 pruebas aprobadas en el mismo emulador. Typecheck raíz, de los tres paquetes afectados y de móvil, lint, formato y build correctos.
- Integración local de reintento y recuperación con confirmaciones e historial: `bg-014-slice-a-final.patch` (SHA-256 `c0f75b6a84c9e43f4a7a94a15a7171baab758324d4bab58dbd04f583c883e475`). **395 pruebas Vitest aprobadas y 4 omitidas; 241 Jest aprobadas.** Typecheck de raíz, dominio, firebase-api, app-core y móvil, lint, formato, documentación y build web correctos. Esta pasada no ejecutó emuladores ni validó hardware.
- Validación en dispositivo: pendiente comprobar en iOS y Android con modo avión.

## Plan

- [x] Setter transaccional y actualización del progreso confirmado de app-core.
- [x] Cola móvil, sesión D3 e indicadores de Proyectos.
- [ ] Validación física en iOS y Android.
