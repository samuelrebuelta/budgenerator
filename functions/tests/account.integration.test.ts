import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { deleteAccountData, exportAccountData } from '../src/account/account';

const auth = getAuth();
const firestore = getFirestore();
const token = () => randomUUID().replaceAll('-', '').slice(0, 32);

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw new Error('Account integration tests require Auth and Firestore emulators.');
});

async function seedAccount() {
  const uid = `account-${randomUUID()}`;
  const otherUid = `account-other-${randomUUID()}`;
  await auth.createUser({ uid, email: `${uid}@example.test`, emailVerified: true });
  const publicToken = token();
  const batch = firestore.batch();
  batch.set(firestore.doc(`users/${uid}`), { uid, accountData: { plan: 'free' } });
  batch.set(firestore.doc(`users/${uid}/budgets/b1`), { id: 'b1', info: { clientName: 'X' } });
  batch.set(firestore.doc(`users/${uid}/projects/p1`), { id: 'p1' });
  batch.set(firestore.doc(`users/${uid}/projects/p1/workItems/w1`), { id: 'w1' });
  batch.set(firestore.doc(`users/${uid}/leads/l1`), { createdAt: Timestamp.now() });
  batch.set(firestore.doc(`users/${uid}/pushDevices/d1`), {
    registrationToken: 'secret-token-value',
    registrationTokenHash: 'hash',
    enabled: true,
  });
  batch.set(firestore.doc(`sharedBudgets/${token()}`), { ownerUid: uid, expiresAt: 1 });
  batch.set(firestore.doc(`publicQuoteTokens/${publicToken}`), { ownerUid: uid, active: true });
  batch.set(firestore.doc(`quoteEstimatorLinks/${uid}`), { token: publicToken });
  batch.set(firestore.doc(`quoteEstimateRateLimits/${publicToken}`), { count: 1 });
  batch.set(firestore.doc(`quoteLeadRateLimits/${publicToken}`), { count: 1 });
  batch.set(firestore.doc(`pushInstallationIndex/hash-${uid}`), { uid, installationId: 'd1' });
  batch.set(firestore.doc(`notificationDeviceCounts/${uid}`), { count: 1 });
  batch.set(firestore.doc(`leadNotificationJobs/job-${uid}`), { uid, leadId: 'l1' });
  // Another account's data must survive.
  batch.set(firestore.doc(`users/${otherUid}/budgets/b1`), { id: 'b1' });
  batch.set(firestore.doc(`sharedBudgets/${token()}`), { ownerUid: otherUid, expiresAt: 1 });
  await batch.commit();
  return { uid, otherUid, publicToken };
}

describe('account deletion', () => {
  it('deletes every document of the account and the Auth user, and is idempotent', async () => {
    const { uid, otherUid, publicToken } = await seedAccount();

    await expect(deleteAccountData(uid)).resolves.toEqual({ deleted: true, authUserDeleted: true });

    const userTree = await firestore.doc(`users/${uid}`).listCollections();
    expect(userTree).toHaveLength(0);
    expect((await firestore.doc(`users/${uid}`).get()).exists).toBe(false);
    for (const path of [
      `publicQuoteTokens/${publicToken}`,
      `quoteEstimatorLinks/${uid}`,
      `quoteEstimateRateLimits/${publicToken}`,
      `quoteLeadRateLimits/${publicToken}`,
      `pushInstallationIndex/hash-${uid}`,
      `notificationDeviceCounts/${uid}`,
      `leadNotificationJobs/job-${uid}`,
    ])
      expect((await firestore.doc(path).get()).exists, path).toBe(false);
    expect(
      (await firestore.collection('sharedBudgets').where('ownerUid', '==', uid).get()).size,
    ).toBe(0);
    await expect(auth.getUser(uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });

    // Other accounts are untouched.
    expect((await firestore.doc(`users/${otherUid}/budgets/b1`).get()).exists).toBe(true);
    expect(
      (await firestore.collection('sharedBudgets').where('ownerUid', '==', otherUid).get()).size,
    ).toBe(1);

    // A retry after success (or a partial failure) completes without errors.
    await expect(deleteAccountData(uid)).resolves.toEqual({
      deleted: true,
      authUserDeleted: false,
    });
    await firestore.recursiveDelete(firestore.doc(`users/${otherUid}`));
  });
});

describe('account export', () => {
  it('returns every account document without push credentials', async () => {
    const { uid } = await seedAccount();
    const exported = await exportAccountData(uid);
    const paths = exported.documents.map((document) => document.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        `users/${uid}`,
        `users/${uid}/budgets/b1`,
        `users/${uid}/projects/p1/workItems/w1`,
        `users/${uid}/leads/l1`,
        `users/${uid}/pushDevices/d1`,
        `quoteEstimatorLinks/${uid}`,
      ]),
    );
    expect(paths.some((path) => path.startsWith('sharedBudgets/'))).toBe(true);
    expect(JSON.stringify(exported)).not.toContain('secret-token-value');
    expect(exported.account).toMatchObject({ uid, emailVerified: true });
    const lead = exported.documents.find((document) => document.path.endsWith('/leads/l1'));
    expect(typeof (lead?.data as { createdAt?: unknown }).createdAt).toBe('string');
    await deleteAccountData(uid);
  });
});

describe.skipIf(!process.env.FUNCTIONS_EMULATOR_HOST)('deleteAccount callable', () => {
  const projectId = process.env.GCLOUD_PROJECT ?? getApp().options.projectId;
  const endpoint = `http://${process.env.FUNCTIONS_EMULATOR_HOST}/${projectId}/europe-southwest1/deleteAccount`;

  beforeAll(() => {
    if (!projectId?.startsWith('demo-')) throw new Error('Use an isolated demo Firebase project.');
  });

  async function recentAccount() {
    const response = await fetch(
      `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `rgpd-${randomUUID()}@example.test`,
          password: 'DemoAccount1!',
          returnSecureToken: true,
        }),
      },
    );
    expect(response.ok).toBe(true);
    const { localId: uid, idToken } = (await response.json()) as {
      localId: string;
      idToken: string;
    };
    const root = firestore.doc(`users/${uid}`);
    const budget = root.collection('budgets').doc('b1');
    await Promise.all([root.set({ uid }), budget.set({ id: 'b1' })]);
    return { uid, idToken, root, budget };
  }

  async function call(data: unknown, idToken?: string) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({ data }),
    });
    return { status: response.status, body: await response.json() };
  }

  async function expectIntact(account: Awaited<ReturnType<typeof recentAccount>>) {
    await expect(auth.getUser(account.uid)).resolves.toMatchObject({ uid: account.uid });
    expect((await account.root.get()).data()).toEqual({ uid: account.uid });
    expect((await account.budget.get()).data()).toEqual({ id: 'b1' });
  }

  it('rejects expected A with the recent token of B before deleting anything', async () => {
    const [a, b] = await Promise.all([recentAccount(), recentAccount()]);
    expect(await call({ expectedUid: a.uid }, b.idToken)).toMatchObject({
      status: 403,
      body: { error: { status: 'PERMISSION_DENIED', details: { reason: 'account_uid_mismatch' } } },
    });
    await Promise.all([expectIntact(a), expectIntact(b)]);
  });

  it.each(['matched', 'legacy'])('deletes only the authenticated user (%s)', async (mode) => {
    const [a, b] = await Promise.all([recentAccount(), recentAccount()]);
    expect(await call(mode === 'matched' ? { expectedUid: a.uid } : null, a.idToken)).toMatchObject(
      {
        status: 200,
        body: { result: { deleted: true } },
      },
    );
    await expect(auth.getUser(a.uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect((await a.root.get()).exists).toBe(false);
    expect((await a.budget.get()).exists).toBe(false);
    await expectIntact(b);
  });

  it('rejects malformed payloads instead of falling back to legacy', async () => {
    const a = await recentAccount();
    for (const data of [
      {},
      { expectedUid: null },
      { expectedUid: 2 },
      { expectedUid: '' },
      { expectedUid: ' ' },
      { expectedUid: 'x'.repeat(129) },
      [],
      { expectedUid: a.uid, extra: true },
    ]) {
      expect(await call(data, a.idToken)).toMatchObject({
        status: 400,
        body: {
          error: {
            status: 'INVALID_ARGUMENT',
            details: { reason: 'account_delete_invalid_payload' },
          },
        },
      });
    }
    await expectIntact(a);
  });

  it('does not trust an expected UID without Auth', async () => {
    const a = await recentAccount();
    expect(await call({ expectedUid: a.uid })).toMatchObject({
      status: 401,
      body: { error: { status: 'UNAUTHENTICATED' } },
    });
    await expectIntact(a);
  });
});
