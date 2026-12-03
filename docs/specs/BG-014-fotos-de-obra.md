# BG-014 — Fotos de obra en la app nativa

Estado: propuesto

Fecha: 2026-11-29. Spec derivada de la [fase 3 de BG-014](BG-014-app-nativa.md#fase-3--nativo-diferencial-34-semanas). No aprobada: no autoriza incorporar Storage, cambiar reglas o Functions, ni tocar cuentas o desplegar.

## Objetivo

Que la empresa pueda documentar el estado de una obra desde el detalle de su proyecto en iOS y Android, sin publicar las fotos ni mezclarlas con las de otras cuentas o proyectos.

## Alcance y exclusiones

- Incluye: tomar una foto o elegir una imagen con el selector del sistema, previsualizarla, subirla, verla y eliminarla desde el detalle del proyecto. Las fotos confirmadas se conservan en Cloud Storage privado; el proyecto no cambia sus importes, avance ni historial.
- No incluye: web, visor o PDF públicos, enlaces de descarga compartibles, acceso de miembros de equipo, vídeos, originales, guardado en la galería del dispositivo ni sincronización de fotos sin conexión. No se añade ni modifica el borrado de proyectos desde la app.
- D4 prevalece sobre la mención a «subida diferida» del análisis inicial: solo [marcar o desmarcar partidas](BG-014-partidas-offline.md) entra en la cola offline. Las fotos requieren conexión para añadir, consultar o eliminar y no reutilizan esa cola.

## Criterios de aceptación

- [ ] Pedir cámara solo al pulsar «Hacer foto», con texto de propósito en español. Para importar, usar el selector del sistema limitado a la imagen elegida, sin pedir acceso general a la fototeca ni permisos de micrófono o ubicación. Si se deniega cámara, el selector sigue disponible; cancelar no cambia el proyecto.
- [ ] Al perder conexión, mostrar el aviso de BG-012 y no encolar ni reanudar automáticamente la operación al reconectar. Una subida no confirmada no aparece en la galería del proyecto; el usuario puede reintentar de forma explícita con red. No persistir fotos para uso offline; limpiar temporales privados al completar, cancelar o cambiar de sesión, y purgar restos de un cierre inesperado al arrancar (D3).
- [ ] Cada foto pertenece al titular autenticado y a un proyecto existente bajo su UID. La ruta propuesta del objeto es `users/{uid}/projects/{projectId}/photos/{photoId}.jpg`; los metadatos privados viven bajo el mismo proyecto y guardan el identificador, no una URL. Listar, subir, leer y borrar comprueban UID y proyecto en servidor; no hay acceso anónimo o entre cuentas, ni siquiera con la ruta conocida. No se crean enlaces con token de descarga ni se incluyen referencias en DTO públicos.
- [ ] Límites propuestos para v1: solo JPEG (`image/jpeg`) tras convertir y comprimir, máximo 2048 px en el lado mayor, 5 MiB por foto y 20 fotos por proyecto. Aplicarlos en cliente para informar y en servidor para garantizar el contrato: comprobar bytes y decodificación además del MIME declarado, retirar EXIF (incluido GPS) y reservar los cupos de forma transaccional para no excederlos con subidas simultáneas. El cliente no puede saltarse las comprobaciones escribiendo directamente en el bucket.
- [ ] Borrar una foto con confirmación elimina su objeto activo y su referencia. Una operación parcial no devuelve éxito: se puede repetir sin duplicar registros ni fallar porque falte un recurso.
- [ ] `deleteAccount` marca el UID como «en borrado» en servidor y mantiene ese bloqueo entre reintentos: no admite nuevas reservas, escrituras ni confirmaciones de fotos. Invalida reservas ya concedidas e impide que se usen para iniciar una subida; cancela o espera a que terminen las escrituras ya en curso y comprueba que ninguna pueda materializar un objeto más tarde. Solo entonces barre todo el prefijo del UID, incluidos huérfanos, y verifica que no queden objetos activos ni referencias o reservas. Si hay un fallo o no se puede certificar el vaciado del prefijo, no devuelve éxito, conserva Auth para reintentar y no levanta el bloqueo. Auth se borra al final.
- [ ] Reconciliar objetos sin referencia, referencias sin objeto y reservas caducadas tras fallos. El proceso de servidor distingue subidas activas de restos abandonados, comprueba el estado antes de borrar, libera el cupo y es idempotente. Si un proyecto desaparece por limpieza de servidor, su prefijo tampoco queda accesible y se elimina. No registrar imágenes, rutas sensibles ni metadatos de cámara en diagnósticos.
- [ ] Antes de habilitar fotos, comprobar y documentar con autorización la configuración del bucket de destino: borrado recuperable, versionado, políticas de retención y reglas de ciclo de vida. Un prefijo sin objetos activos acredita el borrado lógico, no la eliminación de generaciones anteriores, copias recuperables u objetos retenidos. Confirmar cómo y en qué plazo se eliminan esas copias y que el plazo cumple el compromiso de privacidad aprobado. Si no puede verificarse o la configuración no cumple el plazo, no habilitar fotos. El emulador no acredita esta condición.

## Riesgos

- [Firebase no usa Storage actualmente](../firebase.md). La propuesta usa operaciones autenticadas de servidor; las reglas bloquean el acceso directo al bucket y las escrituras de cliente en referencias y reservas de Firestore. El Admin SDK no evalúa esas reglas, por lo que la autorización por UID y proyecto debe probarse también en las operaciones de servidor.
- Firestore y Storage no comparten transacciones. La reserva de cupo, la confirmación y el borrado necesitan estados recuperables para no perder fotos válidas ni dejar objetos facturables tras un fallo parcial. Revisar región, coste y facturación del bucket antes de adoptarlo.
- Las imágenes pueden contener personas o domicilios aunque se retire el EXIF. Revisar el aviso de privacidad, la retención y cómo atender la exportación de cuenta antes de habilitarlas; quedan pendientes de aprobación junto con los límites propuestos.

## Tests

- Unitarios y de UI: MIME y bytes inválidos, imagen corrupta, límites exactos y excedidos, permisos denegados, cancelación, pérdida de red durante la subida, ausencia de cola, cambio de cuenta y limpieza de temporales.
- Reglas / integración: Storage Emulator con Auth, Firestore y Functions en un proyecto `demo-*`. Sembrar dos proyectos de un mismo UID y al menos uno de otro UID. Probar el flujo autorizado, el rechazo sin sesión o con UID ajeno y el rechazo al usar el ID de una foto o reserva de un proyecto en el otro, aunque ambos sean del mismo titular. Comprobar que ni el propio titular puede crear, modificar o borrar directamente objetos en Storage ni referencias o reservas en Firestore.
- Integración de borrado: pausar una operación entre reserva y subida, iniciar `deleteAccount` y comprobar que la reserva invalidada no puede escribir al reanudarse. Repetir con una escritura que ya esté en curso: Auth sigue existiendo hasta que la escritura se cancele o termine y se compruebe el vaciado. Provocar un fallo parcial, reintentar `deleteAccount` y verificar que no quedan objetos activos (ni tardíos), referencias ni reservas del UID, que Auth se elimina al final y que el otro UID permanece intacto. Probar también concurrencia en el cupo y limpieza de huérfanos sin borrar fotos válidas. La suite actual sin emulador de Storage no acredita estos casos.
- E2E: cámara y selector en teléfonos iOS y Android con imágenes sintéticas, denegación de permisos, subida y borrado con red, corte de conexión y cambio de cuenta. Pruebas pendientes; no hay evidencia de implementación.

## Plan

- [ ] Aprobar la propuesta, confirmar límites, retención y exportación, y autorizar por separado el trabajo sobre reglas y Functions.
- [ ] Implementar el contrato privado y la limpieza y verificarlos en emuladores `demo-*`.
- [ ] Integrar el flujo nativo y registrar evidencia en ambos sistemas antes de considerar las fotos aptas para beta.
