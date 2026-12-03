import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';

const mobile = 'apps/mobile';
const source = `${mobile}/src`;
let temp: string;
let overlay: string;

beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), 'bg018-downloads-test-'));
  overlay = execFileSync(process.execPath, ['scripts/bg018-downloads-qa.mjs'], {
    encoding: 'utf8',
    env: { TMPDIR: temp, TMP: temp, TEMP: temp },
  }).trim();
});

afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

it.each([`${source}/state/bindStore.ts`, `${source}/platform/polyfills.ts`])(
  'copia %s sin cambios para el runtime Expo QA',
  (file) => {
    const generated = join(overlay, file);
    expect(existsSync(generated)).toBe(true);
    expect(readFileSync(generated)).toEqual(readFileSync(file));
  },
);

it('carga los polyfills antes del router sin montar el bootstrap de la app', () => {
  const layout = readFileSync(join(overlay, mobile, 'app/_layout.tsx'), 'utf8');
  expect(layout.trim().split('\n')).toEqual([
    "import '../src/platform/polyfills';",
    "export { Stack as default } from 'expo-router';",
  ]);
  expect(existsSync(join(overlay, source, 'platform/bootstrap.ts'))).toBe(false);
});
