#!/usr/bin/env node
// Comprueba enlaces Markdown relativos rotos y que cada spec declare su estado.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).replace(
  /\r?\n$/,
  '',
);
const rootDocs = ['AGENTS.md', 'CLAUDE.md', 'DESIGN.md', 'README.md'];
const skip = /(^|\/)(archive|testing-evidence|analysis)(\/|$)/;
const privateDocs = new Set(['docs/testing-access.local.md']);
const candidates = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...rootDocs, 'docs/'],
  { cwd: root, encoding: 'utf8' },
).split('\0');

// Comprueba cada componente antes de acceder al siguiente: lstat del fichero solo no basta.
function statWithinRepo(path) {
  const inside = relative(root, path);
  if (isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`)) return;
  const parts = inside ? inside.split(sep) : [];
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return;
    if (index === parts.length - 1) return stat;
    if (!stat.isDirectory()) return;
  }
  return lstatSync(root);
}

const files = [...new Set(candidates)]
  .sort()
  .filter(
    (file) =>
      (rootDocs.includes(file) || (file.startsWith('docs/') && file.endsWith('.md'))) &&
      !skip.test(file) &&
      !privateDocs.has(file) &&
      !file.endsWith('.local.md') &&
      statWithinRepo(resolve(root, file))?.isFile(),
  );

const errors = [];
const linkPattern = /\[[^\]]*\]\(([^)\s]+)\)/g;
for (const file of files) {
  const path = resolve(root, file);
  const text = readFileSync(path, 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const [, target] of text.matchAll(linkPattern)) {
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const clean = decodeURIComponent(target.split('#')[0]).replace(/:\d+(-\d+)?$/, '');
    if (!clean) continue;
    if (!statWithinRepo(resolve(dirname(path), clean)))
      errors.push(`${file}: enlace roto → ${target}`);
  }
  if (/^docs\/specs\/(?!README|_template|plans\/)[^/]+\.md$/.test(file)) {
    if (!/^(Estado|\*\*Estado)/m.test(text)) errors.push(`${file}: falta la línea «Estado:»`);
  }
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  console.error(`\n${errors.length} problema(s) de documentación.`);
  process.exit(1);
}
console.log(`Documentación correcta (${files.length} ficheros).`);
