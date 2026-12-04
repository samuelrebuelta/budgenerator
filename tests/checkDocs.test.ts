import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/check-docs.mjs', import.meta.url));
const brokenLink = '[Fixture](missing-fixture.md)\n';
let sandbox: string;
let repo: string;

function git(...args: string[]) {
  execFileSync('git', args, { cwd: repo });
}

function write(file: string, text = brokenLink) {
  const path = resolve(repo, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function checkDocs() {
  const result = spawnSync(process.execPath, [script], { cwd: repo, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'bg-check-docs-'));
  repo = join(sandbox, 'repo');
  mkdirSync(repo);
  git('init', '--quiet');
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

describe('docs:check', () => {
  it('does not read untracked files ignored by Git', () => {
    write('.gitignore', '/docs/ignored.md\n');
    write('docs/ignored.md');

    expect(checkDocs()).toMatchObject({ status: 0, stderr: '' });
  });

  it('does not read the private access note even if it is in the index', () => {
    write('.gitignore', '/docs/testing-access.local.md\n');
    write('docs/testing-access.local.md');
    git('add', '-f', 'docs/testing-access.local.md');

    expect(checkDocs()).toMatchObject({ status: 0, stderr: '' });
  });

  it('does not read other local Markdown notes even without an ignore rule', () => {
    write('docs/specs/draft.local.md');

    expect(checkDocs()).toMatchObject({ status: 0, stderr: '' });
  });

  it('limits inputs to the exact root documents and the docs subtree', () => {
    write('README.md/nested.md');
    write('docs-extra/other.md');
    write('docs/archive/old.md');
    write('docs/testing-evidence/log.md');
    write('docs/analysis/notes.md');
    git('add', '.');

    expect(checkDocs()).toMatchObject({ status: 0, stderr: '' });
  });

  it('does not read symlinked Markdown candidates, including links inside the repo', () => {
    write('../external.md');
    write('internal.md');
    mkdirSync(join(repo, 'docs'));
    symlinkSync(join(sandbox, 'external.md'), join(repo, 'docs/external.md'));
    symlinkSync(join(repo, 'internal.md'), join(repo, 'README.md'));
    git('add', 'docs/external.md');

    expect(checkDocs()).toMatchObject({ status: 0, stderr: '' });
  });

  it.each(['docs', 'docs/specs'])('does not read indexed files under a symlinked %s', (folder) => {
    write(`${folder}/note.md`);
    git('add', folder);
    write('../external/note.md');
    rmSync(join(repo, folder), { recursive: true });
    symlinkSync(join(sandbox, 'external'), join(repo, folder), 'dir');

    expect(checkDocs()).toMatchObject({ status: 0, stderr: '' });
  });

  it('rejects links that escape the repository directly or through a symlink', () => {
    write('../external/fixture.txt', 'fixture\n');
    symlinkSync(join(sandbox, 'external'), join(repo, 'linked'), 'dir');
    write('README.md', '[Direct](../external/fixture.txt)\n[Symlink](linked/fixture.txt)\n');

    const result = checkDocs();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('README.md: enlace roto → ../external/fixture.txt');
    expect(result.stderr).toContain('README.md: enlace roto → linked/fixture.txt');
  });

  it('checks tracked root docs using their working-tree contents', () => {
    write('README.md', '# Fixture\n');
    git('add', 'README.md');
    write('.gitignore', '/README.md\n');
    write('README.md');

    expect(checkDocs()).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('README.md: enlace roto → missing-fixture.md'),
    });
  });

  it('checks links in the root design map before it is added to Git', () => {
    write('DESIGN.md');

    expect(checkDocs()).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('DESIGN.md: enlace roto → missing-fixture.md'),
    });
  });

  it('checks links and status in new, untracked specs', () => {
    const spec = 'docs/specs/BG-999 nueva.md';
    write(spec, `${brokenLink}[Valid](../../fixtures/example.txt#fixture)\n`);
    write('fixtures/example.txt', 'fixture\n');

    const result = checkDocs();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${spec}: enlace roto → missing-fixture.md`);
    expect(result.stderr).toContain(`${spec}: falta la línea «Estado:»`);
    expect(result.stderr).not.toContain('example.txt');

    write(spec, 'Estado: Propuesta\n[Valid](../../fixtures/example.txt#fixture)\n');
    expect(checkDocs()).toMatchObject({ status: 0, stderr: '' });
  });
});
