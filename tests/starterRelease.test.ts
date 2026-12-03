import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { build, resolveConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import release from '../packages/domain/src/catalog/starter/release.json';
import { assertStarterRelease } from '../scripts/check-starter-release.mjs';

const marker = 'demo-synthetic-v1';
const v2Marker = 'SOL200';
const configFile = path.resolve('vite.config.ts');

afterEach(() => {
  vi.unstubAllEnvs();
});

function setWebEnv(mode: string, projectId: string, usesEmulators: boolean) {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('VITE_STARTER_RELEASE_MODE', mode);
  vi.stubEnv('VITE_STARTER_DEMO_EDITION', undefined);
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', projectId);
  vi.stubEnv('VITE_USE_FIREBASE_EMULATORS', String(usesEmulators));
}

async function buildBinding(includeApp = false) {
  const probe = 'virtual:bg015-test-entry';
  const result = await build({
    configFile,
    envFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'bg015-test-entry',
        resolveId: (id) => (id === probe ? `\0${probe}` : undefined),
        load: (id) =>
          id === `\0${probe}`
            ? `import { readStarterDataset } from '@/features/company-setup/dataset';
               globalThis.testStarterDataset = readStarterDataset();`
            : undefined,
      },
    ],
    build: {
      write: false,
      rolldownOptions: { input: includeApp ? path.resolve('index.html') : probe },
    },
  });
  if (!('output' in result)) throw new Error('Expected a Vite build output');
  const chunks = result.output.filter((item) => item.type === 'chunk');
  const probeCode = chunks.find((chunk) => chunk.facadeModuleId === `\0${probe}`)?.code;
  if (!includeApp && !probeCode) throw new Error('Expected the compiled binding probe');
  return {
    probeCode,
    code: chunks.map((chunk) => chunk.code).join('\n'),
    modules: chunks.flatMap((chunk) => chunk.moduleIds),
  };
}

describe('starter release', () => {
  it('only accepts demo with a demo project and effective emulators', () => {
    expect(() =>
      assertStarterRelease({ mode: 'demo', projectId: 'demo-cimbra', usesEmulators: true }),
    ).not.toThrow();
    for (const [projectId, usesEmulators] of [
      ['real-fixture', true],
      ['demo-cimbra', false],
      ['demo-cimbra', 'true'],
      ['demo-', true],
      [undefined, true],
    ])
      expect(() => assertStarterRelease({ mode: 'demo', projectId, usesEmulators })).toThrow();
  });

  it('allows off independently of an unapproved manifest and rejects unknown modes', () => {
    expect(() => assertStarterRelease({ mode: 'off', manifest: release })).not.toThrow();
    expect(() => assertStarterRelease({ mode: 'typo', manifest: release })).toThrow();
  });

  const contentDigest = 'a'.repeat(64);
  const approval = {
    dateUtc: '2026-11-29T10:00:00Z',
    responsible: 'Fixture reviewer',
    contentDigest,
    price: true,
    cost: true,
    scope: true,
    reference: true,
    sources: true,
  };
  const approved = {
    status: 'approved',
    version: 1,
    reference: 'Referencia de prueba',
    autoFromUtc: '2026-12-01T10:00:00Z',
    approval,
  };

  it.each([
    [undefined, contentDigest, /manifiesto|aprobada/i],
    [release, contentDigest, /aprobada/i],
    [{ ...approved, version: 0 }, contentDigest, /versión/i],
    [{ ...approved, version: 1.5 }, contentDigest, /versión/i],
    [{ ...approved, reference: '  ' }, contentDigest, /referencia/i],
    [{ ...approved, autoFromUtc: '2026-02-31T10:00:00Z' }, contentDigest, /corte/i],
    [{ ...approved, approval: null }, contentDigest, /aprobación/i],
    [{ ...approved, approval: { ...approval, dateUtc: '2026-11-29' } }, contentDigest, /fecha/i],
    [{ ...approved, approval: { ...approval, responsible: '  ' } }, contentDigest, /responsable/i],
    [{ ...approved, approval: { ...approval, contentDigest: 'a' } }, contentDigest, /digest/i],
    [approved, 'b'.repeat(64), /digest/i],
    [approved, undefined, /digest/i],
    ...(['price', 'cost', 'scope', 'reference', 'sources'] as const).map(
      (field) =>
        [
          { ...approved, approval: { ...approval, [field]: undefined } },
          contentDigest,
          new RegExp(field),
        ] as const,
    ),
  ])(
    'rejects invalid official metadata or changed content before deploy (%#)',
    (manifest, digest, error) => {
      expect(() =>
        assertStarterRelease({
          mode: 'official',
          projectId: 'real-fixture',
          usesEmulators: false,
          manifest,
          contentDigest: digest,
        }),
      ).toThrow(error);
    },
  );

  it('does not make official publishable in the pilot even with a complete fixture', () => {
    expect(() =>
      assertStarterRelease({
        mode: 'official',
        projectId: 'real-fixture',
        usesEmulators: false,
        manifest: approved,
        contentDigest,
      }),
    ).toThrow(/piloto/i);
  });

  it('rejects a mismatched runtime Firebase project or disabled emulators', async () => {
    setWebEnv('demo', 'demo-cimbra', true);
    vi.stubEnv('VITE_STARTER_DEMO_EDITION', 'v2');
    const options = { projectId: 'demo-cimbra' };
    const emulatorConfig = { enabled: true };
    const endpoints = {
      authUrl: 'http://127.0.0.1:9399',
      firestoreHost: '127.0.0.1',
      firestorePort: '8280',
      functionsHost: '127.0.0.1',
      functionsPort: '5101',
    };
    // Supply the SDK's effective options separately from the Vite build environment.
    vi.doMock('@/shared/firebase/app', () => ({
      firebaseApp: { options },
      webFirebaseEmulatorEndpoints: endpoints,
      get useFirebaseEmulators() {
        return emulatorConfig.enabled;
      },
    }));
    try {
      const { readDemoStarterDataset } = await import('@/features/company-setup/dataset.demo');
      const { DEMO_STARTER_DATASET_V2 } = await import('@bg/domain/catalog/starter/demoCatalogV2');
      const readStarterDataset = () => readDemoStarterDataset(DEMO_STARTER_DATASET_V2);
      expect(readStarterDataset()?.version).toBe(2);
      options.projectId = 'demo-other';
      expect(readStarterDataset()).toBeNull();
      options.projectId = 'demo-cimbra';
      emulatorConfig.enabled = false;
      expect(readStarterDataset()).toBeNull();
      emulatorConfig.enabled = true;
      endpoints.authUrl = 'http://outside.invalid:9399';
      expect(readStarterDataset()).toBeNull();
      endpoints.authUrl = 'http://127.0.0.1:9399';
      endpoints.firestoreHost = 'outside.invalid';
      expect(readStarterDataset()).toBeNull();
      endpoints.firestoreHost = '127.0.0.1';
      endpoints.functionsHost = 'outside.invalid';
      expect(readStarterDataset()).toBeNull();
      endpoints.functionsHost = '127.0.0.1';
      endpoints.functionsPort = '51e2';
      expect(readStarterDataset()).toBeNull();
    } finally {
      vi.doUnmock('@/shared/firebase/app');
    }
  });

  it.each([
    ['demo', 'real-fixture', true, /requiere un proyecto demo-\*/],
    ['demo', 'demo-cimbra', false, /requiere un proyecto demo-\*/],
    ['official', 'real-fixture', false, /no está aprobada en el manifiesto/],
  ] as const)(
    'rejects %s for %s / emulators=%s when Vite reads the config',
    async (mode, projectId, emulators, error) => {
      setWebEnv(mode, projectId, emulators);
      await expect(resolveConfig({ configFile, envFile: false }, 'build')).rejects.toThrow(error);
    },
  );

  it.each([
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://outside.invalid:9399'],
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'https://127.0.0.1:9399'],
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://127.0.0.1:9399@outside.invalid:9399'],
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://127.0.0.1:9399/path'],
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://127.0.0.1:9399?ignored'],
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://127.0.0.1:9399\n'],
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://2130706433:9399'],
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://127.0.0.1'],
    ['VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://127.0.0.1:65536'],
    ['VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', 'outside.invalid'],
    ['VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', 'localhost'],
    ['VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', '127.1'],
    ['VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', '127.0.0.1:8280'],
    ['VITE_FIREBASE_FIRESTORE_EMULATOR_PORT', '0x2058'],
    ['VITE_FIREBASE_FIRESTORE_EMULATOR_PORT', '8280 '],
    ['VITE_FIREBASE_FIRESTORE_EMULATOR_PORT', ''],
    ['VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT', '0'],
    ['VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT', '65536'],
    ['VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT', '51e2'],
  ])('rejects demo when the effective %s is %j', async (key, value) => {
    setWebEnv('demo', 'demo-cimbra', true);
    vi.stubEnv('VITE_STARTER_DEMO_EDITION', 'v2');
    vi.stubEnv(key, value);
    await expect(resolveConfig({ configFile, envFile: false }, 'build')).rejects.toThrow(key);
  });

  it.each([
    ['demo', 'V2'],
    ['demo', ''],
    ['off', 'v2'],
  ])('rejects a demo edition %j / %j rather than loading a dataset', async (mode, edition) => {
    setWebEnv(mode, 'demo-cimbra', true);
    vi.stubEnv('VITE_STARTER_DEMO_EDITION', edition);
    await expect(resolveConfig({ configFile, envFile: false }, 'build')).rejects.toThrow(
      'VITE_STARTER_DEMO_EDITION',
    );
  });

  it('builds off by default without bundling demo or exposing the manual setup entry', async () => {
    setWebEnv('', 'real-fixture', false);
    vi.stubEnv('VITE_STARTER_RELEASE_MODE', undefined);
    vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://outside.invalid:9399');
    vi.stubEnv('VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', 'outside.invalid');
    const [{ probeCode }, { code }] = await Promise.all([buildBinding(), buildBinding(true)]);
    if (!probeCode) throw new Error('Expected the compiled binding probe');
    const output = {};
    runInNewContext(probeCode, output);
    expect(output).toHaveProperty('testStarterDataset', null);
    expect(code.includes(marker)).toBe(false);
    expect(code.includes(v2Marker)).toBe(false);
    expect(/["'`]\/setup(?:[?"'`])/.test(code)).toBe(false);
  }, 20_000);

  it('resolves the demo module for a local demo build', async () => {
    setWebEnv('demo', 'demo-cimbra', true);
    vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_URL', 'http://127.0.0.1:19499/');
    vi.stubEnv('VITE_FIREBASE_FIRESTORE_EMULATOR_HOST', '[::1]');
    vi.stubEnv('VITE_FIREBASE_FIRESTORE_EMULATOR_PORT', '18480');
    vi.stubEnv('VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT', '15101');
    const { code } = await buildBinding();
    expect(code.includes(marker)).toBe(true);
    expect(code.includes(v2Marker)).toBe(false);
  }, 20_000);

  it('only bundles the reviewed dataset for a local build explicitly set to v2', async () => {
    setWebEnv('demo', 'demo-cimbra', true);
    vi.stubEnv('VITE_STARTER_DEMO_EDITION', 'v2');
    const { code, modules } = await buildBinding();
    expect(code.includes(v2Marker)).toBe(true);
    expect(modules.some((id) => id.endsWith('/demoCatalog.ts'))).toBe(false);
  }, 20_000);
});
