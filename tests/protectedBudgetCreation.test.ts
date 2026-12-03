import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBc3 } from '@bg/domain/bc3';
import { contentOf, documentTotals, encodeContent } from '@bg/domain/construction-document';
import { budgetCreationRecord } from '../packages/app-core/src/stores/budgetCreationJournal';
import {
  readBudgetContent,
  readBudgetRoot,
  recordFromStored,
} from '../packages/firebase-api/src/budget';
import { newRootFields } from '../packages/firebase-api/src/storedDocument';
import { memoryFirestore } from '../packages/firebase-api/tests/memoryFirestore';
import {
  createProtectedBudgetCreation,
  PROTECTED_CREATION_ID_PREFIX,
  type ProtectedCreationCodec,
  type ProtectedCreationHead,
  type ProtectedCreationPort,
  type ProtectedCreationRead,
} from '../functions/src/budget/protectedCreation';

const auth = { uid: 'uid:c2' };
const empty = { phase: 'empty', generation: null } as const;
const now = Date.parse('2026-11-30T12:00:00Z');
const projectId = 'demo-bg018-protected-creation';
const endpoints = { firestore: '127.0.0.1:58427', auth: '127.0.0.1:58423' };
const demo = {
  FUNCTIONS_EMULATOR: 'true',
  GCLOUD_PROJECT: projectId,
  FIREBASE_CONFIG: JSON.stringify({ projectId }),
  FIRESTORE_EMULATOR_HOST: endpoints.firestore,
  FIREBASE_AUTH_EMULATOR_HOST: endpoints.auth,
  BG018_PROTECTED_CREATION_READ: projectId,
  BG018_PROTECTED_CREATION_WRITE: projectId,
};

function fixture(name = 'obra-iva-cero-k2024.bc3') {
  const file = new URL(`./fixtures/bc3/${name}`, import.meta.url);
  const parsed = parseBc3(readFileSync(file), { target: 'budget', today: '2026-11-30' });
  if (!parsed.document) throw new Error('Invalid synthetic fixture');
  return parsed.document;
}

function snapshot(document = fixture()) {
  return JSON.stringify({ id: '', number: 0, revision: 0, createdAt: '', updatedAt: '', document });
}

// Test composition only. A server distribution would need an approved shared pure codec entry.
const codec: ProtectedCreationCodec = {
  decodeDraft({ uid, id, snapshot }) {
    return budgetCreationRecord({
      uid,
      draftKey: 'budget',
      attemptId: id,
      version: 1,
      phase: 'prepared',
      totalBudgetsCreatedBefore: 0,
      snapshot,
    }).document;
  },
  root({ id, number, document, createdAt }) {
    return newRootFields(
      id,
      {
        ...document,
        business: {
          ...document.business,
          budgetNumber: document.business.budgetNumber.trim() || String(number),
        },
      },
      createdAt,
    );
  },
  async read(id, value, chunks) {
    const root = readBudgetRoot(value, id);
    if (!root || root.number <= 0) return null;
    const db = memoryFirestore();
    const ref = db.reference(id);
    for (const [index, chunk] of chunks.entries()) {
      if (chunk !== undefined)
        db.data.set(`${id}/content/${index}`, chunk as Record<string, unknown>);
    }
    const document = await readBudgetContent(db.sdk, ref, root, true);
    return document ? recordFromStored(root, document) : null;
  },
};

function host({
  count = 0,
  env = demo as Record<string, string | undefined>,
  storageCodec = codec,
  plan = { plan: 'free' } as object,
  issueId = undefined as string | undefined,
} = {}) {
  const account = {
    uid: auth.uid,
    accountData: plan,
    totalBudgetsCreated: count,
    budgetSlotsReleased: 99,
    other: 42,
  };
  let state = new Map<string, unknown>([['account', account]]);
  let version = 0;
  let next = 0;
  const fail = {
    lostAck: false,
    readOffline: false,
    atWrite: 0,
    beforePublish: undefined as (() => Promise<void>) | undefined,
    afterPublish: undefined as (() => void) | undefined,
    beforeRead: undefined as ((address: ProtectedCreationRead) => Promise<void>) | undefined,
    beforeReturn: undefined as (() => Promise<void>) | undefined,
    opens: 0,
    writes: 0,
    reads: [] as string[],
  };
  const key = (address: ProtectedCreationRead) => address.join('/');
  const port: ProtectedCreationPort = {
    async transaction(uid, run, beforePublish) {
      expect(uid).toBe(auth.uid);
      fail.opens++;
      if (fail.readOffline) throw new Error('private transport detail');
      for (;;) {
        const base = version;
        const view = new Map(state);
        const staged = new Map<string, unknown>();
        const outcome = await run({
          async read(address) {
            expect(staged.size).toBe(0);
            fail.reads.push(key(address));
            await fail.beforeRead?.(address);
            return structuredClone(view.get(key(address)));
          },
          stage(write) {
            const path = key(write.at);
            if (write.mode === 'create') expect(view.has(path)).toBe(false);
            const value =
              write.mode === 'patch'
                ? { ...(view.get(path) as object), ...write.value }
                : write.value;
            staged.set(path, structuredClone(value));
            fail.writes++;
            if (fail.atWrite === staged.size) throw new Error('private staging detail');
          },
        });
        if (staged.size && fail.beforePublish) {
          const block = fail.beforePublish;
          fail.beforePublish = undefined;
          await block();
        }
        if (!staged.size && fail.beforeReturn) {
          const block = fail.beforeReturn;
          fail.beforeReturn = undefined;
          await block();
        }
        if (base !== version) continue;
        if (staged.size) {
          beforePublish();
          state = new Map([...state, ...staged]);
          version++;
          const hook = fail.afterPublish;
          fail.afterPublish = undefined;
          hook?.();
          if (fail.lostAck) {
            fail.lostAck = false;
            throw new Error('private ACK detail');
          }
        }
        return outcome;
      }
    },
  };
  const options = {
    port,
    codec: storageCodec,
    now: () => now,
    keyV1: Buffer.alloc(32, 7),
    issueIdentity: () => ({
      generation: `generation-${++next}`,
      id: issueId ?? `${PROTECTED_CREATION_ID_PREFIX}${next.toString(16).padStart(32, '0')}`,
    }),
    runtime: { env, endpoints },
  };
  const service = createProtectedBudgetCreation(options);
  return {
    service,
    second: createProtectedBudgetCreation(options),
    status: () => service.status(auth, auth),
    newDraft: (expected: ProtectedCreationHead = empty, commandId = 'new-1') =>
      service.newDraft(auth, { ...auth, expected, commandId }),
    commit: (head: ProtectedCreationHead, json = snapshot()) =>
      service.commit(auth, { ...auth, generation: head.generation, snapshot: json }),
    fail,
    account: () => state.get('account'),
    get: (path: ProtectedCreationRead) => state.get(key(path)),
    set(path: ProtectedCreationRead, value: unknown) {
      if (value === undefined) state.delete(key(path));
      else state.set(key(path), value);
      version++;
    },
  };
}

async function reserve(h: ReturnType<typeof host>) {
  const result = await h.newDraft();
  if (result.kind !== 'ready') throw new Error(`Unexpected state: ${result.kind}`);
  return result;
}

function sweep(h: ReturnType<typeof host>, id?: string) {
  h.set(['account'], undefined);
  h.set(['slot'], undefined);
  if (id) {
    h.set(['root', id], undefined);
    for (let index = 0; index < 8; index++) h.set(['chunk', id, index], undefined);
  }
}

describe('protected BC3 creation (host port)', () => {
  it('is off before touching the port for mismatched identity, endpoint or config', async () => {
    for (const env of [
      {},
      { ...demo, GCLOUD_PROJECT: 'demo-other' },
      { ...demo, FIRESTORE_EMULATOR_HOST: 'localhost:58427' },
      { ...demo, FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:58424' },
      { ...demo, FIREBASE_CONFIG: '{' },
      { ...demo, FUNCTIONS_EMULATOR: 'false' },
      { ...demo, GOOGLE_CLOUD_PROJECT: 'real-project' },
      { ...demo, BG018_PROTECTED_CREATION_READ: undefined },
    ]) {
      const h = host({ env });
      expect(await h.status()).toEqual({ kind: 'disabled' });
      expect(await h.newDraft()).toEqual({ kind: 'disabled' });
      expect(await h.commit({ phase: 'ready', generation: 'g' })).toEqual({ kind: 'disabled' });
      expect(h.fail.reads).toEqual([]);
    }
  });

  it('permits explicit reconciliation after disabling writes, without making status provision', async () => {
    const env = { ...demo };
    const h = host({ env });
    expect(await h.status()).toEqual({ kind: 'empty', head: empty });
    expect(h.fail.writes).toBe(0);
    const { head } = await reserve(h);
    await h.commit(head);
    env.BG018_PROTECTED_CREATION_WRITE = '';
    const replay = await h.status();
    expect(replay.kind).toBe('replay');
    if (replay.kind !== 'replay') return;
    expect(await h.newDraft(replay.head, 'new-2')).toEqual({ kind: 'disabled' });
    expect(await h.commit(head)).toEqual({ kind: 'disabled' });
    env.BG018_PROTECTED_CREATION_READ = '';
    expect(await h.status()).toEqual({ kind: 'disabled' });
  });

  it('does not open a readback after an acknowledged New or commit if reads are now OFF', async () => {
    for (const action of ['new', 'commit']) {
      const env = { ...demo };
      const h = host({ env });
      const ready = action === 'commit' ? await reserve(h) : undefined;
      const before = h.fail.opens;
      h.fail.afterPublish = () => {
        env.BG018_PROTECTED_CREATION_READ = '';
        h.fail.reads.length = 0;
      };
      expect(await (ready ? h.commit(ready.head) : h.newDraft())).toEqual({ kind: 'provisional' });
      expect(h.fail.opens).toBe(before + 1);
      expect(h.fail.reads).toEqual([]);
      expect(await h.status()).toEqual({ kind: 'disabled' });
      env.BG018_PROTECTED_CREATION_READ = projectId;
      expect(await h.status()).toMatchObject({ kind: ready ? 'replay' : 'ready' });
      expect(h.account()).toMatchObject({ totalBudgetsCreated: ready ? 1 : 0 });
    }
  });

  it('does not read or stage another attempt if write admission turns OFF before a conflict retry', async () => {
    for (const action of ['new', 'commit']) {
      const env = { ...demo };
      const h = host({ env });
      const ready = action === 'commit' ? await reserve(h) : undefined;
      let staged = 0;
      h.fail.beforePublish = async () => {
        env.BG018_PROTECTED_CREATION_WRITE = '';
        staged = h.fail.writes;
        h.fail.reads.length = 0;
        h.set(['account'], { ...(h.account() as object), other: 43 });
      };
      expect(await (ready ? h.commit(ready.head) : h.newDraft())).toEqual({ kind: 'disabled' });
      expect(h.fail.writes).toBe(staged);
      expect(h.fail.reads).toEqual([]);
      expect(await h.status()).toMatchObject({ kind: ready ? 'ready' : 'empty' });
      expect(h.account()).toMatchObject({ totalBudgetsCreated: 0 });
    }
  });

  it('suppresses an in-flight replay and does not issue further reads after a suspended get', async () => {
    const env = { ...demo };
    const h = host({ env });
    const ready = await reserve(h);
    await h.commit(ready.head);
    h.fail.reads.length = 0;
    h.fail.beforeRead = async (address) => {
      if (address[0] === 'slot') env.BG018_PROTECTED_CREATION_READ = '';
    };
    expect(await h.commit(ready.head)).toEqual({ kind: 'disabled' });
    expect(h.fail.reads).toEqual(['account', 'deletion', 'slot']);
  });

  it('does not stage writes after write admission turns OFF during the canonical read', async () => {
    const env = { ...demo };
    const h = host({
      env,
      storageCodec: {
        ...codec,
        async read(...args) {
          const record = await codec.read(...args);
          env.BG018_PROTECTED_CREATION_WRITE = '';
          return record;
        },
      },
    });
    const ready = await reserve(h);
    const before = h.fail.writes;
    expect(await h.commit(ready.head)).toEqual({ kind: 'disabled' });
    expect(h.fail.writes).toBe(before);
    expect(await h.status()).toMatchObject({ kind: 'ready' });
  });

  it('discards staged writes if admission closes before dispatch without a conflict', async () => {
    const env = { ...demo };
    const h = host({ env });
    const { head, id } = await reserve(h);
    h.fail.beforePublish = async () => {
      env.BG018_PROTECTED_CREATION_WRITE = '';
    };
    expect(await h.commit(head)).toEqual({ kind: 'disabled' });
    expect(await h.status()).toMatchObject({ kind: 'ready' });
    expect(h.get(['root', id])).toBeUndefined();
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 0 });
  });

  it('reconciles an acknowledged commit if only admission for new writes closes', async () => {
    const env = { ...demo };
    const h = host({ env });
    const { head, id } = await reserve(h);
    h.fail.afterPublish = () => {
      env.BG018_PROTECTED_CREATION_WRITE = '';
    };
    expect((await h.commit(head)).kind).toBe('committed');
    expect(await h.status()).toMatchObject({ kind: 'replay', id });
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 1 });
  });

  it('returns provisional if read admission closes during readback after ACK', async () => {
    const env = { ...demo };
    const h = host({ env });
    const { head, id } = await reserve(h);
    h.fail.afterPublish = () => {
      h.fail.beforeReturn = async () => {
        env.BG018_PROTECTED_CREATION_READ = '';
      };
    };
    expect(await h.commit(head)).toEqual({ kind: 'provisional' });
    expect(h.get(['root', id])).toBeDefined();
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 1 });
  });

  it.each([false, true])(
    'returns no data after reads close while status returns (retry=%s)',
    async (retry) => {
      const env = { ...demo };
      const h = host({ env });
      const { head } = await reserve(h);
      await h.commit(head);
      h.fail.beforeReturn = async () => {
        env.BG018_PROTECTED_CREATION_READ = '';
        h.fail.reads.length = 0;
        if (retry) h.set(['account'], { ...(h.account() as object), other: 43 });
      };
      expect(await h.status()).toEqual({ kind: 'disabled' });
      expect(h.fail.reads).toEqual([]);
    },
  );

  it('only accepts generated IDs in the exact reserved namespace with a 32 hex suffix', async () => {
    expect((await reserve(host())).id).toBe('bg018_00000000000000000000000000000001');
    for (const issueId of [
      'ordinary',
      `bc3-reserved-${'0'.repeat(32)}`,
      `BG018_${'0'.repeat(32)}`,
      'bg018_123',
    ]) {
      const h = host({ issueId });
      expect(await h.newDraft()).toEqual({ kind: 'inconsistent' });
      expect(h.get(['slot'])).toBeUndefined();
    }
  });

  it('rejects unauthenticated, foreign and caller-supplied identity fields before the port', async () => {
    const h = host();
    const foreign = { uid: 'foreign', token: { admin: true } };
    expect(await h.service.status(null, auth)).toEqual({ kind: 'unauthenticated' });
    expect(await h.service.status(foreign, auth)).toEqual({ kind: 'forbidden' });
    expect(await h.service.newDraft(foreign, { ...auth, expected: empty, commandId: 'n' })).toEqual(
      { kind: 'forbidden' },
    );
    expect(
      await h.service.commit(auth, {
        ...auth,
        generation: 'g',
        snapshot: snapshot(),
        id: 'foreign',
      }),
    ).toEqual({ kind: 'invalid' });
    expect(
      await h.service.newDraft(auth, { ...auth, expected: { generation: null }, commandId: 'n' }),
    ).toEqual({ kind: 'invalid' });
    expect(h.fail.reads).toEqual([]);
  });

  it('blocks all operations before slot access with a mismatched account or any deletion fence', async () => {
    const h = host();
    const { head } = await reserve(h);
    await h.commit(head);
    const before = h.fail.writes;
    const real = h.account();
    for (const [address, value, wanted] of [
      [['account'], undefined, 'account-unavailable'],
      [['account'], { uid: 'foreign' }, 'account-unavailable'],
      [['deletion'], null, 'deletion-pending'],
      [['deletion'], {}, 'deletion-pending'],
    ] as const) {
      h.set(address, value);
      h.fail.reads.length = 0;
      expect(await h.status()).toEqual({ kind: wanted });
      expect(await h.newDraft()).toEqual({ kind: wanted });
      expect(await h.commit(head)).toEqual({ kind: wanted });
      expect(h.fail.reads).not.toContain('slot');
      h.set(['account'], real);
      h.set(['deletion'], undefined);
    }
    expect(h.fail.writes).toBe(before);
  });

  it('recovers lost New and commit ACKs without a second ID or charge, and matches exact snapshot bytes', async () => {
    const h = host({ count: 2 });
    h.fail.lostAck = true;
    await expect(h.newDraft()).rejects.toThrow('protected-creation-unavailable');
    const ready = await reserve(h);
    const json = snapshot();
    h.fail.lostAck = true;
    await expect(h.commit(ready.head, json)).rejects.toThrow('protected-creation-unavailable');
    const observed = await h.second.status(auth, auth);
    expect(observed).toMatchObject({ kind: 'replay', id: ready.id, record: { number: 3 } });
    expect(await h.newDraft()).toEqual(observed);
    expect(await h.commit(ready.head, json)).toEqual(observed);
    expect(await h.commit(ready.head, `${json}\n`)).toEqual({ kind: 'payload-conflict' });
    expect(h.account()).toMatchObject({
      totalBudgetsCreated: 3,
      lastCreatedBudgetId: ready.id,
      other: 42,
    });
    expect(h.get(['slot'])).toEqual({
      id: ready.id,
      generation: ready.head.generation,
      phase: 'committed',
      from: empty,
      commandId: 'new-1',
      receipt: {
        number: 3,
        createdAt: new Date(now).toISOString(),
        fingerprint: {
          version: 1,
          value: createHmac('sha256', Buffer.alloc(32, 7))
            .update(`["bg018/bc3-commit/v1","uid:c2","generation-1","${ready.id}"]\0${json}`)
            .digest('hex'),
        },
      },
    });
  });

  it('allows explicit New from committed without changing the prior budget or recycling its command', async () => {
    const h = host();
    const { head, id } = await reserve(h);
    const committed = await h.commit(head);
    if (committed.kind !== 'committed') throw new Error(`Unexpected state: ${committed.kind}`);
    const prior = h.get(['root', id]);
    const next = await h.newDraft(committed.head, 'new-2');
    expect(next).toMatchObject({
      kind: 'ready',
      head: { phase: 'ready', generation: 'generation-2' },
    });
    expect(await h.newDraft(committed.head, 'new-2')).toEqual(next);
    expect(await h.newDraft()).toEqual({ kind: 'stale' });
    expect(await h.commit(head)).toEqual({ kind: 'stale' });
    expect(h.get(['root', id])).toEqual(prior);
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 1, lastCreatedBudgetId: id });
  });

  it('publishes neither account, root, chunks nor receipt when staging throws midway', async () => {
    const h = host();
    const { head, id } = await reserve(h);
    h.fail.atWrite = 3;
    await expect(h.commit(head)).rejects.toThrow('protected-creation-unavailable');
    expect(h.get(['root', id])).toBeUndefined();
    expect(h.get(['chunk', id, 0])).toBeUndefined();
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 0 });
    expect(await h.status()).toMatchObject({ kind: 'ready', id });
  });

  it('rereads after ACK and returns provisional without IDs on failure', async () => {
    const h = host();
    h.fail.afterPublish = () => {
      h.fail.readOffline = true;
    };
    expect(await h.newDraft()).toEqual({ kind: 'provisional' });
    h.fail.readOffline = false;
    const { head, id } = await reserve(h);
    h.fail.afterPublish = () => {
      h.fail.readOffline = true;
    };
    expect(await h.commit(head)).toEqual({ kind: 'provisional' });
    h.fail.readOffline = false;
    expect(await h.commit(head)).toMatchObject({ kind: 'replay', id });
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 1 });
  });

  it('withholds confirmation if a deletion fence appears after ACK', async () => {
    const h = host();
    const { head } = await reserve(h);
    h.fail.afterPublish = () => h.set(['deletion'], { phase: 'unknown' });
    expect(await h.commit(head)).toEqual({ kind: 'deletion-pending' });
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 1 });
  });

  it.each(['status', 'commit replay', 'New replay'])(
    'does not return a stale record from %s when a deletion sweep wins a read conflict',
    async (operation) => {
      const h = host();
      const { head, id } = await reserve(h);
      await h.commit(head);
      h.fail.beforeReturn = async () => {
        h.set(['deletion'], { phase: 'sweeping' });
        sweep(h, id);
      };
      const result = await (operation === 'status'
        ? h.status()
        : operation === 'commit replay'
          ? h.commit(head)
          : h.newDraft());
      expect(result).toEqual({ kind: 'deletion-pending' });
      expect(h.get(['root', id])).toBeUndefined();
    },
  );

  it.each(['New', 'commit'])(
    'does not confirm %s after the published transaction is swept',
    async (action) => {
      const h = host();
      const ready = action === 'commit' ? await reserve(h) : undefined;
      h.fail.afterPublish = () => {
        expect(h.get(['slot'])).toMatchObject({ phase: ready ? 'committed' : 'ready' });
        h.set(['deletion'], { phase: 'sweeping' });
        sweep(h, ready?.id);
        h.set(['deletion'], undefined);
      };
      expect(await (ready ? h.commit(ready.head) : h.newDraft())).toEqual({
        kind: 'account-unavailable',
      });
      expect(h.get(['slot'])).toBeUndefined();
      expect(h.account()).toBeUndefined();
    },
  );

  it('returns the canonical revision reread after ACK rather than the staged root', async () => {
    const h = host();
    const { head, id } = await reserve(h);
    h.fail.afterPublish = () => {
      h.set(['root', id], {
        ...(h.get(['root', id]) as object),
        revision: 2,
        clientName: 'Cliente editado',
      });
    };
    expect(await h.commit(head)).toMatchObject({ kind: 'committed', record: { revision: 2 } });
  });

  it('distinguishes deleted from orphaned/incomplete and never recreates either', async () => {
    const h = host({ count: 2 });
    const { head, id } = await reserve(h);
    await h.commit(head);
    const part = h.get(['chunk', id, 0]);
    h.set(['chunk', id, 0], undefined);
    expect(await h.commit(head)).toMatchObject({ kind: 'inconsistent', id });
    h.set(['root', id], undefined);
    h.set(['chunk', id, 0], part);
    expect(await h.status()).toMatchObject({ kind: 'inconsistent', id });
    h.set(['chunk', id, 0], undefined);
    expect(await h.commit(head)).toMatchObject({ kind: 'deleted', id });
    expect(h.get(['root', id])).toBeUndefined();
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 3 });
  });

  it('does not adopt a synthetic recreation with the same ID but a different ordinal', async () => {
    const h = host();
    const { head, id } = await reserve(h);
    await h.commit(head);
    const root = h.get(['root', id]) as object;
    const chunk = h.get(['chunk', id, 0]);
    h.set(['root', id], undefined);
    h.set(['chunk', id, 0], undefined);
    expect((await h.status()).kind).toBe('deleted');
    h.set(['root', id], { ...root, number: 2 });
    h.set(['chunk', id, 0], chunk);
    h.set(['account'], { ...(h.account() as object), totalBudgetsCreated: 2 });
    const writes = h.fail.writes;
    for (const result of [await h.status(), await h.commit(head)]) {
      expect(result.kind).toBe('inconsistent');
      expect(Object.hasOwn(result, 'record')).toBe(false);
    }
    expect(h.fail.writes).toBe(writes);
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 2 });
  });

  it('blocks advancing or committing a ready slot with an unexpected chunk, including slot 7', async () => {
    const h = host();
    const { head, id } = await reserve(h);
    h.set(['chunk', id, 7], { index: 7, revision: 1, data: '{}' });
    expect(await h.commit(head)).toEqual({ kind: 'inconsistent' });
    expect(await h.newDraft(head, 'new-2')).toEqual({ kind: 'inconsistent' });
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 0 });
  });

  it('rejects a slot with an unrecognized field instead of carrying it forward to the receipt', async () => {
    const h = host();
    const { head } = await reserve(h);
    h.set(['slot'], { ...(h.get(['slot']) as object), snapshot: 'unexpected private field' });
    expect(await h.status()).toEqual({ kind: 'inconsistent' });
    expect(await h.commit(head)).toEqual({ kind: 'inconsistent' });
    expect(await h.newDraft(head, 'new-2')).toEqual({ kind: 'inconsistent' });
    expect(h.account()).toMatchObject({ totalBudgetsCreated: 0 });
  });

  it('checks CAS generation and phase even when write callbacks are retried', async () => {
    for (const winner of ['new', 'commit']) {
      const h = host();
      const { head } = await reserve(h);
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      h.fail.beforePublish = () => {
        entered.resolve();
        return release.promise;
      };
      const old = winner === 'new' ? h.commit(head) : h.newDraft(head, 'new-2');
      await entered.promise;
      const result =
        winner === 'new'
          ? await h.second.newDraft(auth, { ...auth, expected: head, commandId: 'new-3' })
          : await h.second.commit(auth, {
              ...auth,
              generation: head.generation,
              snapshot: snapshot(),
            });
      release.resolve();
      expect(result.kind).toBe(winner === 'new' ? 'ready' : 'committed');
      expect(await old).toEqual({ kind: 'stale' });
      expect(h.account()).toMatchObject({ totalBudgetsCreated: winner === 'new' ? 0 : 1 });
    }
  });

  it('retries against concurrent ordinary creation or a deletion fence before publishing', async () => {
    for (const deletion of [false, true]) {
      const h = host({ count: 2 });
      const { head, id } = await reserve(h);
      h.fail.beforePublish = async () => {
        if (deletion) h.set(['deletion'], false);
        else
          h.set(['account'], {
            ...(h.account() as object),
            totalBudgetsCreated: 3,
            lastCreatedBudgetId: 'ordinary',
          });
      };
      expect(await h.commit(head)).toEqual({ kind: deletion ? 'deletion-pending' : 'quota' });
      expect(h.get(['root', id])).toBeUndefined();
    }
  });

  it('requires both expiry checks for bounded Premium; never counts released slots or admin', async () => {
    for (const [plan, kind] of [
      [{ plan: 'free', isAdmin: true }, 'quota'],
      [{ plan: 'premium' }, 'committed'],
      [
        {
          plan: 'premium',
          premiumExpiresAt: new Date(now + 1).toISOString(),
          premiumExpiresAtMillis: now + 1,
        },
        'committed',
      ],
      [
        {
          plan: 'premium',
          premiumExpiresAt: new Date(now).toISOString(),
          premiumExpiresAtMillis: now + 1,
        },
        'quota',
      ],
      [
        {
          plan: 'premium',
          premiumExpiresAt: new Date(now + 1).toISOString(),
          premiumExpiresAtMillis: now,
        },
        'quota',
      ],
    ] as const) {
      const h = host({ count: 3, plan });
      const { head } = await reserve(h);
      expect((await h.commit(head)).kind).toBe(kind);
    }
  });

  it('rejects canonical cost overflow and UTF-8/shape corruption before quota or any write', async () => {
    const overflow = fixture();
    const [node] = overflow.tree;
    delete node.measurement;
    node.factor = '1';
    node.quantity = '100';
    overflow.concepts[node.conceptId].cost = '1e308';
    expect(documentTotals(overflow)).toMatchObject({ valid: true, cost: Infinity });
    const dirtyRoot: ProtectedCreationCodec = {
      ...codec,
      root: (input) => ({ ...codec.root(input), date: '2026-02-31' }),
    };
    const normalized = fixture();
    normalized.business.name = `${'x'.repeat(199)}🚧`;
    const cases = [
      [snapshot(overflow), codec],
      [snapshot().replace('"business":{', '"business":{"\\ud800":"x",'), codec],
      [snapshot(), dirtyRoot],
      [snapshot().replace('"document":', '"sourceLeadId":"lead","document":'), codec],
      // Input is well formed, but canonical root normalization slices at 200 JS units.
      [snapshot(normalized), codec],
    ] as const;
    for (const [json, storageCodec] of cases) {
      const h = host({ count: 3, storageCodec });
      const { head, id } = await reserve(h);
      const before = h.fail.writes;
      expect(await h.commit(head, json)).toEqual({ kind: 'invalid' });
      expect(h.fail.writes).toBe(before);
      expect(h.get(['root', id])).toBeUndefined();
      expect(h.account()).toMatchObject({ totalBudgetsCreated: 3 });
      expect(await h.status()).toMatchObject({ kind: 'ready', id });
    }
  });

  it.each(['unicode', 'graph'])(
    'rejects corrupted %s from persisted chunks at readback',
    async (corruption) => {
      const h = host();
      const { head, id } = await reserve(h);
      h.fail.afterPublish = () => {
        const chunk = h.get(['chunk', id, 0]) as { data: string };
        const decoded = JSON.parse(chunk.data);
        if (corruption === 'unicode') decoded.header.title = '\ud800';
        else decoded.rootConceptId = 'absent';
        h.set(['chunk', id, 0], { ...chunk, data: JSON.stringify(decoded) });
      };
      const result = await h.commit(head);
      expect(result.kind).toBe('inconsistent');
      expect(Object.hasOwn(result, 'record')).toBe(false);
      expect((await h.status()).kind).toBe('inconsistent');
      expect(h.account()).toMatchObject({ totalBudgetsCreated: 1 });
    },
  );

  it('rejects invalid graph references from the prepared document without staging', async () => {
    const h = host({
      storageCodec: {
        ...codec,
        decodeDraft(input) {
          return { ...codec.decodeDraft(input), rootConceptId: 'absent' };
        },
      },
    });
    const { head, id } = await reserve(h);
    const writes = h.fail.writes;
    expect(await h.commit(head)).toEqual({ kind: 'invalid' });
    expect(h.fail.writes).toBe(writes);
    expect(h.get(['root', id])).toBeUndefined();
  });

  it('round-trips eight actual UTF-8 chunks totaling 7,199,950 bytes and rejects content beyond the limit', async () => {
    const document = fixture('obra-mediciones-850.bc3');
    const extension = { type: 'X', raw: '' };
    document.extensions.push(extension);
    const padding = 7_199_950 - Buffer.byteLength(encodeContent(contentOf(document)).join(''));
    extension.raw = '🚧'.repeat(Math.floor(padding / 4)) + 'a'.repeat(padding % 4);
    const h = host();
    const { head, id } = await reserve(h);
    const outcome = await h.commit(head, snapshot(document));
    expect(outcome.kind).toBe('committed');
    if (outcome.kind !== 'committed') return;
    expect(outcome.record.document.extensions.at(-1)?.raw === extension.raw).toBe(true);
    expect(h.get(['root', id])).toMatchObject({ chunkCount: 8 });
    const bytes = Array.from({ length: 8 }, (_, index) => {
      const { data } = h.get(['chunk', id, index]) as { data: string };
      return Buffer.byteLength(data);
    });
    expect(Math.max(...bytes)).toBeLessThanOrEqual(900_000);
    expect(bytes.reduce((sum, size) => sum + size, 0)).toBe(7_199_950);
    const oversized = host();
    const next = await reserve(oversized);
    const writes = oversized.fail.writes;
    extension.raw += 'a'.repeat(51);
    expect(await oversized.commit(next.head, snapshot(document))).toEqual({ kind: 'invalid' });
    expect(oversized.fail.writes).toBe(writes);
    expect(oversized.get(['root', next.id])).toBeUndefined();
  });
});
