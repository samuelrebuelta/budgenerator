import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import { validateWebStarterRelease } from './scripts/check-starter-release.mjs';
import { resolveStarterDemoEdition } from './packages/domain/src/catalog/starter/releaseEnvironment';

function starterDataset(): Plugin {
  const moduleId = 'virtual:starter-dataset';
  const resolvedId = `\0${moduleId}`;
  let edition: ReturnType<typeof resolveStarterDemoEdition>;
  return {
    name: 'bg-starter-dataset',
    configResolved(config) {
      edition = resolveStarterDemoEdition(
        validateWebStarterRelease(config.env),
        config.env.VITE_STARTER_DEMO_EDITION,
      );
    },
    resolveId(id) {
      if (id === moduleId) return resolvedId;
    },
    load(id) {
      if (id !== resolvedId) return;
      if (!edition) return 'export function readStarterDataset() { return null; }';
      const suffix = edition === 'v2' ? 'V2' : '';
      const constant = edition === 'v2' ? 'DEMO_STARTER_DATASET_V2' : 'DEMO_STARTER_DATASET';
      return `import { ${constant} as dataset } from '@bg/domain/catalog/starter/demoCatalog${suffix}';
              import { readDemoStarterDataset } from '@/features/company-setup/dataset.demo';
              export function readStarterDataset() { return readDemoStarterDataset(dataset); }`;
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), starterDataset()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Shared Firebase runtime: kept apart so Auth-only routes do not load Firestore.
            {
              name: 'firebase-core',
              test: /(node_modules[\\/](@firebase[\\/](app|util|component|logger)|idb|tslib)[\\/]|src[\\/]shared[\\/]firebase[\\/]app)/,
              priority: 10,
            },
            {
              name: 'firebase-firestore',
              test: /(node_modules[\\/]@firebase[\\/]firestore|src[\\/]shared[\\/]firebase[\\/]firestore)/,
            },
            {
              name: 'firebase-functions',
              test: /(node_modules[\\/]@firebase[\\/]functions|src[\\/]shared[\\/]firebase[\\/]functions)/,
            },
            { name: 'firebase-auth', test: /node_modules[\\/]@firebase[\\/]auth/ },
            { name: 'react-core', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'router', test: /node_modules[\\/](react-router|react-router-dom)[\\/]/ },
            // One shared chunk instead of dozens of sub-kilobyte icon chunks.
            { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 3000,
  },
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, './src') },
      // Optional jsPDF dependencies (`.html()` and SVG) that the PDF export never uses.
      {
        find: /^(html2canvas|dompurify|canvg)$/,
        replacement: path.resolve(__dirname, './src/shared/lib/stubs/unsupportedOptionalModule.ts'),
      },
    ],
  },
});
