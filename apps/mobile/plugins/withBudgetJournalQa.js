const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { AndroidConfig, XML, withAndroidManifest, withInfoPlist } = require('expo/config-plugins');

const flag = 'BG018JournalQA';
const journalRules = path.join(__dirname, '../modules/bg-budget-journal-qa/android/rules');
const backupRules = [
  {
    attribute: 'android:fullBackupContent',
    source: 'full-backup-content.xml',
    root: 'full-backup-content',
    secureStore: 'secure_store_backup_rules',
  },
  {
    attribute: 'android:dataExtractionRules',
    source: 'data-extraction-rules.xml',
    root: 'data-extraction-rules',
    secureStore: 'secure_store_data_extraction_rules',
    scopes: ['cloud-backup', 'device-transfer'],
  },
];

const journalExclusion = { $: { domain: 'root', path: 'no_backup/BG018Journal' } };

async function readRules(file) {
  return XML.parseXMLAsync(await readFile(file, 'utf8'));
}

function rulesInScope(xml, rule, scope) {
  const root = xml?.[rule.root];
  if (!scope) return root;
  if (root?.[scope]?.length === 1) return root[scope][0];
}

function mergeJournalExclusions(base, journal, rule) {
  for (const scope of rule.scopes ?? [undefined]) {
    const target = rulesInScope(base, rule, scope);
    const addition = rulesInScope(journal, rule, scope);
    if (
      !target ||
      typeof target !== 'object' ||
      !isDeepStrictEqual(addition, { exclude: [journalExclusion] })
    ) {
      throw new Error(`Journal QA no puede componer las reglas de ${scope ?? rule.root}.`);
    }
    const excludes = (target.exclude ??= []);
    if (!excludes.some((entry) => isDeepStrictEqual(entry, journalExclusion))) {
      excludes.push(journalExclusion);
    }
  }
  return base;
}

async function checkResource(output, expected) {
  try {
    const existing = await readRules(output);
    if (!isDeepStrictEqual(existing, expected)) {
      throw new Error(`Journal QA no puede sustituir el recurso de backup existente: ${output}`);
    }
    return false;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return true;
  }
}

module.exports = function withBudgetJournalQa(config) {
  config = withInfoPlist(config, (result) => {
    result.modResults[flag] = true;
    return result;
  });
  return withAndroidManifest(config, async (result) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults);
    const resources = [];
    for (const rule of backupRules) {
      const { attribute, source, secureStore } = rule;
      const current = app.$[attribute];
      const own = `bg018_journal_${source.replaceAll('-', '_').replace(/\.xml$/, '')}`;
      const usesSecureStore = current === `@xml/${secureStore}`;
      if (current && !usesSecureStore && current !== `@xml/${own}`) {
        throw new Error('Journal QA no puede sustituir las reglas de backup existentes.');
      }
      const resource = usesSecureStore ? secureStore : own;
      if (!result.modRequest.introspect) {
        const journal = await readRules(path.join(journalRules, source));
        let xml = journal;
        if (usesSecureStore) {
          const secureStorePackage = path.dirname(
            require.resolve('expo-secure-store/package.json', {
              paths: [result.modRequest.projectRoot],
            }),
          );
          const base = await readRules(
            path.join(secureStorePackage, 'android/src/main/res/xml', `${secureStore}.xml`),
          );
          // App resources take precedence over library resources, preserving the manifest ref.
          xml = mergeJournalExclusions(base, journal, rule);
        }
        const output = path.join(
          result.modRequest.platformProjectRoot,
          'app/src/main/res/xml',
          `${resource}.xml`,
        );
        if (await checkResource(output, xml)) resources.push({ path: output, xml });
      }
      app.$[attribute] = `@xml/${resource}`;
    }
    for (const resource of resources) await XML.writeXMLAsync(resource);
    app['meta-data'] = (app['meta-data'] ?? []).filter(({ $ }) => $['android:name'] !== flag);
    app['meta-data'].push({ $: { 'android:name': flag, 'android:value': 'true' } });
    return result;
  });
};
