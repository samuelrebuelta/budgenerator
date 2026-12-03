// Metro in the pnpm monorepo. Expo's default config already watches the workspace root and
// resolves `node_modules` from the app and the root, and honours package `exports`, so
// `@bg/domain` and `@bg/ui-tokens` load straight from their TypeScript sources.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assertStarterRelease } = require('./setup-release.cjs');
const { isBudgetJournalQaBuild } = require('./budget-journal-qa.cjs');

const config = getDefaultConfig(__dirname);
const release = assertStarterRelease(process.env);
const budgetJournalQa = isBudgetJournalQaBuild(process.env);
if (release.mode === 'off') {
  // Expo Router's require.context is backed by Metro's file map. Keep the route out of that
  // map in off builds, not merely protected in the stack. Do not change the CNG app root.
  config.resolver.blockList = [
    ...[config.resolver.blockList ?? []].flat(),
    /[/\\]app[/\\]\(app\)[/\\]setup\.tsx$/,
  ];
} else {
  execFileSync(
    process.execPath,
    [path.join(__dirname, '../../scripts/build-trade-images.mjs'), '--check'],
    { stdio: 'inherit' },
  );
}

// The workspace packages follow NodeNext style (`./budgetMath.js` pointing at `budgetMath.ts`).
// Metro does not map that extension, so retry relative `.js` imports as TypeScript.
const defaultResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = defaultResolve ?? context.resolveRequest;
  if (moduleName === '@mobile/budget-journal-qa') {
    const binding =
      budgetJournalQa && context.dev === true
        ? 'budgetJournalQaBinding.qa.ts'
        : 'budgetJournalQaBinding.ts';
    return resolve(context, path.join(__dirname, 'src/platform', binding), platform);
  }
  if (moduleName === '@mobile/setup-binding') {
    let binding = 'binding.ts';
    if (release.mode === 'demo' && context.dev === false)
      binding = release.edition === 'v2' ? 'binding.v2.ts' : 'binding.demo.ts';
    return resolve(context, path.join(__dirname, 'src/features/setup', binding), platform);
  }
  if (moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    try {
      return resolve(context, moduleName, platform);
    } catch {
      return resolve(context, moduleName.replace(/\.js$/, ''), platform);
    }
  }
  return resolve(context, moduleName, platform);
};

module.exports = config;
