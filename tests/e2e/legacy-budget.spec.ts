import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { expect, test } from '@playwright/test';
import { doc, setDoc } from 'firebase/firestore';
import { legacyBudget } from '../../packages/firebase-api/tests/legacyBudgetFixture';
import { sampleDocument, user } from '../fixtures';
import { writeStoredDocument } from './seed';

const demoProject = 'demo-bg020-overlay';
test.skip(
  process.env.VITE_BG020_LEGACY_DEMO !== 'true' ||
    process.env.E2E_FIREBASE_PROJECT_ID !== demoProject,
  'Solo para el overlay BG020 en el demo dedicado.',
);

function localEndpoint(host: string | undefined): host is string {
  const match = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(host ?? '');
  return Boolean(match && match[0] === host && Number(match[1]) <= 65535);
}

test('consulta presupuestos anteriores: lista, enlace directo y detalle sin acciones', async ({
  page,
}) => {
  const projectId = demoProject;
  const auth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestore = process.env.FIRESTORE_EMULATOR_HOST;
  if (!localEndpoint(auth) || !localEndpoint(firestore))
    throw new Error('Solo se permiten emuladores locales demo-.');

  const email = `legacy-${randomUUID()}@example.test`;
  const password = 'Synthetic-bg020-qa!';
  const authEndpoint = `http://${auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`;
  const signup = await fetch(authEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  expect(signup.ok).toBe(true);
  const { localId: uid } = (await signup.json()) as { localId: string };
  const emulator = new URL(`http://${firestore}`);
  const env = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: emulator.hostname,
      port: Number(emulator.port),
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
  try {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `users/${uid}`), { ...user(uid), email });
      const historical = legacyBudget('old', 'sections');
      await setDoc(doc(db, `users/${uid}/budgets/old`), {
        ...historical,
        info: { ...historical.info, date: '2025-02-30' },
        adjustment: { multiplier: 1.15, reason: 'Histórico' },
        ivaRate: 0,
        projectId: 'legacy-project',
      });
      await setDoc(doc(db, `users/${uid}/budgets/broken`), {
        ...legacyBudget('broken'),
        workItems: null,
      });
      await setDoc(doc(db, `users/${uid}/budgets/mixed`), {
        ...legacyBudget('mixed'),
        schemaVersion: 1,
      });
      await writeStoredDocument(
        db,
        `users/${uid}/budgets/current`,
        sampleDocument('budget', { clientName: 'Cliente canónico' }),
        { number: 1 },
      );
    });

    await page.goto('/budgets');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Contraseña', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();

    const list = page.getByRole('region', { name: /Presupuestos anteriores a BC3/ });
    const row = list.getByRole('link', { name: /Cliente anterior/ });
    await expect(row).toContainText(/11,50\s*€/);
    await expect(row).toContainText('Fecha no disponible');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Lista de presupuestos incompleta' }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /Cliente canónico/ })).toBeVisible();
    await expect(page.getByText('No hay presupuestos', { exact: true })).toHaveCount(0);
    await expect(list.getByRole('link', { name: /Datos históricos no disponibles/ })).toContainText(
      'Sin importe',
    );
    await row.click();
    await expect(page.getByRole('heading', { name: 'Pintura', exact: true })).toBeVisible();

    // Narrow viewport and direct navigation do not depend on entering via the list.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/budget/old?leadId=ignored');
    await expect(page.getByRole('heading', { name: 'Presupuesto anterior a BC3' })).toBeVisible();
    await expect(page.getByText('Pared', { exact: true })).toBeVisible();
    await expect(page.getByText(/Cliente anterior.*Fecha no disponible/)).toBeVisible();
    await expect(page.getByText(/Precio unitario: 5,75\s*€/)).toBeVisible();
    await expect(page.getByText(/Ajuste.*Histórico/)).toBeVisible();
    await expect(page.getByText('IVA (0 %)', { exact: true })).toBeVisible();
    await expect(page.getByText('Total histórico', { exact: true }).locator('..')).toContainText(
      /11,50\s*€/,
    );
    await expect(
      page
        .getByRole('main')
        .getByRole('button', { name: /guardar|compartir|exportar|aceptar|eliminar|convertir/i }),
    ).toHaveCount(0);
    await expect(page.getByLabel('Nombre del cliente', { exact: true })).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        Object.keys(sessionStorage).some((key) => key.startsWith('cimbra-draft:')),
      ),
    ).toBe(false);

    await page.goto('/budget/broken');
    await expect(page.getByText(/Los datos históricos no se pueden leer/)).toBeVisible();
    await expect(page.getByText('Total histórico', { exact: true })).toHaveCount(0);
    await page.goto('/budget/missing');
    await expect(page.getByText('No se ha encontrado el presupuesto.')).toBeVisible();
  } finally {
    await env.cleanup();
  }
});
