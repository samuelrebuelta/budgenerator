# BG-018 — Guion Expo QA: copia BC3 en Descargas (Android 13+)

Este guion es para un dispositivo o AVD **propio y autorizado**. No es una instrucción de activación. La candidata conserva su getter de producto en `null`, el módulo Android sigue en `enabled = false` y iOS mantiene su selector y sus condiciones de disponibilidad. No se conectan D3, sesión real, Firebase ni servicios de la app.

## Preparar el overlay y el binario local

Desde la raíz de la candidata, cuando el dispositivo esté libre:

```sh
QA_ROOT="$(node scripts/bg018-downloads-qa.mjs)" || exit 1
test -f "$QA_ROOT/BG018_DOWNLOADS_QA" || exit 1
EVIDENCE="$(mktemp -d "${TMPDIR:-/tmp}/bg018-downloads-evidence.XXXXXXXX")" || exit 1
(cd "$QA_ROOT" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256) \
  > "$EVIDENCE/frozen.sha256" || exit 1
shasum -a 256 "$EVIDENCE/frozen.sha256"
export BG018_DOWNLOADS_LOCAL_QA=1 EXPO_NO_DOTENV=1 EXPO_OFFLINE=1
(cd "$QA_ROOT" && pnpm install --offline --frozen-lockfile) || exit 1
cd "$QA_ROOT/apps/mobile" || exit 1
pnpm exec expo config --type prebuild
pnpm exec expo-modules-autolinking resolve --platform android --json
pnpm exec expo prebuild --platform android --no-install
(cd android && ./gradlew --offline :app:assembleDebug -PreactNativeArchitectures=arm64-v8a --no-daemon) || exit 1
(cd "$QA_ROOT" && shasum -c "$EVIDENCE/frozen.sha256") || exit 1
APK="$PWD/android/app/build/outputs/apk/debug/app-debug.apk"
shasum -a 256 "$APK"
aapt2 dump badging "$APK"
aapt2 dump xmltree "$APK" --file AndroidManifest.xml
```

El preparador solo copia fuentes permitidas a un directorio temporal; no instala ni ejecuta nada. Comprueba el SHA-256 del módulo OFF y cambia **solo la copia temporal** del literal Kotlin. El proyecto Expo temporal sustituye el router por una pantalla QA (tres tipos de documentos sintéticos, sin cuentas), enlaza el mismo módulo de Descargas y prueba el mismo componente, registro, adaptador y controlador de candidata. Copia `src/state/bindStore.ts` y `src/platform/polyfills.ts` sin cambios; el layout carga los polyfills antes del router, como la candidata, pero no su `bootstrap` (que inicializa Firebase). La regresión de host se ejecuta con `pnpm test tests/bg018DownloadsQa.test.ts`.

El overlay excluye RN Firebase del autolinking Android, no copia `.env` ni `google-services.json` y no tiene OTA, EAS, enlace web ni perfil release. El paquete debug es `com.budgenerator.app.dev.downloadsqa`. Comprueba en `aapt2` que no haya URL OTA ni permiso de acceso amplio al almacenamiento; **no** se exige que el manifiesto esté vacío de declaraciones legacy: Expo trae `READ_EXTERNAL_STORAGE` y `WRITE_EXTERNAL_STORAGE` con `maxSdkVersion=32`. No son permisos activos en API 33+, no proceden del módulo de Descargas y no se cambia `minSdk`. Si falta una dependencia local o el módulo no aparece en autolinking, parar y registrar el fallo, no usar credenciales, PRO ni sustituir el runtime.

## Instalar y arrancar en el dispositivo QA

Primero confirmar el nombre del AVD desechable y `SERIAL`; no operar sobre otro emulador ni sobre un teléfono conectado. **API 33 es el mínimo de la función**, no del APK; exige una pasada propia, y el control negativo se hace en API 32. Si la imagen no está disponible o no tiene licencia aceptada, no descargar ni extrapolar desde API 37. Usar un puerto libre y mantener Metro local; en otra terminal, desde el mismo overlay y con las mismas variables:

```sh
pnpm exec expo start --dev-client --localhost --port 8138
```

```sh
adb -s "$SERIAL" emu avd name
adb -s "$SERIAL" shell getprop ro.build.version.sdk
adb -s "$SERIAL" shell getprop ro.build.fingerprint
adb -s "$SERIAL" install "$APK" || exit 1
INSTALLED="$(adb -s "$SERIAL" shell pm path com.budgenerator.app.dev.downloadsqa | sed 's/^package://')"
test "$(adb -s "$SERIAL" shell sha256sum "$INSTALLED" | cut -d ' ' -f1)" \
  = "$(shasum -a 256 "$APK" | cut -d ' ' -f1)" || exit 1
adb -s "$SERIAL" reverse tcp:8138 tcp:8138
adb -s "$SERIAL" shell am start -a android.intent.action.VIEW \
  -d 'budgenerator-downloads-qa://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8138' \
  com.budgenerator.app.dev.downloadsqa
```

## Casos y evidencia

1. En Catálogo, Presupuesto y Plantilla, revisar el PVP y leer los avisos. Elegir un nombre de subcarpeta nuevo y sintético para cada pasada. Comprobar que al abrir el campo, enviar vacío, `../Otro`, `Obras/Interior` o pegar un nombre de más de 100 bytes no se abre ningún selector ni aparece carpeta o archivo; el error se anuncia y el campo se puede corregir. Probar TalkBack, texto ampliado y teclado visible antes de cerrar este punto.
2. Continuar con un nombre válido. Capturar la pantalla con **ese** destino y el nombre completo propuesto, incluida la extensión. Comprobar que aún no hay archivo ni carpeta nueva. El ABI revisado solo devuelve la propuesta después de un **lease volátil**, solicitado después de validar la entrada. No hay reserva de archivo, inserción en MediaStore, admisión de escritura ni bytes BC3 en este punto. Si el requisito es no abrir ni siquiera ese lease antes de confirmar el nombre, hará falta un cambio posterior del ABI (propuesta pura antes de la reserva); este overlay no lo simula.
3. Confirmar. Esperar al éxito y cotejar la ruta real de `Download` con la propuesta. Hacerlo en **dos subcarpetas distintas** y repetir en una ya usada: el campo empieza vacío, la nueva propuesta y el ID son distintos y el primer archivo conserva su hash. Consultar el listado y el ítem de MediaStore por separado (no inferir que se refrescan a la vez); comprobar `is_pending=0`, propietario QA, longitud, cabecera FIEBDC, cierre `0x1A` y que no aparece `764321.89`. Comparar `adb -s "$SERIAL" exec-out content read --uri content://media/external_primary/downloads/<id>` y `adb -s "$SERIAL" pull` de la ruta exacta del fichero sintético, usando el ID observado.
4. Cerrar la operación, cambiar de fixture o pulsar «Invalidar ámbito QA» en la propuesta. Repetir con Home y regreso. La propuesta desaparece, no hay archivo ni éxito tardío y la siguiente tentativa vuelve a empezar sin destino. Probar el cambio de foco durante escritura sin asumir que una operación nativa ya finalizada se puede deshacer: distinguir copia cerrada, fallo y posible resto, y no dar éxito en un ámbito cambiado. Si no se puede reproducir la carrera, marcarla como no ejecutada.
5. En API 32, comprobar el aviso de indisponibilidad y la ausencia de fallback, selector o archivo. Conservar API, modelo, huella del APK, huellas de los archivos sintéticos, capturas y resultado de cada caso. No usar información de cuentas reales ni incluyas paths de terceros en la evidencia.

Al terminar, detener el Metro propio, quitar solo el `adb reverse` de ese puerto, eliminar **solo** las copias/carpetas sintéticas de la pasada y desinstalar únicamente `com.budgenerator.app.dev.downloadsqa`. Apagar y eliminar únicamente el AVD propio creado expresamente para esa pasada. Borrar el overlay identificado por `BG018_DOWNLOADS_QA`; no borrar SDK, caches compartidas ni dispositivos ajenos. El host y la pasada en API 37 no acreditan el bridge Expo, el lifecycle ni MediaStore en API 33.

## Pasada del overlay exacto — 01-12-2026

- **Base Git de la candidata:** `44b7b13f264cee732e15cbcacf27c1070fd809ce`. Se congelaron las fuentes del directorio de trabajo, incluidos archivos sin commit; el hash Git por sí solo no identifica el artefacto.
- **Preparador:** SHA-256 `79938d6d13b787c861c227a6cfcd18b302f219480128edcd8375ad91e8e3d7a8`. Dos ejecuciones independientes generaron el mismo manifiesto de 211 archivos (`frozen.sha256`, SHA-256 `bd51d47e7470a59868e883f5657441bcf663845d87d2046e9317fb377018b634`). No se aplicaron parches al overlay. El módulo de la candidata permanece OFF con SHA-256 `fec17e2696e8858a94829519909dd90bc99288fe7cd39babeec7209728e0152d`.
- **Binario:** `assembleDebug` offline de Expo, SHA-256 `8b4f17f82f75f89495358878658b58c1c0c5a81134c8064f22ea75142bf0b428`. `adb shell sha256sum` sobre el APK instalado devolvió la misma huella. Firma Android Debug v2, `minSdk=24`, `targetSdk=36`, `compileSdk=37`. `DownloadsModule` aparece en autolinking y DEX. `aapt2` confirmó OTA desactivada, sin URL OTA ni `FirebaseInitProvider`; el DEX no lleva RN Firebase. Las dos declaraciones legacy siguen limitadas a API 32; no hay `READ_MEDIA_*` ni `MANAGE_EXTERNAL_STORAGE`.
- **Dispositivo:** AVD desechable `BG018_Exact_5588`, Android API 37/arm64, `google/sdk_gphone64_arm64/emu64a:17/CE2A.260420.051.A3/16571990:userdebug/dev-keys`. Se usó la imagen instalada y Metro local en `127.0.0.1:8138`. `dumpsys package` no listó los permisos legacy como solicitados en API 37; se denegó el permiso de cercanía/red del dev client. Sin Firebase, Auth, datos reales ni cambios en el mínimo de la función. API 33 y API 32 no se ejecutaron; tampoco se valida D3 ni iOS.

En la UI de Expo se observó el PVP `12.50 EUR / ud`, el aviso de costes privados y el nombre completo antes de confirmar en Catálogo, Presupuesto y Plantilla. Los cuatro nombres confirmados coincidieron con el listado, el ítem de MediaStore y el fichero en `/sdcard`. El ítem estaba publicado (`is_pending=0`) y era del paquete QA. `content read` y `cat` en la ruta exacta devolvieron los mismos bytes: cabecera FIEBDC-3/2020, cierre `0x1A`, sin el coste sintético. Se comprobó de nuevo el ID y el hash del primer archivo de cada subcarpeta después de crear el segundo.

| Fixture     | Ruta bajo `/sdcard/Download/`                                 | ID MediaStore | Bytes | SHA-256                                                            |
| ----------- | ------------------------------------------------------------- | ------------: | ----: | ------------------------------------------------------------------ |
| Catálogo    | `BG018_Exact_A/BG018-QA-6f87cc1129b9457ba1903769dc559b57.bc3` |            20 |   319 | `6337cb60153a271fc112599e9a9aac1a435164df6e46267954c149b261fbc66d` |
| Catálogo    | `BG018_Exact_A/BG018-QA-a666879a1fa54571ab17d0b60206c16c.bc3` |            21 |   319 | `6337cb60153a271fc112599e9a9aac1a435164df6e46267954c149b261fbc66d` |
| Presupuesto | `BG018_Exact_B/BG018-QA-c68239501747472caa707ae23b11d511.bc3` |            23 |   268 | `b923e2c169844b781a4535764b24353a38d2edb0966234d905e8b09a2510792f` |
| Plantilla   | `BG018_Exact_B/BG018-QA-f115539983444106b2d3734d8b0b4832.bc3` |            24 |   268 | `b923e2c169844b781a4535764b24353a38d2edb0966234d905e8b09a2510792f` |

Los IDs y los nombres se generan en cada pasada; los bytes incluyen la fecha de exportación. La comparación se hace contra la propuesta, la fila y los bytes de esa misma pasada, no contra un nombre o hash fijo en otra fecha.

- **Cancelación:** «Cerrar exportación BC3» descartó `BG018_Exact_Cancel/BG018-QA-68e010a68b53468499d268c335ac3270.bc3` sin crear carpeta ni fila. Home descartó `BG018_Exact_Background/BG018-QA-0b222d237bf94b0f82b63277e7ae308e.bc3` del mismo modo.
- **Segundo plano:** ambas vueltas de Home conservaron Activity `215452791` y PID `4414`. Desaparecieron el éxito ya visible y, en un segundo intento, la propuesta sin confirmar. Después se pudo volver a guardar con el campo de carpeta vacío al empezar. Esta pasada no prueba la carrera con una escritura ya admitida, TalkBack ni texto ampliado.
- **Host:** la regresión del preparador dio 3 fallos antes de corregirlo y 3 pases después. Jest móvil BC3: 90/90, en cuatro suites. `pnpm lint`, `pnpm docs:check` y Prettier de los tres archivos pasaron. La suite general Vitest dio 1712 pases, 4 omitidas y el RED de reinicio de alta ordinaria (`packages/app-core/tests/budgetBc3.test.ts`, «reconcilia sin doble cuota tras reiniciar sin binding de journal»), fuera del overlay.
- **Limpieza verificada:** se eliminaron las cuatro copias y dos carpetas sintéticas, se desinstaló el paquete QA, se quitó el reverse `8138` y se retiraron Metro, overlay, builds y AVD propios. No se usaron el AVD habitual ni el teléfono conectado.
