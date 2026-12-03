# BG-018 C2 · Evidencia de hojas protegidas

Base local: `budgenerator-candidata`, HEAD `44b7b13f264cee732e15cbcacf27c1070fd809ce`, con cambios previos ya presentes. Los deltas se aplican consecutivamente sobre **esa preimagen local**, no sobre un checkout limpio de HEAD ni encima del resultado final. El [plan del tramo](../../specs/plans/bg-018-protected-draft-sheets.md) recoge los límites de activación.

| Parche                   | Qué verifica                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `01-extraccion.patch`    | Cuerpos compartidos, wrappers ordinarios, rutas estáticas cerradas y seis pruebas de enrutamiento.         |
| `02-medios.patch`        | Vista previa sin partidas y bloqueo del guardado ante rechazo de cabecera (límite, CAS y callback previo). |
| `03-cableado-host.patch` | Permiso por hoja, scopes de foco independientes, edición por CAS y viaje completo sin segundo `status`.    |

`manifest.json` identifica los hashes y los comandos. La pérdida de ACK y el guardado protegido se prueban con helper, adaptador y core reales sobre puertos en memoria. Nada de esta evidencia representa un runtime conectado, Rules, disco ni un simulador/dispositivo. No hubo servicios, VM, build, egress ni commit.
