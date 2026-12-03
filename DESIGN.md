# Diseño de BudGenerator

**Modo Operate.** BudGenerator es una herramienta de trabajo para presupuestar y gestionar obra. Mantén la jerarquía, los patrones y la identidad existentes al cambiar un flujo. Prioriza que se lean importes y estados y que la próxima acción sea clara; en este modo no se redefine la identidad visual.

## Fuentes de verdad

- **Tema compartido:** [tokens.ts](packages/ui-tokens/src/tokens.ts). Usa roles semánticos para color, tipografía, espacios, radios y tamaños de control; no pongas colores hex ni medidas arbitrarias en pantallas. `pnpm theme` regenera [theme.generated.css](src/app/styles/theme.generated.css); no lo edites a mano.
- **Web/PWA:** [variables web](src/app/styles/tokens.css), [primitivas web](src/shared/ui/index.ts) y [patrones y responsive](docs/styles-and-responsive.md). Comprueba los dos lados de cada corte: **639/640 px** para tarjetas/tabla del editor y **800/801 px** para navegación inferior/lateral de la shell.
- **Móvil nativo:** [tema](apps/mobile/src/ui/theme.ts), [convenciones de plataforma](apps/mobile/src/ui/platform.ts), [primitivas nativas](apps/mobile/src/ui/index.ts) y [opciones de navegación](apps/mobile/src/navigation/options.tsx). Consulta [Diseño nativo](apps/mobile/README.md#diseño-nativo) para elegir el control y la presentación de cada plataforma.

## Al cambiar una pantalla

- Parte del flujo más parecido y reutiliza sus primitivas antes de crear variantes. Conserva los estados de carga, vacío, error y sin conexión cuando correspondan. Una acción en curso no equivale a una acción deshabilitada por permisos o validación; comunica el motivo sin depender solo del color.
- Da nombre accesible a controles e iconos interactivos. Verifica foco visible, orden de teclado, Escape y retorno de foco en diálogos web. En móvil, revisa que el teclado no tape campos ni acciones, y prueba con lector de pantalla y texto ampliado.
- **iOS:** vidrio solo en navegación y controles flotantes, nunca en contenido. Usa la superficie sólida de respaldo si no hay vidrio o están activos Reducir transparencia o Aumentar contraste. Área táctil mínima: **44 pt**.
- **Android:** usa patrones **Material 3** con los roles de marca y respeta los insets en **edge-to-edge**. Área táctil mínima: **48 dp**.
- **Alcance nativo v1:** tema claro, solo teléfono ([D9](docs/specs/BG-014-app-nativa.md)); Back predictivo desactivado en la [configuración de la app](apps/mobile/app.config.ts). No confundir la guía con evidencia de cumplimiento: las pruebas pendientes y cómo registrarlas están en el [checklist de beta](docs/specs/plans/bg-014-beta-checklist.md).
