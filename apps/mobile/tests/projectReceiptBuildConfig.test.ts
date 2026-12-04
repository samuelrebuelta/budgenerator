/// <reference types="node" />

import { resolve } from 'node:path';

const projectRoot = resolve(__dirname, '..');

function readConfig(env: Record<string, string | undefined>) {
  const replacement = jest.replaceProperty(process, 'env', { ...env, NODE_ENV: 'test' });
  try {
    let result!: import('expo/config').ExpoConfig;
    jest.isolateModules(() => {
      const { default: appConfig } = require('../app.config') as typeof import('../app.config');
      result = appConfig({
        config: {},
        projectRoot,
        packageJsonPath: null,
        staticConfigPath: null,
      });
    });
    return result;
  } finally {
    replacement.restore();
  }
}

it('solo endurece las rutas de carga del identificador nativo de producción', () => {
  const config = readConfig({ APP_VARIANT: 'production' });
  expect(config.ios?.bundleIdentifier).toBe('com.budgenerator.app');
  expect(config.android?.package).toBe('com.budgenerator.app');
  expect(config.updates?.enabled).toBe(false);
  expect(config.plugins).toContain('./plugins/withProductionEmbeddedBundle.js');
  expect(config.plugins).not.toContain('expo-dev-client');
  expect(config.plugins).toContain('expo-router');
  expect(config.scheme).toBe('budgenerator');
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    expect.objectContaining({ pathPrefix: '/profile/solicitudes' }),
  ]);
});

it.each([
  { env: {}, suffix: '.dev', updates: undefined, devClient: true },
  { env: { APP_VARIANT: 'preview' }, suffix: '.preview', updates: undefined, devClient: true },
  {
    env: { APP_VARIANT: 'development', BG018_SQLITE_JOURNAL_QA: '1' },
    suffix: '.dev.journalqa',
    updates: false,
    devClient: true,
  },
  {
    env: {
      APP_VARIANT: 'development',
      BG_STARTER_MODE: 'demo',
      BG_STARTER_PROJECT_ID: 'demo-budgenerator',
      BG_STARTER_EMBEDDED: '1',
    },
    suffix: '.dev',
    updates: false,
    devClient: false,
  },
])('conserva el contrato de la variante $env', ({ env, suffix, updates, devClient }) => {
  const config = readConfig(env);
  expect(config.ios?.bundleIdentifier).toBe(`com.budgenerator.app${suffix}`);
  expect(config.android?.package).toBe(`com.budgenerator.app${suffix}`);
  expect(config.updates?.enabled).toBe(updates);
  expect(config.plugins?.includes('expo-dev-client')).toBe(devClient);
  expect(config.plugins).not.toContain('./plugins/withProductionEmbeddedBundle.js');
});
