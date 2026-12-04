# Manifiesto del corte 2 · Login: retorno validado

- Destino: `budgenerator-candidata`. Fuente de solo lectura: `budgenerator-qa-integral-fork` (inventario `ses_dd186e8a9ffeLtmMqwPoEQi3Tk`). HEAD común: `44b7b13f264cee732e15cbcacf27c1070fd809ce`. Se integran hunks de los árboles de trabajo, sin aplicar commits.

| Ruta | SHA-256 preimagen | SHA-256 snapshot fuente | SHA-256 resultado |
| --- | --- | --- | --- |
| `src/pages/login/LoginPage.tsx` | `e47649bf9f8d5423f05da8830e35b2b0a89561a7587b8d0ffd03858d3682bbfa` | `276e7e90e4d404c0614eef1759763edbb9438d68c64819660ca3a108d1b16b9b` | `bf08dbe8498f55d416e208f91854dd9533561db89dfae6a05af561f22d90ecbe` |
| `tests/loginPage.test.ts` | — | `4bbea87574af09c4df38a59a4a1b4bf0de66b1b02e9e3aa6ea19d976f5fd4590` | `6a7617f1fe96239fa72c2784eba108cca627a6d514d9372e130bdc85a0cf66ad` |

- Login conserva los destinos internos válidos con búsqueda y ancla; rechaza redirecciones externas, el bucle de login y solicitudes con un `leadId` inválido o ambiguo. El lector de notificaciones sigue exigiendo su forma canónica. El retorno al asistente solo se admite donde está habilitado y se reconstruye con `setupEntry`: no persiste un paso de progreso ni devuelve a una URL arbitraria. Se mantiene la exclusión de la ruta del bundle con el asistente desactivado y el gate del tour tras un alta satisfactoria.
- El alta fallida descarta la aceptación legal pendiente. Se trae la regresión del formulario de recuperación de contraseña, con envío por teclado, nombre accesible y errores localizados.
- `tests/e2e/app.spec.ts` se conserva byte a byte (SHA-256 `57dc0d9b77cc2f2eebda9c525ba0c8f744fe2734aab90e77ddd2a1cf7e9f5c7c`); en la fuente falta por `skip-worktree`. Playwright enumera 69 casos; no se ejecutan sin los emuladores y el build de preview.
- RED antes de integrar: 10 casos de LoginPage fallaban, 32 pasaban. Después: 98/98 en `loginPage`, `starterRelease`, `setupWeb` y `appTour`. La comprobación de edición OFF detectó y corrigió un literal `/setup` en el bundle. Lint, formato y tipos web/móvil pasan; el único fallo global es el [RED de BG-018 sin binding duradero](bg-018-journal-core.manifest.md).
