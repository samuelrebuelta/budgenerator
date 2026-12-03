import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const mobile = 'apps/mobile';
const module = `${mobile}/modules/bg-bc3-downloads`;
const bridge = `${module}/android/src/main/java/com/budgenerator/bg018/downloads/DownloadsModule.kt`;
const reviewed = 'fec17e2696e8858a94829519909dd90bc99288fe7cd39babeec7209728e0152d';
const gate = 'const val enabled = false';
const original = readFileSync(join(root, bridge), 'utf8');
const digest = createHash('sha256').update(original).digest('hex');

if (
  process.argv.length !== 2 ||
  process.env.EAS_BUILD ||
  process.env.EAS_BUILD_PROFILE ||
  process.env.CI ||
  process.env.BG018_SQLITE_JOURNAL_QA ||
  (process.env.APP_VARIANT && process.env.APP_VARIANT !== 'development') ||
  digest !== reviewed ||
  original.split(gate).length !== 2
) {
  throw new Error(
    'El overlay requiere ejecución local y el módulo Kotlin OFF revisado, sin cambios.',
  );
}

const temp = realpathSync(tmpdir());
const local = relative(root, temp);
if (local !== '..' && !local.startsWith(`..${sep}`))
  throw new Error('TMPDIR debe estar fuera de la candidata.');
const scratch = mkdtempSync(join(temp, 'bg018-downloads-expo-qa-'));
const copy = (path) => {
  const to = join(scratch, path);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(join(root, path), to, {
    recursive: true,
    filter: (from) =>
      !/(^|\/)(?:node_modules|\.gradle|build|dist|\.expo)(\/|$)/.test(relative(root, from)),
  });
};
const write = (path, text) => {
  const to = join(scratch, path);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, text);
};

try {
  [
    'package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    'patches',
    ...['app-core', 'domain', 'firebase-api', 'ui-tokens'].flatMap((name) => [
      `packages/${name}/package.json`,
      `packages/${name}/src`,
    ]),
    `${mobile}/package.json`,
    `${mobile}/assets/fonts`,
    `${mobile}/plugins/withAndroidMaterial3Theme.js`,
    `${mobile}/src/ui`,
    `${mobile}/src/state/bindStore.ts`,
    `${mobile}/src/platform/polyfills.ts`,
    `${mobile}/qa/bc3-downloads.tsx`,
    `${mobile}/src/features/bc3-export/Bc3CopyAction.tsx`,
    `${mobile}/src/features/bc3-export/binding.ts`,
    ...['', 'Android', 'Binding', 'Ios', 'Registry', 'Runtime'].map(
      (name) => `${mobile}/src/platform/bc3Copy${name}.internal.ts`,
    ),
    module,
  ].forEach(copy);
  write(bridge, original.replace(gate, 'const val enabled = true // TEMP: Android QA only'));
  write(`${mobile}/app/index.tsx`, "export { default } from '../qa/bc3-downloads';\n");
  // Match the native layout's first import on Hermes, but do not load the app bootstrap.
  write(
    `${mobile}/app/_layout.tsx`,
    "import '../src/platform/polyfills';\nexport { Stack as default } from 'expo-router';\n",
  );
  write(
    `${mobile}/metro.config.js`,
    `const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
config.resolver.resolveRequest = (context, name, platform) => {
  try {
    return context.resolveRequest(context, name, platform);
  } catch (error) {
    if (!name.startsWith('.') || !name.endsWith('.js')) throw error;
    return context.resolveRequest(context, name.slice(0, -3), platform);
  }
};
module.exports = config;
`,
  );
  const manifest = JSON.parse(readFileSync(join(scratch, mobile, 'package.json'), 'utf8'));
  manifest.expo = {
    ...manifest.expo,
    autolinking: {
      android: {
        exclude: Object.keys(manifest.dependencies).filter((name) =>
          name.startsWith('@react-native-firebase/'),
        ),
      },
    },
  };
  write(`${mobile}/package.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  write(
    `${mobile}/app.config.js`,
    `if (process.env.EAS_BUILD || process.env.EAS_BUILD_PROFILE || process.env.BG018_DOWNLOADS_LOCAL_QA !== '1') {
  throw new Error('Overlay BC3 solo para QA Android local.');
}
module.exports = {
  name: 'BudGenerator Descargas QA', slug: 'budgenerator-downloads-qa', scheme: 'budgenerator-downloads-qa',
  platforms: ['android'], version: '0.1.0', userInterfaceStyle: 'light', updates: { enabled: false },
  android: { package: 'com.budgenerator.app.dev.downloadsqa', predictiveBackGestureEnabled: false },
  plugins: ['expo-router', 'expo-dev-client', ['./plugins/withAndroidMaterial3Theme.js'],
    ['expo-build-properties', { android: { kotlinVersion: '2.3.20' } }],
    ['expo-font', { fonts: ['Manrope-Regular', 'Manrope-Medium', 'Manrope-SemiBold', 'Manrope-Bold', 'Fraunces-Medium'].map((name) => './assets/fonts/' + name + '.ttf') }],
  ],
};
`,
  );
  write('BG018_DOWNLOADS_QA', `${digest}  ${bridge}\n`);
} catch (error) {
  rmSync(scratch, { recursive: true, force: true });
  throw error;
}

// Print the path only. No package install, build, server, adb or emulator is started here.
console.log(scratch);
