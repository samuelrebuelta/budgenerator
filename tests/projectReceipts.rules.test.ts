import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  initializeTestEnvironment,
  type RulesTestContext,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { renderBg019ReceiptRules } from '../scripts/render-bg019-receipt-rules.mjs';

let env: RulesTestEnvironment;
const endpoint = /^127\.0\.0\.1:(\d{1,5})$/.exec(process.env.FIRESTORE_EMULATOR_HOST ?? '');
const projectId = 'demo-bg019-receipts-rules';
const uid = `bg019-receipt-qa-${randomUUID()}`;
const project = `qa-work-${uid}`;
const controlUid = `bg019-receipt-qa-${randomUUID()}`;
const controlProject = `qa-work-${controlUid}`;
const firstId = '8d549aac-8fcf-4010-8b77-990fc9789baf';
const secondId = '27f7b50c-486d-4c96-8b06-a0fcfc8075c6';
const day = 20787; // 2026-11-30 as a calendar day, independent of the client's zone.
const expiresAt = () => Timestamp.fromMillis(Date.now() + 60_000);

// The Rules test library exposes the compat client; modular operations unwrap it.
const dbFrom = (context: RulesTestContext) => context.firestore() as unknown as Firestore;
const client = (user = uid, admin = false) =>
  dbFrom(env.authenticatedContext(user, admin ? { admin: true } : {}));
const projectRef = (db: Firestore, work = project, user = uid) =>
  doc(db, 'users', user, 'projects', work);
const receipts = (db: Firestore, work = project, user = uid) =>
  collection(projectRef(db, work, user), 'receipts');
const receipt = (db: Firestore, id = firstId, work = project, user = uid) =>
  doc(receipts(db, work, user), id);
const grant = (db: Firestore, work = project, user = uid) =>
  doc(db, 'receiptQaAccess', user, 'projects', work);
const fence = (db: Firestore, user = uid) =>
  doc(
    db,
    'paymentAccountDeletionFences',
    createHash('sha256').update(`bg019-account-deletion:${user}`).digest('hex'),
  );
const payload = (amountCents = 1234, receivedDay = day) => ({
  amountCents,
  receivedDay,
  createdAt: serverTimestamp(),
});

async function seed(write: (db: Firestore) => Promise<void>) {
  await env.withSecurityRulesDisabled((context) => write(dbFrom(context)));
}

async function enable(work = project, user = uid) {
  await seed((db) => setDoc(grant(db, work, user), { expiresAt: expiresAt() }));
}

async function denied(operation: Promise<unknown>) {
  await expect(operation).rejects.toMatchObject({ code: 'permission-denied' });
}

async function blocked(db: Firestore, work = project, user = uid) {
  await denied(getDocFromServer(receipt(db, firstId, work, user)));
  await denied(getDocsFromServer(receipts(db, work, user)));
  await denied(setDoc(receipt(db, secondId, work, user), payload()));
}

async function loadRules(rules: string) {
  const port = Number(endpoint?.[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('FIRESTORE_EMULATOR_HOST must be an explicit IPv4 loopback endpoint.');
  }
  env = await initializeTestEnvironment({
    projectId,
    firestore: { host: '127.0.0.1', port, rules },
  });
}

beforeEach(async () => {
  await env.clearFirestore();
  await seed((db) => setDoc(projectRef(db), { id: project }));
});

async function seedControl() {
  await seed(async (db) => {
    await setDoc(projectRef(db, controlProject, controlUid), { id: controlProject });
    await setDoc(receipt(db, firstId, controlProject, controlUid), payload());
  });
  await enable(controlProject, controlUid);
}

describe('checked-in rules (OFF)', () => {
  beforeAll(() => loadRules(readFileSync('firestore.rules', 'utf8')));
  afterAll(() => env?.cleanup());

  it('keeps checked-in rules OFF even with a future Admin grant for a second reserved pair', async () => {
    await seedControl();
    const db = client(controlUid);
    expect((await getDocFromServer(projectRef(db, controlProject, controlUid))).exists()).toBe(
      true,
    );
    await blocked(db, controlProject, controlUid);
  });

  it.each(['absent', 'epoch', 'expired', 'fenced', 'future'] as const)(
    'denies the would-be exact pair with %s enrollment',
    async (state) => {
      await seed(async (db) => {
        await setDoc(receipt(db), payload());
        if (state !== 'absent') {
          const expiry =
            state === 'epoch'
              ? Timestamp.fromMillis(0)
              : state === 'expired'
                ? Timestamp.fromMillis(Date.now() - 60_000)
                : expiresAt();
          await setDoc(grant(db), { expiresAt: expiry });
        }
        if (state === 'fenced') await setDoc(fence(db), { phase: 'sweeping' });
      });
      await blocked(client());
    },
  );
});

describe('rendered manual receipts QA rules (ON)', () => {
  beforeAll(() =>
    loadRules(
      renderBg019ReceiptRules({
        uid,
        projectId: project,
        databaseId: '(default)',
        authTenant: null,
      }),
    ),
  );
  afterAll(() => env?.cleanup());

  it('admits only the rendered pair even when a second reserved pair has an Admin grant', async () => {
    await enable();
    await seedControl();
    await setDoc(receipt(client()), payload());
    expect((await getDocsFromServer(receipts(client()))).size).toBe(1);
    const db = client(controlUid);
    expect((await getDocFromServer(projectRef(db, controlProject, controlUid))).exists()).toBe(
      true,
    );
    await blocked(db, controlProject, controlUid);
  });

  it('lets the opted-in owner read a missing ID and create/list two distinct receipts', async () => {
    await enable();
    const db = client();
    expect((await getDocFromServer(receipt(db))).exists()).toBe(false);
    await setDoc(receipt(db), payload(1));
    await setDoc(receipt(db, secondId), payload(Number.MAX_SAFE_INTEGER, day + 1));
    const first = (await getDocFromServer(receipt(db))).data();
    expect(first).toEqual({ amountCents: 1, receivedDay: day, createdAt: expect.any(Timestamp) });
    const all = await getDocsFromServer(receipts(db));
    expect(
      all.docs.map((entry) => [entry.id, entry.get('amountCents'), entry.get('receivedDay')]),
    ).toEqual([
      [secondId, Number.MAX_SAFE_INTEGER, day + 1],
      [firstId, 1, day],
    ]);
  });

  it('rejects a second write to the same ID even when two clients race', async () => {
    await enable();
    const outcomes = await Promise.allSettled([
      setDoc(receipt(client()), payload(100)),
      setDoc(receipt(client()), payload(200)),
    ]);
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: { code: 'permission-denied' },
    });
    const db = client();
    expect((await getDocsFromServer(receipts(db))).size).toBe(1);
    expect((await getDocFromServer(receipt(db))).get('amountCents')).toBe(
      outcomes[0].status === 'fulfilled' ? 100 : 200,
    );
  });

  it('denies access by default even if the existing project already has history', async () => {
    await seed((db) => setDoc(receipt(db), payload()));
    await blocked(client());
    expect((await getDocFromServer(projectRef(client()))).exists()).toBe(true);
  });

  it('rejects stray Admin grants outside the reserved UID and its exact project', async () => {
    const ordinary = 'ordinary';
    const otherWork = 'work-b';
    await enable(otherWork, uid);
    await enable(`qa-work-${ordinary}`, ordinary);
    await seed(async (db) => {
      await setDoc(projectRef(db, otherWork, uid), { id: otherWork });
      await setDoc(projectRef(db, `qa-work-${ordinary}`, ordinary), { id: `qa-work-${ordinary}` });
      await setDoc(receipt(db, firstId, otherWork, uid), payload());
      await setDoc(receipt(db, firstId, `qa-work-${ordinary}`, ordinary), payload());
    });
    await blocked(client(), otherWork);
    await blocked(client(ordinary), `qa-work-${ordinary}`, ordinary);
  });

  it.each([
    ['expired', { expiresAt: Timestamp.fromMillis(0) }],
    ['malformed type', { expiresAt: Number.MAX_SAFE_INTEGER }],
    ['missing expiry', {}],
    ['unexpected schema', { expiresAt: Timestamp.fromMillis(4_000_000_000_000), extra: true }],
  ])('denies get/list/create with an %s grant', async (_label, value) => {
    await seed(async (db) => {
      await setDoc(receipt(db), payload());
      await setDoc(grant(db), value);
    });
    await blocked(client());
  });

  it('requires the grant for exactly the requested UID and project', async () => {
    await seed(async (db) => {
      await setDoc(projectRef(db, 'work-b'), { id: 'work-b' });
      await setDoc(grant(db, 'work-b'), { expiresAt: expiresAt() });
      await setDoc(grant(db, project, 'bob'), { expiresAt: expiresAt() });
      await setDoc(receipt(db), payload());
    });
    await blocked(client());
  });

  it('denies history and creation under an absent project even with a grant', async () => {
    await enable();
    await seed(async (db) => {
      await deleteDoc(projectRef(db));
      await setDoc(receipt(db), payload());
    });
    await blocked(client());
  });

  it('never allows another UID, an admin claim, an anonymous client or a collection-group query', async () => {
    await enable();
    await enable(project, 'bob');
    await seed((db) => setDoc(receipt(db), payload()));
    for (const db of [client('bob'), client('bob', true), dbFrom(env.unauthenticatedContext())]) {
      await blocked(db);
    }
    await denied(getDocsFromServer(collectionGroup(client(), 'receipts')));
  });

  it('does not admit the same UID from a different Auth tenant', async () => {
    await enable();
    await seed((db) => setDoc(receipt(db), payload()));
    const firebase = { sign_in_provider: 'password', tenant: 'other' } as const;
    const tenant = dbFrom(env.authenticatedContext(uid, { firebase }));
    await blocked(tenant);
  });

  it('keeps the grant and the deletion fence server-only', async () => {
    await enable();
    for (const db of [client(), client('bob', true), dbFrom(env.unauthenticatedContext())]) {
      await denied(getDocFromServer(grant(db)));
      await denied(getDocsFromServer(collection(db, 'receiptQaAccess', uid, 'projects')));
      await denied(setDoc(grant(db, 'forged'), { expiresAt: expiresAt() }));
      await denied(updateDoc(grant(db), { expiresAt: expiresAt() }));
      await denied(deleteDoc(grant(db)));
      await denied(getDocFromServer(fence(db)));
      await denied(getDocsFromServer(collection(db, 'paymentAccountDeletionFences')));
      await denied(setDoc(fence(db), { phase: 'forged' }));
      await denied(deleteDoc(fence(db)));
    }
  });

  it('cuts off server get/list/create before the exact project, history or grant is removed', async () => {
    await enable();
    const db = client();
    await setDoc(receipt(db), payload());
    await seed((server) => setDoc(fence(server, 'bob'), { version: 1, phase: 'sweeping' }));
    expect((await getDocsFromServer(receipts(db))).size).toBe(1);
    await seed((server) => setDoc(fence(server), { version: 1, phase: 'sweeping' }));
    await blocked(db);
    await seed(async (server) => {
      expect((await getDocFromServer(projectRef(server))).exists()).toBe(true);
      expect((await getDocFromServer(receipt(server))).exists()).toBe(true);
      expect((await getDocFromServer(grant(server))).exists()).toBe(true);
    });
  });

  it('denies update, full replacement and delete of an existing receipt', async () => {
    await enable();
    await seed((db) => setDoc(receipt(db), payload()));
    const ref = receipt(client());
    await denied(updateDoc(ref, { amountCents: 3 }));
    await denied(setDoc(ref, payload(3)));
    await denied(deleteDoc(ref));
    expect((await getDocFromServer(ref)).get('amountCents')).toBe(1234);
  });

  it.each([
    ['zero amount', { amountCents: 0 }],
    ['negative amount', { amountCents: -1 }],
    ['fractional amount', { amountCents: 1.5 }],
    ['unsafe amount', { amountCents: Number.MAX_SAFE_INTEGER + 1 }],
    ['non-finite amount', { amountCents: Infinity }],
    ['string amount', { amountCents: '1234' }],
    ['fractional day', { receivedDay: day + 0.5 }],
    ['millisecond date', { receivedDay: 1795996800000 }],
    ['string date', { receivedDay: '2026-11-30' }],
    ['day before year 0001', { receivedDay: -719163 }],
    ['day after year 9999', { receivedDay: 2932897 }],
    ['client timestamp', { createdAt: Timestamp.fromMillis(0) }],
    ['numeric timestamp', { createdAt: 0 }],
    ['extra field', { note: 'must not be stored' }],
    ['large extra field below Firestore limit', { note: 'x'.repeat(900_000) }],
  ])('rejects %s', async (_label, changes) => {
    await enable();
    await denied(setDoc(receipt(client()), { ...payload(), ...changes }));
  });

  it('rejects the obsolete alias without receivedDay', async () => {
    await enable();
    await denied(
      setDoc(receipt(client()), {
        amountCents: 1234,
        effectiveDay: day,
        createdAt: serverTimestamp(),
      }),
    );
  });

  it('rejects a payload with receivedDay and the obsolete alias together', async () => {
    await enable();
    await denied(setDoc(receipt(client()), { ...payload(), effectiveDay: day }));
  });

  it.each(['amountCents', 'receivedDay', 'createdAt'] as const)(
    'rejects a missing %s',
    async (key) => {
      await enable();
      const data: Partial<ReturnType<typeof payload>> = payload();
      delete data[key];
      await denied(setDoc(receipt(client()), data));
    },
  );

  it.each([-719162, 2932896])('accepts canonical boundary day %i', async (receivedDay) => {
    await enable();
    const ref = receipt(client());
    await setDoc(ref, payload(1234, receivedDay));
    expect((await getDocFromServer(ref)).get('receivedDay')).toBe(receivedDay);
  });

  it.each([
    'short',
    firstId.toUpperCase(),
    firstId.replace('-4010-', '-5010-'),
    firstId.replace('-8b77-', '-7b77-'),
    `${firstId} `,
    `${firstId}\n`,
    'x'.repeat(1024),
  ])('rejects an unsafe or noncanonical operation ID: %.40s', async (id) => {
    await enable();
    await denied(setDoc(receipt(client(), id), payload()));
  });

  it('does not open the former private collections', async () => {
    await enable();
    const former = ['paymentMovements', 'paymentState', 'paymentOperations', 'paymentReversals'];
    for (const name of former) {
      const location = (db: Firestore) => collection(projectRef(db), name);
      await seed((db) => setDoc(doc(location(db), 'old'), { value: 1 }));
      for (const db of [client(), client('bob', true)]) {
        await denied(getDocFromServer(doc(location(db), 'old')));
        await denied(getDocsFromServer(location(db)));
        await denied(setDoc(doc(location(db), 'new'), { value: 2 }));
      }
    }
  });
});
