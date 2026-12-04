import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportAccount } from '../functions/src/index';

const stored = vi.hoisted(() => new Map<string, unknown>());

vi.mock('../functions/src/core/firebase', () => {
  function doc(path: string) {
    const ref = {
      path,
      parent: { id: path.split('/').at(-2) },
      get: async () => ({ ref, exists: stored.has(path), data: () => stored.get(path) }),
      listCollections: async () => {
        const children = [...stored.keys()]
          .filter((key) => key.startsWith(`${path}/`))
          .map((key) => key.slice(path.length + 1).split('/'));
        return [...new Set(children.map(([name]) => name))].map((name) => ({
          listDocuments: async () =>
            [...new Set(children.filter(([coll]) => coll === name).map(([, id]) => id))].map((id) =>
              doc(`${path}/${name}/${id}`),
            ),
        }));
      },
    };
    return ref;
  }

  return {
    adminAuth: () => ({
      getUser: async (uid: string) => ({ uid, emailVerified: true, metadata: {} }),
    }),
    firestore: {
      doc,
      collection: (name: string) => ({
        where: (field: string, _op: string, value: unknown) => ({
          get: async () => ({
            docs: await Promise.all(
              [...stored]
                .filter(
                  ([path, data]) =>
                    path.split('/').length === 2 &&
                    path.startsWith(`${name}/`) &&
                    (data as Record<string, unknown>)?.[field] === value,
                )
                .map(([path]) => doc(path).get()),
            ),
          }),
        }),
      }),
    },
  };
});

vi.mock('../functions/src/privacyNotice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../functions/src/privacyNotice')>()),
  findOwnerPrivacyNotice: async () => null,
}));

const owner = 'owner-fixture';
const other = 'other-fixture';
const slotPath = `users/${owner}/protectedBudgetCreation/receipt`;
const budgetId = `bg018_${'a'.repeat(32)}`;
const budgetPath = `users/${owner}/budgets/${budgetId}`;
const createdAt = '2026-11-30T12:00:00.000Z';
const ready = {
  id: budgetId,
  phase: 'ready',
  generation: 'private-generation',
  from: { phase: 'committed', generation: 'private-previous-generation' },
  commandId: 'private-command',
};
const committed = {
  ...ready,
  phase: 'committed',
  receipt: { number: 7, createdAt, fingerprint: { version: 1, value: 'b'.repeat(64) } },
};

function run(uid: string, data?: unknown) {
  return exportAccount.run({ auth: { uid }, data } as Parameters<typeof exportAccount.run>[0]);
}

beforeEach(() => {
  stored.clear();
  stored.set(`users/${owner}`, { uid: owner });
  stored.set(`users/${other}`, { uid: other });
});

describe('protected creation receipt in account export', () => {
  it('exports only the reserved budget identity and phase of a valid ready receipt', async () => {
    stored.set(slotPath, ready);

    const result = await run(owner);

    expect(result.documents.find(({ path }) => path === slotPath)).toEqual({
      path: slotPath,
      data: { phase: 'ready', budgetId },
    });
  });

  it('exports business receipt fields without changing the budget or its edited content', async () => {
    const budget = { id: budgetId, number: 7, budgetNumber: '2026-EDIT', revision: 3 };
    const content = { index: 0, revision: 3, data: '{"name":"Edited item"}' };
    stored.set(slotPath, committed);
    stored.set(budgetPath, budget);
    stored.set(`${budgetPath}/content/0`, content);

    const result = await run(owner);

    expect(result.documents).toEqual(
      expect.arrayContaining([
        { path: slotPath, data: { phase: 'committed', budgetId, number: 7, createdAt } },
        { path: budgetPath, data: budget },
        { path: `${budgetPath}/content/0`, data: content },
      ]),
    );
  });

  it.each([
    ['unknown phase', { ...ready, phase: 'future', payload: 'private-payload' }],
    ['unknown top-level field', { ...ready, payload: { text: 'private-payload' } }],
    ['invalid budget ID', { ...ready, id: 'foreign-looking-id' }],
    ['invalid predecessor', { ...ready, from: { ...ready.from, payload: 'private-payload' } }],
    ['noncanonical date', { ...committed, receipt: { ...committed.receipt, createdAt: '2026' } }],
    ['invalid number', { ...committed, receipt: { ...committed.receipt, number: 0 } }],
    [
      'nested key metadata',
      {
        ...committed,
        receipt: {
          ...committed.receipt,
          fingerprint: { ...committed.receipt.fingerprint, keyId: 'private-key-id' },
        },
      },
    ],
  ])('exports only an unknown marker for %s', async (_label, data) => {
    stored.set(slotPath, data);

    expect((await run(owner)).documents.find(({ path }) => path === slotPath)).toEqual({
      path: slotPath,
      data: { phase: 'unknown' },
    });
  });

  it('omits descendants of the private receipt even if the receipt is absent', async () => {
    const nested = `${slotPath}/payloads/private-child-name/deeper/private-grandchild-name`;
    stored.set(nested, { text: 'private-nested-payload' });

    const result = await run(owner);

    expect(
      result.documents.some(({ path }) => path === slotPath || path.startsWith(`${slotPath}/`)),
    ).toBe(false);
  });

  it('does not apply the projection to other paths, including payment movements', async () => {
    const unchanged = [
      `users/${owner}/protectedBudgetCreation/receipt-archive`,
      `users/${owner}/protectedBudgetCreationArchive/receipt`,
      `${budgetPath}/protectedBudgetCreation/receipt`,
      `users/${owner}/projects/project-fixture/paymentMovements/receipt`,
    ].map((path) => ({ path, data: { phase: 'ready', payload: 'ordinary-exported-data' } }));
    for (const { path, data } of unchanged) stored.set(path, data);

    expect((await run(owner)).documents).toEqual(expect.arrayContaining(unchanged));
  });

  it('exports only the authenticated account even when the payload names another owner', async () => {
    stored.set(slotPath, committed);
    stored.set(budgetPath, { id: budgetId, clientName: 'private-owner-client' });
    const ownPath = `users/${other}/protectedBudgetCreation/receipt`;
    const ownId = `bg018_${'c'.repeat(32)}`;
    stored.set(ownPath, { ...ready, id: ownId });

    const result = await run(other, { uid: owner, expectedUid: owner });

    expect(result.account).toMatchObject({ uid: other });
    expect(result.documents).toEqual([
      { path: `users/${other}`, data: { uid: other } },
      { path: ownPath, data: { phase: 'ready', budgetId: ownId } },
    ]);
  });
});
