import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';

const projectId = 'demo-bg019-payments';
const dedicatedDemo =
  process.env.GCLOUD_PROJECT === projectId &&
  process.env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:58417';
const testDemo = it.skipIf(!dedicatedDemo);
const path = 'users/owner-payments-rules/projects/private-project';
const privateCollections = [
  'paymentMovements',
  'paymentState',
  'paymentOperations',
  'paymentReversals',
];
let env: RulesTestEnvironment | undefined;

beforeAll(async () => {
  if (!dedicatedDemo) return;
  env = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: '127.0.0.1',
      port: 58417,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, path), { id: 'private-project' });
    await setDoc(doc(db, 'paymentAccountDeletionFences/saved'), { blocked: true });
    await Promise.all(
      privateCollections.map((name) => setDoc(doc(db, `${path}/${name}/saved`), { revision: 1 })),
    );
  });
});

testDemo('denies access to the account deletion fence even to owner and admin', async () => {
  for (const context of [
    env!.unauthenticatedContext(),
    env!.authenticatedContext('owner-payments-rules'),
    env!.authenticatedContext('admin', { admin: true }),
  ]) {
    const db = context.firestore();
    const fence = doc(db, 'paymentAccountDeletionFences/saved');
    await assertFails(getDoc(fence));
    await assertFails(getDocs(collection(db, 'paymentAccountDeletionFences')));
    await assertFails(setDoc(doc(db, 'paymentAccountDeletionFences/new'), { blocked: true }));
    await assertFails(deleteDoc(fence));
  }
});

afterAll(async () => {
  await env?.cleanup();
});

testDemo.each(privateCollections)(
  'denies all client access to %s, including owner and admin',
  async (name) => {
    const owner = env!.authenticatedContext('owner-payments-rules').firestore();
    expect((await getDoc(doc(owner, path))).exists()).toBe(true);
    for (const context of [
      env!.unauthenticatedContext(),
      env!.authenticatedContext('other'),
      env!.authenticatedContext('admin', { admin: true }),
      env!.authenticatedContext('owner-payments-rules'),
    ]) {
      const db = context.firestore();
      const ref = doc(db, `${path}/${name}/saved`);
      await assertFails(getDoc(ref));
      await assertFails(getDocs(collection(db, `${path}/${name}`)));
      await assertFails(setDoc(doc(db, `${path}/${name}/new`), { revision: 1 }));
      await assertFails(updateDoc(ref, { revision: 2 }));
      await assertFails(deleteDoc(ref));
    }
  },
);
