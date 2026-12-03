const {
  withAppDelegate,
  withAppBuildGradle,
  withMainApplication,
  withPodfile,
  withRunOnce,
  withSettingsGradle,
  withXcodeProject,
} = require('expo/config-plugins');

const devPlugins = ['expo-dev-client', 'expo-dev-launcher', 'expo-dev-menu'];
const excluded = [
  ...devPlugins,
  'expo-dev-menu-interface',
  'expo-updates',
  'expo-updates-interface',
];
const releaseOnlyMessage =
  'APP_VARIANT=production solo admite Release. Para depurar, regenera con APP_VARIANT=development y expo prebuild --clean.';
const iosReleaseGuard = `if [ "$CONFIGURATION" != Release ]; then
  echo 'error: ${releaseOnlyMessage}' >&2
  exit 1
fi

`;
const androidReleaseGuard = `
androidComponents.onVariants(androidComponents.selector().all()) { variant ->
    if (variant.buildType != 'release' || variant.debuggable) {
        def rejection = tasks.register(variant.computeTaskName('reject', 'NonReleaseBuild')) {
            doLast { throw new GradleException('${releaseOnlyMessage}') }
        }
        variant.lifecycleTasks.registerPreBuild(rejection)
    }
}
`;

function replaceUnique(result, template, replacement) {
  const { contents, path } = result.modResults;
  if (contents.split(replacement).length === 2) return result;
  if (contents.split(template).length !== 2) {
    throw new Error(`withProductionEmbeddedBundle: plantilla de Expo incompatible: ${path}`);
  }
  result.modResults.contents = contents.replace(template, replacement);
  return result;
}

module.exports = function withProductionEmbeddedBundle(config) {
  if (
    config.ios?.bundleIdentifier !== 'com.budgenerator.app' ||
    config.android?.package !== 'com.budgenerator.app' ||
    config.updates?.enabled !== false
  ) {
    throw new Error('withProductionEmbeddedBundle requiere la app de producción sin OTA.');
  }

  // SDK 58 applies the legacy plugins even when omitted from app.config.
  for (const name of devPlugins) {
    config = withRunOnce(config, { name, plugin: (result) => result });
  }

  config = withPodfile(config, (result) =>
    replaceUnique(
      result,
      '\n  use_expo_modules!\n',
      `\n  use_expo_modules!(exclude: ${JSON.stringify(excluded)})\n`,
    ),
  );
  config = withSettingsGradle(config, (result) =>
    replaceUnique(
      result,
      '\nexpoAutolinking.useExpoModules()\n',
      `\nexpoAutolinking.exclude = ${JSON.stringify(excluded)}\nexpoAutolinking.useExpoModules()\n`,
    ),
  );
  config = withMainApplication(config, (result) =>
    replaceUnique(
      result,
      '      context = applicationContext,\n      packageList =',
      '      context = applicationContext,\n      useDevSupport = false,\n      packageList =',
    ),
  );

  config = withAppBuildGradle(config, (result) => {
    const anchor = 'apply plugin: "com.facebook.react"\n';
    return replaceUnique(result, anchor, anchor + androidReleaseGuard);
  });
  config = withXcodeProject(config, (result) => {
    const project = result.modResults;
    const target = project.findTargetKey(result.modRequest.projectName);
    const name = 'Bundle React Native code and images';
    const phases = (project.pbxNativeTargetSection()[target]?.buildPhases ?? []).filter(
      (phase) => phase.comment === name,
    );
    if (phases.length !== 1) {
      throw new Error(`withProductionEmbeddedBundle: falta una fase única «${name}».`);
    }
    const phase = project.hash.project.objects.PBXShellScriptBuildPhase[phases[0].value];
    const script = JSON.parse(phase.shellScript);
    if (!script.startsWith(iosReleaseGuard)) {
      // The RN Debug framework can start a packager connection even with a file bundle URL.
      phase.shellScript = JSON.stringify(iosReleaseGuard + script);
    }
    return result;
  });

  // Keep @main and the scene/lifecycle integration. Only change the app's two bundle selectors.
  return withAppDelegate(config, (result) =>
    replaceUnique(
      result,
      `    // needed to return the correct URL for expo-dev-client.
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    return RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif`,
      `    bundleURL()
  }

  override func bundleURL() -> URL? {
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")`,
    ),
  );
};
