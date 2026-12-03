# BG-015 · Preview web local de la demo v2

La candidata revisada tiene 427 partidas, 23 capítulos y 16 oficios. Usa precios y costes ficticios sin IVA. **Precios de prueba · no usar para presupuestar.** No es una edición oficial ni una autorización de publicación.

## Abrir el artefacto preparado

Usa una terminal en la raíz del código con las dependencias del proyecto ya disponibles. `PREVIEW` apunta a la carpeta del artefacto entregado, que contiene `dist/`. No compiles sobre el `dist` de un sandbox existente.

```bash
PREVIEW=/ruta/al/artefacto/bg015-v2
pnpm exec firebase emulators:exec --config firebase.bg015-v2-test.json \
  --project demo-bg015-starter-v2 --only auth,firestore \
  "pnpm exec vite preview --outDir '$PREVIEW/dist' --host 127.0.0.1 --port 56911 --strictPort"
```

Abre <http://127.0.0.1:56911> y registra una cuenta ficticia nueva (por ejemplo, `solar-qa@example.test` con una contraseña local de prueba). Usa siempre esa IP y puerto, no el sandbox anterior. El preview usa Auth `56912` y Firestore `56913`; Functions no se inicia en esta prueba. Al detener el comando también se cierran los dos emuladores locales; no se importa ni se exporta un estado de otros entornos.

1. Pulsa **Empezar** y localiza **Energía solar** con **Buscar oficio** (también funciona sin tildes). Con teclado, `Tab` llega a la ficha y `Espacio` la selecciona.
2. Continúa y abre el detalle de **Energía solar**. En móvil se abre un panel desplazable; con `Esc` vuelve el foco a su botón. Revisa el aviso de precios de prueba, las partidas que se añadirán y sus precios; nada se escribe hasta confirmar.
3. Pulsa **Añadir a mi catálogo**: para solo Energía solar deben aparecer **2 capítulos y 21 partidas**. El aviso permanece en el resumen. **Crear mi primer presupuesto → Crear paso a paso** permite seleccionar el capítulo y reutilizar el precio importado.
4. Vuelve a `/setup?mode=manual&from=catalog` y repite con Energía solar. Cuando no queden partidas nuevas, el asistente no permite añadir de nuevo la selección. Los precios que ya estén en el catálogo, incluidos ceros y precios personalizados, nunca se sustituyen al importar.

## Reconstruir y verificar

Ejecuta estos comandos desde una **copia de trabajo aislada** con Node y dependencias ya disponibles, sin un preview activo sirviendo su `dist/`. El runner construye ambos service workers y la SPA en ese directorio; el puerto `56911` es exclusivo del preview v2. No ejecutes aquí `app.spec.ts`: la suite general reinicializa sus fixtures de emulador.

```bash
export E2E_FIREBASE_PROJECT_ID=demo-bg015-starter-v2 E2E_PREVIEW_PORT=56911
export FUNCTIONS_EMULATOR_HOST=127.0.0.1:56915 # solo configura la URL de loopback del build
export VITE_STARTER_RELEASE_MODE=demo VITE_STARTER_DEMO_EDITION=v2
pnpm exec firebase emulators:exec --config firebase.bg015-v2-test.json \
  --project "$E2E_FIREBASE_PROJECT_ID" --only auth,firestore \
  'pnpm test:e2e tests/e2e/starter-demo-v2.spec.ts'
```

Las capturas de Chromium quedan en `test-artifacts/browser/`. El recorrido compara 320, 390 y 1440 px, comprueba el alta y el catálogo, y prueba aparte la revisión de un borrador v1 con tarifas existentes a cero y personalizadas. Para probar v1 con su entorno original, omite `VITE_STARTER_DEMO_EDITION`; fuera de `demo` no configures esa variable. Una edición inválida no carga ningún catálogo.

El [registro editorial](2026-11-29-bg-015-ampliacion-catalogo.md) documenta la prueba histórica de ida y vuelta BC3 de tipo 1 tras una fusión. Esa prueba queda fuera de C2a y no certifica el tratamiento general de metadatos o caracteres de ficheros BC3.
