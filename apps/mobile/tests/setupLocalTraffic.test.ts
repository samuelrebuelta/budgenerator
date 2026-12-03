import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.mock('expo/config-plugins', () => ({
  withAndroidManifest: (_config: unknown, mod: unknown) => mod,
  AndroidConfig: {
    Manifest: {
      getMainApplicationOrThrow: (manifest: { application: unknown }) => manifest.application,
    },
  },
}));

it('permite HTTP únicamente hacia el host virtual Android en el binario Demo', async () => {
  const withLocalTraffic = require('../plugins/withSetupDemoLocalTraffic');
  const root = await mkdtemp(join(tmpdir(), 'bg-setup-traffic-'));
  try {
    const application = { $: {} };
    await withLocalTraffic({})({
      modRequest: { platformProjectRoot: root },
      modResults: { application },
    });
    expect(application.$).toEqual({
      'android:networkSecurityConfig': '@xml/bg_setup_demo_network_security',
    });
    const xml = await readFile(
      join(root, 'app/src/main/res/xml/bg_setup_demo_network_security.xml'),
      'utf8',
    );
    expect(xml).toContain('<base-config cleartextTrafficPermitted="false"');
    expect(xml).toContain('<domain-config cleartextTrafficPermitted="true">');
    expect(xml.match(/<domain(?:\s[^>]*)?>([^<]+)<\/domain>/g)).toEqual([
      '<domain includeSubdomains="false">10.0.2.2</domain>',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
