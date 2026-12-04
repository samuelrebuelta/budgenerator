# BG-018 — Copia BC3 móvil: evidencia de host

## Alcance

- Acción común en Catálogo, presupuesto guardado (`BudgetActions`) y editor de plantilla. El binding de app devuelve `null`: no se evalúa el módulo de UI de exportación, no hay controles visibles y no se consulta ningún módulo nativo de copia.
- El arnés inyecta el controlador real con un puerto en memoria. Las superficies solo leen del store; el binding debe acreditar el registro exacto para la sesión reconciliada. Una revisión positiva o la ausencia de una escritura en cola no acreditan por sí solas un registro restaurado u optimista. Este corte no proporciona la composición de esa autoridad en la app.
- Con el arnés, el último gesto reconoce los avisos exactos y abre el selector sin bytes. El códec excluye costes privados; no se usa el flujo de compartir. Un cambio de sesión, foco, registro o elegibilidad invalida la operación y la UI descarta resultados tardíos.

## Verificación

| Comprobación                                                                                               | Resultado                                                           |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| RED: `pnpm --filter @bg/mobile test --preset jest-expo/ios --runInBand bc3CopyAction` antes de implementar | 13 fallos por ausencia de la acción; 5 casos OFF/borrador en verde. |
| Suite completa `pnpm --filter @bg/mobile test --preset jest-expo/ios --runInBand`                          | 52 suites, 610 pruebas, 0 fallos.                                   |
| Suite completa `pnpm --filter @bg/mobile test --preset jest-expo/android --runInBand`                      | 52 suites, 618 pruebas, 0 fallos.                                   |
| Repetición focalizada final (`bc3CopyAction`, `bc3CopyBinding`, `bc3CopyIos`, `bc3Copy.test`)              | 4 suites y 54 pruebas por plataforma, 0 fallos.                     |
| `pnpm --filter @bg/mobile typecheck`, `pnpm lint`                                                          | Sin errores.                                                        |

Los casos nuevos cubren las tres superficies, filtro de catálogo sin pérdida de partidas, PVP exacto y bloqueo de ambigüedad, ningún selector ni escritura antes del último gesto, exclusión de datos de coste, cancelación, pérdida de evidencia de guardado y carreras con cambio de documento, sesión, cierre y foco. También comprueban borradores, plantillas editadas/desactualizadas y cambios con guardado pendiente o fallido.

No se ejecutaron builds nativas, VM, simuladores, emuladores, servicios, red ni PRO. Esta evidencia no valida el selector nativo ni habilita el flujo en iOS o Android. No se modificaron D3, sesión, plataforma, importación de IVA ni `ProtectedBudgetScreen`.

## Revisión: catálogo desactualizado tras un 409 de importación

- El CAS rechazado y la discrepancia detectada al comprobar una importación sin cambios bloquean la exportación para el catálogo, UID y revisión de sesión afectados. Solo queda metadata de la revisión: no se retiene una copia para exportar ni se habilita «Guardar mis cambios».
- Una recarga ordinaria o fallida no levanta el bloqueo. `reloadBc3Catalog` exige la lectura estricta de servidor y una revisión al menos tan nueva como la constatada; solo publica y desbloquea si siguen vigentes el catálogo, la sesión y la ausencia de cambios pendientes. No cancela ni descarta ediciones.
- RED reproducido: cuatro fallos de core por ausencia del bloqueo, y dos fallos Jest iOS porque el botón reaparecía tras el CAS o el no-op. El core usa el repositorio y las transacciones en memoria; Jest usa el store real con el puerto sustituido.
- GREEN: Jest completo iOS 616/616 y Android 624/624 (52 suites por plataforma); Vitest focalizado (`catalogBc3.test.ts`, `stores.test.ts`, `catalogStore.test.ts`) 58/58. Typecheck móvil, app-core y web, lint, formato, `docs:check` y `git diff --check` correctos.
- Los casos adicionales comprueban que OFF no evalúa el módulo de UI, que abrir el subeditor de Plantillas descarta la preparación, que el fallo de selector o escritura se anuncia como alerta sin éxito y que la consulta legada no monta el flujo aun con el arnés disponible.
- Sigue el **único RED independiente de C1**: `pnpm test packages/app-core/tests/budgetBc3.test.ts`, 43/44. «Reconcilia un alta confirmada sin doble cuota al reiniciar el store» sigue fallando; no se modificó ni se omitió. Tampoco se verificaron en runtime la autoridad de guardado y sesión, D3, la compatibilidad ABI ni el selector, la admisión y el cierre en dispositivo real. El binding productivo sigue OFF.
