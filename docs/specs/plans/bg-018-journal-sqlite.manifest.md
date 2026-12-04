# Manifiesto · BG-018: journal SQLite, binding de host y D3

**Estado:** host verificado; capacidad nativa **OFF**, sin aprovisionamiento en la app. Continuación del [corte de core](bg-018-journal-core.manifest.md).

- Destino `budgenerator-candidata`; origen de solo lectura `budgenerator-qa-integral-fork`; HEAD común `44b7b13f264cee732e15cbcacf27c1070fd809ce`. Se tomaron solo estos seis ficheros/hunks y se cotejaron los snapshots al aplicar y al cerrar. `—` indica un fichero que no existía en el destino. SHA-256 de contenido:

| Ruta permitida | Preimagen candidata | Snapshot del fork | Resultado |
| --- | --- | --- | --- |
| `apps/mobile/src/platform/sqliteBudgetCreationJournalExpo.ts` | — | `89aab32410352fbb1f3dba560bccb06a1bb67f65edfe1b66618e39f0a248ba8c` | Igual al fork |
| `apps/mobile/src/platform/sqliteBudgetCreationJournalStorage.ts` | — | `c2c733b3b65759dcb0e4ee2dc0045b35028177a1072e6261ee1ffd640de2a988` | `7244712e88f0ce2e907f7cac5bbd36902859013ca1c64a858b787af39a5494ea` |
| `apps/mobile/tests/sqliteBudgetCreationJournalExpo.test.ts` | — | `4b4e64b8965742541153f1db027ddeb65e70afbfb610a6572899bb270f742f09` | Igual al fork |
| `tests/sqliteBudgetCreationJournal.test.ts` | — | `790c01b27d97f93b62341137cbb1ffb16aa024dec916f4368cc737be6907256b` | `34065fb30ee17608cfc86564f56f91bb89e06153996b578c82ef66bee3a47052` |
| `apps/mobile/package.json` | `6eae2fb361332c95f24bedc616e8d322b73adf711b67d7c7d2a68d504622e7b1` | `e2c080c500669e52fd6722a352f1851b4618e3f65cd75bd951ea95926af0229d` | Igual al fork |
| `pnpm-lock.yaml` | `738df55c10ac2e9a2711ff14d062e54a0a66200bf0949791b78e89198996b675` | `e6edc4ab41810e2006262b3a7beee7984baa1f54a11d0789360ccb7b1824c042` | Igual al fork |

- Instalación local `pnpm install --offline --frozen-lockfile --ignore-scripts --filter '@bg/mobile...'`: solo `expo-sqlite@58.0.17` y `await-lock@2.2.2`, ambos reutilizados. Sin descargas, actualizaciones ajenas, plugins, arnés, entitlements, variables de entorno de producto ni cambios en Functions. `LoginPage.tsx` (`bf08dbe8498f55d416e208f91854dd9533561db89dfae6a05af561f22d90ecbe`), su test, el E2E existente y `firestore.rules` (`66068ff751e6d7ccf3f0840d5e1e4ad5cb0a136f2cfcf6e785ab60db8fa181ae`) quedan byte a byte iguales a la preimagen.

## Composición y contrato

- `budgetCreationBinding.ts` (SHA-256 `77cdf188b3c8e6cf4a6ec87e3e555ebdf84e3faed3495a4acd3c26689e26612d`) conecta `createBudgetStore` con el SQLite transaccional. `DraftStorage` recibe el UID explícito. El binding solo usa SQLite para altas ordinarias; las otras claves siguen con su adaptador existente. No hay fallback a MMKV para altas cuando el binding está montado, ni se consultan o migran copias de prefijos truncados.
- Una sola transacción coteja/revisa la copia editable al preparar; el envío solo sale tras COMMIT y revalidación de época y sesión. La limpieza de ambas copias también es atómica y exige la misma revisión. A2, `NO_WRITE`, COMMIT ambiguo y raíz ausente conservan el intento/copia sin otro envío. En particular, el `NO_WRITE` de un despacho preparado no retira automáticamente ese intento: abrir una política de retiro seguro es posterior; C1 sin binding conserva su semántica.
- `stores.ts` y `sessionReset.ts` comparten la misma capacidad opcional, ausente de fábrica. No se carga Expo SQLite en ese recorrido, no se abre una base ni se activa una cuenta. D3 usa solo el UID saliente y deja un marcador de época sin payload; una purga pendiente bloquea el acceso y se puede completar al repetir D3. El error no impide intentar el cierre de sesión.

## Evidencia y pendientes

- Vitest focal: 171 pasan en cinco ficheros, separando el RED de plataforma. Incluye SQLite real en archivo temporal (`node:sqlite`), BC3 importado desde el fixture del repo, repositorio canónico sobre Firestore en memoria y reapertura de otra conexión. En 3/3 confirma exactamente el ID anterior, sin consultar cuota ni repetir el transporte. No es evidencia sobre el VFS o las exclusiones de Expo en dispositivo.
- Vitest global: 1629 pasan, 4 se omiten, falla solo el RED ordinario sin binding. No se cambió, saltó ni marcó como fallo esperado ese caso. Jest: 55 suites, 670 pasan. Tipos web/paquetes y móvil, lint, formato y validación de documentación también pasan. No se usaron puertos, emuladores, AVD, simuladores ni builds nativas.
- Antes de montar en móvil: obtener ubicación nativa verificada y excluida, decidir aprovisionamiento explícito y lifecycle de cuenta/época, completar el tratamiento de recursos y reconexión ante commit ambiguo, resolver la coexistencia con borradores MMKV previos y probar los consumidores de apertura y sustitución. Validar kill/reapertura, copia de seguridad/transferencia y temporales de SQLite en dispositivo. Web sigue sin almacenamiento duradero; C2 protegido y el límite agregado duradero de todos los slots siguen siendo cortes separados.
