import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import react from '@vitejs/plugin-react';
import { createServer, type ViteDevServer } from 'vite';

let server: ViteDevServer;
let origin: string;

test.beforeAll(async () => {
  server = await createServer({
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.resolve('src') } },
    cacheDir: path.join(test.info().project.outputDir, 'bc3-vite-cache'),
    optimizeDeps: { entries: ['tests/fixtures/bc3ImportRace.tsx'] },
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('No hay puerto de prueba BC3.');
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => server?.close());

const picker = (page: Page) => page.locator('input[type="file"]');
const select = (page: Page, name: 'a' | 'b' | 'b-error') =>
  picker(page).setInputFiles({
    name: `${name}.bc3`,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      `~V|X|FIEBDC-3/2020|Prueba|Base|ANSI||1|\r\n~C|P|ud|Partida ${name.toUpperCase()}|25||0|`,
    ),
  });

const finishA = (page: Page, error = false) =>
  page.evaluate(async (reject) => {
    window.dispatchEvent(new CustomEvent('bc3:finish', { detail: reject }));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  }, error);

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) =>
    route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort(),
  );
  await page.route(`${origin}/bg018-fixture`, async (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: await server.transformIndexHtml(
        '/bg018-fixture',
        '<div id="root"></div><script type="module" src="/tests/fixtures/bc3ImportRace.tsx"></script>',
      ),
    }),
  );
  await page.goto(`${origin}/bg018-fixture`);
  await page.getByRole('button', { name: 'Importar BC3' }).click();
});

for (const error of [false, true]) {
  test(`B conserva su previa cuando A termina con ${error ? 'error' : 'éxito'}`, async ({
    page,
  }) => {
    await select(page, 'a');
    await select(page, 'b');
    await expect(page.getByText('Partida B', { exact: false })).toBeVisible();
    await finishA(page, error);
    await expect(page.getByText('Partida B', { exact: false })).toBeVisible();
    await expect(page.getByText('No se ha podido leer el archivo.')).toHaveCount(0);
  });
}

test('el resultado tardío de A no sustituye el error de B', async ({ page }) => {
  await select(page, 'a');
  await select(page, 'b-error');
  await expect(page.getByText('No se ha podido leer el archivo.')).toBeVisible();
  await finishA(page);
  await expect(page.getByText('Partida A', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Añadir al catálogo' })).toBeDisabled();
});

for (const change of ['cancelar el selector', 'cerrar', 'sesión', 'documento']) {
  test(`invalida la lectura pendiente al cambiar: ${change}`, async ({ page }) => {
    await select(page, 'a');
    if (change === 'cancelar el selector') await picker(page).dispatchEvent('cancel');
    if (change === 'cerrar') {
      await page.getByRole('button', { name: 'Cancelar' }).click();
      await page.getByRole('button', { name: 'Importar BC3' }).click();
    }
    if (change === 'sesión')
      await page.evaluate(() => window.dispatchEvent(new Event('bc3:session')));
    if (change === 'documento') {
      await page.evaluate(() => window.dispatchEvent(new Event('bc3:scope')));
      await expect(page.locator('[data-document]')).toHaveAttribute('data-document', 'updated');
    }
    await finishA(page);
    await expect(page.getByText('Partida A', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Añadir al catálogo' })).toBeDisabled();
  });
}

async function submitAndAdvanceRevision(page: Page) {
  await select(page, 'b');
  await page.getByRole('button', { name: 'Añadir al catálogo' }).click();
  await expect(page.locator('[data-revision]')).toHaveAttribute('data-revision', '8');
  await expect(page.getByRole('dialog')).toBeVisible();
}

async function finishSave(page: Page, failed = false) {
  await page.evaluate(async (failure) => {
    window.dispatchEvent(new CustomEvent('bc3:stored', { detail: failure }));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  }, failed);
}

test('cierra la instancia que guardó tras publicar su revisión 7→8', async ({ page }) => {
  await submitAndAdvanceRevision(page);
  await finishSave(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

for (const change of ['sesión', 'destino', 'reapertura', 'error']) {
  test(`el guardado anterior no cierra el diálogo tras ${change}`, async ({ page }) => {
    await submitAndAdvanceRevision(page);
    if (change === 'sesión')
      await page.evaluate(() => window.dispatchEvent(new Event('bc3:session')));
    if (change === 'destino') {
      await page.evaluate(() => window.dispatchEvent(new Event('bc3:destination')));
      await expect(page.locator('[data-destination]')).toHaveAttribute(
        'data-destination',
        'catalog-2',
      );
    }
    if (change === 'reapertura') {
      await page.evaluate(() => window.dispatchEvent(new Event('bc3:remount')));
      await expect(page.locator('[data-instance]')).toHaveAttribute('data-instance', '1');
      await page.getByRole('button', { name: 'Importar BC3' }).click();
      await select(page, 'b');
    }
    await finishSave(page, change === 'error');
    await expect(page.getByRole('dialog')).toBeVisible();
    if (change === 'reapertura')
      await expect(page.getByText('Partida B', { exact: false })).toBeVisible();
  });
}
