import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  collection,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { renderBg019ReceiptRules } from '../../scripts/render-bg019-receipt-rules.mjs';
import { deleteReceiptAccountData } from '../src/account/account';
import { adminApp, adminAuth, firestore } from '../src/core/firebase';
import { deleteAccount } from '../src/index';

const demoProject = 'demo-bg019-receipt-deletion';
const projectId = process.env.GCLOUD_PROJECT ?? '';
const operation = '8d549aac-8fcf-4010-8b77-990fc9789baf';
const nextOperation = '27f7b50c-486d-4c96-8b06-a0fcfc8075c6';
const authEndpoint = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const fsEndpoint = process.env.FIRESTORE_EMULATOR_HOST;
const fsPort = Number(fsEndpoint?.split(':')[1]);
const validEndpoint = (value: string | undefined) => {
  const parsed = Number(/^127\.0\.0\.1:(\d{1,5})$/.exec(value ?? '')?.[1]);
  return parsed > 0 && parsed <= 65535;
};
beforeAll(() => {
  if (
    ![demoProject, 'demo-bg010-notifications'].includes(projectId) ||
    adminApp.options.projectId !== projectId ||
    firestore.databaseId !== '(default)' ||
    !validEndpoint(authEndpoint) ||
    !validEndpoint(fsEndpoint)
  )
    throw new Error('Requires the exact demo project and both explicit loopback emulator ports.');
});
afterEach(() => vi.restoreAllMocks());

async function seed(expiresAt = Timestamp.fromMillis(Date.now() + 60_000)) {
  const uid = `bg019-receipt-qa-${randomUUID()}`;
  const work = `qa-work-${uid}`;
  const root = firestore.doc(`users/${uid}`);
  const project = root.collection('projects').doc(work);
  const receipt = project.collection('receipts').doc(operation);
  const grant = firestore.doc(`receiptQaAccess/${uid}/projects/${work}`);
  const fence = firestore.doc(
    `paymentAccountDeletionFences/${createHash('sha256').update(`bg019-account-deletion:${uid}`).digest('hex')}`,
  );
  const external = firestore.doc(`sharedBudgets/${randomUUID()}`);
  const email = `${uid}@example.test`;
  const password = randomUUID();
  await adminAuth().createUser({ uid, email, password });
  const batch = firestore.batch();
  batch.set(root, { uid });
  batch.set(project, { id: work });
  batch.set(receipt, { amountCents: 500, receivedDay: 20787, createdAt: Timestamp.now() });
  batch.set(grant, { expiresAt });
  batch.set(external, { ownerUid: uid });
  await batch.commit();
  return { uid, root, project, receipt, grant, fence, external, email, password };
}

it('denies a fresh client after the actual claim and revoke, before the first destructive sweep', async () => {
  const state = await seed();
  const other = await seed();
  const apps: FirebaseApp[] = [];
  let env: RulesTestEnvironment | undefined;
  const loadRules = (rules: string) =>
    initializeTestEnvironment({ projectId, firestore: { host: '127.0.0.1', port: fsPort, rules } });
  const connect = async (account: typeof state) => {
    const app = initializeApp({ projectId, apiKey: 'demo' }, randomUUID());
    apps.push(app);
    const auth = getAuth(app);
    connectAuthEmulator(auth, `http://${authEndpoint}`, { disableWarnings: true });
    await signInWithEmailAndPassword(auth, account.email, account.password);
    const db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', fsPort);
    return db;
  };
  try {
    env = await loadRules(
      renderBg019ReceiptRules({
        uid: state.uid,
        projectId: state.project.id,
        databaseId: '(default)',
        authTenant: null,
      }),
    );
    const db = await connect(state);
    expect((await getDocFromServer(doc(db, state.receipt.path))).exists()).toBe(true);
    const controlRefs = [other.root, other.project, other.receipt, other.grant, other.external];
    const controlBefore = await firestore.getAll(...controlRefs);

    const realBatch = firestore.batch.bind(firestore);
    const checkpoint = vi.spyOn(firestore, 'batch').mockImplementationOnce(() => {
      const batch = realBatch();
      const commit = batch.commit.bind(batch);
      vi.spyOn(batch, 'commit').mockImplementationOnce(async () => {
        const [fence, grant, receipt, external, root] = await firestore.getAll(
          state.fence,
          state.grant,
          state.receipt,
          state.external,
          state.root,
        );
        expect(fence.get('phase')).toBe('receipt-qa-sweeping');
        expect(grant.get('expiresAt').toMillis()).toBe(0);
        expect(grant.get('deletionGeneration')).toBe(fence.get('generation'));
        expect(grant.updateTime?.isEqual(fence.updateTime!)).toBe(true);
        expect([receipt.exists, external.exists, root.exists]).toEqual([true, true, true]);
        const freshDb = await connect(state);
        expect((await getDocFromServer(doc(freshDb, state.project.path))).exists()).toBe(true);
        const outcomes = await Promise.allSettled([
          getDocFromServer(doc(freshDb, state.receipt.path)),
          getDocsFromServer(collection(freshDb, state.receipt.parent.path)),
          setDoc(doc(freshDb, state.receipt.parent.path, nextOperation), {
            amountCents: 1,
            receivedDay: 20787,
            createdAt: serverTimestamp(),
          }),
        ]);
        for (const result of outcomes)
          expect(result).toMatchObject({
            status: 'rejected',
            reason: { code: 'permission-denied' },
          });
        return commit();
      });
      return batch;
    });
    await expect(deleteReceiptAccountData(state.uid)).resolves.toEqual({
      deleted: true,
      authUserDeleted: true,
    });
    expect(checkpoint).toHaveBeenCalled();
    const swept = await firestore.getAll(
      state.root,
      state.project,
      state.receipt,
      state.external,
      state.grant,
    );
    expect(swept.map((entry) => entry.exists)).toEqual([false, false, false, false, false]);
    expect((await state.fence.get()).get('phase')).toBe('receipt-qa-deleted');
    await expect(adminAuth().getUser(state.uid)).rejects.toMatchObject({
      code: 'auth/user-not-found',
    });
    const controlAfter = await firestore.getAll(...controlRefs);
    expect(controlAfter.map((entry) => entry.updateTime)).toEqual(
      controlBefore.map((entry) => entry.updateTime),
    );
    expect((await other.fence.get()).exists).toBe(false);
    await expect(adminAuth().getUser(other.uid)).resolves.toMatchObject({ uid: other.uid });
  } finally {
    await Promise.all(apps.map((app) => deleteApp(app)));
    if (env) {
      await env.cleanup();
      const off = await loadRules(readFileSync('firestore.rules', 'utf8'));
      await off.cleanup();
    }
  }
});

it.each([0, 1])('claims a grant whose stored expiry is %i ms', async (expiry) => {
  const s = await seed(Timestamp.fromMillis(expiry));
  await expect(deleteReceiptAccountData(s.uid)).resolves.toMatchObject({ authUserDeleted: true });
  expect((await s.fence.get()).get('phase')).toBe('receipt-qa-deleted');
});

it.each(['missing', 'extra grant', 'scope doc', 'malformed'] as const)(
  'never falls back with %s enrollment',
  async (problem) => {
    const s = await seed();
    if (problem === 'missing') await s.grant.delete();
    if (problem === 'extra grant')
      await s.grant.parent.doc('other').set({ expiresAt: Timestamp.now() });
    if (problem === 'scope doc') await s.grant.parent.parent!.set({ reserved: true });
    if (problem === 'malformed') await s.grant.update({ expiresAt: 123 });
    await expect(deleteReceiptAccountData(s.uid)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect((await s.external.get()).exists).toBe(true);
    expect((await s.root.get()).exists).toBe(true);
    expect((await s.fence.get()).exists).toBe(false);
    await expect(adminAuth().getUser(s.uid)).resolves.toMatchObject({ uid: s.uid });
  },
);

it('leaves quarantine after a partial sweep and rejects another attempt', async () => {
  const s = await seed();
  vi.spyOn(firestore, 'recursiveDelete').mockRejectedValueOnce(new Error('interrupted sweep'));
  await expect(deleteReceiptAccountData(s.uid)).rejects.toThrow('interrupted sweep');
  expect((await s.external.get()).exists).toBe(false);
  expect((await s.receipt.get()).exists).toBe(true);
  const fenceBefore = await s.fence.get();
  await expect(deleteReceiptAccountData(s.uid)).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect((await s.fence.get()).updateTime).toEqual(fenceBefore.updateTime);
  expect((await s.grant.get()).get('expiresAt').toMillis()).toBe(0);
  await expect(adminAuth().getUser(s.uid)).resolves.toMatchObject({ uid: s.uid });
});

it('does not sweep if the claim commits but its acknowledgement is lost', async () => {
  const s = await seed();
  const runTransaction = firestore.runTransaction.bind(firestore);
  vi.spyOn(firestore, 'runTransaction').mockImplementationOnce(async (update, options) => {
    await runTransaction(update, options);
    throw new Error('claim acknowledgement lost');
  });
  await expect(deleteReceiptAccountData(s.uid)).rejects.toThrow('claim acknowledgement lost');
  expect((await s.external.get()).exists).toBe(true);
  expect((await s.fence.get()).get('phase')).toBe('receipt-qa-sweeping');
  expect((await s.grant.get()).get('expiresAt').toMillis()).toBe(0);
  await expect(adminAuth().getUser(s.uid)).resolves.toMatchObject({ uid: s.uid });
});

it('does not fall back if a racing enrollment arrives after the empty-scope read', async () => {
  const s = await seed();
  await s.grant.delete();
  const runTransaction = firestore.runTransaction.bind(firestore);
  vi.spyOn(firestore, 'runTransaction').mockImplementationOnce(async (update, options) => {
    try {
      return await runTransaction(update, options);
    } finally {
      await s.grant.create({ expiresAt: Timestamp.fromMillis(Date.now() + 60_000) });
    }
  });
  await expect(deleteReceiptAccountData(s.uid)).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect((await s.external.get()).exists).toBe(true);
  expect((await s.fence.get()).exists).toBe(false);
  expect((await s.grant.get()).exists).toBe(true);
  await expect(adminAuth().getUser(s.uid)).resolves.toMatchObject({ uid: s.uid });
});

it('does not follow a QA estimator pointer to another account', async () => {
  const s = await seed();
  const other = await seed();
  const token = firestore.doc(`publicQuoteTokens/${randomUUID()}`);
  await token.set({ ownerUid: other.uid });
  await firestore.doc(`quoteEstimatorLinks/${s.uid}`).set({ token: token.id });
  await expect(deleteReceiptAccountData(s.uid)).rejects.toMatchObject({
    code: 'failed-precondition',
  });
  expect((await token.get()).get('ownerUid')).toBe(other.uid);
  expect((await s.fence.get()).exists).toBe(true);
  expect((await s.receipt.get()).exists).toBe(true);
});

it('does not finish on Auth NOT_FOUND or an uncertain Auth delete', async () => {
  const s = await seed();
  vi.spyOn(adminAuth(), 'deleteUser').mockRejectedValueOnce(
    Object.assign(new Error('Auth did not acknowledge'), { code: 'auth/user-not-found' }),
  );
  await expect(deleteReceiptAccountData(s.uid)).rejects.toMatchObject({
    code: 'auth/user-not-found',
  });
  expect((await s.root.get()).exists).toBe(false);
  expect((await s.fence.get()).get('phase')).toBe('receipt-qa-sweeping');
  expect((await s.grant.get()).exists).toBe(true);
});

it.each(['grant', 'fence'] as const)(
  'rejects ABA of the %s during real Auth deletion',
  async (changed) => {
    const s = await seed();
    const auth = adminAuth();
    const deleteUser = auth.deleteUser.bind(auth);
    vi.spyOn(auth, 'deleteUser').mockImplementationOnce(async (uid) => {
      const ref = s[changed];
      const data = (await ref.get()).data()!;
      await ref.set({ ...data, edited: true });
      await ref.set(data);
      return deleteUser(uid);
    });
    await expect(deleteReceiptAccountData(s.uid)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    await expect(auth.getUser(s.uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });
    expect((await s.grant.get()).exists).toBe(true);
    expect((await s.fence.get()).get('phase')).toBe('receipt-qa-sweeping');
  },
);

it('the callable refuses the real demo handles without entering the protected writer', async () => {
  const s = await seed();
  const req = {
    data: { expectedUid: s.uid },
    auth: {
      uid: s.uid,
      token: {
        aud: projectId,
        iss: `https://securetoken.google.com/${projectId}`,
        sub: s.uid,
        uid: s.uid,
        auth_time: Math.floor(Date.now() / 1000),
        firebase: { sign_in_provider: 'password', identities: {} },
      },
    },
  } as Parameters<typeof deleteAccount.run>[0];
  await expect(deleteAccount.run(req)).rejects.toMatchObject({ code: 'failed-precondition' });
  expect((await s.fence.get()).exists).toBe(false);
  expect((await s.root.get()).exists).toBe(true);
});
