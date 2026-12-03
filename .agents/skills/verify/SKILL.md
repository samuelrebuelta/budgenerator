---
name: verify
description: Elige y ejecuta las comprobaciones de BudGenerator según los ficheros cambiados y registra solo resultados reales. Úsala antes de dar una tarea por cerrada, abrir una PR o actualizar el plan.
---

# Verificar un cambio

1. Identifica la rama base de la tarea o PR. Usa su referencia remota actualizada (por ejemplo, `origin/main` si ese es el destino), no un `main` local atrasado. Si la referencia falta o no puedes confirmar que esté actualizada, indica la limitación o pide confirmación de la base. Desde la raíz, sustituye `origin/main` por la referencia acordada y reúne los cambios confirmados, staged, unstaged y nuevos no ignorados:

   ```sh
   base=$(git merge-base HEAD origin/main) || exit 1
   {
     git diff --name-only "$base" HEAD
     git diff --cached --name-only
     git diff --name-only
     git ls-files --others --exclude-standard
   } | sort -u
   ```

2. Ejecuta siempre `pnpm lint`, `pnpm format:check` y `pnpm exec tsc -b`.
3. Si hay cambios en `src/**`, `packages/**`, `functions/src/**` o `tests/**/*.test.ts`, ejecuta `pnpm test` (Vitest: web y paquetes del workspace). Necesita las dependencias de `functions/` (`pnpm --dir functions install --frozen-lockfile`). Si cambia `apps/mobile/**` o un paquete compartido que consume la app, ejecuta también `pnpm --filter @bg/mobile typecheck` y `pnpm --filter @bg/mobile test` (Jest).
4. Si hay cambios en `firestore.rules`, `firestore.indexes.json` o `functions/**`, ejecuta `pnpm test:integration`, que levanta emuladores `demo-` con reglas, build de Functions y E2E. Si solo cambian las reglas, ejecuta antes `pnpm test:rules` dentro de `firebase emulators:exec`.
5. Si cambia la UI web, ejecuta los E2E afectados (`pnpm exec playwright test tests/e2e/<spec>`) y revisa en el navegador a 390 y 1440 px. Para UI nativa, toma los casos aplicables del [checklist de beta](../../../docs/specs/plans/bg-014-beta-checklist.md) y registra qué plataformas y dispositivos se probaron.
6. Si cambian docs o el comprobador de enlaces, ejecuta `pnpm docs:check`.
7. Para cerrar, ejecuta `pnpm build`.

Informa de cada comando con su resultado literal (n/total) y los fallos. Un fallo «conocido» no se acepta: se arregla o se registra como tarea en `docs/plan.md`.
