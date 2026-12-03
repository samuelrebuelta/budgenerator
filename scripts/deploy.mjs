// Guarded deploy for BudGenerator.
//
//   node scripts/deploy.mjs <targets> [--project <alias>] [--full-checks] [--force] [--non-interactive]
//
// The browser suite (`pnpm test:integration`) runs in CI; production requires that
// the last CI run on main is green and belongs to the commit being deployed.
//
// targets: comma-separated list of hosting, rules, indexes, functions, or "all".
//          functions:deleteAccount is a standalone, production-only selector.
// alias:   a key of .firebaserc ("default" = production, "staging" = staging).
//
// Guardrails, in order: known targets and project, starter release, clean Git tree, production only
// from an up-to-date `main`, CI or local checks, functions build,
// web build with the target project's env, and a bundle check of the projectId.
import { spawnSync } from 'node:child_process';
import {
  loadBuildEnv,
  pendingLegalData,
  resolveProject,
  validateBuildEnv,
  verifyBundle,
} from './check-deploy.mjs';
import { validateStarterDeploy } from './check-starter-release.mjs';

const TARGETS = {
  hosting: 'hosting',
  rules: 'firestore:rules',
  indexes: 'firestore:indexes',
  functions: 'functions',
};
const DELETE_ACCOUNT = 'functions:deleteAccount';

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  console.log(`\n▶ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) fail(`Falló: ${command} ${args.join(' ')}`);
}

function output(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

const args = process.argv.slice(2);
const fullChecks = args.includes('--full-checks');
const firebaseFlags = args.filter((arg) => arg === '--force' || arg === '--non-interactive');
const requested = (args[0] ?? '').split(',').filter(Boolean);
const aliasIndex = args.indexOf('--project');
const alias = aliasIndex >= 0 ? args[aliasIndex + 1] : 'default';
const deleteAccountOnly = args[0] === DELETE_ACCOUNT;
if (
  requested.length === 0 ||
  (!deleteAccountOnly &&
    requested.some((target) => target !== 'all' && !Object.hasOwn(TARGETS, target)))
)
  fail(
    `Indica destinos válidos: ${Object.keys(TARGETS).join(', ')}, all o ${DELETE_ACCOUNT} solo.`,
  );
if (
  deleteAccountOnly &&
  (alias !== 'default' ||
    args.slice(1).some((arg, index) => {
      if (arg === '--project') return args[index + 2] !== 'default';
      if (arg === 'default') return args[index] !== '--project';
      return arg !== '--full-checks' && arg !== '--non-interactive';
    }))
)
  fail(`${DELETE_ACCOUNT} solo admite el proyecto default y no admite --force.`);
const targets = requested.includes('all') ? Object.keys(TARGETS) : requested;
const includesFunctions = deleteAccountOnly || targets.includes('functions');

const { projectId, mode } = await resolveProject(alias);
const buildEnv = loadBuildEnv(mode);
try {
  // Pin the validated default too: Vite must not pick up a different mode from another .env file.
  buildEnv.VITE_STARTER_RELEASE_MODE = validateStarterDeploy(buildEnv);
} catch (error) {
  fail(error.message);
}
const production = alias === 'default';
if (deleteAccountOnly && projectId !== 'budgenerator')
  fail(`${DELETE_ACCOUNT} solo se puede desplegar en budgenerator.`);
console.log(`Destino: ${projectId} (${alias}); objetivos: ${targets.join(', ')}.`);

// 1. Git state: never deploy uncommitted or unmerged code.
if (output('git', ['status', '--porcelain']) !== '')
  fail('El árbol de Git tiene cambios sin confirmar. Confirma o descarta antes de desplegar.');
let ciMatchesHead = false;
let ciError;
if (production) {
  const branch = output('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch !== 'main') fail(`Producción solo se despliega desde main (rama actual: ${branch}).`);
  run('git', ['fetch', '--quiet', 'origin', 'main']);
  const head = output('git', ['rev-parse', 'HEAD']);
  if (!head || head !== output('git', ['rev-parse', 'origin/main']))
    fail('main local no coincide con origin/main. Integra y publica antes de desplegar.');
  const ci = output('gh', [
    'run',
    'list',
    '--workflow',
    'ci.yml',
    '--branch',
    'main',
    '--event',
    'push',
    '--limit',
    '1',
    '--json',
    'conclusion,headSha',
  ]);
  if (ci === null)
    console.warn('⚠ No se pudo consultar la CI con gh; revisa el último run de main.');
  else {
    const [last] = JSON.parse(ci);
    if (last && last.headSha !== head) {
      ciError = 'El último run de CI no corresponde al commit que se va a desplegar.';
    } else {
      if (last?.conclusion !== 'success') fail('El último run de CI en main no está en verde.');
      ciMatchesHead = true;
    }
  }
}
if (deleteAccountOnly && !ciMatchesHead)
  fail(ciError ?? `${DELETE_ACCOUNT} exige la CI verde del SHA exacto de main.`);

// 2. Legal texts: producción los publica tal cual. Aviso, no bloqueo: la app aún no está en
// uso (decisión del propietario, 15-11-2026); volver a `fail` cuando haya usuarios reales.
if (production && targets.includes('hosting')) {
  const pending = await pendingLegalData();
  if (pending.length)
    console.warn(
      `\n⚠ Los textos legales tienen ${pending.length} datos sin rellenar (no bloquea):\n` +
        pending.map((item) => `  - ${item}`).join('\n') +
        '\nRellena LEGAL_HOLDER en src/pages/legal/legalContent.ts antes de usar la app con clientes reales.\n',
    );
}

// 3. Web env for the target project, validated before spending time on tests.
const env = targets.includes('hosting') ? buildEnv : undefined;
if (env) validateBuildEnv(env, projectId);

// 4. Tests and builds. Rules tests use the alternative emulator ports.
if (ciMatchesHead && !fullChecks) {
  console.log('Se omiten los checks locales cubiertos por la CI de este commit.');
} else {
  run('pnpm', ['lint']);
  run('pnpm', ['format:check']);
  run('pnpm', ['test']);
  run('pnpm', ['test:rules:emulator']);
  if (includesFunctions) run('pnpm', ['test:notifications:emulator']);
}
if (ciError) fail(ciError);

if (includesFunctions) run('pnpm', ['build:functions']);
if (env) {
  run('pnpm', ['build'], { env: { ...process.env, ...env } });
  const bundle = await verifyBundle(projectId, env);
  console.log(`Bundle verificado: ${bundle.files} ficheros JS apuntan a ${projectId}.`);
}

// 5. Deploy.
const only = deleteAccountOnly
  ? DELETE_ACCOUNT
  : targets.map((target) => TARGETS[target]).join(',');
run('pnpm', [
  'exec',
  'firebase',
  'deploy',
  '--project',
  projectId,
  '--only',
  only,
  ...firebaseFlags,
]);
console.log(`\n✔ Desplegado ${only} en ${projectId}.`);
