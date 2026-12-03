/// <reference types="node" />

import { AndroidConfig, type ExportedConfig, withStaticPlugin, XML } from 'expo/config-plugins';
import { resolve } from 'node:path';
import appConfig from '../app.config';

const projectRoot = resolve(__dirname, '..');
const splashStyle = `
  <style name="Theme.App.SplashScreen" parent="Theme.SplashScreen">
    <item name="windowSplashScreenBackground">@color/splashscreen_background</item>
    <item name="windowSplashScreenAnimatedIcon">@drawable/splashscreen_logo</item>
    <item name="postSplashScreenTheme">@style/AppTheme</item>
    <item name="android:windowSplashScreenBehavior">icon_preferred</item>
  </style>`;

function stylesXml(parent: string) {
  return `<resources xmlns:tools="http://schemas.android.com/tools">
  <style name="AppTheme" parent="${parent}">
    <item name="android:editTextBackground">@drawable/rn_edit_text_material</item>
    <item name="colorPrimary">@color/colorPrimary</item>
    <item name="android:statusBarColor">@android:color/transparent</item>
    <item name="android:navigationBarColor">@android:color/transparent</item>
  </style>${splashStyle}
</resources>`;
}

async function applyStylesMod(xml: string) {
  const exp = appConfig({ config: {}, projectRoot, packageJsonPath: null, staticConfigPath: null });
  const plugin = exp.plugins?.find((entry) => entry === './plugins/withAndroidMaterial3Theme.js');
  const config: ExportedConfig = plugin ? withStaticPlugin(exp, { plugin, projectRoot }) : exp;
  const modResults = AndroidConfig.Resources.ensureDefaultResourceXML(await XML.parseXMLAsync(xml));
  const mod = config.mods?.android?.styles;
  if (!mod) return modResults;

  const result = await mod({
    ...config,
    modRawConfig: exp,
    modResults,
    modRequest: {
      platform: 'android',
      modName: 'styles',
      introspect: false,
      projectRoot,
      platformProjectRoot: resolve(projectRoot, 'android'),
    },
  });
  return result.modResults;
}

it('cambia solo el padre de AppTheme al aplicar el plugin Android de Expo', async () => {
  const result = await applyStylesMod(stylesXml('Theme.AppCompat.DayNight.NoActionBar'));

  expect(result).toStrictEqual(
    await XML.parseXMLAsync(stylesXml('Theme.Material3.DayNight.NoActionBar')),
  );
});

it.each([
  ['sin estilos', '<resources />'],
  ['sin AppTheme', `<resources>${splashStyle}</resources>`],
  ['sin padre', '<resources><style name="AppTheme" /></resources>'],
])('informa de un styles.xml incompatible %s', async (_case, xml) => {
  await expect(applyStylesMod(xml)).rejects.toThrow(
    /withAndroidMaterial3Theme.*AppTheme.*styles\.xml/,
  );
});
