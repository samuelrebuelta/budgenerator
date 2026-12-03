import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const demo = 'demo-bg019-payments';
const templateProject = 'demo-budgenerator';
const appId = 'com.budgenerator.app.dev';
const fakeKey = 'AIzaSyD3m0BudGeneratorEmulatorOnly00000';
const loopback = '127.0.0.1';
const services = { auth: 58413, firestore: 58417, functions: 58415 };
const authRoot = `http://${loopback}:${services.auth}/emulator/v1/projects/${demo}`;
const firestoreRoot = `http://${loopback}:${services.firestore}/v1/projects/${demo}/databases/(default)/documents`;
const root = new URL('../', import.meta.url);
const read = (file) => readFileSync(new URL(file, root), 'utf8');
const optIn = 'EXPO_PUBLIC_BG019_PAYMENTS_DEMO';
const portVariables = Object.entries(services).map(([service, port]) => [
  `EXPO_PUBLIC_FIREBASE_${service.toUpperCase()}_EMULATOR_PORT`,
  String(port),
]);
const allowedNativeEnv = new Set([
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  '__CF_USER_TEXT_ENCODING', // macOS adds this when spawning even through env -i.
  'USER',
  'LOGNAME',
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'JAVA_HOME',
  'DEVELOPER_DIR',
  'APP_VARIANT',
  'BG_STARTER_MODE',
  'EXPO_NO_DOTENV',
  'EXPO_PUBLIC_EMULATOR_HOST',
  optIn,
  ...portVariables.map(([key]) => key),
]);

function exact(value, expected, label) {
  if (value !== expected) throw new Error(`${label}: se requiere el valor exacto ${expected}.`);
}

function checkManifest() {
  const { emulators } = JSON.parse(read('firebase.payments-test.json'));
  for (const [service, port] of Object.entries(services)) {
    exact(emulators?.[service]?.host, loopback, `Manifest ${service}.host`);
    exact(emulators?.[service]?.port, port, `Manifest ${service}.port`);
  }
  exact(emulators?.singleProjectMode, true, 'Manifest singleProjectMode');
}

function checkAllowedEnv() {
  // Inspect names first, never values or targets of overrides (including empty overrides).
  const unexpected = Object.keys(process.env).find((key) => !allowedNativeEnv.has(key));
  if (unexpected)
    throw new Error(`Variable no autorizada para BG019-QA: ${unexpected}. Usa env -i.`);
}

function checkNativeEnv(platform, mode) {
  if (platform !== 'ios' && platform !== 'android') throw new Error('Plataforma: ios o android.');
  if (mode !== 'on' && mode !== 'off') throw new Error('Modo: on u off.');
  checkAllowedEnv();
  const env = process.env;
  exact(env.EXPO_NO_DOTENV, '1', 'EXPO_NO_DOTENV');
  exact(env.APP_VARIANT, 'development', 'APP_VARIANT');
  exact(env.BG_STARTER_MODE ?? 'off', 'off', 'BG_STARTER_MODE');
  exact(
    env.EXPO_PUBLIC_BG019_PAYMENTS_DEMO,
    mode === 'on' ? demo : undefined,
    'EXPO_PUBLIC_BG019_PAYMENTS_DEMO',
  );
  exact(
    env.EXPO_PUBLIC_EMULATOR_HOST,
    platform === 'ios' ? loopback : '10.0.2.2',
    'EXPO_PUBLIC_EMULATOR_HOST',
  );
  for (const [key, port] of portVariables) exact(env[key], port, key);
}

function preflight(platform, mode) {
  checkNativeEnv(platform, mode);
  checkManifest();
  process.stdout.write(
    `BG019 preflight ${platform}/${mode}: entorno y manifiesto Firebase correctos; sin conexiones. Binario no inspeccionado.\n`,
  );
}

function invalidTemplate() {
  throw new Error(
    'Descriptor nativo inválido: se requiere una única fixture ficticia exacta, sin duplicados.',
  );
}

function parseAndroid(raw) {
  let descriptor;
  try {
    descriptor = JSON.parse(raw);
  } catch {
    invalidTemplate();
  }
  // JSON.parse validates syntax but drops duplicate keys. Scan structural tokens, not the contents
  // of string values, and decode key escapes before comparing names.
  const names = [];
  for (const match of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]/g)) {
    const token = match[0];
    if (token === '{') names.push(new Set());
    else if (token === '[') names.push(null);
    else if (token === '}' || token === ']') names.pop();
    else {
      const current = names.at(-1);
      const colon = /[ \t\r\n]*:/y;
      colon.lastIndex = match.index + token.length;
      if (!current || !colon.test(raw)) continue;
      const key = JSON.parse(token);
      if (current.has(key)) invalidTemplate();
      current.add(key);
    }
  }
  const clients = descriptor?.client;
  const client = Array.isArray(clients) && clients.length === 1 ? clients[0] : null;
  if (
    descriptor?.project_info?.project_id !== templateProject ||
    descriptor.project_info.storage_bucket !== `${templateProject}.appspot.com` ||
    client?.client_info?.android_client_info?.package_name !== appId ||
    !Array.isArray(client.api_key) ||
    client.api_key.length !== 1 ||
    client.api_key[0]?.current_key !== fakeKey
  )
    invalidTemplate();
  descriptor.project_info.project_id = demo;
  descriptor.project_info.storage_bucket = `${demo}.appspot.com`;
  return `${JSON.stringify(descriptor, null, 2)}\n`;
}

const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>';
const appleDoctype =
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">';

function parseIos(raw) {
  // Only the flat XML shape of the checked-in fixture is supported. Consume the known Apple
  // declaration as a literal, never resolve a DTD, entity, reference, or external path.
  let xml = raw.trim();
  if (xml.startsWith(xmlHeader)) xml = xml.slice(xmlHeader.length).trim();
  if (xml.startsWith(appleDoctype)) xml = xml.slice(appleDoctype.length).trim();
  let comment;
  while ((comment = /^<!--(?:(?!--)[\s\S])*-->/.exec(xml)))
    xml = xml.slice(comment[0].length).trim();
  const body = /^<plist version="1\.0">\s*<dict>([\s\S]*)<\/dict>\s*<\/plist>$/.exec(xml)?.[1];
  if (body === undefined) invalidTemplate();
  const entry =
    /\s*<key>([A-Z0-9_]+)<\/key>\s*(<string>([A-Za-z0-9._:/-]+)<\/string>|<(?:true|false)\s*\/>)/y;
  const fields = new Map();
  const content = body.trim();
  while (entry.lastIndex < content.length) {
    const match = entry.exec(content);
    if (!match || fields.has(match[1])) invalidTemplate();
    fields.set(match[1], { element: match[2], value: match[3] });
  }
  if (
    fields.get('PROJECT_ID')?.value !== templateProject ||
    fields.get('BUNDLE_ID')?.value !== appId ||
    fields.get('API_KEY')?.value !== fakeKey ||
    fields.get('STORAGE_BUCKET')?.value !== `${templateProject}.appspot.com`
  )
    invalidTemplate();
  fields.set('PROJECT_ID', { element: `<string>${demo}</string>` });
  fields.set('STORAGE_BUCKET', { element: `<string>${demo}.appspot.com</string>` });
  const output = [...fields].map(([key, { element }]) => `\t<key>${key}</key>\n\t${element}`);
  return `${xmlHeader}\n${appleDoctype}\n<plist version="1.0">\n<dict>\n${output.join('\n')}\n</dict>\n</plist>\n`;
}

function nativeConfig(platform) {
  // Reject other environment names before inspecting the configured flag or any file.
  const mode = Object.hasOwn(process.env, optIn) ? 'on' : 'off';
  checkNativeEnv(platform, mode);
  checkManifest();
  const filenames = { ios: 'GoogleService-Info.plist', android: 'google-services.json' };
  const path = fileURLToPath(
    new URL(`apps/mobile/firebase/development/${filenames[platform]}`, root),
  );
  if (realpathSync(path) !== path) invalidTemplate();
  const raw = readFileSync(path, 'utf8');
  process.stdout.write(platform === 'ios' ? parseIos(raw) : parseAndroid(raw));
}

function nativeAdapter(operation) {
  const target = { record: 'recordProjectPayment', void: 'voidProjectPayment' };
  if (!Object.hasOwn(target, operation)) throw new Error('Operación: record o void.');
  const code = read('apps/mobile/src/platform/functions.ts');
  const original = `  httpsCallable: (name, options) =>
    httpsCallable(getFunctions(getApp(), FUNCTIONS_REGION), name, options),`;
  if (!code.includes(original)) throw new Error('Cambió el adaptador SDK; revisa el parche QA.');
  const modified = code
    .replace('import type { FunctionsPort }', 'import type { CallableOptionsLike, FunctionsPort }')
    .replace(
      "import { FUNCTIONS_REGION } from './firebase';",
      "import { FUNCTIONS_REGION } from './firebase';\nimport { isLocalPaymentsEnabled } from './localPayments';",
    )
    .replace(
      original,
      `  httpsCallable<Request, Response>(name: string, options?: CallableOptionsLike) {
    const invoke = httpsCallable<Request, Response>(getFunctions(getApp(), FUNCTIONS_REGION), name, options);
    return (data?: Request) => qaFault(name, invoke, data);
  },`,
    );
  const fault = read('scripts/bg019-payments-qa-fault.ts');
  process.stdout.write(
    `// SOLO QA BG019. No incorporar este archivo ni sus marcadores a distribución.\n${modified}\n${fault}\nconst qaFault = createPaymentsQaFault('${target[operation]}', isLocalPaymentsEnabled,\n  (event) => console.warn('[BG019-QA] ' + event));\n`,
  );
}

function bootstrapPatch() {
  process.stdout
    .write(`diff --git a/apps/mobile/src/platform/bootstrap.ts b/apps/mobile/src/platform/bootstrap.ts
--- a/apps/mobile/src/platform/bootstrap.ts
+++ b/apps/mobile/src/platform/bootstrap.ts
@@ -1,5 +1,6 @@
 import { initFirebase } from './firebase';
 import { registerIdGenerator } from './ids';
+import { configureLocalPaymentsDemo } from './localPayments';
${' '}
 /**
  * Side effects that must run before any store or repository module loads (imported by the root
@@ -8,3 +9,4 @@
  */
 registerIdGenerator();
 initFirebase();
+configureLocalPaymentsDemo(process.env.EXPO_PUBLIC_BG019_PAYMENTS_DEMO);
`);
}

async function localGet(url, optional = false) {
  const response = await fetch(url, {
    method: 'GET',
    headers: { authorization: 'Bearer owner' },
    signal: AbortSignal.timeout(5_000),
    redirect: 'error',
  }).catch(() => {
    throw new Error('No se pudo acceder al emulador local de auditoría.');
  });
  if (optional && response.status === 404) return undefined;
  if (!response.ok)
    throw new Error(`Lectura de auditoría local fallida (HTTP ${response.status}).`);
  return response.json().catch(() => {
    throw new Error('Respuesta de auditoría local no válida.');
  });
}

async function audit(email, label, operation, phase) {
  if (
    !/^bg019-qa-[a-z0-9-]+@example\.test$/.test(email ?? '') ||
    !/^[a-z0-9-]{1,60}$/.test(label ?? '')
  )
    throw new Error('Auditoría solo para bg019-qa-…@example.test y Dirección BG019-QA-<etiqueta>.');
  if (!['record', 'void'].includes(operation) || !['before', 'after'].includes(phase))
    throw new Error('Indica record|void y before|after.');
  const { users = [], nextPageToken } = await localGet(`${authRoot}/accounts`);
  const owners = users.filter((user) => user.email === email);
  const uid = owners[0]?.localId;
  if (
    nextPageToken ||
    owners.length !== 1 ||
    typeof uid !== 'string' ||
    !/^[a-zA-Z0-9_-]+$/.test(uid)
  )
    throw new Error('No hay una cuenta sintética única en este emulador de Auth.');
  const projects = await localGet(`${firestoreRoot}/users/${uid}/projects?pageSize=50`);
  const matches = (projects.documents ?? []).filter(
    (doc) => doc.fields?.address?.stringValue === `BG019-QA-${label}`,
  );
  const projectId = matches[0]?.name?.split('/').at(-1);
  if (projects.nextPageToken || matches.length !== 1 || !/^[a-zA-Z0-9_-]+$/.test(projectId ?? ''))
    throw new Error('No hay un proyecto sintético único con esa Dirección exacta.');
  const path = `${firestoreRoot}/users/${uid}/projects/${projectId}`;
  const count = (operation === 'void' ? 1 : 0) + (phase === 'after' ? 1 : 0);
  const [head, ...collections] = await Promise.all([
    localGet(`${path}/paymentState/current`, true),
    ...['paymentMovements', 'paymentOperations', 'paymentReversals'].map((collection) =>
      localGet(`${path}/${collection}?pageSize=3`),
    ),
  ]);
  exact(Number(head?.fields?.revision?.integerValue ?? 0), count, 'Revisión del libro');
  const [movements, operations, reversals] = collections.map((page, index) => {
    if (page.nextPageToken) throw new Error('La fixture contiene más asientos de los esperados.');
    const docs = page.documents ?? [];
    exact(docs.length, index < 2 ? count : Number(count === 2), 'Cardinalidad del libro/índice');
    return docs;
  });
  const ids = new Set(movements.map((doc) => doc.name.split('/').at(-1)));
  const indexed = new Set(operations.map((doc) => doc.fields?.movementId?.stringValue));
  exact(
    movements.filter((doc) => doc.fields?.kind?.stringValue === 'receipt').length,
    Number(count > 0),
    'Cobros',
  );
  if (
    operations.some(
      (doc) => !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(doc.name.split('/').at(-1)),
    )
  )
    throw new Error('El índice no usa UUID canónicos.');
  exact(indexed.size, ids.size, 'Operaciones distintas');
  if ([...indexed].some((id) => !ids.has(id)))
    throw new Error('El índice no identifica el movimiento.');
  if (count === 2) {
    const voidedReceipt = reversals[0].name.split('/').at(-1);
    const movementId = reversals[0].fields?.movementId?.stringValue;
    const reversal = movements.find((doc) => doc.name.split('/').at(-1) === movementId);
    if (
      !ids.has(voidedReceipt) ||
      reversal?.fields?.kind?.stringValue !== 'void' ||
      reversal.fields?.paymentId?.stringValue !== voidedReceipt
    )
      throw new Error('El índice de anulaciones no identifica el cobro y su anulación.');
  }
  process.stdout.write(
    `BG019 auditoría ${operation}/${phase}: revisión ${count}; movimientos e índices coherentes.\n`,
  );
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'bootstrap-patch' && !args.length) bootstrapPatch();
  else if (command === 'native-config' && args.length === 1) nativeConfig(...args);
  else if (command === 'native-adapter' && args.length === 1) nativeAdapter(...args);
  else if (command === 'preflight' && args.length === 2) {
    preflight(...args);
  } else if (command === 'audit' && args.length === 4) {
    // Node's environment proxy and preload knobs are not allowed for read-only loopback QA.
    checkAllowedEnv();
    checkManifest();
    await audit(...args);
  } else
    throw new Error('Consulta scripts/bg019-payments-qa.md para el preflight y el arnés de QA.');
} catch (error) {
  process.stderr.write(`BG019-QA: ${error.message}\n`);
  process.exitCode = 1;
}
