import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { initializeTestEnvironment, type RulesTestContext } from '@firebase/rules-unit-testing';
import { collection, doc, getDocFromServer, getDocsFromServer, setDoc } from 'firebase/firestore';
import { buildStarterCatalog } from '@bg/domain/catalog/starter/buildStarterCatalog';
import { DEMO_STARTER_DATASET } from '@bg/domain/catalog/starter/demoCatalog';
import {
  decodeContent,
  projectCatalogParts,
  updateCatalogConcept,
} from '@bg/domain/construction-document';
import { writeStoredDocument } from './seed';

const projectId = 'demo-bg015-starter-v2';
const authHost = '127.0.0.1:56912';
const password = 'Local-v2-Only-2026';
const notice = 'Precios de prueba · no usar para presupuestar';
const solarItem = 'Desmontaje de módulo fotovoltaico existente';

test.skip(process.env.VITE_STARTER_DEMO_EDITION !== 'v2', 'Solo para la demo web v2 aislada.');

test.beforeAll(() => {
  expect(process.env.E2E_FIREBASE_PROJECT_ID).toBe(projectId);
  expect(process.env.FIREBASE_AUTH_EMULATOR_HOST).toBe(authHost);
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe('127.0.0.1:56913');
  expect(process.env.E2E_PREVIEW_PORT).toBe('56911');
});

async function enterCredentials(page: Page, email: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
}

async function authAccount(operation: 'signUp' | 'signInWithPassword', email: string) {
  const response = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:${operation}?key=demo-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  expect(response.ok).toBe(true);
  return ((await response.json()) as { localId: string }).localId;
}

async function inspect(action: (db: ReturnType<RulesTestContext['firestore']>) => Promise<void>) {
  const env = await initializeTestEnvironment({
    projectId,
    firestore: { host: '127.0.0.1', port: 56913 },
  });
  try {
    await env.withSecurityRulesDisabled((context) => action(context.firestore()));
  } finally {
    await env.cleanup();
  }
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [1440, 1000],
]) {
  test(`v2: alta, revisión solar y resumen a ${width} px`, async ({ page }, testInfo) => {
    const email = `starter-v2-${width}-${randomUUID()}@example.test`;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    await page.goto('/login');
    await page.getByRole('button', { name: /Regístrate/ }).click();
    await enterCredentials(page, email);
    await page.getByRole('checkbox', { name: /He leído y acepto/ }).check();
    await page.getByRole('button', { name: 'Registrarse', exact: true }).click();
    await expect(page).toHaveURL(/\/setup$/);
    const company = page.getByLabel(/Nombre comercial/);
    await company.fill('Obras demo v2');
    await company.press('Enter');
    const heading = page.getByRole('heading', { name: '¿Qué trabajos haces?' });
    await expect(heading).toBeFocused();
    await expect(page.getByRole('checkbox')).toHaveCount(16);
    await expectNoOverflow(page);
    const search = page.getByRole('searchbox', { name: 'Buscar oficio' });
    await search.fill('energia solar');
    await expect(page.getByRole('checkbox')).toHaveCount(1);
    const solar = page.getByRole('checkbox', { name: 'Energía solar', exact: true });
    await page.keyboard.press('Tab');
    await expect(solar).toBeFocused();
    expect(await solar.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
    if (width < 500) {
      await expect
        .poll(() =>
          solar.evaluate((input: HTMLInputElement) => {
            const card = input.labels![0]!.getBoundingClientRect();
            const footer = input.form!.querySelector('footer')!.getBoundingClientRect();
            return card.top >= 0 && card.bottom <= footer.top;
          }),
        )
        .toBe(true);
    }
    await page.keyboard.press('Space');
    await expect(solar).toBeChecked();
    const next = page.getByRole('button', { name: /^Continuar/ });
    await expect(next).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath(`v2-busqueda-${width}.png`) });
    await search.press('Enter');
    await expect(heading).toBeVisible();
    await search.fill('');
    await expect(solar).toBeChecked();
    await page.screenshot({ path: testInfo.outputPath(`v2-oficios-${width}.png`) });
    if (width < 500) {
      await solar.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    }
    await next.press('Enter');
    await expect(page.getByRole('heading', { name: 'Tu catálogo base' })).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('status').filter({ hasText: notice })).toBeInViewport();
    await expectNoOverflow(page);
    const details = page.getByRole('button', { name: /^Energía solar/ });
    await details.press('Enter');
    if (width < 500) {
      const sheet = page.getByRole('dialog', { name: 'Energía solar' });
      await expect(sheet.getByRole('checkbox', { name: new RegExp(solarItem) })).toBeVisible();
      await sheet.getByRole('checkbox').last().scrollIntoViewIfNeeded();
      await expect(sheet.getByRole('checkbox').last()).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(details).toBeFocused();
    } else {
      await expect(page.getByRole('checkbox', { name: new RegExp(solarItem) })).toBeVisible();
      await details.press('Enter');
    }
    await page.screenshot({ path: testInfo.outputPath(`v2-revision-${width}.png`) });
    await page.getByRole('button', { name: 'Añadir a mi catálogo' }).click();
    await expect(page.getByRole('heading', { name: 'Tu catálogo está listo' })).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('status').filter({ hasText: notice })).toBeInViewport();
    await expect(page.getByText('2 capítulos y 21 partidas añadidas a Mi catálogo.')).toBeVisible();
    await expectNoOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`v2-resumen-${width}.png`) });

    const uid = await authAccount('signInWithPassword', email);
    await inspect(async (db) => {
      const profile = await getDocFromServer(doc(db, `users/${uid}/profile/data`));
      expect(profile.data()).toMatchObject({
        name: 'Obras demo v2',
        setup: { status: 'completed', version: 2 },
        trades: ['energia-solar'],
      });
    });
    if (width === 1440) {
      await page.getByRole('link', { name: 'Crear mi primer presupuesto' }).click();
      await page.getByRole('button', { name: 'Crear paso a paso', exact: true }).click();
      const guided = page.getByRole('dialog', { name: 'Crear presupuesto paso a paso' });
      await guided.getByRole('checkbox', { name: /^Energía solar/ }).check();
      await guided.getByRole('button', { name: 'Continuar', exact: true }).click();
      await guided.getByRole('checkbox', { name: new RegExp(solarItem) }).check();
      await guided.getByRole('button', { name: 'Continuar', exact: true }).click();
      await guided.getByRole('button', { name: 'Crear estructura', exact: true }).click();
      const price = page.getByRole('spinbutton', { name: 'Precio', exact: true });
      await expect(price).toHaveValue('60');
      await page.getByRole('spinbutton', { name: 'Cant.', exact: true }).fill('2');
      await page.getByLabel('Nombre del cliente', { exact: true }).fill('Cliente ficticio solar');
      await page.getByRole('button', { name: 'Guardar', exact: true }).click();
      await expect(page).toHaveURL(/\/budget\/[0-9a-f-]+$/);
      await page.reload();
      await expect(price).toHaveValue('60');
      await page.screenshot({ path: testInfo.outputPath('v2-presupuesto-1440.png') });
    }
  });
}

test('v2: revisar un borrador v1 y reimportar sin sobrescribir precios anteriores', async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const email = `starter-v2-legacy-${randomUUID()}@example.test`;
  const uid = await authAccount('signUp', email);
  const catalogPath = `users/${uid}/catalog/main`;
  const profilePath = `users/${uid}/profile/data`;
  const selection = {
    tradeIds: ['electricidad'],
    excludedChapterIds: [],
    excludedItemCodes: [],
    priceAdjustment: 10,
  };
  const v1 = buildStarterCatalog(
    { ...selection, priceAdjustment: 0 },
    DEMO_STARTER_DATASET,
  ).document;
  const id = (code: string) =>
    Object.values(v1.concepts).find((concept) => concept.code === code)!.id;
  const custom = updateCatalogConcept(
    updateCatalogConcept(v1, id('ELE010'), { price: 0, cost: 0 }),
    id('ELE020'),
    { price: 123.45, cost: 17.25 },
  );
  await inspect(async (db) => {
    await setDoc(doc(db, profilePath), {
      name: 'Tarifas previas',
      trades: ['electricidad'],
      setup: { status: 'completed', version: 1, completedAt: new Date('2026-10-01') },
    });
    await writeStoredDocument(db, catalogPath, custom);
  });

  await page.addInitScript(
    ({ uid, selection }) => {
      const key = `bg-setup-draft:${uid}`;
      if (!sessionStorage.getItem('seeded-v1-draft')) {
        localStorage.setItem(
          key,
          JSON.stringify({
            datasetKind: 'demo',
            version: 1,
            mode: 'manual',
            step: 'review',
            companyName: '',
            selection,
          }),
        );
        sessionStorage.setItem('seeded-v1-draft', 'true');
      }
    },
    { uid, selection },
  );
  await page.goto('/login');
  await enterCredentials(page, email);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/budgets$/);
  await page.goto('/setup?mode=manual&from=catalog');
  await expect(page.getByRole('heading', { name: 'Tu catálogo base' })).toBeFocused();
  await expect(
    page.getByRole('status').filter({ hasText: 'La base de precios se ha actualizado.' }),
  ).toBeVisible();
  await expect(page.getByLabel('Nivel de precios de tu zona')).toHaveValue('10');
  const confirm = page.getByRole('button', { name: 'Añadir a mi catálogo' });
  await expect(confirm).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('v2-reimportar-revision.png') });
  await page.getByRole('button', { name: /^Electricidad/ }).press('Enter');
  const zero = page
    .getByRole('listitem')
    .filter({ hasText: 'Punto de luz sencillo con interruptor' });
  const changed = page
    .getByRole('listitem')
    .filter({ hasText: 'Toma de corriente interior con tierra' });
  await expect(zero).toContainText(/0,00\s*€/);
  await expect(changed).toContainText(/123,45\s*€/);
  await inspect(async (db) => {
    expect((await getDocFromServer(doc(db, catalogPath))).data()?.revision).toBe(1);
  });
  await zero.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('v2-reimportar-precios.png') });
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'Tu catálogo está listo' })).toBeFocused();
  await expect(page.getByText(/29 partidas añadidas/)).toBeVisible();
  await inspect(async (db) => {
    const [root, chunks, profile] = await Promise.all([
      getDocFromServer(doc(db, catalogPath)),
      getDocsFromServer(collection(db, `${catalogPath}/content`)),
      getDocFromServer(doc(db, profilePath)),
    ]);
    expect(root.data()?.revision).toBe(2);
    expect(profile.data()?.setup?.version).toBe(1);
    const document = decodeContent(
      chunks.docs.sort((a, b) => Number(a.id) - Number(b.id)).map((chunk) => chunk.data().data),
    );
    const parts = projectCatalogParts(document).flatMap(({ concepts }) => concepts);
    expect(parts).toHaveLength(34);
    expect(
      parts.filter(({ description }) => description === 'Punto de luz sencillo con interruptor'),
    ).toMatchObject([{ basePrice: 0, cost: 0 }]);
    expect(
      parts.filter(({ description }) => description === 'Toma de corriente interior con tierra'),
    ).toMatchObject([{ basePrice: 123.45, cost: 17.25 }]);
  });
  await page.getByRole('link', { name: 'Ver mi catálogo' }).click();
  await expect(page).toHaveURL(/\/catalog$/);
  await page.goto('/help');
  await page.getByRole('link', { name: 'Catálogo base por oficio' }).click();
  await expect(page.getByRole('heading', { name: '¿Qué trabajos haces?' })).toBeFocused();
  await page.getByRole('checkbox', { name: 'Electricidad', exact: true }).check();
  await page.getByRole('button', { name: /^Continuar/ }).click();
  await expect(page.getByText(/Estas partidas ya están en tu catálogo/)).toBeVisible();
  await expect(confirm).toBeDisabled();
  await inspect(async (db) => {
    expect((await getDocFromServer(doc(db, catalogPath))).data()?.revision).toBe(2);
  });
});
