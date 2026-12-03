import { readFileSync } from 'node:fs';
import { createEmptyDocument, MAX_CONTENT_CHUNKS } from '@bg/domain/construction-document';
import { parseBc3 } from '@bg/domain/bc3';
import { decodeBudgetDocument as decodeDocument } from '@bg/domain/budget/documentSchema';
import { describe, expect, it, vi } from 'vitest';
import type { BudgetRecord } from '@bg/domain/budget/record';
import type { MutationGuard } from '../src/firestorePort';
import type { CallableLike, FunctionsPort } from '../src/functionsPort';
import { readBudgetContent, readBudgetRoot, recordFromStored } from '../src/budget';
import { newRootFields } from '../src/storedDocument';
import { budgetCreationRecord } from '../../app-core/src/stores/budgetCreationJournal';
import {
  createProtectedBudgetCreation,
  type ProtectedCreationPort,
} from '../../../functions/src/budget/protectedCreation';
import { memoryFirestore } from './memoryFirestore';
import {
  createProtectedBudgetCreationRepository,
  type ProtectedBudgetNewAttempt,
  type ProtectedBudgetCreationResult,
} from '../src/protectedBudgetCreation';

const scope = { uid: 'uid:c2', revision: 3 };
const id = 'bg018_0123456789abcdef0123456789abcdef';
const otherId = 'bg018_fedcba9876543210fedcba9876543210';
const empty = { kind: 'empty', head: { phase: 'empty', generation: null } } as const;
const ready = { kind: 'ready', head: { phase: 'ready', generation: 'gen-1' }, id } as const;
const committedHead = { phase: 'committed', generation: 'gen-1' } as const;
const document = createEmptyDocument('budget');
document.business.clientName = 'Cliente privado';
const record: BudgetRecord = {
  id,
  number: 2,
  revision: 3,
  createdAt: '2026-11-29T12:00:00.000Z',
  updatedAt: '2026-11-30T12:00:00.000Z',
  document,
};
const replay = { kind: 'replay', head: committedHead, id, record } as const;
const snapshot = '{"private":"do not rewrite é"}';

const draftSnapshot = (document: unknown) =>
  JSON.stringify({ id: '', number: 0, revision: 0, createdAt: '', updatedAt: '', document });

function readDraft(uid: string, attemptId: string, snapshot: string) {
  return budgetCreationRecord({
    uid,
    draftKey: 'budget',
    attemptId,
    version: 1,
    phase: 'prepared',
    totalBudgetsCreatedBefore: 0,
    snapshot,
  }).document;
}

const names = { status: 'test-status', newDraft: 'test-new', commit: 'test-commit' };
const recoveryName = 'test-verify-prior-new';
const persistedAttempt = {
  version: 1,
  namespace: 'budget:bc3',
  uid: scope.uid,
  expected: empty.head,
  commandId: 'original-1',
} as const satisfies ProtectedBudgetNewAttempt;

function harness({
  bound = true,
  guardMutation,
  decoder = decodeDocument,
  retryName,
}: { bound?: boolean; guardMutation?: MutationGuard; decoder?: unknown; retryName?: string } = {}) {
  const invoke = vi.fn<(payload?: unknown) => Promise<{ data: unknown }>>();
  const resolveName = vi.fn();
  const functions: FunctionsPort = {
    httpsCallable<Request, Response>(name: string): CallableLike<Request, Response> {
      resolveName(name);
      return (payload) => invoke(payload) as Promise<{ data: Response }>;
    },
  };
  let active: typeof scope | null = scope;
  const access = { read: true, write: true };
  const repo = createProtectedBudgetCreationRepository({
    binding: bound
      ? {
          functions,
          names: { ...names, retryNew: retryName },
          decodeDocument: decoder as typeof decodeDocument,
        }
      : undefined,
    readAccess: () => access,
    readScope: () => active,
    guardMutation,
  });
  const reply = (data: unknown) => invoke.mockResolvedValueOnce({ data });
  async function observe(data: unknown, captured = scope) {
    reply(data);
    return repo.status(captured);
  }
  return {
    repo,
    invoke,
    resolveName,
    access,
    reply,
    observe,
    setScope: (next: typeof active) => {
      active = next;
    },
  };
}

function coreInMemory() {
  const projectId = 'demo-bg018-protected-creation';
  const endpoints = { firestore: '127.0.0.1:58427', auth: '127.0.0.1:58423' };
  const accounts = new Map<string, Map<string, unknown>>();
  let loseAck = false;
  let publications = 0;
  const port: ProtectedCreationPort = {
    async transaction(uid, run, beforePublish) {
      let state = accounts.get(uid);
      if (!state) {
        state = new Map([
          ['account', { uid, accountData: { plan: 'free' }, totalBudgetsCreated: 0 }],
        ]);
        accounts.set(uid, state);
      }
      const current = state;
      const staged = new Map<string, unknown>();
      const result = await run({
        read: async (at) => structuredClone(current.get(at.join('/'))),
        stage(write) {
          const path = write.at.join('/');
          if (write.mode === 'create' && current.has(path)) throw new Error('Already exists');
          staged.set(
            path,
            write.mode === 'patch'
              ? { ...(current.get(path) as object), ...write.value }
              : write.value,
          );
        },
      });
      if (staged.size) {
        beforePublish();
        publications++;
      }
      for (const [path, value] of staged) current.set(path, structuredClone(value));
      if (staged.size && loseAck) {
        loseAck = false;
        throw new Error('test ACK lost after publication');
      }
      return result;
    },
  };
  let next = 0;
  const core = createProtectedBudgetCreation({
    port,
    keyV1: Buffer.alloc(32, 7),
    now: () => Date.parse('2026-11-30T12:00:00Z'),
    issueIdentity: () => ({
      generation: `gen-${++next}`,
      id: `bg018_${next.toString(16).padStart(32, '0')}`,
    }),
    runtime: {
      endpoints,
      env: {
        FUNCTIONS_EMULATOR: 'true',
        GCLOUD_PROJECT: projectId,
        FIREBASE_CONFIG: JSON.stringify({ projectId }),
        FIRESTORE_EMULATOR_HOST: endpoints.firestore,
        FIREBASE_AUTH_EMULATOR_HOST: endpoints.auth,
        BG018_PROTECTED_CREATION_READ: projectId,
        BG018_PROTECTED_CREATION_WRITE: projectId,
      },
    },
    codec: {
      decodeDraft: ({ uid, id, snapshot }) => readDraft(uid, id, snapshot),
      root: ({ id, document, createdAt }) => newRootFields(id, document, createdAt),
      async read(id, root, chunks) {
        const parsed = readBudgetRoot(root, id);
        if (!parsed) return null;
        const db = memoryFirestore();
        for (const [index, chunk] of chunks.entries()) {
          if (chunk !== undefined)
            db.data.set(`${id}/content/${index}`, chunk as Record<string, unknown>);
        }
        const document = await readBudgetContent(db.sdk, db.reference(id), parsed, true);
        return document ? recordFromStored(parsed, document) : null;
      },
    },
  });
  let active = scope;
  let authUid = scope.uid;
  const calls: [string, unknown][] = [];
  const functions: FunctionsPort = {
    httpsCallable<Request, Response>(name: string): CallableLike<Request, Response> {
      return async (payload) => {
        calls.push([name, payload]);
        if (name === recoveryName) {
          // Serial test-only proof-of-interface. An actual endpoint would do this contrast and
          // the readback in one authorized consistent transaction, never call core.newDraft.
          const attempt = payload as ProtectedBudgetNewAttempt;
          if (authUid !== attempt.uid) return { data: { kind: 'forbidden' } as Response };
          const slot = accounts.get(authUid)?.get('slot') as
            { from: typeof attempt.expected; commandId: string } | undefined;
          if (
            !slot ||
            slot.commandId !== attempt.commandId ||
            slot.from.generation !== attempt.expected.generation ||
            slot.from.phase !== attempt.expected.phase
          )
            return { data: { kind: 'stale' } as Response };
          return { data: (await core.status({ uid: authUid }, { uid: attempt.uid })) as Response };
        }
        const operation =
          name === names.status
            ? core.status
            : name === names.newDraft
              ? core.newDraft
              : core.commit;
        return { data: (await operation({ uid: authUid }, payload)) as Response };
      };
    },
  };
  const adapter = (allowRecovery = true) =>
    createProtectedBudgetCreationRepository({
      binding: {
        functions,
        names: { ...names, retryNew: allowRecovery ? recoveryName : undefined },
        decodeDocument,
      },
      readAccess: () => ({ read: true, write: true }),
      readScope: () => active,
    });
  return {
    adapter,
    repo: adapter(),
    calls,
    core,
    loseAck: () => {
      loseAck = true;
    },
    publications: () => publications,
    setScope(next: typeof scope) {
      active = next;
    },
    setAuth(uid: string) {
      authUid = uid;
    },
    deleteBudget(id: string) {
      const account = accounts.get(scope.uid)!;
      account.delete(`root/${id}`);
      for (let index = 0; index < MAX_CONTENT_CHUNKS; index++)
        account.delete(`chunk/${id}/${index}`);
    },
    count: () => accounts.get(scope.uid)?.get('account'),
  };
}

describe('client connected to the Functions core in memory', () => {
  it('recovers a lost New ACK after a restart using only the persisted command and predecessor', async () => {
    const h = coreInMemory();
    const initial = await h.repo.status(scope);
    const persisted = JSON.stringify(persistedAttempt);
    h.loseAck();
    expect(await h.repo.newDraft(scope, initial, persistedAttempt.commandId)).toEqual({
      kind: 'unavailable',
    });
    const renewed = { ...scope, revision: scope.revision + 1 };
    h.setScope(renewed);
    const restarted = h.adapter();
    const current = await restarted.status(renewed);
    expect(current).toMatchObject({ kind: 'ready', head: { generation: 'gen-1', phase: 'ready' } });
    expect(await restarted.newDraft(renewed, initial, persistedAttempt.commandId)).toEqual({
      kind: 'invalid',
    });
    const attempt = JSON.parse(persisted) as ProtectedBudgetNewAttempt;
    expect(await restarted.retryNew(renewed, attempt)).toEqual(current);
    expect(h.calls.at(-1)).toEqual([
      recoveryName,
      {
        version: 1,
        namespace: 'budget:bc3',
        uid: scope.uid,
        commandId: 'original-1',
        expected: { generation: null, phase: 'empty' },
      },
    ]);
    expect(h.calls.filter(([name]) => name === names.newDraft)).toHaveLength(1);
    expect(h.publications()).toBe(1);
  });

  it('reports stale without rebasing when another reservation wins, even after observing the winner', async () => {
    const h = coreInMemory();
    const initial = await h.repo.status(scope);
    h.loseAck();
    await h.repo.newDraft(scope, initial, persistedAttempt.commandId);
    const winner = h.adapter();
    await winner.newDraft(scope, await winner.status(scope), 'winner');
    const restarted = h.adapter();
    expect(await restarted.status(scope)).toMatchObject({ head: { generation: 'gen-2' } });
    expect(await restarted.retryNew(scope, persistedAttempt)).toEqual({ kind: 'stale' });
    expect(h.calls.at(-1)).toEqual([recoveryName, persistedAttempt]);
    expect(h.publications()).toBe(2);
  });

  it('does not publish an unseen command even when its original CAS still matches', async () => {
    const h = coreInMemory();
    expect(await h.adapter(false).retryNew(scope, persistedAttempt)).toEqual({
      kind: 'unavailable',
    });
    expect(h.calls).toEqual([]);
    expect(await h.repo.retryNew(scope, persistedAttempt)).toEqual({ kind: 'stale' });
    expect(h.publications()).toBe(0);
    // The existing core New would reserve with these exact persisted fields. It is not a recovery port.
    const { uid, expected, commandId } = persistedAttempt;
    expect(await h.core.newDraft({ uid }, { uid, expected, commandId })).toMatchObject({
      kind: 'ready',
    });
    expect(h.publications()).toBe(1);
  });

  it('refuses a response under independently mismatched transport Auth', async () => {
    const h = coreInMemory();
    h.setAuth('uid:other');
    expect(await h.repo.retryNew(scope, persistedAttempt)).toEqual({ kind: 'forbidden' });
    expect(h.publications()).toBe(0);
  });
  it('only advances a deleted target by explicit New, with the same committed CAS head', async () => {
    const h = coreInMemory();
    const initial = await h.repo.status(scope);
    const reserved = await h.repo.newDraft(scope, initial, 'command-1');
    const fixture = readFileSync(
      new URL('../../../tests/fixtures/bc3/obra-iva-cero-k2024.bc3', import.meta.url),
    );
    const draft = parseBc3(fixture, { target: 'budget', today: '2026-11-30' }).document;
    const committed = await h.repo.commit(scope, reserved, draftSnapshot(draft));
    expect(committed.kind).toBe('committed');
    if (!('id' in committed)) throw new Error('Missing committed ID');
    h.deleteBudget(committed.id);
    const deleted = await h.repo.status(scope);
    expect(deleted).toEqual({ kind: 'deleted', id: committed.id, head: committed.head });
    expect(await h.repo.commit(scope, deleted, draftSnapshot(draft))).toEqual({ kind: 'invalid' });
    expect(h.calls.map(([name]) => name)).toEqual([
      names.status,
      names.newDraft,
      names.commit,
      names.status,
    ]);
    const successor = await h.repo.newDraft(scope, deleted, 'command-2');
    expect(successor).toEqual({
      kind: 'ready',
      head: { phase: 'ready', generation: 'gen-2' },
      id: 'bg018_00000000000000000000000000000002',
    });
    expect(h.calls.at(-1)).toEqual([
      names.newDraft,
      {
        uid: scope.uid,
        expected: { phase: 'committed', generation: 'gen-1' },
        commandId: 'command-2',
      },
    ]);
    expect(h.count()).toMatchObject({ totalBudgetsCreated: 1 });
  });

  it('never promotes an asserted UID to core Auth or revives an observation from another owner', async () => {
    const h = coreInMemory();
    const a = await h.repo.status(scope);
    const b = { ...scope, uid: 'uid:b' };
    h.setScope(b);
    expect(await h.repo.status(b)).toEqual({ kind: 'forbidden' });
    h.setAuth(b.uid);
    expect(await h.repo.newDraft(b, a, 'command-1')).toEqual({ kind: 'invalid' });
    expect(h.calls).toEqual([
      [names.status, { uid: scope.uid }],
      [names.status, { uid: b.uid }],
    ]);
  });
});

describe('protected budget creation callable repository', () => {
  it.each([null, 'not-a-decoder'])(
    'does not resolve mutation callables without a usable decoder (%j)',
    async (decoder) => {
      const h = harness({ decoder });
      const observed = await h.observe(ready);
      h.resolveName.mockClear();
      expect(await h.repo.newDraft(scope, observed, 'command-1')).toEqual({ kind: 'disabled' });
      expect(await h.repo.commit(scope, observed, snapshot)).toEqual({ kind: 'disabled' });
      expect(h.resolveName).not.toHaveBeenCalled();
    },
  );

  it('sanitizes a throwing decoder without letting the mutation guard retry', async () => {
    const guardMutation: MutationGuard =
      (operation) =>
      async (...args) => {
        try {
          return await operation(...args);
        } catch {
          return operation(...args);
        }
      };
    const h = harness({
      guardMutation,
      decoder: () => {
        throw new Error(snapshot);
      },
    });
    const observed = await h.observe(ready);
    h.invoke.mockClear();
    h.reply({ ...replay, kind: 'committed' });
    expect(await h.repo.commit(scope, observed, snapshot)).toEqual({ kind: 'invalid-response' });
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    { uid: 'uid:other' },
    { namespace: 'budget' },
    { version: 2 },
    { snapshot: 'must not cross' },
  ])(
    'rejects malformed or foreign persisted scope before resolving recovery (%j)',
    async (patch) => {
      const h = harness({ retryName: recoveryName });
      const disk = { ...persistedAttempt, ...patch } as ProtectedBudgetNewAttempt;
      expect(await h.repo.retryNew(scope, disk)).toEqual({ kind: 'invalid' });
      expect(h.resolveName).not.toHaveBeenCalled();
    },
  );

  it('will not resolve recovery through the configured New name', async () => {
    const h = harness({ retryName: names.newDraft });
    expect(await h.repo.retryNew(scope, persistedAttempt)).toEqual({ kind: 'unavailable' });
    expect(h.resolveName).not.toHaveBeenCalled();
  });

  it('can contrast with writes OFF, but never accepts empty or the submitted predecessor as readback', async () => {
    const h = harness({ retryName: recoveryName });
    h.access.write = false;
    const attempt = { ...persistedAttempt, expected: ready.head };
    for (const data of [empty, ready, { kind: 'read-only', observation: ready }]) {
      h.reply(data);
      expect(await h.repo.retryNew(scope, attempt)).toEqual({ kind: 'invalid-response' });
    }
    h.reply({ kind: 'stale' });
    expect(await h.repo.retryNew(scope, attempt)).toEqual({ kind: 'stale' });
    expect(h.resolveName.mock.calls).toEqual(Array.from({ length: 4 }, () => [recoveryName]));
  });

  it.each(['before', 'during', 'before reopening during'])(
    'does not turn a contrast with writes OFF %s the call into write authority',
    async (when) => {
      const h = harness({ retryName: recoveryName });
      if (when !== 'during') h.access.write = false;
      const reply = Promise.withResolvers<{ data: unknown }>();
      h.invoke.mockReturnValueOnce(reply.promise);
      const recovered = h.repo.retryNew(scope, persistedAttempt);
      if (when === 'during') h.access.write = false;
      if (when === 'before reopening during') h.access.write = true;
      reply.resolve({ data: ready });
      const readOnly = await recovered;
      expect(readOnly).toEqual({ kind: 'read-only', observation: ready });
      if (readOnly.kind !== 'read-only') throw new Error('Expected local read-only contrast');
      h.access.write = true;
      expect(await h.repo.commit(scope, readOnly.observation, snapshot)).toEqual({
        kind: 'invalid',
      });
      expect(await h.repo.newDraft(scope, readOnly.observation, 'command-2')).toEqual({
        kind: 'invalid',
      });
      expect(h.resolveName.mock.calls).toEqual([[recoveryName]]);
      const fresh = await h.observe(ready);
      h.reply(replay);
      expect(await h.repo.commit(scope, fresh, snapshot)).toEqual(replay);
    },
  );

  it('does not brand a late contrast when another call observed writes close and reopen in the meantime', async () => {
    const h = harness({ retryName: recoveryName });
    const reply = Promise.withResolvers<{ data: unknown }>();
    h.invoke.mockReturnValueOnce(reply.promise);
    const recovery = h.repo.retryNew(scope, persistedAttempt);
    h.access.write = false;
    await h.observe(ready);
    h.access.write = true;
    reply.resolve({ data: ready });
    const retained = await recovery;
    expect(retained).toEqual({ kind: 'read-only', observation: ready });
    if (retained.kind !== 'read-only') throw new Error('Expected local read-only contrast');
    expect(await h.repo.commit(scope, retained.observation, snapshot)).toEqual({ kind: 'invalid' });
    expect(h.resolveName.mock.calls).toEqual([[recoveryName], [names.status]]);
  });
  it('only authorizes the original observation from the same instance and scope', async () => {
    const h = harness();
    const h2 = harness();
    const observed = await h.observe(ready);
    h.resolveName.mockClear();
    expect(await h.repo.commit(scope, { ...observed }, snapshot)).toEqual({ kind: 'invalid' });
    expect(await h.repo.newDraft(scope, ready, 'command-1')).toEqual({ kind: 'invalid' });
    expect(await h2.repo.commit(scope, observed, snapshot)).toEqual({ kind: 'invalid' });
    const b = { ...scope, uid: 'uid:b' };
    h.setScope(b);
    expect(await h.repo.commit(b, observed, snapshot)).toEqual({ kind: 'invalid' });
    h.setScope(scope);
    expect(await h.repo.newDraft(scope, observed, 'command-1')).toEqual({ kind: 'invalid' });
    const next = { ...scope, revision: scope.revision + 1 };
    h.setScope(next);
    expect(await h.repo.commit(next, observed, snapshot)).toEqual({ kind: 'invalid' });
    expect(h.resolveName).not.toHaveBeenCalled();
    expect(h2.resolveName).not.toHaveBeenCalled();
    const refreshed = await h.observe(ready, next);
    expect(await h.repo.commit(next, observed, snapshot)).toEqual({ kind: 'invalid' });
    h.reply(replay);
    expect(await h.repo.commit(next, refreshed, snapshot)).toEqual(replay);
  });

  it('does not resolve New when a delayed guard crosses A→B→A at the same numeric revision', async () => {
    const barrier = Promise.withResolvers<void>();
    const guardMutation: MutationGuard =
      (operation) =>
      async (...args) => {
        await barrier.promise;
        return operation(...args);
      };
    const h = harness({ guardMutation });
    const observation = await h.observe(empty);
    const pending = h.repo.newDraft(scope, observation, 'command-1');
    const b = { ...scope, uid: 'uid:b' };
    h.setScope(b);
    await h.observe(empty, b);
    h.setScope(scope);
    h.resolveName.mockClear();
    barrier.resolve();
    expect(await pending).toEqual({ kind: 'session-changed' });
    expect(h.resolveName).not.toHaveBeenCalled();
  });

  it.each([
    { ...document, header: { ...document.header, snapshot } },
    {
      ...document,
      settings: {
        ...document.settings,
        decimals: { ...document.settings.decimals, hmac: 'secret' },
      },
    },
    {
      ...document,
      concepts: { ...document.concepts, c0: { ...document.concepts.c0, fingerprint: 'secret' } },
    },
    { ...document, extensions: [{ type: 'X', raw: 'private legitimately', payload: snapshot }] },
    { ...document, header: {} },
  ])('does not return records with extra or missing nested schema fields', async (bad) => {
    const h = harness();
    expect(await h.observe({ ...replay, record: { ...record, document: bad } })).toEqual({
      kind: 'invalid-response',
    });
  });

  it('preserves legitimate nested owner-only metadata in a validated, projected record', async () => {
    const h = harness();
    const canonical = {
      ...replay,
      record: {
        ...record,
        document: {
          ...document,
          extensions: [{ type: 'Z', raw: '~~~á texto no publicado' }],
          concepts: {
            c0: {
              ...document.concepts.c0,
              cost: '1.50',
              privatePrices: [{ label: 'COSTE', price: '1.50' }],
            },
          },
        },
      },
    };
    const result = await h.observe(canonical);
    expect(result).toEqual(canonical);
    expect(result).toHaveProperty('record.document');
    if ('record' in result) expect(result.record.document).not.toBe(canonical.record.document);
  });

  it.each(['off', 'unbound'])('does not resolve or dispatch any callable when %s', async (mode) => {
    const h = harness({ bound: mode !== 'unbound' });
    if (mode === 'off') h.access.read = false;
    expect(await h.repo.status(scope)).toEqual({ kind: 'disabled' });
    expect(await h.repo.newDraft(scope, empty, 'command-1')).toEqual({ kind: 'disabled' });
    expect(await h.repo.commit(scope, ready, snapshot)).toEqual({ kind: 'disabled' });
    expect(h.resolveName).not.toHaveBeenCalled();
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it('reconciles by status alone when only reads are enabled', async () => {
    const h = harness();
    h.access.write = false;
    h.reply(replay);
    expect(await h.repo.status(scope)).toEqual(replay);
    expect(await h.repo.newDraft(scope, empty, 'command-1')).toEqual({ kind: 'disabled' });
    expect(await h.repo.commit(scope, ready, snapshot)).toEqual({ kind: 'disabled' });
    expect(h.resolveName.mock.calls).toEqual([['test-status']]);
    expect(h.invoke.mock.calls).toEqual([[{ uid: 'uid:c2' }]]);
  });

  it('sends the exact payloads to the injected names, using the active UID as an assertion only', async () => {
    const h = harness();
    h.reply(empty);
    h.reply(ready);
    h.reply({ ...replay, kind: 'committed' });
    expect(h.resolveName).not.toHaveBeenCalled();
    const captured = { ...scope, auth: { uid: 'other' } };
    const observed = await h.repo.status(captured);
    expect(observed).toEqual(empty);
    const reserved = await h.repo.newDraft(captured, observed, 'command-1');
    expect(reserved).toEqual(ready);
    expect(await h.repo.commit(captured, reserved, snapshot)).toEqual({
      ...replay,
      kind: 'committed',
    });
    expect(h.resolveName.mock.calls).toEqual([['test-status'], ['test-new'], ['test-commit']]);
    expect(h.invoke.mock.calls).toEqual([
      [{ uid: 'uid:c2' }],
      [{ uid: 'uid:c2', expected: { phase: 'empty', generation: null }, commandId: 'command-1' }],
      [{ uid: 'uid:c2', generation: 'gen-1', snapshot: '{"private":"do not rewrite é"}' }],
    ]);
  });

  it.each([
    { ...scope, uid: 'other' },
    { ...scope, revision: 2 },
  ])('does not dispatch under an inactive scope (%j)', async (captured) => {
    const h = harness();
    expect(await h.repo.status(captured)).toEqual({ kind: 'session-changed' });
    expect(await h.repo.newDraft(captured, empty, 'command-1')).toEqual({
      kind: 'session-changed',
    });
    expect(await h.repo.commit(captured, ready, snapshot)).toEqual({ kind: 'session-changed' });
    expect(h.resolveName).not.toHaveBeenCalled();
  });

  it.each(['status', 'new', 'commit'])(
    'discards a late %s response after sign-out and return to the same UID',
    async (operation) => {
      const h = harness();
      const observed =
        operation === 'status' ? empty : await h.observe(operation === 'new' ? empty : ready);
      h.invoke.mockClear();
      const deferred = Promise.withResolvers<{ data: unknown }>();
      h.invoke.mockReturnValueOnce(deferred.promise);
      const result =
        operation === 'status'
          ? h.repo.status(scope)
          : operation === 'new'
            ? h.repo.newDraft(scope, observed, 'command-1')
            : h.repo.commit(scope, observed, snapshot);
      expect(h.invoke).toHaveBeenCalledTimes(1);
      h.setScope(null);
      h.setScope({ ...scope, revision: 4 });
      deferred.resolve({ data: operation === 'new' ? ready : replay });
      expect(await result).toEqual({ kind: 'session-changed' });
    },
  );

  it.each(['read', 'write', 'scope'])(
    'checks %s again after a guard delays dispatch',
    async (change) => {
      const barrier = Promise.withResolvers<void>();
      const guardMutation: MutationGuard =
        (operation) =>
        async (...args) => {
          await barrier.promise;
          return operation(...args);
        };
      const h = harness({ guardMutation });
      const observed = await h.observe(ready);
      h.resolveName.mockClear();
      const result = h.repo.commit(scope, observed, snapshot);
      if (change === 'scope') h.setScope({ ...scope, revision: 4 });
      else if (change === 'read') h.access.read = false;
      else h.access.write = false;
      barrier.resolve();
      expect(await result).toEqual({ kind: change === 'scope' ? 'session-changed' : 'disabled' });
      expect(h.resolveName).not.toHaveBeenCalled();
    },
  );

  it('suppresses data when reads close in flight but still reconciles an ACK if only writes close', async () => {
    const h = harness();
    const deferred = Promise.withResolvers<{ data: unknown }>();
    h.invoke.mockReturnValueOnce(deferred.promise);
    const result = h.repo.status(scope);
    h.access.read = false;
    deferred.resolve({ data: replay });
    expect(await result).toEqual({ kind: 'disabled' });

    h.access.read = true;
    const observed = await h.observe(ready);
    const ack = Promise.withResolvers<{ data: unknown }>();
    h.invoke.mockReturnValueOnce(ack.promise);
    const commit = h.repo.commit(scope, observed, snapshot);
    h.access.write = false;
    ack.resolve({ data: { ...replay, kind: 'committed' } });
    expect(await commit).toEqual({ ...replay, kind: 'committed' });
  });

  it.each([
    ['missing data', undefined],
    ['unknown kind', { kind: 'future' }],
    ['unavailable pending readback', { kind: 'pending-readback', head: ready.head, id }],
    ['empty with generation', { kind: 'empty', head: { phase: 'empty', generation: 'gen-1' } }],
    ['empty with id', { ...empty, id }],
    ['ready with committed phase', { ...ready, head: committedHead }],
    [
      'generation with invalid characters',
      { ...ready, head: { ...ready.head, generation: 'gen/1' } },
    ],
    ['non-reserved id', { ...ready, id: 'random' }],
    ['deleted with ready phase', { ...ready, kind: 'deleted' }],
    ['status with committed kind', { ...replay, kind: 'committed' }],
    ['mismatched record id', { ...replay, record: { ...record, id: otherId } }],
    ['malformed record', { ...replay, record: { ...record, document: {} } }],
    ['failure with private data', { kind: 'inconsistent', snapshot }],
    [
      'unrecognized private record field',
      { ...replay, record: { ...record, fingerprint: 'secret' } },
    ],
    ['ready with leaked record', { ...ready, record }],
  ])('does not interpret %s as a usable status', async (_label, data) => {
    const h = harness();
    h.reply(data);
    expect(await h.repo.status(scope)).toEqual({ kind: 'invalid-response' });
    expect(h.resolveName.mock.calls).toEqual([['test-status']]);
  });

  it('correlates New with a fresh generation and ID, and commit with its exact generation and ID', async () => {
    const h = harness();
    const observed = await h.observe(ready);
    for (const data of [
      empty,
      ready,
      { ...ready, head: { ...ready.head, generation: 'gen-2' } },
      { ...replay, kind: 'committed' },
    ]) {
      h.reply(data);
      expect(await h.repo.newDraft(scope, observed, 'command-2')).toEqual({
        kind: 'invalid-response',
      });
    }
    for (const data of [
      empty,
      ready,
      { ...replay, head: { ...committedHead, generation: 'gen-2' } },
      { ...replay, id: otherId, record: { ...record, id: otherId } },
    ]) {
      h.reply(data);
      expect(await h.repo.commit(scope, observed, snapshot)).toEqual({ kind: 'invalid-response' });
    }
    h.reply({ kind: 'ready', head: { phase: 'ready', generation: 'gen-2' }, id: otherId });
    expect(await h.repo.newDraft(scope, observed, 'command-2')).toEqual({
      kind: 'ready',
      head: { phase: 'ready', generation: 'gen-2' },
      id: otherId,
    });
    h.reply(replay);
    expect(await h.repo.commit(scope, observed, snapshot)).toEqual(replay);
  });

  it('preserves uncertainty without retries or falling back to empty', async () => {
    const h = harness();
    const emptyObserved = await h.observe(empty);
    const readyObserved = await h.observe(ready);
    h.invoke.mockClear();
    for (const operation of [
      () => h.repo.status(scope),
      () => h.repo.newDraft(scope, emptyObserved, 'command-1'),
      () => h.repo.commit(scope, readyObserved, snapshot),
    ]) {
      h.invoke.mockRejectedValueOnce({ code: 'functions/deadline-exceeded', details: snapshot });
      expect(await operation()).toEqual({ kind: 'unavailable' });
    }
    expect(h.invoke).toHaveBeenCalledTimes(3);
  });

  it('does not send a second write when a mutation guard retries a rejected ACK', async () => {
    const guardMutation: MutationGuard =
      (operation) =>
      async (...args) => {
        try {
          return await operation(...args);
        } catch {
          return operation(...args);
        }
      };
    const h = harness({ guardMutation });
    const observed = await h.observe(ready);
    h.invoke.mockClear();
    h.invoke.mockRejectedValueOnce({ code: 'functions/deadline-exceeded' });
    h.reply({ ...replay, kind: 'committed' });
    expect(await h.repo.commit(scope, observed, snapshot)).toEqual({ kind: 'unavailable' });
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });

  it.each<{ operation: 'status' | 'commit'; result: ProtectedBudgetCreationResult }>([
    { operation: 'commit', result: { kind: 'provisional' } },
    { operation: 'status', result: { kind: 'inconsistent', head: ready.head, id } },
    { operation: 'status', result: { kind: 'inconsistent' } },
  ])(
    'preserves $result.kind and never uses it to authorize writes',
    async ({ operation, result }) => {
      const h = harness();
      const reserved = operation === 'commit' ? await h.observe(ready) : ready;
      h.invoke.mockClear();
      h.reply(result);
      const observed =
        operation === 'commit'
          ? await h.repo.commit(scope, reserved, snapshot)
          : await h.repo.status(scope);
      expect(observed).toEqual(result);
      expect(await h.repo.newDraft(scope, observed, 'command-2')).toEqual({ kind: 'invalid' });
      expect(await h.repo.commit(scope, observed, snapshot)).toEqual({ kind: 'invalid' });
      expect(h.invoke).toHaveBeenCalledTimes(1);
    },
  );
});
