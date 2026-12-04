import { defineConfig, loadEnv } from 'vite';
import { validateWebStarterRelease } from './scripts/check-starter-release.mjs';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const starterMode = validateWebStarterRelease(env);
  return {
    define: Object.fromEntries(
      [
        'VITE_FIREBASE_API_KEY',
        'VITE_FIREBASE_AUTH_DOMAIN',
        'VITE_FIREBASE_PROJECT_ID',
        'VITE_FIREBASE_STORAGE_BUCKET',
        'VITE_FIREBASE_MESSAGING_SENDER_ID',
        'VITE_FIREBASE_APP_ID',
      ].map((name) => [`import.meta.env.${name}`, JSON.stringify(env[name] ?? '')]),
    ),
    build: {
      emptyOutDir: false,
      lib: {
        // The app shell always imports fcm-sw.js. Demo emits a no-op at the same URL,
        // so the rest of the PWA works without loading or initializing the Messaging SDK.
        entry:
          starterMode === 'demo'
            ? 'src/features/notifications/messaging-sw.disabled.ts'
            : 'src/features/notifications/messaging-sw.ts',
        formats: ['iife'],
        name: 'BudGeneratorMessagingWorker',
        fileName: () => 'fcm-sw.js',
      },
      outDir: 'dist',
    },
  };
});
