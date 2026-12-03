import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { expect, test, type Page } from '@playwright/test';
import { seedDocument, writeStoredDocument } from './seed';

const demo = 'demo-bg019-payments';
const enabled = process.env.VITE_BG019_PAYMENTS_DEMO === 'true';
const recordCall = '/recordProjectPayment';
const queryCall = '/getProjectPayments';
test.skip(process.env.E2E_FIREBASE_PROJECT_ID !== demo, 'Requires the dedicated BG-019 demo.');

async function seedPaymentsProject() {
  if (
    process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:58417' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:58413' ||
    process.env.FUNCTIONS_EMULATOR_HOST !== '127.0.0.1:58415'
  )
    throw new Error('BG-019 needs dedicated loopback emulators.');
  const mail = `${randomUUID()}@example.test`;
  const password = 'Synthetic-demo-test1';
  const response = await fetch(
    'http://127.0.0.1:58413/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: mail, password, returnSecureToken: true }),
    },
  );
  const { localId: uid, idToken } = (await response.json()) as { localId: string; idToken: string };
  if (!response.ok || !uid) throw new Error('Unable to seed synthetic BG-019 account');
  const env = await initializeTestEnvironment({
    projectId: demo,
    firestore: { host: '127.0.0.1', port: 58417, rules: readFileSync('firestore.rules', 'utf8') },
  });
  try {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const acceptedAt = '2026-02-01T10:00:00Z';
      const budget = seedDocument(
        'budget',
        {
          clientName: 'Cliente ficticio',
          address: 'Reforma de muestra',
          budgetNumber: '01',
          ivaRate: 0.21,
        },
        [
          {
            name: 'Acabados',
            items: [{ description: 'Pintura', unit: 'ud', quantity: 1, price: 100 }],
          },
        ],
      );
      await setDoc(doc(db, `users/${uid}`), {
        uid,
        accountData: { plan: 'free', isAdmin: false },
        totalBudgetsCreated: 1,
        tourCompletedAt: acceptedAt,
      });
      await writeStoredDocument(db, `users/${uid}/budgets/accepted`, budget, {
        number: 1,
        acceptedAt,
        projectId: 'obra-demo',
      });
      const path = `users/${uid}/projects/obra-demo`;
      await setDoc(doc(db, path), {
        id: 'obra-demo',
        sourceBudgetId: 'accepted',
        sourceBudgetNumber: '01',
        title: 'Reforma de muestra',
        clientName: 'Cliente ficticio',
        address: 'Reforma de muestra',
        budgetDate: '2026-01-30',
        acceptedAt,
        createdAt: acceptedAt,
        subtotal: 100,
        iva: 21,
        total: 121,
        ivaRate: 0.21,
        workItemCount: 1,
        mode: 'amount',
        totalConcepts: 1,
        completedConcepts: 0,
        totalAmount: 100,
        completedAmount: 0,
        percent: 0,
        status: 'pending',
        supplementsSubtotal: 0,
        supplementsIva: 0,
        updatedTotal: 121,
      });
      await setDoc(doc(db, `${path}/progress/state`), { completed: {}, updatedAt: acceptedAt });
    });
  } finally {
    await env.cleanup();
  }
  return { mail, password, idToken };
}

test('gates Pagos and records an earlier receipt with explicit excess confirmation', async ({
  page,
  context,
}, testInfo) => {
  const { mail, password } = await seedPaymentsProject();
  const calls: string[] = [];
  const operations: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    if (request.url().endsWith(queryCall)) calls.push('get');
    if (request.url().endsWith(recordCall)) {
      calls.push('record');
      operations.push(request.postDataJSON().data.operationId);
    }
  });
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(mail);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Presupuestos', exact: true })).toBeVisible();
  expect(calls).toEqual([]);
  await page.goto('/projects/obra-demo');
  await expect(page.getByRole('heading', { name: 'Reforma de muestra' })).toBeVisible();
  const payments = page.getByRole('region', { name: 'Pagos', exact: true });
  if (!enabled) {
    await expect(payments).toHaveCount(0);
    expect(calls).toEqual([]);
    return;
  }
  await expect(
    payments.getByRole('progressbar', { name: 'Cobrado del total acordado' }),
  ).toHaveAttribute('aria-valuenow', '0');
  await expect(payments.getByText('No hay cobros registrados.')).toBeVisible();
  expect(calls.filter((call) => call === 'get')).toHaveLength(1);
  await payments.getByRole('button', { name: 'Registrar cobro' }).click();
  const form = page.getByRole('dialog', { name: 'Registrar cobro' });
  await form.getByLabel('Importe recibido (€)').fill('121,00');
  await form.getByLabel('Fecha del cobro').fill('2026-01-01');
  await form.getByLabel('Medio de cobro').selectOption('bizum');
  await form.getByLabel('Reparto').selectOption('base');
  await form.getByRole('button', { name: 'Guardar cobro' }).click();
  await expect(form.getByText('Confirma el exceso')).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await form.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await form.screenshot({
      path: testInfo.outputPath(`bg019-exceso-${width}.png`),
      animations: 'disabled',
    });
  }
  await form.getByRole('button', { name: 'Confirmar y registrar' }).click();
  await expect(form).toHaveCount(0);
  expect(operations).toHaveLength(2);
  expect(operations[0]).toBe(operations[1]);
  await expect(payments.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '99');
  await expect(payments.getByText('Saldado', { exact: true })).toHaveCount(0);
  await expect(payments.getByText('Bizum')).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(payments).toBeVisible();
    expect(await payments.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await payments.screenshot({
      path: testInfo.outputPath(`bg019-pagos-${width}.png`),
      animations: 'disabled',
    });
  }
  await context.setOffline(true);
  await expect(payments.getByText('Último saldo verificado · Sin conexión')).toBeVisible();
  await expect(payments.getByText('Bizum')).toHaveCount(0);
  await expect(payments.getByRole('button', { name: 'Registrar cobro' })).toBeDisabled();
  await context.setOffline(false);
  await payments.getByRole('button', { name: 'Anular anotación' }).click();
  const reversal = page.getByRole('dialog', { name: 'Anular anotación' });
  await expect(reversal.getByText('No devuelve dinero.', { exact: false })).toBeVisible();
  await reversal.getByLabel('Motivo de la anulación').selectOption('duplicate');
  await reversal.getByRole('button', { name: 'Confirmar anulación' }).click();
  await expect(payments.getByText('Anotación anulada', { exact: true })).toBeVisible();
  await expect(payments.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
});

async function loginForPayments(page: Page, account: { mail: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(account.mail);
  await page.getByLabel('Contraseña', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Presupuestos', exact: true })).toBeVisible();
  await page.goto('/projects/obra-demo');
  return page.getByRole('region', { name: 'Pagos', exact: true });
}

async function wirePayment(idToken: string, operation: string, data = {}) {
  const response = await fetch(`http://127.0.0.1:58415/${demo}/europe-southwest1/${operation}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ data: { projectId: 'obra-demo', ...data } }),
  });
  expect(response.ok).toBe(true);
  return (await response.json()).result;
}

const wireReceipt = (idToken: string, method = 'cash', baseCents = 2, vatCents = 1) =>
  wirePayment(idToken, 'recordProjectPayment', {
    operationId: randomUUID(),
    method,
    baseCents,
    vatCents,
    effectiveDate: '2026-01-01',
    timeZone: 'Europe/Madrid',
  });

async function startProportionalReceipt(page: Page, payments: ReturnType<Page['getByRole']>) {
  await payments.getByRole('button', { name: 'Registrar cobro', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Registrar cobro' });
  await form.getByLabel('Importe recibido (€)').fill('1,70');
  await form.getByLabel('Fecha del cobro').fill('2026-01-01');
  await form.getByLabel('Medio de cobro').selectOption('bizum');
  return form;
}

test('recovers the exact ambiguous receipt after server refresh and dialog reopen', async ({
  page,
  context,
}, testInfo) => {
  test.skip(!enabled, 'Payments explicitly disabled.');
  const account = await seedPaymentsProject();
  const payments = await loginForPayments(page, account);
  const form = await startProportionalReceipt(page, payments);
  const attempts: Array<Record<string, unknown>> = [];
  await page.route(`**${recordCall}`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    attempts.push(route.request().postDataJSON().data);
    if (attempts.length > 1) return route.continue();
    const written = await route.fetch();
    expect(written.ok()).toBe(true);
    expect((await written.json()).result.movement).toMatchObject({
      revision: 1,
      baseCents: 140,
      vatCents: 30,
    });
    return route.abort('failed');
  });
  await form.getByRole('button', { name: 'Guardar cobro' }).click();
  await expect(
    page.getByText('No se ha podido confirmar el cobro.', { exact: false }).first(),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
  await wireReceipt(account.idToken, 'other'); // The client's saved receipt is now older than the head.
  await context.setOffline(true);
  await expect(payments.getByText('Último saldo verificado · Sin conexión')).toBeVisible();
  await context.setOffline(false);
  await expect(payments.getByText('Bizum')).toBeVisible();
  await expect(payments.getByRole('button', { name: 'Registrar cobro', exact: true })).toHaveCount(
    0,
  );
  const review = payments.getByRole('button', { name: 'Revisar cobro pendiente' });
  await review.click();
  const pending = page.getByRole('dialog', { name: 'Cobro pendiente de confirmar' });
  await expect(pending.getByText('Base: 1,40 € · IVA: 0,30 €')).toBeVisible();
  await expect(pending.getByRole('button', { name: 'Reintentar el mismo envío' })).toBeFocused();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await pending.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await pending.screenshot({
      path: testInfo.outputPath(`bg019-reintento-${width}.png`),
      animations: 'disabled',
    });
  }
  await page.keyboard.press('Escape');
  await expect(review).toBeFocused();
  await review.click();
  const head = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith(queryCall),
  );
  await pending.getByRole('button', { name: 'Reintentar el mismo envío' }).click();
  await expect(pending).toHaveCount(0);
  expect((await head).postDataJSON().data).toEqual({ projectId: 'obra-demo' });
  await expect(payments.getByRole('listitem')).toHaveCount(2);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  const ledger = await wirePayment(account.idToken, 'getProjectPayments');
  expect(
    ledger.movements.map(({ revision, method }: { revision: number; method: string }) => ({
      revision,
      method,
    })),
  ).toEqual([
    { revision: 2, method: 'other' },
    { revision: 1, method: 'bizum' },
  ]);
  expect(ledger.summary.project.netReceived).toEqual({
    baseCents: 142,
    vatCents: 31,
    totalCents: 173,
  });
});

test('reconciles the history head after a remote revision and keeps actions disabled if the read fails', async ({
  page,
}) => {
  test.skip(!enabled, 'Payments explicitly disabled.');
  const account = await seedPaymentsProject();
  for (let index = 0; index < 21; index++) await wireReceipt(account.idToken);
  const payments = await loginForPayments(page, account);
  await payments.getByRole('button', { name: 'Cargar más movimientos' }).click();
  await expect(payments.getByRole('listitem')).toHaveCount(21);
  await wireReceipt(account.idToken, 'external_card');
  const form = await startProportionalReceipt(page, payments);
  let writeCount = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith(recordCall)) writeCount++;
  });
  await page.route(`**${queryCall}`, async (route) => {
    if (route.request().method() !== 'POST' || writeCount !== 1) return route.continue();
    await route.fulfill({
      status: 500,
      headers: { 'access-control-allow-origin': '*' },
      json: { error: { status: 'INTERNAL', message: 'Fixture de lectura fallida' } },
    });
  });
  await form.getByRole('button', { name: 'Guardar cobro' }).click();
  await expect(form).toHaveCount(0);
  await expect(payments.getByText('Historial desactualizado', { exact: false })).toBeVisible();
  await expect(payments.getByRole('listitem')).toHaveCount(0);
  await expect(payments.getByRole('button', { name: 'Registrar cobro' })).toBeDisabled();
  await expect(payments.getByRole('button', { name: 'Anular anotación' })).toHaveCount(0);
  await page.unroute(`**${queryCall}`);
  await payments.getByRole('button', { name: 'Volver a consultar' }).click();
  await expect(payments.getByText('Tarjeta externa')).toBeVisible();
  await expect(payments.getByRole('listitem')).toHaveCount(20);
  await payments.getByRole('button', { name: 'Cargar más movimientos' }).click();
  await expect(payments.getByRole('listitem')).toHaveCount(23);
  expect(writeCount).toBe(1);
});

test('drops an authenticated response from the previous account after switching with a read in flight', async ({
  page,
}) => {
  test.skip(!enabled, 'Payments explicitly disabled.');
  const first = await seedPaymentsProject();
  const second = await seedPaymentsProject();
  await wireReceipt(first.idToken, 'bizum', 140, 30);
  const fetched = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const settled = Promise.withResolvers<void>();
  let intercepted = false;
  await page.route(`**${queryCall}`, async (route) => {
    if (route.request().method() !== 'POST' || intercepted) return route.continue();
    intercepted = true;
    const result = await route.fetch();
    expect((await result.json()).result.movements).toHaveLength(1);
    fetched.resolve();
    await release.promise;
    await route.fulfill({ response: result });
    settled.resolve();
  });
  await loginForPayments(page, first);
  await fetched.promise;
  try {
    const signOut = page.getByRole('button', { name: 'Cerrar sesión', exact: true }).first();
    await signOut.click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Cerrar sesión', exact: true })
      .click();
    await page.getByLabel('Email', { exact: true }).fill(second.mail);
    await page.getByLabel('Contraseña', { exact: true }).fill(second.password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.getByRole('link', { name: 'Proyectos', exact: true }).click();
    await page
      .getByRole('region', { name: 'Lista de proyectos' })
      .getByRole('link', { name: /Reforma de muestra/ })
      .click();
    const payments = page.getByRole('region', { name: 'Pagos', exact: true });
    await expect(payments.getByText('No hay cobros registrados.')).toBeVisible();
    release.resolve();
    await settled.promise;
    await expect(payments.getByText('Bizum')).toHaveCount(0);
    await expect(payments.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  } finally {
    release.resolve();
  }
});

test('distinguishes no connection, checking and an unverifiable balance inside the dialog', async ({
  page,
  context,
}) => {
  test.skip(!enabled, 'Payments explicitly disabled.');
  const account = await seedPaymentsProject();
  const payments = await loginForPayments(page, account);
  const form = await startProportionalReceipt(page, payments);
  const requested = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(`**${queryCall}`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    requested.resolve();
    await release.promise;
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json: {
        result: {
          ledgerRevision: 0,
          summary: { status: 'unavailable', reason: 'unverifiable_amount' },
          movements: [],
          nextCursor: null,
        },
      },
    });
  });
  await context.setOffline(true);
  await expect(form.getByText('Sin conexión.', { exact: false })).toBeVisible();
  try {
    await context.setOffline(false);
    await requested.promise;
    await expect(form.getByText('Comprobando el saldo del proyecto…')).toBeVisible();
    await expect(form.getByText('Sin conexión.', { exact: false })).toHaveCount(0);
  } finally {
    release.resolve();
  }
  await expect(form.getByText('El saldo del proyecto no está verificado.')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Guardar cobro' })).toBeDisabled();
});

test('loads history in pages of 20 only when requested', async ({ page }) => {
  test.skip(!enabled, 'Payments explicitly disabled.');
  const { mail, password, idToken } = await seedPaymentsProject();
  for (let index = 0; index < 21; index++) {
    const response = await fetch(
      `http://127.0.0.1:58415/${demo}/europe-southwest1/recordProjectPayment`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          data: {
            projectId: 'obra-demo',
            operationId: randomUUID(),
            method: 'cash',
            baseCents: 2,
            vatCents: 1,
            effectiveDate: '2026-01-01',
            timeZone: 'Europe/Madrid',
          },
        }),
      },
    );
    expect(response.ok).toBe(true);
  }
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(mail);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Presupuestos', exact: true })).toBeVisible();
  await page.goto('/projects/obra-demo');
  const payments = page.getByRole('region', { name: 'Pagos', exact: true });
  const loadMore = payments.getByRole('button', { name: 'Cargar más movimientos' });
  await expect(payments.getByRole('listitem')).toHaveCount(20);
  const next = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith(queryCall),
  );
  await loadMore.click();
  expect((await next).postDataJSON().data).toMatchObject({
    projectId: 'obra-demo',
    cursor: expect.stringMatching(/^[A-Za-z0-9]{20}$/),
  });
  await expect(payments.getByRole('listitem')).toHaveCount(21);
  await expect(loadMore).toHaveCount(0);
});

test('descarta el cursor anterior y relee cabecera si cambia la revisión al paginar', async ({
  page,
}) => {
  test.skip(!enabled, 'Payments explicitly disabled.');
  const account = await seedPaymentsProject();
  for (let index = 0; index < 21; index++) await wireReceipt(account.idToken);
  const payments = await loginForPayments(page, account);
  await expect(payments.getByRole('listitem')).toHaveCount(20);
  await wireReceipt(account.idToken, 'external_card');
  const cursors: (string | undefined)[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith(queryCall))
      cursors.push(request.postDataJSON().data.cursor);
  });
  await payments.getByRole('button', { name: 'Cargar más movimientos' }).click();
  await expect(payments.getByText('Tarjeta externa')).toBeVisible();
  await expect(payments.getByRole('listitem')).toHaveCount(20);
  expect(cursors).toEqual([expect.any(String), undefined]);
  await payments.getByRole('button', { name: 'Cargar más movimientos' }).click();
  await expect(payments.getByRole('listitem')).toHaveCount(22);
});
