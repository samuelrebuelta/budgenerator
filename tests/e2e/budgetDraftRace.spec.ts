import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import react from '@vitejs/plugin-react';
import { createServer, type ViteDevServer } from 'vite';

let server: ViteDevServer;
let origin: string;

test.beforeAll(async () => {
  server = await createServer({
    configFile: false,
    envFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.resolve('src') } },
    define: {
      'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify('fixture-not-a-credential'),
      'import.meta.env.VITE_FIREBASE_PROJECT_ID': JSON.stringify('demo-bg018-c1-review'),
    },
    cacheDir: path.join(test.info().project.outputDir, 'draft-vite-cache'),
    optimizeDeps: { entries: ['tests/fixtures/budgetDraftRace.tsx'] },
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('No hay puerto de prueba.');
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => server?.close());

async function open(page: Page, scenario?: 'resume' | 'limit' | 'list') {
  await page.route('**/*', (route) =>
    route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort(),
  );
  await page.route(`${origin}/draft-fixture**`, async (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: await server.transformIndexHtml(
        '/draft-fixture',
        '<div id="root"></div><script type="module" src="/tests/fixtures/budgetDraftRace.tsx"></script>',
      ),
    }),
  );
  await page.goto(`${origin}/draft-fixture${scenario ? `?scenario=${scenario}` : ''}`);
}

const event = (page: Page, name: string) =>
  page.evaluate(async (type) => {
    window.dispatchEvent(new Event(`draft:${type}`));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  }, name);

test('con cuota 3/3 abre el borrador local y deja intentar reconciliar el alta', async ({
  page,
}) => {
  await open(page, 'resume');
  const save = page.getByRole('button', { name: 'Guardar', exact: true });
  await expect(save).toBeVisible();
  await save.click();
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-saving', 'true');
  await event(page, 'finish');
  await expect(root).toHaveAttribute('data-route', '/budget/confirmado');
});

test('con cuota 3/3 y sin borrador muestra el límite del plan', async ({ page }) => {
  await open(page, 'limit');
  await expect(
    page.getByText('Consulta las condiciones de tu plan antes de crear otro presupuesto.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar', exact: true })).toHaveCount(0);
});

test('desde Presupuestos con cuota 3/3 se puede volver al borrador', async ({ page }) => {
  await open(page, 'list');
  await page.getByRole('button', { name: 'Crear presupuesto', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Guardar', exact: true })).toBeVisible();
});

for (const change of ['leave', 'session'] as const) {
  test(`el replace de guardado no se ejecuta tarde tras cambiar ${change}`, async ({ page }) => {
    await open(page);
    const root = page.locator('html');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(root).toHaveAttribute('data-saving', 'true');
    await event(page, 'finish');
    await expect(root).toHaveAttribute('data-ack', 'true');
    await event(page, change);
    if (change === 'leave') await expect(root).toHaveAttribute('data-route', '/other');
    const destination = await root.getAttribute('data-route');
    await event(page, 'transition');
    await expect(root).toHaveAttribute('data-route', destination!);
  });
}
