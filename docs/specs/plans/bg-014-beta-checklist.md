# BG-014 — Checklist de beta móvil (fases 2–4)

Fecha: 2026-11-29. Complementa la [spec de la app nativa](../BG-014-app-nativa.md) y su [registro histórico de ejecución del 14-11-2026](2026-11-14-bg-014-ejecucion.md). Es una lista de validación, no una autorización para cambiar reglas, crear o modificar cuentas, desplegar o enviar builds a revisión.

## Qué evidencia hay y cómo registrar la que falta

- El registro de ejecución recoge pruebas automatizadas y recorridos históricos en simulador iOS contra `demo-*` para el núcleo. El enlace `budgenerator://` se probó en ese entorno; no demuestra la verificación de enlaces HTTPS ni la recepción de push.
- La [spec de partidas offline](../BG-014-partidas-offline.md#tests) recoge sus comprobaciones automatizadas; la [validación en simulador y dispositivo](#validación-de-partidas-offline) sigue pendiente. El código de push usa un [punto de extensión sin proveedor activo](../../../apps/mobile/src/platform/push.ts); no hay evidencia de recepción real. Los flujos Maestro `budget-pdf` y `project-mark` están escritos; su ejecución sigue pendiente.
- Para marcar una casilla, anotar fecha, SHA/build, plataforma y versión, entorno, caso, resultado y referencia al log o captura. Separar simulación, emulador, prueba en dispositivo y prueba en build firmada. Si no se ejecutó o falló, dejarla abierta con el bloqueo; una captura no sustituye un resultado funcional.
- D5: usar `demo-*` para pruebas locales. Si hace falta el backend real para una comprobación en dispositivo, pedir permiso y usar solo cuentas y datos sintéticos, eliminados al terminar. No incluir credenciales, tokens ni datos de clientes en capturas o logs.

## Núcleo — Consulta offline en arranque frío

- [ ] En iOS y Android, abrir con red vistas de Presupuestos, Proyectos y Solicitudes; después cerrar del todo la app, activar modo avión y volver a abrirla. Las vistas ya consultadas muestran la copia guardada sin quedarse en un skeleton, y las no consultadas muestran el estado sin datos. Verificar el bloqueo de las mutaciones no cubiertas por D4, sin depender de que haya partidas en cola.

## Fase 2 — Paridad y servicios nativos

- [ ] Verificar en iOS y Android Equipo (planificación, asignaciones diarias, trabajos, personas y cuadrillas), perfil y logo, catálogo e importación, plantillas, resumen del estimador y ayuda. Comprobar el cierre y aislamiento de sesión, y que borrar la cuenta desde la app exige reautenticación y elimina sus datos en emulador.
- [ ] Push real en iOS y Android físicos: APNs/FCM, permiso pedido por acción del usuario, registro por plataforma, canal `leads` en Android y revocación al cerrar sesión. Una solicitud sintética debe generar un aviso con la app cerrada y abrir la solicitud correcta al tocarlo; comprobar también segundo plano, permiso denegado y cambio de cuenta. Un payload simulado no cierra esta prueba.
- [ ] Universal Links y App Links HTTPS: validar `/.well-known/apple-app-site-association` (AASA, Team ID y bundle ID) y `/.well-known/assetlinks.json` (paquete y SHA-256 del certificado de la build distribuida, incluido Play App Signing si aplica). Con la build firmada, verificar apertura de `/profile/solicitudes`, conservación del destino tras login, rechazo de parámetros inválidos y fallback web sin app. Las rutas públicas y legales deben seguir en web.
- [ ] App Check nativo: probar App Attest/DeviceCheck y Play Integrity en builds firmadas, con Functions en `monitor` antes de proponer `enforce`; registrar métricas y no confundir un token de depuración con atestación real.
- [ ] Sentry: provocar un error controlado en cada build de prueba, verificar la simbolicación con los source maps y confirmar que no se envían datos personales, tokens, contenido de solicitudes ni fotos.

## Fase 3 — Uso en obra

- [ ] Abrir la dirección de un proyecto sintético en Mapas de iOS y Android. Comprobar que la dirección vacía no abre el mapa y que un fallo al abrirlo se comunica al usuario.
- [ ] Fotos de obra: la [spec separada](../BG-014-fotos-de-obra.md) es una propuesta no aprobada. No dar la entrega por cerrada sin aprobación, pruebas de Storage Emulator, borrado de objetos/cuentas, verificación de retención del bucket de destino y validación nativa. Si la beta no incluye fotos, registrar la exclusión como decisión explícita, no como criterio superado.

### Validación de partidas offline

- **Evidencia automatizada del worktree:** con NetInfo, AppState y Firebase simulados en Jest, se comprobaron el enlace activo con el servicio caído, el reintento acotado y manual, la recuperación de las vistas, y la conservación de la intención ante una confirmación obsoleta o un fallo de persistencia. El historial móvil coincide con el resumen. Los resultados y la huella del parche están en la [spec D4](../BG-014-partidas-offline.md#tests); esta evidencia no cierra las validaciones siguientes.
- [ ] En simulador iOS y emulador Android contra `demo-*`: con un proyecto ya consultado y sin red, marcar y desmarcar partidas. Cerrar del todo la app, reiniciar aún sin red y comprobar que el avance y el indicador «Pendiente de sincronizar» persisten. Reconectar y verificar en servidor que se aplica la última intención de cada partida, sin duplicados, y que desaparece el indicador.
- [ ] En teléfonos iOS y Android: repetir el recorrido sin red → cierre y reinicio en modo avión → reconexión. Comprobar también que al descartar la cola en el cierre de sesión o al cambiar de cuenta no se reenvían las intenciones del UID anterior ni aparecen sus datos locales (D3).

## Antes de la fase 4 — D6

- [ ] Resolver D6 con el propietario antes de comenzar la fase 4: titular (persona u organización, D-U-N-S si corresponde), nombre e identificadores definitivos.

## Fase 4 — Tiendas

### Preparación

- [ ] Confirmar cuentas de Apple Developer, App Store Connect, Play Console y Expo/EAS, accesos y custodia de credenciales. Vincular el proyecto EAS y validar perfiles `preview` y `production`, firma, entitlements, configuración Firebase por variante y canales de actualización. Una build local no valida la firma de distribución.
- [ ] Revisión legal del titular y de los textos de privacidad y condiciones, incluyendo datos de clientes, tokens push, diagnósticos y fotos solo si se incluyen. Revisar retención, borrado de cuenta y URL pública para solicitarlo, etiquetas de privacidad de App Store y Data Safety de Play. No dar por revisadas las plantillas vigentes.
- [ ] Ejecutar Maestro en iOS y Android contra `demo-*`: login, presupuesto → PDF y proyecto → marcar partida. Cubrir también apertura de destino, modo avión y borrado de cuenta con flujos Maestro o pruebas manuales trazables si dependen del sistema. Con VoiceOver y TalkBack, revisar crear presupuesto → compartir PDF, navegación, foco, nombres accesibles y avisos; comprobar texto ampliado y contraste en teléfono.
- [ ] Preparar fichas y capturas de teléfono iOS y Android (D9), en español y solo con datos sintéticos: nombres, direcciones, logos, importes y cualquier imagen. Revisar que no se vea información del dispositivo ni credenciales. La cuenta de revisión también debe ser sintética, con acceso por un canal no versionado.

### Beta

- [ ] iOS: tras autorización, distribuir la build firmada en TestFlight y registrar versión, participantes de prueba, resultados y bloqueos.
- [ ] Android: tras autorización, distribuir la build firmada en la prueba cerrada de Play y registrar versión, resultados y cumplimiento de los requisitos vigentes según el tipo de cuenta.
- [ ] Revisar los resultados de ambas betas y comprobar el objetivo de sesiones sin fallos de la spec (≥ 99,5 %).

### App Check en `enforce`

- [ ] Revisar las métricas de `monitor` y el impacto en clientes válidos y rutas públicas. Aplicar `enforce` solo con autorización expresa y registrar el alcance, el resultado y la comprobación posterior en ambas plataformas.

### Envío, aprobación y publicación

- [ ] Envío: con instrucción explícita del propietario, enviar a revisión y registrar la build enviada a cada tienda.
- [ ] Aprobación: registrar por separado el resultado de revisión en App Store y Google Play. El envío no acredita aprobación.
- [ ] Publicación: con autorización expresa y tras la aprobación, registrar versión, fecha y disponibilidad pública en cada tienda. La aprobación no acredita publicación.
