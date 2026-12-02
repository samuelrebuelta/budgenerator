import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const template = new URL('../firestore.rules', import.meta.url);
const uidPattern =
  /^bg019-receipt-qa-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const formerFixture = 'bg019-receipt-qa-8d549aac-8fcf-4010-8b77-990fc9789baf';

export function renderBg019ReceiptRules(scope) {
  if (
    !scope ||
    Object.keys(scope).length !== 4 ||
    !['uid', 'projectId', 'databaseId', 'authTenant'].every((key) => Object.hasOwn(scope, key)) ||
    typeof scope.uid !== 'string' ||
    uidPattern.exec(scope.uid)?.[0] !== scope.uid ||
    scope.uid === formerFixture ||
    scope.projectId !== `qa-work-${scope.uid}` ||
    scope.databaseId !== '(default)' ||
    scope.authTenant !== null
  )
    throw new Error(
      'BG019: se requiere una pareja sintética nueva, base (default) y Auth sin tenant.',
    );

  const rules = readFileSync(template, 'utf8');
  const uidMarker = 'BG019_UNINSTANTIATED_UID';
  const projectMarker = 'BG019_UNINSTANTIATED_PROJECT';
  if (
    rules.split(uidMarker).length !== 2 ||
    rules.split(projectMarker).length !== 2 ||
    !rules.includes(`uid == '${uidMarker}'\n            && projectId == '${projectMarker}'`)
  )
    throw new Error('BG019: la plantilla no contiene exactamente el par OFF esperado.');
  return rules.replace(uidMarker, scope.uid).replace(projectMarker, scope.projectId);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [input, output, ...extra] = process.argv.slice(2);
    if (!input || !output || extra.length)
      throw new Error('BG019: indica un descriptor JSON y una ruta de salida nueva.');
    const scope = JSON.parse(readFileSync(input, 'utf8'));
    writeFileSync(output, renderBg019ReceiptRules(scope), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    // Neither filesystem failures nor parse errors should echo a path or enrollment data.
    console.error(
      error.message.startsWith('BG019:')
        ? error.message
        : 'BG019: no se pudo generar el artefacto.',
    );
    process.exitCode = 1;
  }
}
