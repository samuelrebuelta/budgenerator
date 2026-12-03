# @bg/mobile — app nativa de BudGenerator

App iOS/Android de la [spec BG-014](../../docs/specs/BG-014-app-nativa.md): Expo (SDK 58) con Expo Router, dev client y CNG (`ios/` y `android/` se generan con `expo prebuild` y no se versionan). Usa `@bg/domain` y `@bg/ui-tokens` del workspace y `@react-native-firebase` para Auth, Firestore y Functions.

## Variantes

`APP_VARIANT` (por defecto `development`) elige la variante en `app.config.ts`:

| Variante      | Bundle id / paquete            | Firebase                                                                             |
| ------------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| `development` | `com.budgenerator.app.dev`     | Emuladores de `demo-budgenerator` (ficheros ficticios en `firebase/development`)     |
| `preview`     | `com.budgenerator.app.preview` | Ficheros reales por secreto de EAS (`GOOGLE_SERVICES_PLIST`, `GOOGLE_SERVICES_JSON`) |
| `production`  | `com.budgenerator.app`         | Igual que `preview`                                                                  |

La app falla al arrancar si `development` no apunta a un proyecto `demo-*` o si las otras variantes sí lo hacen.

`APP_VARIANT=production` solo se compila en **Release** (iOS y Android), con JavaScript embebido en vez de un servidor Metro y con OTA desactivadas. Para depurar, regenera el proyecto nativo con `APP_VARIANT=development pnpm exec expo prebuild --clean` y usa el dev client normal.

Si una carga inicial impide abrir el espacio de trabajo, la app muestra un mensaje seguro sin reproducir el texto del error. `development` añade una línea de diagnóstico con `store/operación` y el código normalizado de Firestore. La carga de presupuestos añade la etapa, por ejemplo `list/permission-denied`, `root.shape/invalid`, `chunk/inconsistent`, `content/invalid` o `sort/invalid`. `sdk-unknown` indica un código desconocido y `no-code`, la ausencia de código. Para una build de QA de otra variante, define `EXPO_PUBLIC_STARTUP_DIAGNOSTICS=1` al generar el bundle. La línea no incluye datos de cuenta, rutas ni mensajes del SDK, y no se envía a ningún servicio. No actives el flag en builds de distribución.

## Arrancar en local con emuladores

Requisitos: Node 24, pnpm 10, Xcode (iOS) o Android SDK + JDK 21 (Android), CocoaPods y Java para los emuladores de Firebase.

```bash
pnpm install                                  # desde la raíz del repositorio
pnpm build:functions                          # si vas a llamar a callables
pnpm exec firebase emulators:start --project demo-budgenerator --only auth,firestore,functions

cd apps/mobile
pnpm exec expo prebuild --clean               # genera ios/ y android/
LANG=en_US.UTF-8 pnpm ios                     # compila el dev client y lo abre en el simulador
pnpm android                                  # ídem en el emulador de Android
pnpm start                                    # sólo Metro, si el dev client ya está instalado
```

El simulador de iOS llega a los emuladores por `localhost` y el emulador de Android por `10.0.2.2` (`src/platform/firebase.ts`). En un dispositivo físico, exporta `EXPO_PUBLIC_EMULATOR_HOST=<IP del Mac>` antes de `pnpm start`. Los puertos son los de `firebase.json` (Auth 9399, Firestore 8280, Functions 5101); si otro proyecto los ocupa, arranca los emuladores con otra configuración y exporta `EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT`, `EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT` y `EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT` antes de `pnpm start`. CocoaPods necesita `LANG=en_US.UTF-8` en la shell.

En el simulador de iOS, el dev client tiene que estar firmado ad hoc (lo hace `pnpm ios` o `xcodebuild` con `CODE_SIGN_IDENTITY=-`): con `CODE_SIGNING_ALLOWED=NO` el binario no lleva entitlements y Firebase Auth falla con `auth/keychain-error`.

Las cuentas de prueba se crean desde la propia app (registro) contra el emulador de Auth. El enlace de verificación no se envía: el emulador lo deja en `http://localhost:9399/emulator/v1/projects/demo-budgenerator/oobCodes`, y abrirlo marca el email como verificado («Ya lo he verificado» en la app). En `development`, Metro avisa (`[runtime]`) si falta alguna API web que usan `@bg/domain` y jsPDF en Hermes. Los spikes de fase 0 se retiraron en la fase 1; su código está en el commit `ae6a037` y el resultado en el [informe](../../docs/specs/plans/2026-11-14-bg-014-spikes.md).

## Catálogo base por oficio (BG-015)

`BG_STARTER_MODE` es `off` por defecto: Metro excluye la ruta `/setup` y no resuelve el asistente ni su catálogo demo. El modo `demo` solo admite configuración local explícita: `APP_VARIANT=development`, `BG_STARTER_EMBEDDED=1` y `BG_STARTER_PROJECT_ID` exactamente igual al proyecto `demo-*` de RNFirebase. No se admite EAS, preview, producción, un bundle de depuración o servido por Metro, ni actualizaciones OTA. En runtime se comprueba que el JS sea el del binario local y que coincidan los tres puertos autorizados. Los únicos hosts demo son `127.0.0.1` en iOS y `10.0.2.2` en Android. Android solo habilita HTTP hacia ese host virtual en demo, sin verificación de App Links externos; se conserva Material 3.

Dentro de demo, omitir `BG_STARTER_DEMO_EDITION` carga v1. `BG_STARTER_DEMO_EDITION=v2` carga la misma candidata sintética que web (16 oficios, 427 partidas y 23 capítulos), sin empaquetar la otra edición. Los importes de ambas ediciones son de prueba, no aptos para presupuestar. No se expone una edición oficial. Un enlace directo no concede acceso automático; el alta automática exige fecha de Auth válida y perfil y catálogo confirmados por servidor de esa sesión. No se siembra catálogo si el estado no está resuelto. El borrador de oficios se guarda por UID, separado de los borradores de presupuesto.

Si se pierde la conexión durante el alta, **Salir por ahora** conserva el borrador sin omitir ni importar y no vuelve a abrir el asistente automáticamente en esa sesión. Se puede retomar desde Catálogo o Ayuda. Un enlace directo a Catálogo distingue una ausencia confirmada de un fallo de lectura o de una caída de red. Permite salir o reintentar y vuelve a leer al reconectar, sin sembrar ni sobrescribir datos.

En demo, registro y los enlaces legales muestran un aviso local en vez de abrir las páginas públicas. El consentimiento de uso de datos ficticios no guarda una aceptación legal de producción. En `off` no cambia ese flujo. Esta guarda de interfaz **no es un firewall**.

Las tres ilustraciones del piloto proceden de los [SVG de BudGenerator](../../src/shared/assets/trades/) del repositorio privado. No contienen recursos externos ni una licencia autónoma: mantener esa atribución y confirmar permiso antes de distribuirlas; los demás oficios se muestran sin imagen. Desde la raíz, `node scripts/build-trade-images.mjs` genera nueve PNG (1×/2×/3× para cada SVG). Metro verifica su existencia y contenido en demo con `node scripts/build-trade-images.mjs --check`; los PNG son locales e ignorados. No se usan en `off`.

El binding tiene cobertura Jest iOS/Android, pero queda pendiente validarlo en un binario nativo local e inspeccionar el egreso real (arranque, SDK, registro, enlaces y reconexión) con tráfico limitado a los emuladores dedicados. No activar el piloto antes de esa inspección, de confirmar el permiso de las ilustraciones y de ejecutar Rules y E2E web `off`/`demo` en puertos separados. Las instrucciones del [preview web v2](../../docs/specs/plans/bg-015-demo-v2-preview.md) describen su perfil de puertos; no reutilizarlo si está activo.

## Compilar e instalar Android de producción

Registra `com.budgenerator.app` en [Configuración de Firebase](https://console.firebase.google.com/project/budgenerator/settings/general), descarga `google-services.json` y guárdalo fuera del repositorio. Necesitas Android SDK, JDK 21 y un dispositivo con depuración USB o un emulador de Android.

Desde la raíz del repositorio, con las dependencias instaladas:

```bash
cd apps/mobile
export APP_VARIANT=production
export GOOGLE_SERVICES_JSON="/ruta/fuera/del/repositorio/google-services.json"
pnpm exec expo prebuild --clean --platform android
pnpm exec expo run:android --variant release --device
```

`prebuild --clean` regenera `android/` para el paquete de producción. `run:android` compila e instala el APK de Release en el dispositivo elegido. Para reinstalar un APK local con un único dispositivo conectado, usa `adb install -r android/app/build/outputs/apk/release/app-release.apk`. La compilación local sirve para instalación directa con la firma del proyecto generado. La distribución por Google Play requiere configurar su propia firma. En iOS la variable equivalente es `GOOGLE_SERVICES_PLIST` y se usa `--platform ios`.

## Diseño nativo

La app usa el lenguaje de cada sistema y no imita la web: Liquid Glass en iOS 26 y Material 3 en Android. Los tokens de `@bg/ui-tokens` siguen siendo la base de color (marca, texto, estados); el sistema pone el material (vidrio, superficies tonales, ripple) y las formas. Las pantallas nuevas se montan con las primitivas de `src/ui` y las opciones de `src/navigation/options.tsx`, sin estilos de plataforma sueltos.

| Pieza               | iOS 26 (Liquid Glass)                                                                                           | Android (Material 3)                                                                                        | API                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Tabs                | Barra flotante de vidrio del sistema, SF Symbols (contorno, relleno al seleccionar), se minimiza al bajar       | Barra de navegación M3 sobre `sidebar`, indicador `highlight`, Material Symbols, etiquetas siempre visibles | `NativeTabs` de `expo-router/native-tabs` (estable en SDK 58)          |
| Cabecera            | Sin fondo propio: cabecera transparente de vidrio con efecto de borde; título grande en Fraunces en las tabs    | Top app bar pequeña M3 sobre `canvas`, título a la izquierda (22 sp), sin sombra                            | `tabRootOptions` / `menuScreenOptions` (native stack)                  |
| Botón de cabecera   | Bar button sobre el fondo de vidrio compartido de la cabecera                                                   | Icon button estándar (48 dp, ripple sin borde)                                                              | `HeaderIconButton`                                                     |
| Menú de cuenta      | `formSheet` con detents 60 % / 100 % y grabber; el vidrio de la hoja se ve detrás (`Screen transparent`)        | Modal a pantalla completa (react-native-screens no admite un stack anidado en su bottom sheet)              | `presentation` en `app/(app)/_layout.tsx`                              |
| Botón               | `primary`/`danger`: vidrio teñido interactivo (cápsula 50 pt); `secondary`: vidrio claro; `ghost`/`link`: texto | `primary`/`danger`: filled; `secondary`: filled tonal (`highlight`); `ghost`/`link`: text button; ripple    | `Button` (`GlassSurface` en iOS)                                       |
| Superficie flotante | Vidrio (`GlassView`), p. ej. el toast                                                                           | Superficie sólida con borde                                                                                 | `GlassSurface`                                                         |
| Contenido           | Nunca en vidrio: bloques opacos tipo inset grouped (24 pt, esquinas continuas)                                  | Tarjeta elevada M3 (12 dp, elevación 1) y listas de 56 dp con ripple                                        | `Card`, `ListGroup` + `ListRow`                                        |
| Campo de texto      | Campo redondeado (12 pt), etiqueta encima                                                                       | Campo outlined M3 (56 dp, 4 dp, contorno de 2 dp `primary` con foco), etiqueta encima                       | `TextField`                                                            |
| Fecha               | Botón compacto del sistema que abre el calendario en un popover; sin fecha, calendario en línea desplegable     | Chip que abre el selector de fecha M3 (diálogo)                                                             | `DateField` (`@react-native-community/datetimepicker`)                 |
| Iconos              | SF Symbols                                                                                                      | Material Symbols                                                                                            | `Icon` con nombres Feather y la tabla `SYSTEM_ICONS` de `expo-symbols` |
| Área táctil         | ≥ 44 pt                                                                                                         | ≥ 48 dp                                                                                                     | `touchTarget`, `controlHeight`                                         |

Reglas:

- **Vidrio sólo en la capa de navegación y controles flotantes** (barras, botones, toasts), nunca en tarjetas ni listas. No animes la opacidad de un `GlassView` ni de sus padres: UIKit deja de dibujar el vidrio.
- **Accesibilidad:** `useNativeLook()` devuelve `glass` sólo en iOS 26 sin «Reducir transparencia» ni «Aumentar contraste»; con cualquiera de los dos (o en iOS < 26) las primitivas dibujan superficies sólidas con borde. Las barras del sistema se adaptan solas. Etiquetas accesibles en todos los controles de sólo icono.
- **Sin modo oscuro (v1):** `userInterfaceStyle: 'light'` fuerza claro en todo el sistema y `GlassSurface` fija `colorScheme="light"`, así que el vidrio no se oscurece aunque el dispositivo esté en oscuro.
- **Color de marca frente al del sistema:** en Android no se usa el color dinámico de Material You (sustituiría la marca); los roles M3 se rellenan con tokens (`systemColors` en `src/ui/theme.ts`). En iOS el tinte del vidrio y de las barras es `primary`. La tipografía es la de la marca (Manrope y Fraunces) en ambas plataformas.
- **Android edge-to-edge:** React Native 0.88 dibuja siempre bajo las barras del sistema; las pantallas usan el área segura de `Screen` y la barra de tabs aplica su propio inset.

## Presupuestos

Lista (`FlashList` con búsqueda nativa en la cabecera, deslizar para borrar y tirar para recargar), detalle y editor sobre el documento BC3 canónico (`src/features/budgets`, rutas `app/(app)/(tabs)/budgets`). Partida, capítulo y «Crear paso a paso» se abren como hojas nativas. Todos los importes salen de `budgetTotals` y sus funciones de `@bg/domain` (`src/features/budgets/model.ts`); `tests/budgetParity.test.ts` comprueba que coinciden con el editor web, el visor público y la lista. Sin conexión, editar un presupuesto guardado se bloquea con el aviso de BG-012; el borrador es local hasta «Guardar». El PDF se genera con `buildBudgetDocument` y se comparte con la hoja del sistema; el enlace público exige el email verificado y apunta al visor web (`/shared/:token`).

El [journal de producto para altas ordinarias](../../docs/specs/plans/bg-018-journal-product.md) sigue OFF. La protección futura empieza en el primer «Nuevo» admitido por esa versión; no recupera borradores históricos ni cubre reinstalación o pérdida total. Cerrar sesión (D3) borra el borrador y puede bloquear un alta incierta; no equivale a relanzar la app con la base intacta.

### Piloto de importación BC3 (BG‑018)

Apagado por defecto. Solo aparece con `EXPO_PUBLIC_BG018_BC3_DEMO=true` en desarrollo con el SDK conectado a emuladores locales `demo-*`. Usa el selector nativo y procesa el archivo en el dispositivo.

- **Presupuestos:** «Abrir como borrador» revisa también la copia de este dispositivo si todavía no se ha abierto. Exige permiso explícito para reemplazarla; no toca borradores de solicitudes ni presupuestos guardados. Se puede abrir sin conexión; solo «Guardar» usa el alta normal y su cuota.
- **Plantillas:** «Revisar nombre y crear» muestra el nombre y el resumen antes del alta. Crear requiere conexión. Repetir el mismo documento normalizado busca el mismo ID y recupera lo ya guardado; no duplica el alta ni usa el borrador o la cuota de presupuestos.

Los tests de host no acreditan el selector, Firestore ni la navegación en un dispositivo real.

## Proyectos

Lista (`FlashList` con búsqueda nativa, filtro por estado y tirar para recargar) y detalle (`src/features/projects`, rutas `app/(app)/(tabs)/projects`): avance con `workItemProgress` de `@bg/domain`, marcar y desmarcar partidas (fila tipo casilla con háptica de `expo-haptics` tras la transacción), completar capítulo, fecha estimada de fin y fechas de finalización con el selector de fecha nativo, ampliaciones y su anulación, y la evolución (`[projectId]/history`) como hojas nativas. Los importes de la ampliación se previsualizan con `buildProjectSupplement`, la misma función de la transacción. «Convertir en proyecto» está en el detalle de un presupuesto aceptado. «Editar nombre y cliente» (`[projectId]/edit`, también cambia el presupuesto de origen) y «Equipo asignado» (personas y cuadrillas del store de workforce de `@bg/app-core`, hoja `[projectId]/assign` con las reglas de solape de `@bg/domain/project/assignments` y la transacción `addAssignment`, que comprueba `assignmentState.revision`) siguen al detalle de la web. Todas las mutaciones se bloquean sin conexión con el aviso de BG-012 (D4: marcar sin red es fase 3). Las asignaciones diarias (`dailyAssignments`) están en la planificación semanal de la tab Equipo, no en el detalle.

Un proyecto cuyo presupuesto de origen enlazado se reconoce como pre-BC3 permanece en la lista y abre «Proyecto anterior · solo resumen». La vista muestra los datos ya guardados del proyecto, no lee sus partidas antiguas ni permite cambios. Tras verificar origen y vínculo guarda una copia de solo lectura por cuenta y proyecto, separada del detalle canónico, que se puede reabrir sin red. Una denegación explícita descarta esa copia y una revalidación canónica elimina la marca histórica. Incluso por acceso directo, las hojas de edición, asignación, ampliación, anulación y planificación diaria requieren el detalle canónico del proyecto para habilitar acciones. En `development` o en una build de QA con `EXPO_PUBLIC_STARTUP_DIAGNOSTICS=1`, se muestra una línea segura `project.detail · etapa/código`, por ejemplo `source.root/pre-bc3` o `source.chunk/inconsistent`, sin IDs, datos de cuenta ni mensajes originales.

El [registro manual de cobros ya recibidos (BG-019)](../../docs/specs/BG-019-pagos.md) mantiene la entrada nativa apagada por defecto. La conexión de producto usa la app normal `APP_VARIANT=production` (`com.budgenerator.app`) con JavaScript embebido y Firebase `budgenerator`, pero no incluye una pareja QA aprobada. No se configura con flags de desarrollo ni cambia NetInfo en producción; el historial no se consulta hasta abrir Cobros. Las pruebas locales del registro simple usan el proyecto sintético dedicado descrito en la spec, no el antiguo guion de Pagos.

## Solicitudes

Lista (`FlashList` con búsqueda nativa por nombre, email, teléfono o reforma, filtro Todas / Sin presupuesto / Con presupuesto y tirar para recargar) y detalle (`src/features/leads`, rutas `app/(app)/(tabs)/leads`) de las solicitudes del estimador público, con el repositorio `quoteEstimator` de `@bg/firebase-api` y la caché de memoria/offline de `@bg/app-core` (las claves de la web, así que la última lista se abre sin conexión). El detalle llama, abre WhatsApp (`https://wa.me/`, con `34` si el teléfono tiene 9 cifras) y el correo con `Linking`, crea el presupuesto desde la solicitud (`startDraftFromLead`: al guardarlo la transacción enlaza `budgetId`), abre el presupuesto enlazado y borra con confirmación; borrar se bloquea sin conexión con el aviso de BG-012.

Enlaces: `budgenerator://profile/solicitudes?leadId=…` (y la misma ruta por universal link / App Link cuando estén verificados) entra por `app/(app)/profile/solicitudes.tsx`, que valida la query con `notifications/navigation` de `@bg/domain` y abre la lista con el detalle encima, o la lista con el aviso «no disponible». Para probarlo en el simulador: `xcrun simctl openurl booted "budgenerator://profile/solicitudes?leadId=<id>"`. Push: sólo el punto de extensión `src/platform/push.ts` (interfaz `PushPort`, `noopPush` y `leadRouteFromPushData`); `@react-native-firebase/messaging` no está instalado hasta tener la licencia de Apple y los ficheros reales de Firebase.

## Flujo Maestro

`.maestro/budget-pdf.yaml` recorre login → nuevo presupuesto → capítulo y partida → guardar → PDF en la hoja de compartir; `.maestro/project-mark.yaml`, login → presupuesto → aceptar → convertir en proyecto → marcar partida. Maestro no forma parte del repositorio:

```bash
curl -fsSL "https://get.maestro.mobile.dev" | bash   # instala la CLI (necesita Java 17+)
pnpm exec firebase emulators:start --project demo-budgenerator --only auth,firestore
# crea la cuenta en el emulador (registro en la app o REST de Auth) y arranca Metro + el dev client
maestro test apps/mobile/.maestro/budget-pdf.yaml -e EMAIL=<cuenta demo> -e PASSWORD=<contraseña demo>
maestro test apps/mobile/.maestro/project-mark.yaml -e EMAIL=<cuenta demo> -e PASSWORD=<contraseña demo>
```

## Comprobaciones

```bash
pnpm --filter @bg/mobile typecheck
pnpm --filter @bg/mobile test                 # Jest (jest-expo) + React Native Testing Library
pnpm lint && pnpm format:check                # desde la raíz; incluyen apps/mobile
```

## Recursos generados

- Fuentes: `python3 apps/mobile/scripts/build-fonts.py` crea los TTF estáticos de Manrope y Fraunces desde `@fontsource-variable` (necesita `fonttools[woff]`).
- Icono y splash: `node apps/mobile/scripts/build-icons.mjs` los crea desde `public/brand`.
