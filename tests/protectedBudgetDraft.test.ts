import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseBc3 } from '@bg/domain/bc3';
import { decodeBudgetDocument } from '@bg/domain/budget/documentSchema';
import type { BudgetRecord } from '@bg/domain/budget/record';
import {
  contentOf,
  MAX_CONTENT_BYTES,
  splitUtf8,
  utf8ByteLength,
} from '@bg/domain/construction-document';
import { FREE_BUDGET_LIMIT } from '@bg/domain/lib/utils';
import { budgetCreationRecord } from '@bg/app-core/stores/budgetCreationJournal';
import {
  createProtectedBudgetDraft,
  type ProtectedBudgetDraftStorage,
  type ProtectedBudgetLocalState,
} from '@bg/app-core/stores/protectedBudgetDraft';
import {
  readBudgetContent,
  readBudgetRoot,
  recordFromStored,
} from '../packages/firebase-api/src/budget';
import { newRootFields } from '../packages/firebase-api/src/storedDocument';
import type { CallableLike, FunctionsPort } from '../packages/firebase-api/src/functionsPort';
import {
  createProtectedBudgetCreationRepository,
  type ProtectedBudgetNewAttempt,
} from '../packages/firebase-api/src/protectedBudgetCreation';
import { memoryFirestore } from '../packages/firebase-api/tests/memoryFirestore';
import {
  createProtectedBudgetCreation,
  type ProtectedCreationCodec,
  type ProtectedCreationPort,
} from '../functions/src/budget/protectedCreation';

const uid = 'uid:c2';
const firstId = 'bg018_00000000000000000000000000000001';
const secondId = 'bg018_00000000000000000000000000000002';
const fixture = readFileSync(new URL('./fixtures/bc3/obra-iva-cero-k2024.bc3', import.meta.url));

function snapshot(clientName = 'Cliente original') {
  const { document } = parseBc3(fixture, { target: 'budget', today: '2026-11-30' });
  if (!document) throw new Error('Invalid synthetic fixture');
  document.business.clientName = clientName;
  return JSON.stringify({ id: '', number: 0, revision: 0, createdAt: '', updatedAt: '', document });
}

// Same pure codecs as the core host suite. Neither the callable nor its reply is mocked.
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
    for (const [index, chunk] of chunks.entries()) {
      if (chunk !== undefined)
        db.data.set(`${id}/content/${index}`, chunk as Record<string, unknown>);
    }
    const document = await readBudgetContent(db.sdk, db.reference(id), root, true);
    return document ? recordFromStored(root, document) : null;
  },
};

function host({ recovery = true } = {}) {
  const events: string[] = [];
  const resolved: string[] = [];
  const requests: { operation: string; input: unknown }[] = [];
  const account = {
    uid,
    accountData: { plan: 'free' },
    totalBudgetsCreated: FREE_BUDGET_LIMIT - 1,
  };
  const remote = new Map<string, unknown>([['account', account]]);
  const local = new Map<string, ProtectedBudgetLocalState>();
  const keyOf = (scope: { uid: string; draftKey: string }) =>
    JSON.stringify([scope.uid, scope.draftKey]);
  const key = keyOf({ uid, draftKey: 'budget:bc3' });
  const ordinaryKey = keyOf({ uid, draftKey: 'budget' });
  const leadKey = keyOf({ uid, draftKey: 'budget:lead:L' });
  const unrelated = { copies: [] };
  local.set(ordinaryKey, unrelated);
  local.set(leadKey, unrelated);

  let lostAck = false;
  let provisional = false;
  let rejectNextRead = false;
  let rejectCanonical = false;
  let corruptCommitResponse = false;
  let failDecoder = false;
  let rejectNextNew = false;
  let afterResponse: ((operation: string) => Promise<void>) | undefined;
  let afterPublish: (() => void) | undefined;
  const port: ProtectedCreationPort = {
    async transaction(owner, run, beforePublish) {
      expect(owner).toBe(uid);
      if (rejectNextRead) {
        rejectNextRead = false;
        throw new Error('Injected readback rejection');
      }
      const staged = new Map<string, unknown>();
      const outcome = await run({
        async read(address) {
          return structuredClone(remote.get(address.join('/')));
        },
        stage({ at, mode, value }) {
          const path = at.join('/');
          if (mode === 'create') expect(remote.has(path)).toBe(false);
          staged.set(
            path,
            mode === 'patch' ? { ...(remote.get(path) as object), ...value } : value,
          );
        },
      });
      if (staged.size) {
        beforePublish();
        for (const [path, value] of staged) remote.set(path, structuredClone(value));
        afterPublish?.();
        if (provisional) {
          provisional = false;
          rejectNextRead = true;
        }
        if (lostAck) {
          lostAck = false;
          throw new Error('Injected rejection after publication');
        }
      }
      return outcome;
    },
  };
  let issued = 0;
  const projectId = 'demo-bg018-protected-creation';
  // Runtime gate inputs only. The suite never resolves or connects to these addresses.
  const endpoints = { firestore: '127.0.0.1:58427', auth: '127.0.0.1:58423' };
  const env = {
    FUNCTIONS_EMULATOR: 'true',
    GCLOUD_PROJECT: projectId,
    FIREBASE_CONFIG: JSON.stringify({ projectId }),
    FIRESTORE_EMULATOR_HOST: endpoints.firestore,
    FIREBASE_AUTH_EMULATOR_HOST: endpoints.auth,
    BG018_PROTECTED_CREATION_READ: projectId,
    BG018_PROTECTED_CREATION_WRITE: projectId,
  };
  const service = createProtectedBudgetCreation({
    port,
    codec: {
      ...codec,
      async read(...args) {
        if (rejectCanonical) {
          rejectCanonical = false;
          return null;
        }
        return codec.read(...args);
      },
    },
    runtime: { env, endpoints },
    now: () => Date.parse('2026-11-30T12:00:00Z'),
    keyV1: Buffer.alloc(32, 7),
    issueIdentity: () => ({
      id: `bg018_${(++issued).toString(16).padStart(32, '0')}`,
      generation: `generation-${issued}`,
    }),
  });
  let scope = { uid, revision: 1 };
  let lifetime = 0;
  const access = { read: true, write: true };
  const names = {
    status: 'status',
    newDraft: 'newDraft',
    commit: 'commit',
    ...(recovery ? { retryNew: 'retryNew' } : {}),
  };
  const functions: FunctionsPort = {
    httpsCallable<Request, Response>(name: string): CallableLike<Request, Response> {
      resolved.push(name);
      return async (input) => {
        events.push(name);
        requests.push({ operation: name, input });
        if (name === 'retryNew') {
          // Serial host contrast only. A real port must authorize and contrast in a single snapshot.
          const attempt = input as ProtectedBudgetNewAttempt;
          if (scope.uid !== attempt.uid) return { data: { kind: 'forbidden' } as Response };
          const slot = remote.get('slot') as
            { from: typeof attempt.expected; commandId: string } | undefined;
          if (
            !slot ||
            slot.commandId !== attempt.commandId ||
            slot.from.generation !== attempt.expected.generation ||
            slot.from.phase !== attempt.expected.phase
          )
            return { data: { kind: 'stale' } as Response };
          const data = await service.status({ uid: scope.uid }, { uid: attempt.uid });
          await afterResponse?.(name);
          return { data: data as Response };
        }
        if (name !== 'status' && name !== 'newDraft' && name !== 'commit')
          throw new Error('Unknown operation');
        const request =
          name === 'newDraft' && rejectNextNew ? { ...(input as object), extra: true } : input;
        if (name === 'newDraft') rejectNextNew = false;
        const data = await service[name]({ uid: scope.uid }, request);
        await afterResponse?.(name);
        if (name === 'commit' && corruptCommitResponse) {
          corruptCommitResponse = false;
          return { data: null as Response };
        }
        return { data: data as Response };
      };
    },
  };
  type TransportOverrides = Pick<
    Parameters<typeof createProtectedBudgetCreationRepository>[0],
    'guardMutation' | 'readConnection'
  >;
  const repository = (transport?: TransportOverrides) =>
    createProtectedBudgetCreationRepository({
      binding: {
        functions,
        names,
        decodeDocument(value) {
          if (failDecoder) throw new Error('private decoder input');
          return decodeBudgetDocument(value);
        },
      },
      readAccess: () => access,
      readScope: () => scope,
      ...transport,
    });
  let storageFailure = false;
  let online = true;
  const storage: ProtectedBudgetDraftStorage = {
    read: (scope) => structuredClone(local.get(keyOf(scope)) ?? { copies: [] }),
    update(scope, change) {
      if (storageFailure) throw new Error('Injected storage failure');
      const next = change(this.read(scope));
      if (!next) return false;
      local.set(keyOf(scope), structuredClone(next));
      return true;
    },
  };
  let commands = 0;
  let editorRepository: ReturnType<typeof repository> | undefined;
  let onQuota: (() => void) | undefined;
  function editor(parallel = false, transport?: TransportOverrides) {
    const captured = scope;
    const focus = parallel ? lifetime : ++lifetime;
    editorRepository = repository(transport);
    return createProtectedBudgetDraft({
      scope: captured,
      isCurrent: () => scope === captured && focus === lifetime,
      readAccess: () => access,
      repository: editorRepository,
      storage,
      canDispatch: () => online,
      commandId: () => `command-${++commands}`,
      canCreateBudget: () => {
        events.push('quota');
        onQuota?.();
        return count() < FREE_BUDGET_LIMIT;
      },
    });
  }
  const count = () => (remote.get('account') as typeof account).totalBudgetsCreated;
  return {
    editor,
    setOnline(value: boolean) {
      online = value;
    },
    readStatusOnEditor: () => editorRepository!.status(scope),
    events,
    resolved,
    requests,
    remote,
    access,
    service,
    count,
    copies: () => local.get(key)?.copies ?? [],
    parked: () => local.get(key)?.parkedNew ?? [],
    pending: () => local.get(key)?.pendingNew,
    editPending(change: (attempt: ProtectedBudgetNewAttempt) => ProtectedBudgetNewAttempt) {
      const state = local.get(key)!;
      const pending = state.pendingNew!;
      local.set(key, { ...state, pendingNew: { ...pending, attempt: change(pending.attempt) } });
    },
    failDecoder: () => {
      failDecoder = true;
    },
    rejectNextNew: () => {
      rejectNextNew = true;
    },
    removeLocal: () => local.delete(key),
    unrelated: () => [local.get(ordinaryKey), local.get(leadKey)],
    loseAck: () => {
      lostAck = true;
    },
    rejectNextRead: () => {
      rejectNextRead = true;
    },
    rejectNextCanonical: (corruptResponse: boolean) => {
      rejectCanonical = true;
      corruptCommitResponse = corruptResponse;
    },
    failReadback: () => {
      provisional = true;
    },
    failStorage: () => {
      storageFailure = true;
    },
    delay: (hook: (operation: string) => Promise<void>) => {
      afterResponse = hook;
    },
    afterPublish: (hook: () => void) => {
      afterPublish = hook;
    },
    onQuota: (hook: () => void) => {
      onQuota = hook;
    },
    switchTo: (owner: string) => {
      scope = { uid: owner, revision: scope.revision + 1 };
    },
  };
}

async function ready(h: ReturnType<typeof host>, bytes = snapshot()) {
  const draft = h.editor();
  expect(await draft.load()).toEqual({ kind: 'empty' });
  expect(await draft.startNew(bytes)).toMatchObject({
    kind: 'ready',
    id: firstId,
    snapshot: bytes,
  });
  return draft;
}

describe('protected BC3 draft through client adapter and Functions core', () => {
  it('does not prepare an offline command or acquire a cold copy and does not check quota or freeze an offline save', async () => {
    const h = host();
    const draft = h.editor();
    await draft.load();
    h.setOnline(false);
    expect(await draft.startNew(snapshot())).toEqual({ kind: 'offline' });
    expect(h.pending()).toBeUndefined();
    expect(await draft.load()).toEqual({ kind: 'offline' });
    expect(h.events).toEqual(['status']);
    h.setOnline(true);
    expect(await draft.startNew(snapshot())).toMatchObject({ kind: 'ready' });
    h.setOnline(false);
    const localEdit = snapshot('Edición sin conexión');
    expect(draft.edit(localEdit)).toBe(true);
    expect(await draft.save()).toEqual({ kind: 'offline' });
    expect(h.copies()[0]?.sent).toBeUndefined();
    expect(h.events).toEqual(['status', 'newDraft']);
    const cold = h.editor();
    expect(await cold.load()).toEqual({ kind: 'offline' });
    expect(cold.edit(snapshot('No activado'))).toBe(false);
    h.setOnline(true);
    expect(await cold.load()).toMatchObject({ kind: 'ready', snapshot: localEdit });
  });

  it('keeps already dispatched bytes frozen offline and does not retry them after reconnecting', async () => {
    const h = host();
    const draft = await ready(h);
    h.loseAck();
    expect(await draft.save()).toEqual({ kind: 'unavailable' });
    const frozen = h.copies()[0]?.sent;
    expect(frozen).toBeDefined();
    h.setOnline(false);
    expect(await draft.save()).toEqual({ kind: 'offline' });
    expect(h.copies()[0]?.sent).toEqual(frozen);
    h.setOnline(true);
    expect(h.events).toEqual(['status', 'newDraft', 'quota', 'commit']);
    expect(await draft.load()).toMatchObject({ kind: 'saved', id: firstId });
    expect(h.events).toEqual(['status', 'newDraft', 'quota', 'commit', 'status']);
    expect(h.count()).toBe(FREE_BUDGET_LIMIT);
  });

  it('does not undo a queued freeze once another editor dispatches the same bytes and loses its ACK', async () => {
    const h = host();
    const queued = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let hold = false;
    let connected = true;
    const a = h.editor(false, {
      readConnection: () => ({ online: connected, revision: 1 }),
      guardMutation:
        (operation) =>
        async (...args) => {
          if (hold) {
            queued.resolve();
            await release.promise;
          }
          return operation(...args);
        },
    });
    const bytes = snapshot();
    await a.load();
    expect(await a.startNew(bytes)).toMatchObject({ kind: 'ready' });
    hold = true;
    const first = a.save();
    await queued.promise;
    expect(h.copies()[0]?.sent?.snapshot).toBe(bytes);
    const b = h.editor(true);
    expect(await b.load()).toMatchObject({ kind: 'ready', hasPendingSave: true });
    h.loseAck();
    expect(await b.save()).toEqual({ kind: 'unavailable' });
    const dispatched = h.copies()[0]?.sent;
    expect(dispatched?.snapshot).toBe(bytes);
    connected = false;
    release.resolve();
    expect(await first).toEqual({ kind: 'load-required' });
    expect(h.copies()[0]?.sent).toEqual(dispatched);
    expect(h.events).toEqual(['status', 'newDraft', 'quota', 'status', 'commit']);
    expect(h.count()).toBe(FREE_BUDGET_LIMIT);
    connected = true;
    expect(await a.load()).toMatchObject({ kind: 'saved', id: firstId });
    expect(h.copies()[0]?.sent).toEqual(dispatched);
    expect(h.events).toEqual(['status', 'newDraft', 'quota', 'status', 'commit', 'status']);
  });

  it.each(['bytes', 'chunks'] as const)(
    'reports only a sanitized size reason for excess %s before doing a CAS',
    async (limit) => {
      const record = JSON.parse(snapshot()) as BudgetRecord;
      const extension = { type: 'Z', raw: '' };
      record.document.extensions = [extension];
      const empty = JSON.stringify(contentOf(record.document));
      const offset = utf8ByteLength(empty.slice(0, empty.indexOf('"raw":""') + '"raw":"'.length));
      const overhead = utf8ByteLength(empty);
      const prefix = offset % 4 === 0 ? 'x' : '';
      const room = MAX_CONTENT_BYTES - overhead - prefix.length + (limit === 'bytes' ? 4 : 0);
      extension.raw = prefix + '😀'.repeat(Math.floor(room / 4)) + 'z'.repeat(room % 4);
      const encoded = JSON.stringify(contentOf(record.document));
      if (limit === 'chunks') {
        expect(utf8ByteLength(encoded)).toBe(7_200_000);
        expect(splitUtf8(encoded)).toHaveLength(9);
      } else expect(utf8ByteLength(encoded)).toBeGreaterThan(7_200_000);
      const oversized = JSON.stringify(record);
      const h = host();
      const draft = h.editor();
      await draft.load();
      expect(await draft.startNew(oversized)).toEqual({ kind: 'too-large' });
      expect(h.pending()).toBeUndefined();
      expect(h.events).toEqual(['status']);
      await draft.startNew(snapshot());
      const copy = h.copies()[0];
      expect(draft.editResult(oversized)).toBe('too-large');
      expect(h.copies()[0]).toEqual(copy);
      expect(h.events).toEqual(['status', 'newDraft']);
    },
  );
  it('only reads on explicit load; empty and invalid BC3 never reserve or check quota', async () => {
    const h = host();
    const draft = h.editor();
    expect(await draft.save()).toEqual({ kind: 'load-required' });
    expect(await draft.startNew(snapshot())).toEqual({ kind: 'load-required' });
    expect(h.events).toEqual([]);
    expect(await draft.load()).toEqual({ kind: 'empty' });
    expect(await draft.save()).toEqual({ kind: 'empty' });
    expect(await draft.startNew('{}')).toEqual({ kind: 'invalid' });
    expect(h.events).toEqual(['status']);
    expect(h.remote.has('slot')).toBe(false);
  });

  it('does not save a ready copy that another editor activated after this editor saw new-pending', async () => {
    const h = host();
    const a = h.editor();
    const b = h.editor(true);
    await b.load();
    const arrived = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    h.delay(async (operation) => {
      if (operation !== 'newDraft') return;
      arrived.resolve();
      await release.promise;
    });
    const starting = b.startNew(snapshot());
    await arrived.promise;
    expect(await a.load()).toEqual({ kind: 'new-pending' });
    release.resolve();
    expect(await starting).toMatchObject({ kind: 'ready', id: firstId });
    expect(await a.save()).toEqual({ kind: 'load-required' });
    expect(h.events).toEqual(['status', 'newDraft', 'status']);
    expect(h.count()).toBe(FREE_BUDGET_LIMIT - 1);
    expect(await b.save()).toMatchObject({ kind: 'saved', id: firstId });
    expect(h.count()).toBe(FREE_BUDGET_LIMIT);
  });

  it('requires a new activation if another editor replaces the activated revision', async () => {
    const h = host();
    const a = await ready(h);
    const b = h.editor(true);
    expect(await b.load()).toMatchObject({ kind: 'ready', id: firstId });
    const edited = snapshot('Edición de B');
    expect(b.edit(edited)).toBe(true);
    expect(await a.save()).toEqual({ kind: 'load-required' });
    expect(h.events).not.toContain('quota');
    expect(h.events).not.toContain('commit');
    expect(await a.load()).toMatchObject({ kind: 'ready', id: firstId, snapshot: edited });
    expect(await a.save()).toMatchObject({ kind: 'saved', id: firstId });
  });

  it('does not freeze or commit if the active copy changes between the read and CAS', async () => {
    const h = host();
    const a = await ready(h);
    const b = h.editor(true);
    await b.load();
    const edited = snapshot('Edición entre lectura y CAS');
    h.onQuota(() => expect(b.edit(edited)).toBe(true));
    expect(await a.save()).toEqual({ kind: 'load-required' });
    expect(h.events).not.toContain('commit');
    expect(h.copies()).toMatchObject([{ id: firstId, snapshot: edited }]);
    expect(h.copies()[0]?.sent).toBeUndefined();
    expect(h.count()).toBe(FREE_BUDGET_LIMIT - 1);
  });

  it('validates the canonical 200-character clientName limit before reservation and edit', async () => {
    const h = host();
    const draft = h.editor();
    const oversized = snapshot('a'.repeat(201));
    const limit = snapshot('a'.repeat(200));
    await draft.load();
    expect(await draft.startNew(oversized)).toEqual({ kind: 'invalid' });
    expect(h.events).toEqual(['status']);
    expect(h.remote.has('slot')).toBe(false);
    expect(await draft.startNew(limit)).toMatchObject({ kind: 'ready', id: firstId });
    expect(draft.edit(oversized)).toBe(false);
    expect(await draft.save()).toMatchObject({ kind: 'saved', id: firstId });
    expect(h.requests.at(-1)?.input).toMatchObject({ snapshot: limit });
  });

  it.each([false, true])(
    'preserves the corrected edit and only thaws definitive invalid (corrupt reply: %s)',
    async (corruptReply) => {
      const h = host();
      const original = snapshot();
      const during = snapshot('Edición posterior al envío');
      const corrected = snapshot('Cliente corregido');
      const draft = await ready(h, original);
      h.rejectNextCanonical(corruptReply);
      const arrived = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      h.delay(async (operation) => {
        if (operation !== 'commit') return;
        arrived.resolve();
        await release.promise;
      });
      const saving = draft.save();
      await arrived.promise;
      expect(draft.edit(during)).toBe(true);
      release.resolve();
      expect(await saving).toEqual({ kind: corruptReply ? 'invalid-response' : 'invalid' });
      expect(h.remote.has(`root/${firstId}`)).toBe(false);
      expect(h.count()).toBe(FREE_BUDGET_LIMIT - 1);
      expect(h.copies()).toMatchObject([{ id: firstId, snapshot: during }]);
      expect(draft.edit(corrected)).toBe(true);
      expect(await draft.save()).toEqual({ kind: 'load-required' });
      expect(await draft.load()).toMatchObject({
        kind: 'ready',
        snapshot: corrected,
        hasPendingSave: corruptReply,
      });
      expect(h.requests.filter(({ operation }) => operation === 'commit')).toHaveLength(1);
      expect(await draft.save()).toMatchObject({ kind: 'saved', id: firstId });
      expect(h.requests.at(-1)?.input).toMatchObject({
        snapshot: corruptReply ? original : corrected,
      });
      expect(h.count()).toBe(FREE_BUDGET_LIMIT);
    },
  );

  it('retries New only explicitly, with its original command and CAS, without adopting on status', async () => {
    const h = host();
    const draft = h.editor();
    await draft.load();
    h.loseAck();
    expect(await draft.startNew(snapshot())).toEqual({ kind: 'unavailable' });
    expect(h.pending()?.attempt).toEqual({
      version: 1,
      namespace: 'budget:bc3',
      uid,
      commandId: 'command-1',
      expected: { generation: null, phase: 'empty' },
    });
    const restarted = h.editor();
    expect(await restarted.load()).toEqual({ kind: 'new-pending' });
    expect(await restarted.save()).toEqual({ kind: 'new-pending' });
    expect(await restarted.retryNew()).toMatchObject({ kind: 'ready', id: firstId });
    const writes = h.requests.filter(({ operation }) => operation === 'newDraft');
    expect(writes).toHaveLength(1);
    expect(h.requests.at(-1)).toEqual({
      operation: 'retryNew',
      input: { version: 1, namespace: 'budget:bc3', ...(writes[0]!.input as object) },
    });
    expect(h.remote.get('slot')).toMatchObject({ id: firstId, commandId: 'command-1' });
    expect(h.count()).toBe(FREE_BUDGET_LIMIT - 1);
  });

  it('never rebases a pending New onto a newer reservation made elsewhere', async () => {
    const h = host();
    const draft = h.editor();
    await draft.load();
    h.loseAck();
    await draft.startNew(snapshot());
    const pending = h.pending();
    await h.service.newDraft(
      { uid },
      { uid, expected: { generation: 'generation-1', phase: 'ready' }, commandId: 'other' },
    );
    expect(await draft.load()).toEqual({ kind: 'new-pending' });
    expect(await draft.retryNew()).toEqual({ kind: 'stale' });
    expect(h.pending()).toEqual(pending);
    expect(h.copies()).toEqual([]);
    expect(h.remote.get('slot')).toMatchObject({ id: secondId, commandId: 'other' });
    expect(h.events).not.toContain('commit');
  });

  it('does not resolve recovery with read OFF or when unbound; with write OFF it only contrasts', async () => {
    for (const recovery of [false, true]) {
      const h = host({ recovery });
      const original = h.editor();
      await original.load();
      h.loseAck();
      expect(await original.startNew(snapshot())).toEqual({ kind: 'unavailable' });
      const pending = h.pending();
      const restarted = h.editor();
      h.access.read = false;
      expect(await restarted.retryNew()).toEqual({ kind: 'disabled' });
      expect(h.resolved).toEqual(['status', 'newDraft']);
      h.access.read = true;
      h.access.write = false;
      expect(await restarted.retryNew()).toEqual({ kind: recovery ? 'disabled' : 'unavailable' });
      expect(h.resolved).toEqual(
        recovery ? ['status', 'newDraft', 'retryNew'] : ['status', 'newDraft'],
      );
      expect(h.pending()).toEqual(pending);
      expect(h.copies()).toEqual([]);
      h.access.write = true;
      expect(await restarted.save()).toEqual({ kind: 'load-required' });
    }
  });

  it.each(['scope', 'cas', 'write', 'reopen'])(
    'does not adopt when %s changes during contrast',
    async (change) => {
      const h = host();
      const draft = h.editor();
      await draft.load();
      h.loseAck();
      await draft.startNew(snapshot());
      const pending = h.pending();
      const restarted = h.editor();
      if (change === 'reopen') h.access.write = false;
      h.delay(async (operation) => {
        if (operation !== 'retryNew') return;
        if (change === 'scope') {
          h.switchTo('uid:B');
          h.switchTo(uid);
        } else if (change === 'write') h.access.write = false;
        else if (change === 'reopen') h.access.write = true;
        else
          h.editPending((attempt) => ({
            ...attempt,
            expected: { phase: 'ready', generation: 'different' },
          }));
      });
      expect(await restarted.retryNew()).toEqual({
        kind: change === 'scope' ? 'session-changed' : change === 'cas' ? 'storage' : 'disabled',
      });
      expect(h.copies()).toEqual([]);
      expect(h.remote.get('slot')).toMatchObject({ commandId: 'command-1', id: firstId });
      if (change === 'cas')
        expect(h.pending()?.attempt.expected).toEqual({ phase: 'ready', generation: 'different' });
      else expect(h.pending()).toEqual(pending);
    },
  );

  it.each(['ready', 'replay', 'deleted'] as const)(
    'requires a fresh contrast for %s when the adapter observed write OFF and then ON during the first contrast',
    async (kind) => {
      const h = host();
      const draft = h.editor();
      await draft.load();
      h.loseAck();
      expect(await draft.startNew(snapshot('Copia local'))).toEqual({ kind: 'unavailable' });
      if (kind !== 'ready') {
        expect(
          await h.service.commit(
            { uid },
            { uid, generation: 'generation-1', snapshot: snapshot('Otro editor') },
          ),
        ).toMatchObject({ kind: 'committed', id: firstId });
      }
      if (kind === 'deleted') {
        h.remote.delete(`root/${firstId}`);
        h.remote.delete(`chunk/${firstId}/0`);
      }
      const pendingBytes = JSON.stringify(h.pending());
      const restarted = h.editor();
      const arrived = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      h.delay(async (operation) => {
        if (operation !== 'retryNew') return;
        arrived.resolve();
        await release.promise;
      });
      const first = restarted.retryNew();
      await arrived.promise;
      h.access.write = false;
      expect(await h.readStatusOnEditor()).toMatchObject({ kind });
      h.access.write = true;
      release.resolve();
      expect(await first).toEqual({ kind: 'disabled' });
      expect(JSON.stringify(h.pending())).toBe(pendingBytes);
      expect(h.copies()).toEqual([]);
      expect(h.parked()).toEqual([]);
      expect(await restarted.save()).toEqual({ kind: 'load-required' });
      expect(h.events).toEqual(['status', 'newDraft', 'retryNew', 'status']);

      const fresh = await restarted.retryNew();
      if (kind === 'ready') {
        expect(fresh).toMatchObject({ kind: 'ready', id: firstId });
        expect(h.copies()).toMatchObject([{ id: firstId }]);
      } else if (kind === 'replay') {
        expect(fresh).toMatchObject({ kind: 'saved', id: firstId });
        const publish = vi.fn();
        expect(fresh.kind === 'saved' && fresh.open(publish)).toBe(true);
        expect(publish).toHaveBeenCalledOnce();
      } else {
        expect(fresh).toEqual({ kind: 'deleted' });
      }
      expect(h.pending()).toBeUndefined();
      if (kind !== 'ready') expect(h.parked()).toMatchObject([{ id: firstId }]);
      expect(h.events).toEqual(['status', 'newDraft', 'retryNew', 'status', 'retryNew']);
    },
  );

  it('only clears a definitive first New rejection, not an invalid persisted attempt on recovery', async () => {
    const h = host();
    const draft = h.editor();
    await draft.load();
    h.rejectNextNew();
    expect(await draft.startNew(snapshot())).toEqual({ kind: 'invalid' });
    expect(h.pending()).toBeUndefined();
    expect(h.remote.has('slot')).toBe(false);
    await draft.load();
    h.loseAck();
    expect(await draft.startNew(snapshot())).toEqual({ kind: 'unavailable' });
    h.editPending((attempt) => ({ ...attempt, uid: 'uid:foreign' }));
    const pending = h.pending();
    expect(await h.editor().retryNew()).toEqual({ kind: 'invalid' });
    expect(h.pending()).toEqual(pending);
    expect(h.resolved).toEqual(['status', 'newDraft', 'status', 'newDraft']);
  });

  it('does not open a receipt adopted through recovery if writes close before opening', async () => {
    const h = host();
    const draft = h.editor();
    await draft.load();
    h.loseAck();
    expect(await draft.startNew(snapshot())).toEqual({ kind: 'unavailable' });
    expect(
      await h.service.commit({ uid }, { uid, generation: 'generation-1', snapshot: snapshot() }),
    ).toMatchObject({ kind: 'committed', id: firstId });
    const restarted = h.editor();
    const saved = await restarted.retryNew();
    expect(saved).toMatchObject({ kind: 'saved', id: firstId });
    h.access.write = false;
    const navigate = vi.fn();
    expect(saved.kind === 'saved' && saved.open(navigate)).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(h.pending()?.attempt.commandId).toBe('command-1');
    expect(h.copies()).toEqual([]);
    expect(h.parked()).toEqual([]);
  });

  it('resolves the exact pending New on opening and parks the unattributed bytes across restart', async () => {
    const h = host();
    const draft = h.editor();
    const localSnapshot = snapshot('Edición sin atribución');
    await draft.load();
    h.loseAck();
    expect(await draft.startNew(localSnapshot)).toEqual({ kind: 'unavailable' });
    const pending = h.pending();
    expect(
      await h.service.commit(
        { uid },
        { uid, generation: 'generation-1', snapshot: snapshot('Otro editor') },
      ),
    ).toMatchObject({ kind: 'committed', id: firstId });
    const restarted = h.editor();
    const receipt = await restarted.retryNew();
    expect(receipt).toMatchObject({ kind: 'saved', id: firstId });
    const publish = vi.fn();
    expect(receipt.kind === 'saved' && receipt.open(publish)).toBe(true);
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        document: expect.objectContaining({
          business: expect.objectContaining({ clientName: 'Otro editor' }),
        }),
      }),
    );
    expect(h.pending()).toBeUndefined();
    expect(h.parked()).toEqual([{ ...pending, id: firstId, generation: 'generation-1' }]);
    expect(h.copies()).toEqual([]);
    expect(await h.editor().load()).toMatchObject({ kind: 'saved', id: firstId });
    expect(h.count()).toBe(FREE_BUDGET_LIMIT);
  });

  it('parks an exact New resolved as deleted and only advances the committed head on explicit New', async () => {
    const h = host();
    const draft = h.editor();
    await draft.load();
    h.loseAck();
    const bytes = snapshot('Conservar borrador');
    expect(await draft.startNew(bytes)).toEqual({ kind: 'unavailable' });
    const pending = h.pending();
    await h.service.commit({ uid }, { uid, generation: 'generation-1', snapshot: snapshot() });
    h.remote.delete(`root/${firstId}`);
    h.remote.delete(`chunk/${firstId}/0`);
    const restarted = h.editor();
    expect(await restarted.retryNew()).toEqual({ kind: 'deleted' });
    const parked = [{ ...pending, id: firstId, generation: 'generation-1' }];
    expect(h.pending()).toBeUndefined();
    expect(h.parked()).toEqual(parked);
    expect(await restarted.save()).toEqual({ kind: 'deleted' });
    expect(h.events).toEqual(['status', 'newDraft', 'retryNew']);
    expect(await restarted.startNew(snapshot())).toMatchObject({ kind: 'ready', id: secondId });
    expect(h.requests.at(-1)).toEqual({
      operation: 'newDraft',
      input: {
        uid,
        commandId: 'command-2',
        expected: { generation: 'generation-1', phase: 'committed' },
      },
    });
    expect(h.parked()).toEqual(parked);
  });

  it.each(['scope', 'cas'])(
    'does not resolve the recovered receipt when %s changes before open',
    async (change) => {
      const h = host();
      const draft = h.editor();
      await draft.load();
      h.loseAck();
      await draft.startNew(snapshot());
      await h.service.commit({ uid }, { uid, generation: 'generation-1', snapshot: snapshot() });
      const saved = await h.editor().retryNew();
      expect(saved).toMatchObject({ kind: 'saved', id: firstId });
      if (change === 'cas') h.editPending((attempt) => ({ ...attempt, commandId: 'changed' }));
      else {
        h.switchTo('uid:B');
        h.switchTo(uid);
      }
      const pending = h.pending();
      const publish = vi.fn();
      expect(saved.kind === 'saved' && saved.open(publish)).toBe(false);
      expect(publish).not.toHaveBeenCalled();
      expect(h.pending()).toEqual(pending);
      expect(h.parked()).toEqual([]);
    },
  );

  it('blocks an unowned ready slot even with plausible local BC3 bytes passed to New only later', async () => {
    const h = host();
    await ready(h);
    h.removeLocal();
    const fresh = h.editor();
    expect(await fresh.load()).toEqual({ kind: 'ready-unowned' });
    expect(await fresh.save()).toEqual({ kind: 'ready-unowned' });
    expect(fresh.edit(snapshot())).toBe(false);
    expect(h.events).toEqual(['status', 'newDraft', 'status']);
    // Explicit New, unlike Save, may replace that unowned reservation via CAS.
    expect(await fresh.startNew(snapshot())).toMatchObject({ kind: 'ready', id: secondId });
  });

  it.each([false, true])(
    'opens the same root after lost commit ACK and restart (copy gone: %s)',
    async (copyGone) => {
      const h = host();
      const draft = await ready(h);
      h.loseAck();
      expect(await draft.save()).toEqual({ kind: 'unavailable' });
      if (copyGone) h.removeLocal();
      const restarted = h.editor();
      h.access.write = false;
      const saved = await restarted.load();
      expect(saved).toMatchObject({ kind: 'saved', id: firstId });
      const opened = vi.fn();
      expect(saved.kind === 'saved' && saved.open(opened)).toBe(true);
      expect(opened).toHaveBeenCalledWith(
        expect.objectContaining({ id: firstId, number: FREE_BUDGET_LIMIT }),
      );
      expect(h.count()).toBe(FREE_BUDGET_LIMIT);
      expect([...h.remote.keys()].filter((path) => path.startsWith('root/'))).toEqual([
        `root/${firstId}`,
      ]);
      expect(h.remote.get(`chunk/${firstId}/0`)).toMatchObject({ index: 0, revision: 1 });
      expect(h.events).toEqual(['status', 'newDraft', 'quota', 'commit', 'status']);
      expect(h.unrelated()).toEqual([{ copies: [] }, { copies: [] }]);
    },
  );

  it('repeats only the frozen bytes after a pre-publication rejection and parks later edits by attempt', async () => {
    const h = host();
    const original = snapshot();
    const edited = snapshot('Edición posterior');
    const draft = await ready(h, original);
    // Throw before the next core transaction (not after publishing its writes).
    h.rejectNextRead();
    expect(await draft.save()).toEqual({ kind: 'unavailable' });
    expect(draft.edit(edited)).toBe(true);
    expect(await draft.save()).toEqual({ kind: 'load-required' });
    expect(await draft.load()).toMatchObject({ kind: 'ready', id: firstId, snapshot: edited });
    const saved = await draft.save();
    expect(saved).toMatchObject({ kind: 'saved', id: firstId });
    const opened = vi.fn();
    expect(saved.kind === 'saved' && saved.open(opened)).toBe(true);
    expect(opened).toHaveBeenCalledWith(
      expect.objectContaining({
        document: expect.objectContaining({
          business: expect.objectContaining({ clientName: 'Cliente original' }),
        }),
      }),
    );
    const commits = h.requests.filter(({ operation }) => operation === 'commit');
    expect(commits).toHaveLength(2);
    expect(commits[1]).toEqual(commits[0]);
    expect(await draft.load()).toMatchObject({ kind: 'saved', id: firstId });
    expect(await draft.startNew(snapshot('Nuevo presupuesto'))).toMatchObject({
      kind: 'ready',
      id: secondId,
    });
    expect(h.copies()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: firstId, generation: 'generation-1', snapshot: edited }),
        expect.objectContaining({ id: secondId, generation: 'generation-2' }),
      ]),
    );
  });

  it('does not open a provisional ACK; a new explicit status can recover it', async () => {
    const h = host();
    const draft = await ready(h);
    h.failReadback();
    expect(await draft.save()).toEqual({ kind: 'provisional' });
    expect(await draft.save()).toEqual({ kind: 'load-required' });
    expect(h.copies()).toHaveLength(1);
    expect(await draft.load()).toMatchObject({ kind: 'saved', id: firstId });
  });

  it('does not dispatch New or Save without the corresponding local preparation', async () => {
    const newHost = host();
    const newDraft = newHost.editor();
    await newDraft.load();
    newHost.failStorage();
    expect(await newDraft.startNew(snapshot())).toEqual({ kind: 'storage' });
    expect(newHost.events).toEqual(['status']);

    const saveHost = host();
    const draft = await ready(saveHost);
    saveHost.failStorage();
    expect(await draft.save()).toEqual({ kind: 'storage' });
    expect(saveHost.events).toEqual(['status', 'newDraft', 'quota']);
    expect(saveHost.count()).toBe(FREE_BUDGET_LIMIT - 1);
  });

  it('keeps a copy edited while the ACK is pending even if the editor returns to the same bytes', async () => {
    const h = host();
    const original = snapshot();
    const draft = await ready(h, original);
    const arrived = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    h.delay(async () => {
      arrived.resolve();
      await release.promise;
    });
    const saving = draft.save();
    await arrived.promise;
    expect(draft.edit(snapshot('Edición posterior'))).toBe(true);
    expect(draft.edit(original)).toBe(true);
    release.resolve();
    const saved = await saving;
    expect(saved.kind === 'saved' && saved.open(vi.fn())).toBe(true);
    expect(h.copies().map((copy) => copy.snapshot)).toEqual([original]);
  });

  it('does not clear local bytes if the positively acknowledged root does not match the snapshot', async () => {
    const h = host();
    const original = snapshot();
    const draft = await ready(h, original);
    h.afterPublish(() => {
      const path = `root/${firstId}`;
      h.remote.set(path, { ...(h.remote.get(path) as object), clientName: 'Distinto del enviado' });
    });
    const saved = await draft.save();
    expect(saved).toMatchObject({ kind: 'saved', id: firstId });
    const navigate = vi.fn();
    expect(saved.kind === 'saved' && saved.open(navigate)).toBe(true);
    expect(h.copies()).toEqual([expect.objectContaining({ id: firstId, snapshot: original })]);
  });

  it.each(['inconsistent', 'disabled'])('fails closed after status is %s', async (kind) => {
    const h = host();
    const draft = await ready(h);
    h.loseAck();
    await draft.save();
    if (kind === 'disabled') h.access.read = false;
    else {
      h.remote.delete(`root/${firstId}`);
      if (kind === 'deleted') h.remote.delete(`chunk/${firstId}/0`);
    }
    expect(await draft.load()).toEqual({ kind });
    expect(await draft.startNew(snapshot())).toEqual({ kind });
    expect(h.copies()).toHaveLength(1);
    expect(h.events.filter((event) => event === 'newDraft')).toHaveLength(1);
    expect(h.events.filter((event) => event === 'commit')).toHaveLength(1);
  });

  it('allows only explicit New from deleted, keeps the copy and persists committed CAS', async () => {
    const h = host();
    const draft = await ready(h);
    h.loseAck();
    await draft.save();
    h.remote.delete(`root/${firstId}`);
    h.remote.delete(`chunk/${firstId}/0`);
    expect(await draft.load()).toEqual({ kind: 'deleted' });
    expect(await draft.save()).toEqual({ kind: 'deleted' });
    expect(h.events.filter((event) => event === 'commit')).toHaveLength(1);
    expect(h.copies()).toHaveLength(1);
    h.loseAck();
    expect(await draft.startNew(snapshot())).toEqual({ kind: 'unavailable' });
    expect(h.pending()?.attempt).toEqual({
      version: 1,
      namespace: 'budget:bc3',
      uid,
      commandId: 'command-2',
      expected: { generation: 'generation-1', phase: 'committed' },
    });
    expect(await h.editor().retryNew()).toMatchObject({ kind: 'ready', id: secondId });
    expect(h.copies().map((entry) => entry.id)).toEqual([firstId, secondId]);
  });

  it('sanitizes a decoder failure after a real commit, leaving the sent bytes and one charge', async () => {
    const h = host();
    const original = snapshot();
    const draft = await ready(h, original);
    h.failDecoder();
    expect(await draft.save()).toEqual({ kind: 'invalid-response' });
    expect(h.events.filter((event) => event === 'commit')).toHaveLength(1);
    expect(h.count()).toBe(FREE_BUDGET_LIMIT);
    expect(h.copies()).toMatchObject([{ id: firstId, sent: { snapshot: original } }]);
  });

  it('drops late ACKs across A→B→A and invalidates a readback action when its editor loses focus', async () => {
    const h = host();
    const draft = await ready(h);
    const arrived = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    h.delay(async () => {
      arrived.resolve();
      await release.promise;
    });
    const saving = draft.save();
    await arrived.promise;
    h.switchTo('uid:B');
    h.switchTo(uid);
    release.resolve();
    expect(await saving).toEqual({ kind: 'session-changed' });
    expect(h.copies()).toHaveLength(1);
    const saved = await h.editor().load();
    expect(saved).toMatchObject({ kind: 'saved', id: firstId });
    h.editor();
    const navigate = vi.fn();
    expect(saved.kind === 'saved' && saved.open(navigate)).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(h.copies()).toHaveLength(1);
  });

  it('does not open or clean a positively confirmed copy if reads are now OFF', async () => {
    const h = host();
    const draft = await ready(h);
    const saved = await draft.save();
    expect(saved).toMatchObject({ kind: 'saved', id: firstId });
    expect(h.copies()).toHaveLength(1);
    const navigate = vi.fn();
    h.access.read = false;
    expect(saved.kind === 'saved' && saved.open(navigate)).toBe(false);
    expect(h.copies()).toHaveLength(1);
    expect(navigate).not.toHaveBeenCalled();
    h.access.read = true;
    expect(saved.kind === 'saved' && saved.open(navigate)).toBe(false);
    expect(await draft.load()).toMatchObject({ kind: 'saved', id: firstId });
  });

  it.each([false, true])(
    'only opens a positive receipt after checking local cleanup (storage failure: %s)',
    async (storageFailure) => {
      const h = host();
      const draft = await ready(h);
      const saved = await draft.save();
      if (storageFailure) h.failStorage();
      const navigate = vi.fn();
      expect(saved.kind === 'saved' && saved.open(navigate)).toBe(!storageFailure);
      expect(h.copies()).toHaveLength(storageFailure ? 1 : 0);
      expect(navigate).toHaveBeenCalledTimes(storageFailure ? 0 : 1);
    },
  );
});
