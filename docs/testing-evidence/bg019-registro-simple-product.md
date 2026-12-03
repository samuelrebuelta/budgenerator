# BG-019 · Conexión nativa de producto apagada

Verificación en host, `budgenerator-candidata` (HEAD base `44b7b13`, cambios locales), Node `24.14.0` y pnpm `10.33.0`. Se contrastó el alcance con `receiptQaScope()` de `bg019-receivedday-rules` (`53e86e8`): prefijo de UID reservado y UUID v4 canónico, obra derivada del UID completo y sesión sin tenant. Ese worktree define el patrón y un fixture sintético para Rules, no una pareja aprobada para Firebase `budgenerator`. La configuración de producto queda vacía; no hay credenciales, automatización de Auth ni permiso en cliente.

| Comprobación | Resultado |
| --- | --- |
| `pnpm --filter @bg/mobile test --runInBand` | **767/767** (61 suites). La conexión rechaza un binario sin origen embebido o con variante, identificador, proyecto Firebase o emulador inexactos. Se prueban configuración ausente o inválida, parejas fuera de alcance, cambios D3, revisión y actor del SDK, y denegación sin consultar el grant. El fixture de interfaz no lee Cobros hasta abrir la ruta. |
| `pnpm --filter @bg/mobile test --preset jest-expo/android --runInBand projectReceiptProductBinding.test.ts projectReceipts.test.tsx demoConnectivity.test.ts` | **45/45** (3 suites): conexión, ruta/selector y política NetInfo local. |
| `pnpm test --cache=false packages/domain/tests/projectReceipts.test.ts packages/firebase-api/tests/projectReceipts.test.ts packages/app-core/tests/projectReceiptFlow.test.ts tests/projectReceiptsWeb.test.ts` | **79/79** (4 suites): metadatos estrictos, UUID, reenvío explícito, historial y cálculo condicional del pendiente, sin recuperar datos de una sesión anterior. |
| `pnpm test --cache=false` | 1720 correctas, 4 omitidas, 1 fallo: `BG-018 saveDraft > reconcilia sin doble cuota tras reiniciar sin binding de journal`, RED ya recogido en el [plan vigente](../plan.md#trabajo-futuro-y-decisiones). |
| Expo `config --type public` y `export --platform ios --platform android` con `APP_VARIANT=production`, `EXPO_OFFLINE=1` y `EXPO_NO_DOTENV=1` | Configuración `com.budgenerator.app` en ambas plataformas y exportación Metro/Hermes correcta en host. No es una build firmada ni evidencia del runtime en un teléfono. |
| Typecheck de móvil, app-core, Firebase API y dominio; `pnpm build`, `pnpm lint`, `git diff --check` | Correctos. |
| `pnpm docs:check` | Correcto (76 ficheros). |
| `pnpm format:check` | El chequeo global no pudo analizar el C preexistente `apps/mobile/modules/bg-budget-journal-product/engine/scoped_unix.inc` (Prettier lo interpreta como marcado). El chequeo de los ficheros TypeScript modificados sí pasa. |

Los tests sustituyen el SDK por fixtures y no acreditan el endpoint de un binario real, las Rules desplegadas ni un grant. No se conectó a Firebase, no se arrancaron emuladores, VM o dispositivos, no se modificaron Rules, Functions, `.env` o datos, y no hubo commit o despliegue. Los artefactos generados para esta verificación se eliminaron.

## Identidad nativa: parche aplicado solo en OFF

Se aplicó una sola vez en `budgenerator-candidata` sobre HEAD `44b7b13f264cee732e15cbcacf27c1070fd809ce`. Se verificaron el SHA-256 del [parche](bg019-registro-simple-native-proof/bg019-native-proof.patch) (`b9b852f2b4766114db504082be21bc8861c2ab3239d64999d6510478b1b42008`), las [cinco preimágenes](bg019-registro-simple-native-proof/candidate-base.txt) y la ausencia previa de los ocho archivos nuevos del parche; las [once postimágenes](bg019-registro-simple-native-proof/patched-files.sha256) coincidieron. El archivo de metadatos conserva `undefined`, con SHA-256 `0ee1bb5dcd53468737a97d9dc7bd885a18cc5bf8e09e269656f450b323e57514`. La prueba de producto OFF comprueba cero solicitudes del módulo nativo; la ruta directa sigue sin consultar el historial ni preparar escrituras.

Después de aplicar: **93/93** pruebas focalizadas en cinco suites, **65/65** con el preset Jest Android, typecheck móvil, ESLint acotado y `git diff --check` correctos. La [evidencia RED](bg019-registro-simple-native-proof/red.log) del ensayo aislado registra 11 falsos positivos antes de corregir. No se ejecutó ningún binario ni se activó, concedió acceso o consultó producción.

**Bloqueo de activación en iOS:** el módulo local aporta `Bundle.main.bundleIdentifier` y la URL exacta del recurso `main.jsbundle` de la app. Sin embargo, `RCTSourceCode` expone `bundleManager.bundleURL`, la URL configurada; no acredita el `RCTSource` entregado por el cargador ni qué código ejecutó esa instancia de React Native. La igualdad entre ambas URL es un filtro, no prueba del origen ejecutado. Antes de activar hace falta una prueba que vincule la fuente entregada por el cargador a la instancia de React Native que la ejecuta, más verificación de identidad y origen con binarios Release reales en los simuladores de iOS y Android. Las pruebas de host no sustituyen esa verificación.

## Cierre explícito del acceso de producto en iOS

Expo 58 y React Native 0.88.1 no ofrecen un hook Expo soportado que acredite el `RCTSource` evaluado por instancia. El guard de producto deniega iOS antes de consultar el módulo nativo, aunque se hayan simulado un ID exacto, dos URL coincidentes y la pareja QA exacta. No se parchea React Native ni se introduce un contrato de prueba ficticio. `isEmbeddedSetupRuntime`, el modo DEMO, Android y los módulos nativos no cambian. En Android, `assets://index.android.bundle` sigue siendo un filtro de configuración, no prueba de qué fuente ejecutó el cargador.

**Piloto: NO-GO.** Los metadatos de producto siguen en `undefined`; en ese estado los tests verifican cero consultas al módulo nativo tanto en iOS como en Android. No hace falta parchear React Native para mantener el producto apagado. Cualquier activación futura requiere evidencia de origen ligada a la instancia que ejecuta el código y verificación en binarios Release reales; este corte no lo acredita. No se usaron emuladores, dispositivos, credenciales, producción ni grants.

| Comprobación en host | Resultado |
| --- | --- |
| [RED](bg019-registro-simple-ios-off/red.log) | Dos falsos positivos iOS reproducidos, con 44 pruebas correctas. |
| [GREEN](bg019-registro-simple-ios-off/green.log) | 94/94 en cinco suites, incluido DEMO. |
| [Preset Android](bg019-registro-simple-ios-off/android.log) | 66/66 en cuatro suites. |
| [Chequeos](bg019-registro-simple-ios-off/checks.log) | Typecheck, ESLint y Prettier acotados, `docs:check`, `git diff --check` y hashes de la configuración OFF correctos. |
