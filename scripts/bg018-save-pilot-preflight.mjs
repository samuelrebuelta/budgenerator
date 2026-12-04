#!/usr/bin/env node
// BG-018 save pilot preflight (Release QA). Writes the descriptor read by
// `apps/mobile/bg018-save-pilot.cjs` only if:
//   1. the checkout is clean and HEAD is the commit being built;
//   2. a `Validate budgenerator` run for that exact SHA finished green;
//   3. the Firestore Rules released in `budgenerator` (control plane) are byte-identical to this
//      checkout's `firestore.rules` and contain the ordinary budget receipt.
// Usage: node scripts/bg018-save-pilot-preflight.mjs <uid> <new descriptor path outside the repo>
// GH_TOKEN must belong to the personal account; the Firebase CLI session reads the Rules.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, relative, resolve } from 'node:path';

const PROJECT = 'budgenerator';
const UID = /^[A-Za-z0-9]{20,128}$/;
const root = resolve(new URL('..', import.meta.url).pathname);

function fail(message) {
  console.error(`BG018 preflight: ${message}`);
  process.exit(1);
}
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

// `<uid>` writes a pilot descriptor for one account; `--all` a release descriptor for every account.
const [uid, output, ...extra] = process.argv.slice(2);
if (!uid || !output || extra.length)
  fail('indica el UID sintético (o --all) y una ruta de salida nueva.');
const forAll = uid === '--all';
if (!forAll && !UID.test(uid)) fail('el UID no tiene el formato de Firebase Auth sin tenant.');
const target = resolve(output);
const inside = relative(root, target);
if (!isAbsolute(output) || (!inside.startsWith('..') && !isAbsolute(inside)))
  fail('el descriptor debe escribirse fuera del repositorio con una ruta absoluta.');

if (git('status', '--porcelain', '--untracked-files=all') !== '')
  fail('el checkout tiene cambios sin confirmar.');
const sourceSha = git('rev-parse', 'HEAD');

const runs = JSON.parse(
  execFileSync(
    'gh',
    [
      'run',
      'list',
      '--repo',
      'samuelrebuelta/budgenerator',
      '--workflow',
      'ci.yml',
      '--commit',
      sourceSha,
      '--json',
      'headSha,status,conclusion',
    ],
    { cwd: root, encoding: 'utf8' },
  ),
);
if (!runs.some((run) => run.headSha === sourceSha && run.conclusion === 'success'))
  fail(`no hay una CI verde para ${sourceSha}.`);

const localRules = readFileSync(resolve(root, 'firestore.rules'), 'utf8');
if (!localRules.includes('match /ordinaryBudgetReceipts/{id}'))
  fail('las Rules del checkout no contienen el recibo del alta ordinaria.');
const rulesSha = createHash('sha256').update(localRules, 'utf8').digest('hex');

process.env.GOOGLE_CLOUD_QUOTA_PROJECT ??= PROJECT;
const require = createRequire(resolve(root, 'package.json'));
const { requireAuth } = require('firebase-tools/lib/requireAuth');
const rules = require('firebase-tools/lib/gcp/rules');
await requireAuth({});
const released = await rules.getLatestRulesetName(PROJECT, 'cloud.firestore');
const files = await rules.getRulesetContent(released);
if (files.length !== 1) fail('el ruleset activo no tiene un único fichero.');
const activeSha = createHash('sha256').update(files[0].content, 'utf8').digest('hex');
if (activeSha !== rulesSha)
  fail(`las Rules activas (${activeSha}) no coinciden con las del checkout (${rulesSha}).`);

const descriptor = forAll
  ? { version: 2, audience: 'all', firebaseProjectId: PROJECT, sourceSha, rulesSha }
  : { version: 1, uid, firebaseProjectId: PROJECT, sourceSha, rulesSha };
writeFileSync(target, `${JSON.stringify(descriptor)}\n`, { flag: 'wx', mode: 0o600 });
console.log(
  `BG018 preflight: descriptor ${forAll ? 'de release (todas las cuentas)' : 'de piloto'} escrito para ${sourceSha} con Rules ${rulesSha}.`,
);
