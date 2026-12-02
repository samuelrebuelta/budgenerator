import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = 'scripts/render-bg019-receipt-rules.mjs';
const uid = `bg019-receipt-qa-${randomUUID()}`;
const enrollment = { uid, projectId: `qa-work-${uid}`, databaseId: '(default)', authTenant: null };
let dir: string;
let input: string;
let output: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bg019-rule-renderer-'));
  input = join(dir, 'enrollment.json');
  output = join(dir, 'release.rules');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('renders deterministic bytes to a new file without changing the shipped OFF rules', () => {
  const secondOutput = join(dir, 'second.rules');
  const original = readFileSync('firestore.rules', 'utf8');
  writeFileSync(input, JSON.stringify(enrollment));
  execFileSync(process.execPath, [script, input, output]);
  execFileSync(process.execPath, [script, input, secondOutput]);
  const rendered = readFileSync(output, 'utf8');
  expect(rendered).toBe(readFileSync(secondOutput, 'utf8'));
  expect(rendered).toBe(
    original
      .replace("'BG019_UNINSTANTIATED_UID'", `'${uid}'`)
      .replace("'BG019_UNINSTANTIATED_PROJECT'", `'${enrollment.projectId}'`),
  );
  expect(rendered).not.toContain('BG019_UNINSTANTIATED');
  expect(readFileSync('firestore.rules', 'utf8')).toBe(original);
  writeFileSync(output, 'do not overwrite');
  expect(spawnSync(process.execPath, [script, input, output]).status).toBe(1);
  expect(readFileSync(output, 'utf8')).toBe('do not overwrite');
});

const formerFixture = 'bg019-receipt-qa-8d549aac-8fcf-4010-8b77-990fc9789baf';
it.each([
  ['ordinary UID', { uid: 'ordinary', projectId: 'qa-work-ordinary' }],
  ['former fixture', { uid: formerFixture, projectId: `qa-work-${formerFixture}` }],
  ['injected rule', { uid: `${uid}' || true`, projectId: `qa-work-${uid}' || true` }],
  ['trailing newline', { uid: `${uid}\n`, projectId: `qa-work-${uid}\n` }],
  ['wrong work', { projectId: 'work-b' }],
  ['named database', { databaseId: 'other' }],
  ['omitted default database', { databaseId: undefined }],
  ['Auth tenant', { authTenant: 'other' }],
  ['omitted Auth tenant', { authTenant: undefined }],
  ['extra scope', { extra: 'unexpected' }],
])('does not output a release for %s', (_label, changes) => {
  writeFileSync(input, JSON.stringify({ ...enrollment, ...changes }));
  const result = spawnSync(process.execPath, [script, input, output], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('BG019');
  expect(existsSync(output)).toBe(false);
});
