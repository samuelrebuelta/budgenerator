const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const resource = 'bg_setup_demo_network_security';

/** Release blocks HTTP by default on Android. Allow only the emulator host, in Demo alone. */
module.exports = function withSetupDemoLocalTraffic(config) {
  return withAndroidManifest(config, async (config) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    const key = 'android:networkSecurityConfig';
    const value = `@xml/${resource}`;
    if (application.$[key] && application.$[key] !== value)
      throw new Error('Demo no puede sustituir una política de red Android existente.');
    application.$[key] = value;
    if (!config.modRequest.introspect) {
      const directory = path.join(config.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      await mkdir(directory, { recursive: true });
      await writeFile(
        path.join(directory, `${resource}.xml`),
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">10.0.2.2</domain>
  </domain-config>
</network-security-config>
`,
      );
    }
    return config;
  });
};
