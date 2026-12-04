# BG-019 · Interfaz de registro simple: evidencia de host

Worktree `budgenerator-candidata`, HEAD base `44b7b13`, Node `24.14.0` y pnpm `10.33.0`. El proveedor de QA se inyectó con datos sintéticos en tests para una combinación exacta de UID, revisión y proyecto. El arranque normal no instala el proveedor.

| Comprobación | Resultado |
| --- | --- |
| `TZ=Pacific/Honolulu pnpm test --cache=false tests/projectReceiptsWeb.test.ts packages/app-core/tests/projectReceiptFlow.test.ts` | **10/10**: formulario, fecha civil `29/02/2024`, UUID v4 generado por la plataforma, pendiente no disponible, reenvío exacto, lectura requerida al reabrir, y rechazo de sesiones, rutas y acciones obsoletas. |
| `TZ=Pacific/Honolulu pnpm --filter @bg/mobile test --runInBand` | **712/712**, 58 suites, incluida la ruta y el selector de fecha de iOS en Jest. |
| `TZ=Pacific/Kiritimati pnpm --filter @bg/mobile test --preset jest-expo/android --runInBand projectReceipts.test.tsx` | **7/7**, incluida la selección Material de la misma fecha civil y el reenvío exacto tras perder el ACK. |
| `pnpm test --cache=false` | 1703 correctas, 4 omitidas, 1 fallo: `BG-018 saveDraft > reconcilia sin doble cuota tras reiniciar sin binding de journal`, ya registrado como RED de reinicio ordinario en el [plan vigente](../plan.md#trabajo-futuro-y-decisiones). |
| `pnpm build`, `pnpm lint`, `pnpm format:check`, typecheck de dominio, Firebase API, app-core y móvil, `git diff --check` | Correctas. |

Las pruebas bloquean accesos fuera del alcance inyectado y no envían nada solo por recuperar red, volver al primer plano o volver a leer el historial. No se ejecutó el flujo contra servicios, en dispositivos ni en emuladores. Tampoco se validó la apariencia en un navegador o dispositivo real.
