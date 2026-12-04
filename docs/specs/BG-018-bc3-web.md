# BG-018 — Intercambio BC3 en web

Estado: aprobado (alcance web, C3a)

La web importa y exporta Catálogo, Presupuestos y Plantillas con el códec compartido. Este corte no incorpora acceso a archivos nativos ni valida selectores, hojas de compartir o dispositivos. No cambia el catálogo base BG-015 ni migra los documentos guardados.

## Contrato del códec

- `@bg/domain/bc3` es la única implementación de lectura y escritura. Las rutas web anteriores son reexportaciones. El códec recibe bytes y devuelve diagnósticos o texto de salida; el transporte de archivos pertenece al adaptador web.
- Las mediciones `~M` se resuelven por ocurrencia. Una ruta contradictoria o ambigua bloquea la importación; al exportar se escribe la ruta del árbol actual y se conserva la medición declarada aun sin desglose.
- El IVA explícito en `~K` se conserva, incluido el 0 %. Si falta, se aplica el 10 % con aviso; si está presente pero es inválido, se rechaza. Los recargos y porcentajes no aplicados a los totales internos se mantienen como metadatos.
- Los [fixtures sintéticos](../../tests/fixtures/bc3/) fijan paridad de bytes y diagnósticos para el corpus antes y después de extraer el códec, además de casos de codificación, mediciones, IVA y procedencia de precios. Los [ficheros BC3 reales](../testing.md#bc3-con-ficheros-reales) son una validación aparte.

## Privacidad de la salida

Las columnas `COSTE` y `COSTO` se conservan como información privada y no se publican en el BC3 o en un enlace. Los precios sin procedencia verificable se bloquean o se someten a revisión privada: solo se puede aprobar un PVP identificable, no un vector ambiguo ni un coste. La confirmación no reescribe el original y vale para el documento, revisión, cuenta, sesión y canal exactos (`bc3` o `public-link`). El adaptador web comprueba la vigencia antes de descargar o publicar; compartir también exige la verificación de correo.

La validación de C3a distingue unitarias de código de Rules, navegador y runtime nativo. No considerar este corte evidencia de interoperabilidad completa ni autorización de publicación.
