# BG-019 — Registro simple: evidencia en host

Worktree `budgenerator-candidata`, HEAD base `44b7b13` y cambios locales, Node `24.14.0` y pnpm `10.33.0`. Se usaron datos sintéticos, sin conectar el repositorio a los clientes. La prueba de pérdida de ACK aplica el commit en `memoryFirestore` y falla después; la carrera de mismo ID usa una precondición de las lecturas de la transacción, sin reintentos. Se comprueba que no hay documentos adicionales ni cambios sobre el proyecto o la cuota, que se descartan resultados de una sesión anterior y que un cambio de sesión detectado antes de preparar la escritura no la envía. Esto no sustituye el control en servidor para operaciones que ya salieron hacia Firestore.

| Comprobación | Resultado |
| --- | --- |
| `pnpm test --cache=false packages/domain/tests/projectReceipts.test.ts packages/firebase-api/tests/projectReceipts.test.ts` | 40/40: validación, registro y relectura, historial y pendiente. |
| `pnpm test --cache=false` | 1670 correctas, 4 omitidas, 1 fallo: `BG-018 saveDraft > reconcilia sin doble cuota tras reiniciar sin binding de journal` (ID nuevo y cuota duplicada). Es el caso ya recogido como RED de reinicio ordinario en el [plan vigente](../plan.md#trabajo-futuro-y-decisiones). |
| `pnpm --filter @bg/mobile test --runInBand --no-cache` | 705/705 (57 suites). |
| `pnpm --filter @bg/firebase-api typecheck`, `pnpm --filter @bg/domain typecheck`, `pnpm --filter @bg/mobile typecheck` | Correctas. |
| `pnpm build` (incluye `tsc -b`), `pnpm lint`, `pnpm format:check`, `git diff --check` | Correctas. |
| `pnpm docs:check` | Correcta (74 ficheros). |

No se ejecutaron Rules, emuladores ni QA de clientes contra servicios; la evidencia no autoriza activar el registro.
