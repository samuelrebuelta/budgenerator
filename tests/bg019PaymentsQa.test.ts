import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createPaymentsQaFault } from '../scripts/bg019-payments-qa-fault';

const operationId = '742a4d10-d6f5-4e8a-b989-93786893ce22';
const movement = { id: '00000000000000000001', revision: 1, kind: 'receipt' };
const payload = { projectId: 'qa', operationId, baseCents: 500, vatCents: 0 };
const command = ['scripts/bg019-payments-qa.mjs', 'preflight', 'ios', 'on'];
const env = {
  APP_VARIANT: 'development',
  EXPO_NO_DOTENV: '1',
  EXPO_PUBLIC_BG019_PAYMENTS_DEMO: 'demo-bg019-payments',
  EXPO_PUBLIC_EMULATOR_HOST: '127.0.0.1',
  EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT: '58413',
  EXPO_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT: '58417',
  EXPO_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT: '58415',
};

const fakeKey = 'AIzaSyD3m0BudGeneratorEmulatorOnly00000';
const sourceProject = 'demo-budgenerator';
const appId = 'com.budgenerator.app.dev';
const android = {
  project_info: { project_id: sourceProject, storage_bucket: `${sourceProject}.appspot.com` },
  client: [
    {
      client_info: { android_client_info: { package_name: appId } },
      api_key: [{ current_key: fakeKey }],
    },
  ],
};
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>PROJECT_ID</key><string>${sourceProject}</string>
<key>BUNDLE_ID</key><string>${appId}</string>
<key>API_KEY</key><string>${fakeKey}</string>
<key>STORAGE_BUCKET</key><string>${sourceProject}.appspot.com</string>
</dict></plist>`;

function withFixture(run: (root: string, templates: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'bg019-harness-'));
  try {
    mkdirSync(join(root, 'scripts'));
    const templates = join(root, 'apps/mobile/firebase/development');
    mkdirSync(templates, { recursive: true });
    copyFileSync(command[0]!, join(root, command[0]!));
    copyFileSync('firebase.payments-test.json', join(root, 'firebase.payments-test.json'));
    run(root, templates);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

it.each([
  ['EXPO_NO_DOTENV', '0'],
  ['EXPO_NO_DOTENV', undefined],
  ['GOOGLE_SERVICES_PLIST', '/private/synthetic-override-marker'],
  ['GOOGLE_SERVICES_JSON', ''],
  ['EXPO_PUBLIC_FIREBASE_PROJECT_ID', 'synthetic-overridden-project'],
  ['BABEL_ENV', 'synthetic-overridden-transform'],
  ['FIREBASE_CONFIG', 'synthetic-config-marker'],
])('rechaza %s fuera del entorno nativo permitido antes de leer la plantilla', (key, value) => {
  withFixture((cwd) => {
    const vars: NodeJS.ProcessEnv = { ...env };
    if (value === undefined) delete vars[key];
    else vars[key] = value;
    for (const action of ['preflight', 'native-config']) {
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [command[0]!, action, 'ios', ...(action === 'preflight' ? ['on'] : [])],
        { cwd, env: vars, encoding: 'utf8' },
      );
      expect(status).toBe(1);
      expect(stdout).toBe('');
      expect(stderr).toContain(key);
      if (value && key !== 'EXPO_NO_DOTENV') expect(stderr).not.toContain(value);
    }
  });
});

it('genera solo desde los campos estructurales exactos del JSON de Android', () => {
  withFixture((cwd, templates) => {
    const run = (input: string) => {
      writeFileSync(join(templates, 'google-services.json'), input);
      return spawnSync(process.execPath, [command[0]!, 'native-config', 'android'], {
        cwd,
        env: { ...env, EXPO_PUBLIC_EMULATOR_HOST: '10.0.2.2' },
        encoding: 'utf8',
      });
    };
    const valid = run(JSON.stringify(android));
    expect(valid.status).toBe(0);
    expect(JSON.parse(valid.stdout).project_info.project_id).toBe('demo-bg019-payments');
    for (const fixture of [
      {
        ...android,
        decoy: sourceProject,
        project_info: { ...android.project_info, project_id: 'not-the-demo' },
      },
      {
        ...android,
        decoy: appId,
        client: [
          {
            ...android.client[0],
            client_info: { android_client_info: { package_name: 'fake.other' } },
          },
        ],
      },
      { ...android, client: [null] },
      { ...android, client: [...android.client, ...android.client] },
    ])
      expect(run(JSON.stringify(fixture)).status).toBe(1);
    const duplicated = JSON.stringify(android).replace(
      '"project_id":',
      '"project_id":"wrong-first","project_\\u0069d":',
    );
    expect(run(duplicated).status).toBe(1);
  });
});

it('genera solo desde un dict de plist plano, único y sin DTD alternativo ni entidades', () => {
  withFixture((cwd, templates) => {
    const run = (input: string) => {
      writeFileSync(join(templates, 'GoogleService-Info.plist'), input);
      return spawnSync(process.execPath, [command[0]!, 'native-config', 'ios'], {
        cwd,
        env,
        encoding: 'utf8',
      });
    };
    const valid = run(plist);
    expect(valid.status).toBe(0);
    expect(valid.stdout).toMatch(/<key>PROJECT_ID<\/key>\s*<string>demo-bg019-payments<\/string>/);
    for (const input of [
      plist.replace(
        `<string>${sourceProject}</string>`,
        `<string>wrong</string><!-- ${sourceProject} -->`,
      ),
      plist.replace(`<string>${appId}</string>`, `<string>wrong</string><!-- ${appId} -->`),
      plist.replace(`<string>${appId}</string>`, `<null/><!-- ${appId} -->`),
      plist.replace('</dict>', `<key>PROJECT_ID</key><string>${sourceProject}</string></dict>`),
      plist.replace('</dict>', '</dict><dict></dict>'),
      plist.replace('<plist', '<!DOCTYPE plist SYSTEM "file:///synthetic-forbidden"><plist'),
      plist.replace(`<string>${sourceProject}</string>`, '<string>&untrusted;</string>'),
    ])
      expect(run(input).status).toBe(1);
  });
});

it.each(['address', 'title', 'fuzzy', 'duplicate', 'proxy'])(
  'audita por Dirección exacta (fixture %s) con GET a loopback y sin volcar datos',
  (match) =>
    withFixture((cwd) => {
      const stub = join(cwd, 'fetch.mjs');
      writeFileSync(
        stub,
        `
      let ledgerReads = 0;
      let requests = 0;
      const variant = ${JSON.stringify(match)};
      const marker = 'BG019-QA-test';
      const name = 'projects/demo-bg019-payments/databases/(default)/documents/users/test-uid/projects/test-project';
      globalThis.fetch = async (target, options) => {
        requests++;
        const url = new URL(target);
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !['58413','58417'].includes(url.port) ||
            (options.method ?? 'GET') !== 'GET' || options.redirect !== 'error') throw Error('Transporte inseguro');
        if (url.pathname.endsWith('/accounts')) return Response.json({users: [{email: 'bg019-qa-test@example.test', localId: 'test-uid'}]});
        if (url.pathname.endsWith('/users/test-uid/projects')) {
          const fields = variant === 'title' ? {title: {stringValue: marker}} : {address: {stringValue: variant === 'fuzzy' ? marker + ' ' : marker}, title: {stringValue: 'irrelevant'}};
          return Response.json({documents: [{name, fields}, ...(variant === 'duplicate' ? [{name: name + '-2', fields}] : [])]});
        }
        if (variant !== 'address') throw Error('La selección inválida llegó al libro');
        ledgerReads++;
        if (url.pathname.endsWith('/paymentState/current')) return new Response(null, {status: 404});
        if (['paymentMovements','paymentOperations','paymentReversals'].some(key => url.pathname.endsWith('/' + key))) return Response.json({documents: []});
        throw Error('Ruta inesperada');
      };
      process.on('exit', () => {
        if (ledgerReads !== (variant === 'address' ? 4 : 0) || (variant === 'proxy' && requests !== 0)) process.exitCode = 7;
      });
    `,
      );
      const res = spawnSync(
        process.execPath,
        [
          '--import',
          stub,
          command[0]!,
          'audit',
          'bg019-qa-test@example.test',
          'test',
          'record',
          'before',
        ],
        {
          cwd,
          env: match === 'proxy' ? { HTTP_PROXY: 'http://synthetic-proxy.invalid' } : {},
          encoding: 'utf8',
        },
      );
      expect(res.status).toBe(match === 'address' ? 0 : 1);
      expect(res.stdout).not.toMatch(/test-uid|test-project|example\.test/);
      if (match === 'proxy') {
        expect(res.stderr).toContain('HTTP_PROXY');
        expect(res.stderr).not.toContain('synthetic-proxy.invalid');
      } else if (match !== 'address') expect(res.stderr).toContain('proyecto sintético único');
    }),
);

it('el preflight es local y no necesita emuladores; rechaza un flag o un endpoint inexacto', () => {
  expect(execFileSync(process.execPath, command, { env, encoding: 'utf8' })).toContain(
    'sin conexiones',
  );
  for (const change of [
    { EXPO_PUBLIC_BG019_PAYMENTS_DEMO: 'true' },
    { EXPO_PUBLIC_EMULATOR_HOST: '10.0.2.2' },
    { EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT: '9399' },
    { APP_VARIANT: 'preview' },
  ])
    expect(spawnSync(process.execPath, command, { env: { ...env, ...change } }).status).toBe(1);
});

it('el preflight Android admite OFF solo sin flag y ON solo con su host virtual', () => {
  const { EXPO_PUBLIC_BG019_PAYMENTS_DEMO: flag, ...withoutFlag } = env;
  const android = { ...withoutFlag, EXPO_PUBLIC_EMULATOR_HOST: '10.0.2.2' };
  const run = (mode: string, vars: NodeJS.ProcessEnv) =>
    spawnSync(process.execPath, [command[0]!, 'preflight', 'android', mode], { env: vars }).status;
  const on = { ...android, EXPO_PUBLIC_BG019_PAYMENTS_DEMO: flag };
  expect(run('off', android)).toBe(0);
  expect(run('off', on)).toBe(1);
  expect(run('on', on)).toBe(0);
  expect(run('on', { ...on, EXPO_PUBLIC_EMULATOR_HOST: '127.0.0.1' })).toBe(1);
});

it('oculta solo una respuesta SDK confirmada y obliga a repetir el UUID y payload antes de reenviar', async () => {
  const mark = vi.fn();
  const server = vi
    .fn()
    .mockRejectedValueOnce(new Error('prewrite challenge'))
    .mockResolvedValue({ data: { movement } });
  const fault = createPaymentsQaFault('recordProjectPayment', () => true, mark);
  await expect(fault('recordProjectPayment', server, payload)).rejects.toThrow(
    'prewrite challenge',
  );
  expect(mark).not.toHaveBeenCalled();
  await expect(fault('recordProjectPayment', server, payload)).rejects.toThrow(
    'BG019-QA: respuesta ocultada',
  );
  expect(server).toHaveBeenCalledTimes(2);
  await expect(fault('recordProjectPayment', server, { ...payload, vatCents: 1 })).rejects.toThrow(
    'BG019-QA: el reenvío no coincide',
  );
  expect(server).toHaveBeenCalledTimes(2);
  await expect(fault('recordProjectPayment', server, { ...payload })).resolves.toEqual({
    data: { movement },
  });
  expect(server).toHaveBeenCalledTimes(3);
  expect(mark.mock.calls.map(([event]) => event)).toEqual([
    'commit-ocultado',
    'reenvío-distinto',
    'reenvío-idéntico',
  ]);
});

it('no inyecta fallos si el gate está OFF, ni publica marcadores para consultas', async () => {
  const mark = vi.fn();
  const server = vi.fn().mockResolvedValue({ data: { movement } });
  const off = createPaymentsQaFault('voidProjectPayment', () => false, mark);
  const on = createPaymentsQaFault('voidProjectPayment', () => true, mark);
  await expect(off('voidProjectPayment', server, payload)).resolves.toEqual({ data: { movement } });
  await expect(on('getProjectPayments', server, payload)).resolves.toEqual({ data: { movement } });
  expect(mark).not.toHaveBeenCalled();
});
