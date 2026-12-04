# Instrucciones para agentes — BudGenerator

BudGenerator es la herramienta de presupuestos para profesionales: web/PWA en `src/`, app Expo en `apps/mobile/` y paquetes compartidos en `packages/`, gestionados con pnpm. Web Factory Lite es un proyecto independiente y cualquier integración de código o monorepo requiere una especificación aprobada.

## Punto de entrada

Lee el [plan vigente](docs/plan.md) para conocer el estado y los pendientes; el [histórico](docs/archive/plan-history.md) sirve para rastrear una decisión o entrega. Abre los archivos afectados y sigue solo la fila que corresponda:

| Si la tarea afecta a                         | Lee primero                                                                                                                                          |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI web/PWA o nativa                          | [Mapa de diseño](DESIGN.md) y el flujo más parecido en la plataforma afectada                                                                        |
| App nativa y QA en dispositivo               | [README móvil](apps/mobile/README.md), [BG-014](docs/specs/BG-014-app-nativa.md) y su [checklist de beta](docs/specs/plans/bg-014-beta-checklist.md) |
| Alcance, comportamiento o reglas de producto | [Producto](docs/product.md) y la especificación vigente de la tarea                                                                                  |
| Capas, navegación, paquetes o inyección      | [Arquitectura](docs/architecture.md#workspace-y-paquetes-bg-014)                                                                                     |
| Datos, permisos o Firebase                   | [Firebase](docs/firebase.md), reglas reales y servicios afectados                                                                                    |
| Estado, guardado u offline                   | [Estado y caché](docs/state-and-cache.md) y los stores o servicios afectados                                                                         |
| Rendimiento o PDF                            | [Rendimiento](docs/performance.md) o [Exportación PDF](docs/pdf-export.md)                                                                           |
| Pruebas y publicación                        | [Pruebas y despliegue](docs/testing.md) y los scripts de `package.json`                                                                              |

Para un ajuste localizado basta la tarea, la fila pertinente y el código afectado. Para cambios transversales, añade la spec correspondiente en `docs/specs/` (plantilla en `docs/specs/_template.md`, índice en `docs/specs/README.md`). Amplía la lectura cuando haya dependencias, contradicciones o riesgo. En revisiones, usa `context-aware-pr-review` si está disponible. Las skills del proyecto están en `.agents/skills/` (`verify`, `spec-new`, `rules-change`, `doc-sync`). `docs/analysis/` y el histórico no describen el estado actual: léelos solo para trazabilidad.

## Arquitectura y convenciones

- En web, FSD adaptada: `app → pages → features → entities → shared`. `shared` no importa entidades. Mantén las APIs públicas y las responsabilidades existentes.
- Los repositorios de Firebase se definen en `@bg/firebase-api`; los estados compartidos, en `@bg/app-core`. Inyecta SDK, repositorios y adaptadores en los puntos de composición de cada app. Mantén la revisión de sesión y las colas por documento; no recargues listas desde cada guard.
- El editor web compartido está en `src/features/budget-editor`. `@bg/domain/lib/budgetMath` es la fuente de los cálculos monetarios de editores, visor y PDF. Para publicar, usa el DTO público, nunca el objeto privado completo.
- Contrato PWA: recursos de una versión coherente, ningún dato de Firebase en Cache Storage, actualizaciones explícitas y sin recarga si hay cambios sin guardar.
- Estilos con tokens, fuentes locales y componentes compartidos. Reutiliza componentes y estados existentes; mantén responsive, nombres accesibles y errores visibles.
- Documentación y UI en español; identificadores de código en inglés.
- No añadas dependencias, capas ni funcionalidades comerciales de forma especulativa ni hagas refactors no solicitados. No elimines por tu cuenta el modelo de planes, la administración ni funciones existentes: revisa y propón primero.

## Seguridad

- Sin secretos en Git. Las contraseñas de producción solo están en documentación local ignorada (`docs/testing-access.local.md`): no las copies, muestres ni hardcodees.
- No modifiques datos reales ni producción al probar. Los emuladores usan siempre un projectId `demo-`.
- No hagas commit, push, merge ni deploy sin petición explícita. `pnpm firebase:deploy` publica solo Hosting y `pnpm firebase:deploy:all`, reglas y Hosting.

## Ejecución y verificación

- Una tarea por PR, salvo cambios cohesivos. Delimita objetivo, exclusiones, criterios de aceptación, riesgos y tests; las tareas menores no necesitan spec.
- Delega en subagentes la exploración amplia y la lectura voluminosa y quédate con la conclusión. Agentes que escriben en paralelo solo con ficheros independientes y sin compartir checkout.
- Primero checks específicos del cambio; para cerrar, `pnpm lint`, `pnpm build` y los tests que apliquen: `pnpm test`, `pnpm test:rules`, `pnpm test:e2e`, `pnpm test:integration`. Los cambios de Firestore Rules exigen tests reales contra emuladores antes de considerarlos seguros.
- Un fallo «conocido» o «ajeno» no se acepta: se arregla o se abre una tarea en el plan. No se despliega con la CI en rojo.
- Registra solo resultados ejecutados, sin inventarlos. Actualiza el plan cuando cambie el estado del trabajo y el contrato técnico cuando cambie el comportamiento documentado.
