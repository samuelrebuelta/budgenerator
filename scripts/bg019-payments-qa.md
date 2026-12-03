# BG-019 · QA local del registro de cobros (pendiente de ejecución real)

El recorrido verifica el registro manual de cobros ya recibidos con datos sintéticos: anotar un importe, comprobar el historial y cuánto queda pendiente, y corregir una anotación mediante su anulación.

No ejecutar en la candidata compartida. Usar una copia desechable de la **misma candidata congelada** para web, iOS y Android; anotar el identificador de esa instantánea. Reservar emuladores, Metro, AVD y simulador cuando ya no se usen para BC3 u otra QA. No usar `preview`, `production`, EAS, dispositivos físicos, credenciales reales, datos importados ni configuraciones compartidas. Los comandos de preparación del generador solo imprimen; `audit` es el único subcomando que se conecta, con `GET` a los emuladores exactos en loopback.

## Preflight y app nativa

En la copia desechable, comprobar y aplicar **una vez** el hunk de bootstrap, si todavía falta. Si no aplica, importar `configureLocalPaymentsDemo` de `./localPayments` y llamar `configureLocalPaymentsDemo(process.env.EXPO_PUBLIC_BG019_PAYMENTS_DEMO)` **después** de `initFirebase()`: el configurador exige el flag literal y el binding real, por lo que un valor ausente sigue dejándolo apagado.

```bash
qa=scripts/bg019-payments-qa.mjs
node "$qa" bootstrap-patch | git apply --check
node "$qa" bootstrap-patch | git apply

# Solo para una fase autorizada, desde la raíz de la copia desechable.
platform=ios
qa_host=127.0.0.1
descriptor=GoogleService-Info.plist
# Para Android: platform=android; qa_host=10.0.2.2; descriptor=google-services.json
qa_native() {
  env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" LANG=en_US.UTF-8 \
    APP_VARIANT=development BG_STARTER_MODE=off EXPO_NO_DOTENV=1 \
    EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT=58413 \
    EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT=58417 \
    EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT=58415 \
    EXPO_PUBLIC_EMULATOR_HOST="$qa_host" "$@"
}
qa_on() { qa_native env EXPO_PUBLIC_BG019_PAYMENTS_DEMO=demo-bg019-payments "$@"; }
qa_native node "$qa" preflight "$platform" off             # no abre puertos

qa_dir=$(mktemp -d "${TMPDIR:-/tmp}/bg019.XXXXXX")
# Copia solo si generación, allowlist y validación estructural pasan; no repetir sobre la plantilla ya copiada.
qa_native node "$qa" native-config "$platform" > "$qa_dir/$descriptor" &&
  cp "$qa_dir/$descriptor" apps/mobile/firebase/development/
cp apps/mobile/src/platform/functions.ts "$qa_dir/functions.original.ts"
node "$qa" native-adapter record > "$qa_dir/functions.record.ts"
node "$qa" native-adapter void > "$qa_dir/functions.void.ts"
# Copiar el adaptador elegido a apps/mobile/src/platform/functions.ts solo para la prueba de fallo.
```

Ejecutar preflight, generación y, cuando se autorice, `prebuild`/build/Metro bajo los mismos wrappers. `env -i` limpia el entorno **antes** de lanzar Node/Expo; no basta con desactivar `.env` en una shell heredada. Si la herramienta lo necesita, pasar explícitamente rutas de SDK/JDK/Xcode de confianza mediante `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `JAVA_HOME` o `DEVELOPER_DIR` en el wrapper. No pasar `GOOGLE_SERVICES_*`, `NODE_OPTIONS`, otros `EXPO_PUBLIC_*` ni overrides de configuración. El arnés los rechaza por nombre, incluso vacíos, sin abrir rutas de override. Generar en una copia limpia de la plantilla original `demo-budgenerator`; nunca reutilizar un descriptor ya transformado.

Las plantillas requieren regenerar los proyectos nativos de esa copia: cambiar solo Metro no cambia el ID de RNFirebase. **Preflight y generación no verifican el build.** Antes de instalar/conectar, inspeccionar el manifiesto final y los recursos Firebase del binario (`Info.plist` y `GoogleService-Info.plist` empaquetados en iOS; manifiesto y recursos compilados de Google Services en el APK Android), confirmar `com.budgenerator.app.dev` / `demo-bg019-payments` y registrar el fingerprint del artefacto y la instantánea QA. Si no se puede comprobar la procedencia o los valores efectivos, parar.

Usar dev client y runtime `__DEV__` con el simulador/emulador dedicado. Empezar OFF, con el adaptador original y el wrapper `qa_native`: rehacer el bundle de Metro y entrar por detalle y por `budgenerator://projects/<id>/payments`. No debe aparecer la entrada ni haber `getProjectPayments`, `recordProjectPayment` o `voidProjectPayment` al entrar directamente; confirmar el «OFF» con captura local de tráfico/terminal del emulador. `EXPO_PUBLIC_BG019_PAYMENTS_DEMO=true` es un control negativo que preflight rechaza; no utilizar ese valor para ON.

Para ON, ejecutar `qa_on node "$qa" preflight "$platform" on` y rehacer el bundle bajo `qa_on`. Usar una cuenta nueva `bg019-qa-<única>@example.test` por recorrido, verificada con los códigos **locales** de Auth, presupuesto sintético aceptado y convertido en proyecto (`Dirección` = `BG019-QA-<etiqueta>`). La auditoría selecciona **solo `address` exacto**, sin recortar espacios ni recurrir a `title`; una marca solo en el título o dos coincidencias invalidan la fixture. Sin ampliar el proyecto ni mezclar otras operaciones mientras se audita. Antes de probar el fallo de `record`, el libro debe estar vacío. Para `void`, preparar un único cobro en esa fixture; el adaptador de `void` no intercepta el alta.

1. Instalar el adaptador QA elegido **solo en la copia** y recargar Metro antes de comenzar el recorrido. Con `record`, anotar un importe pequeño que simule un cobro ya recibido, sin exceso; con `void`, elegir el motivo de la corrección y confirmar la anulación de la anotación. El adaptador llama al **SDK real**, espera el movimiento guardado y oculta solo esa primera respuesta exitosa; los rechazos preescritura se propagan sin alteración. Debe verse `[BG019-QA] commit-ocultado` y el estado incierto en la UI, no una confirmación ficticia.
2. Sin salir de la ruta ni matar el proceso, cerrar y reabrir la revisión; probar blur o segundo plano, volver y comprobar que no hubo una segunda escritura automática ni consulta al reconectar en segundo plano. Verificar que la pantalla bloquea nuevas operaciones. Con otra fixture, comprobar desafío de exceso, relectura fallida, saldo no verificable y calendario cerca de medianoche.
3. Auditar **antes del paso 1** y de nuevo tras ocultar la respuesta. Por ejemplo, para la cuenta `bg019-qa-ios-record-1@example.test` y el proyecto con Dirección `BG019-QA-ios-record-1`, usar `qa_native node "$qa" audit bg019-qa-ios-record-1@example.test ios-record-1 record before` y luego el mismo comando con `after`. Para anulación, usar `void` y una fixture distinta. Es solo lectura: GET a loopback, sin proxy ni redirecciones. Comprueba cardinalidad, revisión, operaciones y reversión del proyecto sintético, sin imprimir documentos/IDs.
4. Pulsar el reintento explícito. Debe verse `[BG019-QA] reenvío-idéntico`: el adaptador exige exactamente el UUID **y** los campos originales, y verifica que el servidor devuelve el mismo movimiento y revisión. Si aparece `reenvío-distinto`, falla la prueba. Repetir `audit … after`: la revisión no debe volver a crecer. La cabecera debe recargarse con una sola lectura sin cursor. Comprobar el asiento en el historial y que el importe pendiente refleja el alta o la anulación, según el recorrido. Probar `record` y `void` con fixtures distintas en **ambas** plataformas. Los marcadores no incluyen payload ni identificadores y están solo en el adaptador QA.

## Backend y web con emuladores (fase posterior)

Primero comprobar que los puertos del manifiesto de Pagos y `58426` están libres, sin detener procesos ajenos. Cuando esté autorizado, compilar Functions en la copia y usar su manifiesto dedicado (sin importar/exportar datos):

```bash
pnpm build:functions
GOOGLE_APPLICATION_CREDENTIALS=/dev/null BG019_PAYMENTS_DEMO=demo-bg019-payments \
  VITE_BG019_PAYMENTS_DEMO=true E2E_FIREBASE_PROJECT_ID=demo-bg019-payments \
  E2E_PREVIEW_PORT=58426 FUNCTIONS_EMULATOR_HOST=127.0.0.1:58415 \
  pnpm exec firebase emulators:exec --config firebase.payments-test.json \
    --project demo-bg019-payments --only auth,firestore,functions \
    'pnpm exec vitest run --config vitest.payments.config.ts && pnpm exec vitest run --config vitest.rules.config.ts tests/projectPayments.rules.test.ts && pnpm exec playwright test tests/e2e/project-payments.spec.ts'
```

El caso web `recovers the exact ambiguous receipt after server refresh and dialog reopen` reenvía al callable real, descarta la primera respuesta tras el guardado y comprueba el mismo payload y el libro. Repetir el comando Playwright con `VITE_BG019_PAYMENTS_DEMO` **ausente** y el backend encendido; la web debe permanecer OFF y sin tráfico de Pagos. Ejecutar también `vitest.payments.config.ts` con `BG019_PAYMENTS_DEMO` **ausente** para verificar el backend OFF. Para QA nativa mantener una ejecución dedicada del mismo manifiesto, proyecto y `BG019_PAYMENTS_DEMO` exacto mientras duren los recorridos; no usar la instancia de web si hay datos sembrados que puedan mezclarse.

## Limpieza

Detener solo Metro, procesos Firebase y simuladores/AVD de este pase; no borrar ni apagar el entorno de otra tarea. Desechar la copia de QA y su código temporal, los ficheros nativos generados, `qa_dir`, DerivedData/artefactos y los datos de emulador en memoria. Si se reutilizó un simulador, cerrar la sesión y retirar solo la app de prueba instalada por el pase; si se creó para el pase, detenerlo y borrarlo. No subir el overlay, las plantillas transformadas, capturas con datos de autenticación ni registros sin redactar. Esta preparación y los tests con dobles **no** constituyen validación en Hermes ni en servicios reales.
