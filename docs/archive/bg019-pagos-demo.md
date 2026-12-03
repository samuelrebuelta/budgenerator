# BG-019 — Prototipo de cobros DEMO (histórico)

Estado: parcial (dominio, backend y detalle web en DEMO; consulta nativa preparada en OFF, sin activación pública ni mutaciones nativas).

## Objetivo

En la sección **Pagos** del detalle del proyecto, la empresa puede registrar manualmente cobros ya recibidos, anotar el importe, consultar el historial y ver cuánto queda pendiente respecto a lo acordado. Se mantiene la inmutabilidad del presupuesto original y de los registros de ampliación de [BG-009](../specs/2026-10-18-bg-009-proyectos-como-core-design.md).

## Alcance y exclusiones

- Anotar cobros ya recibidos en EUR con fecha real, medio declarado, base e IVA recibidos. Cada asiento pertenece al proyecto; en su libro no necesita repetir el ID del proyecto y no se imputa al presupuesto original ni a una ampliación. Se admite una señal anterior a la aceptación o a la conversión; no se admiten fechas futuras ni cobros previstos.
- Corregir una anotación mediante una anulación con motivo obligatorio. El asiento original queda en el historial y se excluye del importe cobrado neto.
- Mostrar por separado base e IVA; se conserva el desglose de lo acordado entre presupuesto aceptado y ampliaciones activas. El importe bruto de un cobro se deriva de la base y el IVA recibidos, con independencia del medio declarado.
- El backend permanece apagado salvo activación explícita en el emulador dedicado. El cliente web solo ofrece Pagos bajo su propio flag DEMO. No hay mutaciones nativas, cambios de Rules, configuración de producción, cambios de conversión ni migraciones.

## Criterios de aceptación del dominio

- Usar enteros seguros en céntimos de euro, sin redondear entradas ni aceptar sumas que desborden. La base y el IVA de cada cobro son no negativos y suman un bruto positivo. Verificar `base + IVA = total` y coincidencia exacta de los tres importes entre el snapshot original y el presupuesto aceptado canónico.
- Sumar base e IVA originales y los de cada ampliación activa una sola vez; varias referencias de anulación a la misma ampliación no alteran más de una vez lo acordado. Anular una ampliación reduce el importe acordado, pero no cambia ningún cobro.
- Calcular un único saldo de proyecto con base, IVA y total. El saldo firmado es `acordado − cobrado neto`; el cobrado neto excluye las anotaciones anuladas una sola vez. Pendiente y exceso se calculan por separado para base e IVA y sus totales suman ambos componentes, sin compensarlos entre sí. Un saldo bruto de cero puede coexistir con IVA pendiente y exceso de base.
- El porcentaje bruto es `cobrado neto / total acordado`, acotado a 0–100; sin denominador es `null`. La barra redondea con división entera exacta (`115 / 200` muestra 58 %) y se limita a 99 si queda base o IVA pendiente. «Saldado» requiere un total positivo y ningún pendiente.
- Validar días de calendario `YYYY-MM-DD` comparados con el día de referencia explícito (`today`) suministrado por el llamador. Un `today` inválido bloquea hasta con el libro vacío. El módulo no lee el reloj ni aplica un límite inferior vinculado al proyecto.

## Riesgos y lectura histórica

- Solo se puede mostrar un saldo histórico si se puede verificar: fuente aceptada vinculada y válida, coincidencia exacta de importes y registros coherentes de ampliaciones, cobros y anulaciones. Si falta la fuente canónica o hay descuadre, no se muestra saldo ni se infiere que sea cero. Si falla Firestore, se propaga el error, no se presenta un libro vacío.
- El descuadre sintético de 201,38 € frente a 201,39 € debe bloquear el saldo. No se corrigen ni se migran conversiones históricas en esta entrega.
- `calculateProjectPayments` devuelve `unavailable` si no puede verificar el original aceptado y rechaza con error los registros incoherentes (por ejemplo, la anulación de un cobro ausente), una fecha de referencia inválida o las sumas fuera del rango seguro. Ninguno de estos casos ofrece un saldo parcial.
- En una integración posterior, según [BG-012](../specs/BG-012-modo-offline.md), offline solo se podrá mostrar la última copia verificada y consultada por el mismo UID, indicando que es histórica; sin ella se muestra que el saldo no está disponible. No se aceptan nuevas anotaciones o anulaciones offline ni se añade una cola.

## Tests

- Unitarios en `packages/domain/tests/projectPayments.test.ts`: paridad y descuadre sintético, céntimos seguros, señal anterior, ampliaciones y anulaciones, saldo de proyecto separado por base e IVA, redondeo exacto de la barra y fechas con día de referencia explícito.
- `tests/projectPaymentsContracts.test.ts` cubre el flag y el cruce de medianoche; `functions/tests/projectPayments.demo.test.ts` ejecuta las callables HTTP con Auth y Firestore emulados; `tests/projectPayments.rules.test.ts` verifica la denegación directa, incluso para el titular y un administrador.
- `packages/firebase-api/tests/projectPayments.test.ts` cubre llamadas y guardas de sesión y red; `tests/projectPaymentForm.test.ts`, entrada decimal, reparto y flag web. `tests/e2e/project-payments.spec.ts` usa Auth, Firestore y Functions emulados con cuentas y proyectos sintéticos: señal, exceso, resumen offline, historial y anulación. Las regresiones cubren respuesta perdida tras confirmación real, reintento del asiento antiguo con el mismo payload, salto de revisión, fallo de relectura y cambio de cuenta con una consulta en vuelo. Verificación nativa y física pendientes.
- Aclaración documental del alcance: `pnpm exec vitest run --cache=false tests/checkDocs.test.ts` (11 pruebas correctas). No cambia el estado de la validación funcional.

## Contrato de callables DEMO

| Operación              | Petición                                                                                               | Respuesta correcta                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getProjectPayments`   | `{ projectId, cursor? }`                                                                               | `{ ledgerRevision, summary, movements, nextCursor }`: hasta 20 movimientos por revisión descendente. `nextCursor` es un identificador opaco del mismo libro o `null`; no contiene UID, rutas ni importes. |
| `recordProjectPayment` | `{ projectId, operationId, effectiveDate, timeZone, method, baseCents, vatCents, confirmationToken? }` | `{ movement, summary }`. `effectiveDate` es un día `YYYY-MM-DD`; `timeZone`, una zona IANA. El servidor calcula el día actual de esa zona y fija `recordedAt`.                                            |
| `voidProjectPayment`   | `{ projectId, operationId, paymentId, reason }`                                                        | `{ movement, summary }`. Motivos: `duplicate`, `wrong_amount`, `wrong_date`, `wrong_method`, `not_received`, `other`. El asiento `void` conserva los céntimos del asiento original.                       |

El UID solo se toma de Auth. La misma cuenta debe contener el proyecto y el presupuesto aceptado, con enlace recíproco y revisión de contenido coherente. El multiplicador admitido es 0–11, como en presupuestos. Un descuento del 100 % deja el original en cero sin descontar las ampliaciones activas. `summary` reutiliza el contrato verificado del dominio; si no cuadran snapshot, fuente canónica o acumulados activos, la consulta devuelve `summary: { status: 'unavailable', reason: 'unverifiable_amount' }` y permite leer el historial existente. Las dos mutaciones se bloquean en ese estado.

Antes de devolver saldo o mutar, se lee el libro completo dentro de la misma transacción: cardinalidad, revisiones consecutivas, importes de cada anulación frente a su original, neto acumulado por base e IVA e índices de operaciones y anulaciones. No se ordena la lectura de auditoría por revisión, para no omitir registros que carezcan de ese campo. Un fallo de lectura se propaga. Si se detecta corrupción, se responde `invalid_payments_ledger`, sin saldo ni página parcial. El modo sin saldo por límite es distinto: devuelve `summary: { status: 'unavailable', reason: 'payments_ledger_limit' }` y páginas de historial **no verificado**, sin habilitar mutaciones.

El `operationId` tiene formato UUID canónico en minúsculas y sirve para ambos tipos de mutación. Repetir ID y contenido devuelve el movimiento original con el resumen actual; el mismo ID con otro contenido se rechaza (`operation_conflict`). Si se crea o aumenta exceso en base o IVA, el servidor devuelve `excess_confirmation_required` con `pending`, `excess` y `confirmationToken`; se reenvía el mismo contenido e ID más ese token. La transacción comprueba el importe acordado y el estado del libro de nuevo. Si cambia un dato del que depende el exceso y aún hay exceso nuevo, se exige confirmación nueva. El token no sustituye la autorización ni se guarda.

Las callables de Pagos solo escriben bajo `users/{uid}/projects/{projectId}`: `paymentMovements` (asientos inmutables), `paymentState/current` (neto y revisión), `paymentOperations` (idempotencia) y `paymentReversals` (unicidad de anulación). Movimiento, estado e índices auxiliares se guardan juntos. Las Rules existentes no conceden acceso de cliente a ninguna de estas rutas y la exportación y borrado RGPD existentes recorren el árbol. No se copian cliente, dirección, referencias bancarias, texto libre ni datos de cuota; tampoco se escribe en el proyecto o presupuesto.

Solo en el runtime DEMO dedicado, el borrado RGPD añade una barrera de Pagos antes del `recursiveDelete`: `paymentAccountDeletionFences/{hash}` está fuera del árbol que se barre, no contiene el UID ni otros datos de la cuenta y no es accesible a clientes. Todas las transacciones de Pagos leen esta barrera junto a la cuenta y el proyecto; si existe, devuelven `account_deletion_pending`. Un asiento que se confirma antes de activar la barrera se incluye en el barrido; durante este no pueden escribirse asientos. La barrera se retira después de borrar el árbol y Auth, cuando una nueva llamada ya no tiene cuenta ni proyecto que validar. Si falla el barrido, Auth o la retirada de la barrera, se conserva hasta que el borrado se reintente con éxito. Un reintento puede completar la limpieza aunque el flag de Pagos esté apagado o Auth ya no tenga el usuario en la fase de borrado. No se añade una marca a la cuenta ni se cambia el orden del borrado general.

**Bloqueo de release separado — limpieza de la barrera tras borrar Auth.** Si falla el último paso y el usuario de Auth ya no existe, el cliente no tiene garantizado un reintento autenticado. Antes de publicar hay que definir y probar una vía de recuperación operativa acotada para esa marca (sin conservar el UID en claro ni reabrir la ventana de escrituras). No se cambia el borrado de cuenta en el bloque web DEMO.

Se conserva la validación `expectedUid` del borrado BG014 antes de establecer la barrera. Las pruebas con puertos simulados cubren el orden y el fallo residual, pero no sustituyen la ejecución de Functions y Rules en el runtime DEMO dedicado.

El DTO de consulta requiere `ledgerRevision`: es la revisión de la cabecera observada en la misma transacción que la página, también si se supera el límite de verificación. Si no coincide al paginar, el cliente descarta ambas páginas y relee sin cursor. El adaptador rechaza respuestas sin revisión o con movimientos más recientes que la cabecera. Validar primero la callable actualizada en DEMO antes de probar el cliente nuevo; no hay migración ni fallback.

La reconstrucción valida `recordedAt` ISO canónico y que cada cobro tenga fecha gregoriana no futura respecto al instante de registro en su zona IANA. Una fecha corrupta invalida el libro aunque coincida el índice; no se devuelve saldo ni se admite una mutación.

## Detalle web DEMO

- `@bg/firebase-api/projectPayments` usa `FunctionsPort`; valida respuestas y descarta las que llegan de una sesión anterior. Nunca envía un UID en el cuerpo.
- La sección se carga solo en el detalle abierto y sin sondeo periódico. Se vuelve a consultar al recuperar conexión, si cambian los importes de ampliaciones o si se pide otra página o un reintento. Historial y último resumen verificado quedan únicamente en la memoria del detalle de ese UID/proyecto: no se guardan en IndexedDB, storage del navegador, Service Worker ni URLs. Un resultado online que no puede verificar el importe invalida solo la copia de ese detalle. Sin copia offline no se infiere que el saldo sea cero.
- Alta: fecha y medio, importe decimal exacto, reparto según base e IVA pendientes, solo base o IVA indicado manualmente. El reparto proporcional asigna la diferencia de redondeo al IVA. Si no se sabe si se guardó, el detalle conserva el envío exacto (reparto, fecha, medio, zona, confirmación si se envió y `operationId`) únicamente en memoria y en la sesión actual. Cerrar el diálogo o volver a consultar el saldo no lo borra ni lo desbloquea para un nuevo cobro. El botón de recuperación reenvía ese mismo intento al servidor; si este exige una nueva confirmación de exceso, no se acepta automáticamente. Ver o no ver una fila en una página, o perder la conexión, no prueba que la operación no exista. No hay descartado del intento incierto, escrituras offline ni confirmación optimista.
- Después de confirmar una escritura, se vuelve a leer la cabecera del historial y se descartan sus páginas y cursor anteriores. No se repite la escritura si falla esa lectura: se señala que el historial está desactualizado, se impiden nuevas acciones y se permite reintentar solo la consulta. Sin conexión, consultando y saldo no verificable son estados distintos.
- Límite del cliente DEMO: al desmontar el detalle, cerrar/recargar la pestaña, terminar el proceso o cambiar de sesión se pierde el intento incierto local. En esos casos se debe consultar el historial online antes de volver a anotar; no hay recuperación automática del ID anterior ni garantía de deduplicación entre montajes. No se guardan importes ni identificadores de intentos en storage.
- Anular una anotación exige un motivo del catálogo y confirmación explícita. Los registros de cobros son privados y quedan fuera de BC3, PDF, DTO públicos, telemetría y parámetros de URL.

Para Playwright, después de `pnpm build:functions`:

```bash
GOOGLE_APPLICATION_CREDENTIALS=/dev/null BG019_PAYMENTS_DEMO=demo-bg019-payments \
  VITE_BG019_PAYMENTS_DEMO=true E2E_FIREBASE_PROJECT_ID=demo-bg019-payments \
  E2E_PREVIEW_PORT=58426 FUNCTIONS_EMULATOR_HOST=127.0.0.1:58415 \
  pnpm exec firebase emulators:exec --config firebase.payments-test.json --project demo-bg019-payments --only auth,firestore,functions \
  'pnpm exec playwright test tests/e2e/project-payments.spec.ts'
```

Repetir sin `VITE_BG019_PAYMENTS_DEMO` para comprobar que la web no muestra Pagos ni llama a sus operaciones, aunque el servidor DEMO esté habilitado. Las capturas sintéticas a 320, 390 y 1440 px se generan en `test-artifacts/browser/`.

## Consulta nativa en C4b

La pantalla hija consulta solo con gate local habilitado, sesión, foco, AppState activo y red. No persiste el resultado, ni permite registrar o anular. La entrada arranca OFF aun en el DEMO exacto: C4b no conecta menú de desarrollo, flag de Expo ni activación desde un enlace. El formateo separa euros enteros y céntimos antes de mostrarlos; los tests no dependen de `Intl.NumberFormat.formatToParts` en Hermes.

Pendiente: prototipo iOS separado para medir el runtime y la recuperación con emuladores dedicados, además de Functions HTTP ON/OFF, Rules y E2E real en los puertos exactos de BG019. El [guion local de QA](../../scripts/bg019-payments-qa.md) describe los recorridos con datos sintéticos. Jest no sustituye esa validación. El residual RGPD sigue abierto.

### Verificación local y límite del bloque

Solo se habilita con `BG019_PAYMENTS_DEMO=demo-bg019-payments`, ejecución en Functions Emulator y los hosts de Auth y Firestore del manifiesto dedicado, en loopback. No configurar esa variable en `.env` compartidos ni desplegar este bloque. Se comprueban hasta 200 ampliaciones, 200 anulaciones de ampliación y 200 movimientos por proyecto. Con 200 movimientos se puede consultar el saldo verificado y repetir una operación existente, pero se bloquean nuevos asientos, también anulaciones. Con 201 o más se conserva solo el historial paginado, sin saldo; no se intenta auditar un subconjunto como si fuera el libro completo. Superar el límite de ampliaciones también bloquea el saldo y las mutaciones, sin ocultar el historial válido.

```bash
pnpm build:functions
GOOGLE_APPLICATION_CREDENTIALS=/dev/null BG019_PAYMENTS_DEMO=demo-bg019-payments \
  pnpm exec firebase emulators:exec --config firebase.payments-test.json --project demo-bg019-payments --only auth,firestore,functions \
  'pnpm exec vitest run --config vitest.payments.config.ts && pnpm exec vitest run --config vitest.rules.config.ts tests/projectPayments.rules.test.ts'
env -u BG019_PAYMENTS_DEMO GOOGLE_APPLICATION_CREDENTIALS=/dev/null \
  pnpm exec firebase emulators:exec --config firebase.payments-test.json --project demo-bg019-payments --only auth,firestore,functions \
  'pnpm exec vitest run --config vitest.payments.config.ts'
```
