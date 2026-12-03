import { describe, expect, it, vi } from 'vitest';
import { fetchLegacyBudget, summarizeLegacyBudgetSnapshot } from '../src/legacyBudget';
import fixture from '../../domain/tests/fixtures/legacyBudget.json';
import { memoryFirestore } from './memoryFirestore';

const root = 'users/demo-owner/budgets';
const secret = 'private-test-data';

describe('presupuestos privados pre-BC3', () => {
  it('lee solo la raíz privada desde servidor y usa el ID del snapshot', async () => {
    const store = memoryFirestore();
    store.data.set(`${root}/stored-id`, fixture);
    store.data.set('sharedBudgets/stored-id', { private: secret });
    const read = vi.fn(store.sdk.getDocFromServer);
    const opts = { database: store.database, sdk: { doc: store.sdk.doc, getDocFromServer: read } };
    const before = structuredClone(store.data);

    await expect(fetchLegacyBudget(opts, 'demo-owner', 'stored-id')).resolves.toMatchObject({
      status: 'legacy-readable',
      id: 'stored-id',
      budget: { id: 'stored-id', totals: { total: 125.81 } },
    });
    expect(read).toHaveBeenCalledExactlyOnceWith(store.reference(`${root}/stored-id`));
    expect(store.data).toEqual(before);
  });

  it('solo devuelve missing si el servidor confirma que la raíz no existe', async () => {
    const store = memoryFirestore();
    await expect(fetchLegacyBudget(store, 'demo-owner', 'missing')).resolves.toStrictEqual({
      status: 'missing',
    });

    const snap = await store.sdk.getDocFromServer(store.reference(`${root}/empty`));
    store.sdk.getDocFromServer = async () => ({
      ...snap,
      exists: (() => true) as typeof snap.exists,
    });
    await expect(fetchLegacyBudget(store, 'demo-owner', 'empty')).resolves.toStrictEqual({
      status: 'legacy-unreadable',
      id: 'empty',
      issue: { code: 'no-details', path: '$' },
    });
  });

  it.each([{ kind: null }, { schemaVersion: 999 }, { revision: 1 }, { document: false }])(
    'delega una raíz parcialmente canónica aun cuando tenga alias legados (%#)',
    async (marker) => {
      const store = memoryFirestore();
      store.data.set(`${root}/mixed`, { ...fixture, ...marker, extra: secret });
      await expect(fetchLegacyBudget(store, 'demo-owner', 'mixed')).resolves.toStrictEqual({
        status: 'canonical',
        id: 'mixed',
      });
    },
  );

  it('no vuelve a publicar datos ni asigna importe cero a alias incompatibles', async () => {
    const store = memoryFirestore();
    store.data.set(`${root}/bad`, { ...fixture, sections: [], extra: secret });
    await expect(fetchLegacyBudget(store, 'demo-owner', 'bad')).resolves.toStrictEqual({
      status: 'legacy-unreadable',
      id: 'bad',
      issue: { code: 'conflicting-aliases', path: '$.workItems', otherPath: '$.sections' },
    });
  });

  it.each(['permission-denied', 'firestore/unavailable', 'not-found', secret])(
    'preserva el fallo de lectura como rechazo seguro (%#)',
    async (code) => {
      const store = memoryFirestore();
      store.sdk.getDocFromServer = async () => {
        throw Object.assign(new Error(secret), { code });
      };
      const error: unknown = await fetchLegacyBudget(store, 'demo-owner', 'stored-id').catch(
        (value: unknown) => value,
      );
      expect(error).toMatchObject({
        code:
          code === 'permission-denied'
            ? code
            : code === 'firestore/unavailable'
              ? 'unavailable'
              : 'read-failed',
      });
      expect(String(error)).not.toContain(secret);
      expect(JSON.stringify(error)).not.toContain(secret);
      expect(error).not.toHaveProperty('cause');
    },
  );

  it('rechaza segmentos con rutas antes de tocar el SDK', async () => {
    const { sdk, database } = memoryFirestore();
    const doc = vi.fn(sdk.doc);
    const getDocFromServer = vi.fn(sdk.getDocFromServer);
    await expect(
      fetchLegacyBudget({ sdk: { doc, getDocFromServer }, database }, 'demo-owner', '../other'),
    ).rejects.toMatchObject({ code: 'invalid-path' });
    expect(doc).not.toHaveBeenCalled();
    expect(getDocFromServer).not.toHaveBeenCalled();
  });
});

describe('resumen desde el snapshot de listado ya cargado', () => {
  it('distingue colección vacía de mezcla de canónicos, legibles e ilegibles sin releer', async () => {
    const store = memoryFirestore();
    const query = store.reference(root);
    expect(summarizeLegacyBudgetSnapshot(await store.sdk.getDocs(query))).toStrictEqual({
      total: 0,
      canonical: 0,
      legacyReadable: 0,
      legacyUnreadable: 0,
      entries: [],
    });
    store.data.set(`${root}/a`, { revision: 1, extra: secret });
    expect(summarizeLegacyBudgetSnapshot(await store.sdk.getDocs(query))).toStrictEqual({
      total: 1,
      canonical: 1,
      legacyReadable: 0,
      legacyUnreadable: 0,
      entries: [{ status: 'canonical', id: 'a' }],
    });
    store.data.set(`${root}/b`, { ...fixture, extra: secret });
    store.data.set(`${root}/c`, { workItems: null, extra: secret });
    store.data.set('users/other/budgets/d', fixture);
    const snapshot = await store.sdk.getDocs(query);
    const summary = summarizeLegacyBudgetSnapshot(snapshot);
    expect(summary).toStrictEqual({
      total: 3,
      canonical: 1,
      legacyReadable: 1,
      legacyUnreadable: 1,
      entries: [
        { status: 'canonical', id: 'a' },
        {
          status: 'legacy-readable',
          id: 'b',
          clientName: fixture.info.clientName,
          date: fixture.info.date,
          budgetNumber: fixture.info.budgetNumber,
          createdAt: fixture.createdAt,
          total: 125.81,
        },
        { status: 'legacy-unreadable', id: 'c', issue: { code: 'invalid-field', path: '$.info' } },
      ],
    });
    expect(JSON.stringify(summary)).not.toContain(secret);
  });
});
