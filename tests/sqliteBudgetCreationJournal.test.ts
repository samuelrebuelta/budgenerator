import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { budgetCreationRecord } from '@bg/app-core/stores/budgetCreationJournal';
import { createBudgetStore } from '@bg/app-core/stores/budget';
import { sessionRevision, sessionUid, setSessionUid } from '@bg/app-core/session';
import { parseBc3 } from '@bg/domain/bc3';
import { createEmptyDocument } from '@bg/domain/construction-document';
import { FREE_BUDGET_LIMIT } from '@bg/domain/lib/utils';
import { createBudgetRepository } from '@bg/firebase-api/budget';
import { user } from '../packages/domain/tests/fixtures';
import { memoryFirestore } from '../packages/firebase-api/tests/memoryFirestore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSQLiteBudgetCreationJournal } from '../apps/mobile/src/platform/sqliteBudgetCreationJournalStorage';
import { createBudgetCreationBinding } from '../apps/mobile/src/platform/budgetCreationBinding';
import { createBudgetJournalQa } from '../apps/mobile/src/platform/budgetJournalQa';
import {
  createOrdinaryBudgetCreation,
  type BudgetCreationInstallation,
} from '../apps/mobile/src/platform/ordinaryBudgetCreation';

const uid = 'uid:a';
const draftKey = 'budget';
const snapshot = JSON.stringify({
  id: '',
  revision: 0,
  number: 0,
  createdAt: '',
  updatedAt: '',
  document: createEmptyDocument('budget'),
});
const edited = `${snapshot} `;
const input = { attemptId: 'original', snapshot, totalBudgetsCreatedBefore: 3 };
const current = () => true;

let directory: string;
let filename: string;
let connections: DatabaseSync[];

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'bg018-sqlite-'));
  filename = join(directory, 'journal.db');
  connections = [];
});

afterEach(() => {
  for (const db of connections) if (db.isOpen) db.close();
  rmSync(directory, { recursive: true, force: true });
});

function connection(
  onExec?: (db: DatabaseSync, sql: string) => boolean,
  initialize = false,
  installationId?: string,
) {
  const db = new DatabaseSync(filename);
  connections.push(db);
  const journal = createSQLiteBudgetCreationJournal(
    {
      execSync: (sql) => {
        if (!onExec?.(db, sql)) db.exec(sql);
      },
      getFirstSync: <T>(sql: string, ...args: (number | string | null)[]) =>
        (db.prepare(sql).get(...args) as T | undefined) ?? null,
      getAllSync: <T>(sql: string) => db.prepare(sql).all() as T[],
      runSync: (sql, ...args) => {
        db.prepare(sql).run(...args);
      },
    },
    { initialize, installationId },
  );
  return { db, journal };
}

describe('binding prospectivo del presupuesto ordinario', () => {
  function productFixture() {
    let marker: BudgetCreationInstallation = { state: 'unused' };
    const snapshot = () => ({
      dirname: directory,
      entries: ['budget-creation.sqlite'],
      identity: String(statSync(filename).ino),
    });
    const inspect = vi.fn(() => marker);
    const issue = vi.fn(() => {
      marker = { state: 'issued' };
      return { installationId: 'prospective-installation', dirname: directory, entries: [] };
    });
    const seal = vi.fn((installationId: string) => {
      marker = { state: 'ready', installationId, ...snapshot() };
    });
    const legacy = vi.fn<() => 'absent' | 'present' | 'unknown'>(() => 'absent');
    const open = vi.fn<NonNullable<Parameters<typeof createOrdinaryBudgetCreation>[0]>['open']>(
      (_location, options) => {
        if (!options?.initialize && !existsSync(filename)) throw new Error('Archivo ausente');
        const { db, journal } = connection(undefined, options?.initialize, options?.installationId);
        return { journal, close: () => db.close() };
      },
    );
    const product = createOrdinaryBudgetCreation({
      native: { inspect, issue, seal },
      open,
      inspectLegacyDraft: legacy,
    });
    const as = (uid: string) => {
      setSessionUid(uid);
      const revision = sessionRevision();
      return { uid, isCurrent: () => sessionUid() === uid && sessionRevision() === revision };
    };
    return {
      product,
      as,
      legacy,
      open,
      issue,
      seal,
      mark: (state: BudgetCreationInstallation) => {
        marker = state;
      },
      inspect,
    };
  }

  const scope = { uid, draftKey };
  const key = `cimbra-draft:${uid}:budget`;
  const fallback = () => ({
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    keys: vi.fn(() => []),
  });

  it('solo Nuevo prospectivo inicia el journal; presencia o lectura incierta no se adoptan', () => {
    const { product, as, open, issue, seal, legacy } = productFixture();
    const session = as(uid);
    expect(() => product.resume(session)).toThrow();
    product.purgeUid(uid);
    expect(open).not.toHaveBeenCalled();
    for (const evidence of ['present', 'unknown'] as const) {
      legacy.mockReturnValueOnce(evidence);
      expect(() => product.admitNew(session)).toThrow(
        expect.objectContaining({ reason: evidence === 'present' ? 'occupied' : 'storage' }),
      );
    }
    legacy.mockImplementationOnce(() => {
      throw new Error('Inspección de legado fallida');
    });
    expect(() => product.admitNew(session)).toThrow(expect.objectContaining({ reason: 'storage' }));
    expect(issue).not.toHaveBeenCalled();
    const binding = product.admitNew(session);
    expect(issue).toHaveBeenCalledOnce();
    expect(seal).toHaveBeenCalledOnce();
    const mmkv = fallback();
    binding.drafts(mmkv).setItem(`${key}:lead:L`, 'lead', uid);
    expect(mmkv.setItem).toHaveBeenCalledWith(`${key}:lead:L`, 'lead', uid);
    expect(() => binding.journal.hasPrepared({ uid, draftKey: 'budget:lead:L' })).toThrow();
    binding.close();
    expect(() => product.resume(session)).toThrow();
  });

  it('falla cerrado ante issued, ready sin base, corrupción, identidad divergente y restos tras fallar seal', () => {
    const { product, as, mark, inspect, issue, seal, open } = productFixture();
    const session = as(uid);
    mark({ state: 'issued' });
    expect(() => product.admitNew(session)).toThrow();
    expect(() => product.purgeUid(uid)).toThrow();
    expect(open).not.toHaveBeenCalled();
    mark({ state: 'unused' });
    seal.mockImplementationOnce(() => {
      throw new Error('Sin ACK del sello');
    });
    expect(() => product.admitNew(session)).toThrow();
    expect(() => product.admitNew(session)).toThrow();
    expect(issue).toHaveBeenCalledOnce();

    const identity = String(statSync(filename).ino);
    const ready = {
      state: 'ready' as const,
      installationId: 'prospective-installation',
      dirname: directory,
      entries: ['budget-creation.sqlite'],
      identity,
    };
    mark({ ...ready, installationId: 'otra-instalacion' });
    expect(() => product.admitNew(session)).toThrow(expect.objectContaining({ reason: 'corrupt' }));
    mark(ready);
    const binding = product.admitNew(session);
    inspect.mockReturnValueOnce({ ...ready, identity: 'otro-inodo' });
    expect(() => binding.journal.hasPrepared(scope)).toThrow();
    binding.close();
    writeFileSync(filename, 'base truncada '.repeat(20));
    expect(() => product.admitNew(session)).toThrow(expect.objectContaining({ reason: 'corrupt' }));
    rmSync(filename);
    expect(() => product.admitNew(session)).toThrow();
    expect(issue).toHaveBeenCalledOnce();
  });

  it('D3 purga el payload incierto de A y conserva solo la época bloqueada, sin tocar B', async () => {
    const { product, as } = productFixture();
    const a = product.admitNew(as(uid));
    a.drafts(fallback()).setItem(key, snapshot, uid);
    await a.journal.prepareAndDispatch(scope, input, current, async () => {});
    const bUid = 'uid:b';
    const bKey = `cimbra-draft:${bUid}:budget`;
    const bSession = as(bUid);
    const b = product.admitNew(bSession);
    b.drafts(fallback()).setItem(bKey, snapshot, bUid);
    product.purgeUid(uid);
    product.purgeUid(uid);
    expect(b.drafts(fallback()).getItem(bKey, bUid)).toBe(snapshot);
    const db = new DatabaseSync(filename);
    connections.push(db);
    expect(db.prepare('SELECT * FROM account WHERE uid = ?').get(uid)).toEqual({
      uid,
      epoch: 1,
      state: 'blocked',
    });
    expect(db.prepare('SELECT * FROM slot WHERE uid = ?').all(uid)).toEqual([]);
    const newSession = as(uid);
    expect(() => product.admitNew(newSession)).toThrow();
    expect(() => product.resume(newSession)).toThrow();
    expect(() => a.journal.hasPrepared(scope)).toThrow();
    a.close();
    b.close();
  });

  it('D3 sin intento permite solo un Nuevo en la época siguiente y no revive capturas A→B→A', () => {
    const { product, as } = productFixture();
    const a = product.admitNew(as(uid));
    a.drafts(fallback()).setItem(key, snapshot, uid);
    as('uid:b');
    product.purgeUid(uid);
    const session = as(uid);
    expect(() => product.resume(session)).toThrow();
    const next = product.admitNew(session);
    expect(next.drafts(fallback()).getItem(key, uid)).toBeNull();
    expect(() => a.journal.hasPrepared(scope)).toThrow();
    a.close();
    next.close();
  });

  it('D3 interrumpido no declara borrado ni admite Nuevo hasta completar la purga', async () => {
    const { product, as } = productFixture();
    const session = as(uid);
    const binding = product.admitNew(session);
    binding.drafts(fallback()).setItem(key, snapshot, uid);
    await binding.journal.prepareAndDispatch(scope, input, current, async () => {});
    binding.close();
    as('uid:b');

    const db = new DatabaseSync(filename);
    connections.push(db);
    db.exec(`CREATE TRIGGER stop_delete BEFORE DELETE ON slot
      BEGIN SELECT RAISE(ABORT, 'purga interrumpida'); END;`);
    expect(() => product.purgeUid(uid)).toThrow();
    expect(db.prepare('SELECT state FROM account WHERE uid = ?').get(uid)).toEqual({
      state: 'pending',
    });
    expect(db.prepare('SELECT 1 FROM slot WHERE uid = ?').all(uid)).toHaveLength(1);
    expect(() => product.admitNew(as(uid))).toThrow();
    db.exec('DROP TRIGGER stop_delete');
    product.purgeUid(uid);
    expect(db.prepare('SELECT 1 FROM slot WHERE uid = ?').all(uid)).toHaveLength(0);
    expect(() => product.admitNew(as(uid))).toThrow();
  });

  it('tras perder el ACK exacto, incluso Nuevo impide otra alta; Guardar recupera por lectura a 3/3', async () => {
    const { product, as } = productFixture();
    const session = as(uid);
    const data = memoryFirestore();
    const path = `users/${uid}`;
    data.data.set(path, { ...user(uid), totalBudgetsCreated: FREE_BUDGET_LIMIT - 1 });
    const transaction = vi.fn(data.sdk.runTransaction);
    const repository = createBudgetRepository({
      ...data,
      currentUid: sessionUid,
      readAuthRevision: sessionRevision,
      sdk: {
        ...data.sdk,
        runTransaction: transaction,
        async getDocFromServer(ref) {
          return {
            ...(await data.sdk.getDocFromServer(ref)),
            metadata: { fromCache: false, hasPendingWrites: false },
          };
        },
      },
    });
    const createBudget = vi.fn<typeof repository.createBudget>(async (...args) => {
      await repository.createBudget(...args);
      throw new Error('ACK perdido después del commit exacto');
    });
    const canCreateBudget = vi.fn(() => true);
    const store = (binding: ReturnType<typeof product.admitNew>) =>
      createBudgetStore({
        repository: { ...repository, createBudget },
        acceptance: { acceptBudget: vi.fn(), withdrawBudgetAcceptance: vi.fn() },
        user: { canCreateBudget, setUserData: vi.fn() },
        drafts: binding.drafts(fallback()),
        creationJournal: {
          journal: binding.journal,
          readServerCount: repository.readBudgetCreationServerCount,
          confirm: repository.confirmBudgetCreation,
          noteConfirmedBudgetCount: vi.fn(),
          acknowledgeBudgetCreation: vi.fn(),
        },
      }).store.getState;
    const binding = product.admitNew(session);
    const state = store(binding);
    await state().startDraft();
    await expect(state().saveDraft()).rejects.toThrow('ACK perdido después del commit exacto');
    const sent = await binding.journal.read(scope);
    const committed = await repository.fetchBudgets(uid);
    expect(committed.map(({ id }) => id)).toEqual([sent?.attemptId]);
    expect(data.data.get(path)?.totalBudgetsCreated).toBe(FREE_BUDGET_LIMIT);
    binding.close();
    expect(() => product.admitNew(session)).toThrow(
      expect.objectContaining({ reason: 'occupied' }),
    );
    const recovered = product.resume(session);
    const reopened = store(recovered);
    await reopened().startDraft(true);
    expect(await recovered.journal.read(scope)).toEqual(sent);
    canCreateBudget.mockClear();
    await expect(reopened().saveDraft()).resolves.toBe(sent?.attemptId);
    expect(canCreateBudget).not.toHaveBeenCalled();
    expect(createBudget).toHaveBeenCalledOnce();
    expect(transaction).toHaveBeenCalledOnce();
    expect(await repository.fetchBudgets(uid)).toEqual(committed);
    expect(data.data.get(path)?.totalBudgetsCreated).toBe(FREE_BUDGET_LIMIT);
    expect(await recovered.journal.read(scope)).toBeNull();
    recovered.close();
  });
});

function fixture(onExec?: Parameters<typeof connection>[0]) {
  const { db, journal } = connection(onExec, true);
  const scope = { uid, draftKey, epoch: journal.activateAccount(uid, 0) };
  const revision = journal.writeEditable(scope, 0, snapshot);
  return { db, journal, scope, revision };
}

describe('journal móvil en SQLite de host', () => {
  it('solo declara ausencia en el almacén inicializado; no reinicializa una base perdida o dañada', () => {
    expect(() => connection()).toThrow(expect.objectContaining({ reason: 'corrupt' }));
    const { journal, scope } = fixture();
    expect(journal.read({ ...scope, draftKey: 'budget:lead:L' })).toEqual({
      revision: 0,
      editable: null,
      prepared: null,
    });
    const damaged = join(directory, 'damaged.db');
    writeFileSync(damaged, 'archivo truncado '.repeat(20));
    filename = damaged;
    expect(() => connection()).toThrow(expect.objectContaining({ reason: 'corrupt' }));
  });

  it('confirma antes de entregar el intento y recupera en otra conexión sin reenviarlo', async () => {
    const { journal, scope, revision, db } = fixture();
    expect(db.prepare('PRAGMA synchronous').get()).toEqual({ synchronous: 2 });
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'delete' });
    expect(db.prepare('PRAGMA fullfsync').get()).toEqual({ fullfsync: 1 });
    const attempt = await journal.prepare(scope, revision, input, current);
    // A separate connection must already see the committed record before any transport can use it.
    expect(connection().journal.read(scope)).toMatchObject({
      prepared: attempt,
      editable: snapshot,
    });
    db.close();
    expect(connection().journal.read(scope).prepared?.attempt.attemptId).toBe('original');
  });

  it.each(['prepare', 'read', 'reapertura'] as const)(
    'reconstruye el alta canónica desde %s sin metadatos de SQLite en el intento',
    async (source) => {
      const { journal, scope, revision, db } = fixture();
      const fresh = await journal.prepare(scope, revision, input, current);
      if (source === 'reapertura') db.close();
      const prepared =
        source === 'prepare'
          ? fresh
          : (source === 'read' ? journal : connection().journal).read(scope).prepared;
      if (!prepared) throw new Error('Falta el intento preparado.');
      expect(prepared.epoch).toBe(scope.epoch);
      expect(budgetCreationRecord(prepared.attempt)).toEqual({
        id: 'original',
        revision: 0,
        number: 0,
        createdAt: '',
        updatedAt: '',
        document: createEmptyDocument('budget'),
      });
    },
  );

  it('revierte un fallo de E/S antes de COMMIT y distingue un COMMIT con respuesta perdida', async () => {
    let injected: 'before' | 'after' | undefined;
    const { journal, scope, revision } = fixture((db, sql) => {
      if (injected === 'before' && sql === 'BEGIN IMMEDIATE') throw new Error('IO');
      if (injected === 'after' && sql === 'COMMIT') {
        db.exec(sql);
        throw new Error('respuesta perdida');
      }
      return false;
    });
    injected = 'before';
    await expect(journal.prepare(scope, revision, input, current)).rejects.toMatchObject({
      reason: 'storage',
    });
    expect(connection().journal.read(scope).prepared).toBeNull();
    injected = 'after';
    await expect(journal.prepare(scope, revision, input, current)).rejects.toMatchObject({
      reason: 'ambiguous',
    });
    expect(connection().journal.read(scope).prepared?.attempt.attemptId).toBe('original');
    await expect(
      connection().journal.prepare(scope, revision, { ...input, attemptId: 'otro' }, current),
    ).rejects.toMatchObject({ reason: 'occupied' });
  });

  it('conserva la edición confirmada y su anclaje aunque el texto vuelva al valor de A0', async () => {
    const { journal, scope, revision } = fixture();
    const attempt = await journal.prepare(scope, revision, input, current);
    const other = connection().journal;
    const a1 = other.writeEditable(scope, revision, edited);
    expect(journal.clearConfirmed(scope, attempt, current)).toBe(false);
    expect(journal.read(scope)).toMatchObject({
      revision: a1,
      editable: edited,
      prepared: attempt,
    });
    other.writeEditable(scope, a1, snapshot);
    expect(journal.clearConfirmed(scope, attempt, current)).toBe(false);
    expect(journal.read(scope).prepared).toEqual(attempt);
  });

  it('limpia ambas copias en el mismo commit y mantiene una revisión que impide un alta atrasada', async () => {
    const { journal, scope, revision } = fixture();
    const attempt = await journal.prepare(scope, revision, input, current);
    expect(
      journal.clearConfirmed(
        scope,
        { ...attempt, attempt: { ...attempt.attempt, attemptId: 'otro' } },
        current,
      ),
    ).toBe(false);
    expect(journal.clearConfirmed(scope, attempt, current)).toBe(true);
    expect(connection().journal.read(scope)).toEqual({
      revision: 2,
      editable: null,
      prepared: null,
    });
    await expect(journal.prepare(scope, revision, input, current)).rejects.toMatchObject({
      reason: 'stale',
    });
  });

  it('D3 en frío invalida la época de la cuenta sin confundir UID con dos puntos ni solicitudes', async () => {
    const { db, journal, scope, revision } = fixture();
    const oldAttempt = await journal.prepare(scope, revision, input, current);
    const other = { uid: 'uid', draftKey, epoch: journal.activateAccount('uid', 0) };
    const lead = { ...scope, draftKey: 'budget:lead:L' };
    const leadSnapshot = `{"sourceLeadId":"L",${snapshot.slice(1)}`;
    journal.writeEditable(other, 0, edited);
    expect(() => journal.writeEditable(lead, 0, snapshot)).toThrow(
      expect.objectContaining({ reason: 'invalid' }),
    );
    journal.writeEditable(lead, 0, leadSnapshot);
    journal.beginPurge(uid, scope.epoch);
    db.close();
    const reopened = connection().journal;
    expect(reopened.pendingPurges()).toEqual([{ uid, epoch: scope.epoch }]);
    expect(() => reopened.read(scope)).toThrow(expect.objectContaining({ reason: 'stale' }));
    expect(() => reopened.activateAccount(uid, scope.epoch)).toThrow(
      expect.objectContaining({ reason: 'stale' }),
    );
    reopened.finishPurge(uid, scope.epoch);
    reopened.finishPurge(uid, scope.epoch);
    expect(reopened.pendingPurges()).toEqual([]);
    const epoch = reopened.activateAccount(uid, scope.epoch);
    expect(epoch).toBe(2);
    expect(reopened.read({ ...lead, epoch })).toEqual({
      revision: 0,
      editable: null,
      prepared: null,
    });
    expect(reopened.read({ ...scope, epoch }).prepared).toBeNull();
    expect(reopened.read(other).editable).toBe(edited);
    expect(() => reopened.writeEditable(lead, 0, snapshot)).toThrow(
      expect.objectContaining({ reason: 'stale' }),
    );
    const next = { ...scope, epoch };
    reopened.writeEditable(next, 0, snapshot);
    await reopened.prepare(next, 1, input, current);
    expect(reopened.clearConfirmed(next, oldAttempt, current)).toBe(false);
    expect(reopened.read(next).prepared?.epoch).toBe(epoch);
  });

  it('conserva la edición anterior si una transacción aborta y no entrega un intento obsoleto tras el commit', async () => {
    const { db, journal, scope, revision } = fixture();
    db.exec(
      `CREATE TRIGGER reject_edit BEFORE UPDATE OF editable ON slot BEGIN SELECT RAISE(ABORT, 'IO'); END`,
    );
    expect(() => journal.writeEditable(scope, revision, edited)).toThrow(
      expect.objectContaining({ reason: 'storage' }),
    );
    db.exec('DROP TRIGGER reject_edit');
    expect(connection().journal.read(scope)).toMatchObject({ revision, editable: snapshot });
    const preparation = journal.prepare(scope, revision, input, current);
    journal.beginPurge(uid, scope.epoch);
    await expect(preparation).rejects.toMatchObject({ reason: 'stale' });
  });

  it('no interpreta un sobre ilegible como slot vacío ni reemplaza el intento', async () => {
    const { db, journal, scope, revision } = fixture();
    await journal.prepare(scope, revision, input, current);
    db.exec(`UPDATE slot SET prepared = '{'`);
    expect(() => journal.read(scope)).toThrow(expect.objectContaining({ reason: 'corrupt' }));
    await expect(journal.prepare(scope, revision, input, current)).rejects.toMatchObject({
      reason: 'corrupt',
    });
  });

  it('no repone ni restaura una copia editable con JSON válido pero sin documento', () => {
    const { db, journal, scope, revision } = fixture();
    expect(() => journal.writeEditable(scope, revision, '{}')).toThrow(
      expect.objectContaining({ reason: 'invalid' }),
    );
    db.exec(`UPDATE slot SET editable = '{}'`);
    expect(() => journal.read(scope)).toThrow(expect.objectContaining({ reason: 'corrupt' }));
  });

  it('un escritor bloqueado no despacha ni cambia el intento de otra conexión', async () => {
    const { db, scope, revision } = fixture();
    const contender = connection().journal;
    db.exec('BEGIN IMMEDIATE');
    await expect(contender.prepare(scope, revision, input, current)).rejects.toMatchObject({
      reason: 'storage',
    });
    db.exec('ROLLBACK');
    expect(contender.read(scope).prepared).toBeNull();
  });
});

describe('binding de creación con SQLite real y repositorio canónico', () => {
  const uid = 'bg018:qa:a';
  const accountPath = `users/${uid}`;
  const document = () => {
    const bytes = readFileSync(
      new URL('./fixtures/bc3/medicion-sin-total-declarado.bc3', import.meta.url),
    );
    const result = parseBc3(bytes, { target: 'budget', today: '2026-01-01' });
    if (!result.document) throw new Error('El fixture BC3 no es un presupuesto importable.');
    return result.document;
  };

  function boundFixture(mode: 'lost-response' | 'no-write' | 'ambiguous' | 'stale') {
    setSessionUid(uid);
    let loseAck = mode === 'lost-response';
    let failCommit = false;
    let writing = false;
    const first = connection((db, sql) => {
      if (sql === 'BEGIN IMMEDIATE') writing = true;
      if (sql === 'BEGIN') writing = false;
      if (writing && failCommit && sql === 'COMMIT') {
        failCommit = false;
        db.exec(sql);
        throw new Error('respuesta de COMMIT perdida');
      }
      return false;
    }, true);
    const scope = { uid, draftKey, epoch: first.journal.activateAccount(uid, 0) };
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const data = memoryFirestore();
    data.data.set(accountPath, { ...user(uid), totalBudgetsCreated: mode === 'no-write' ? 3 : 2 });
    const transact = data.sdk.runTransaction;
    const submit = vi.fn<typeof transact>(async (db, write) => {
      const result = await transact(db, (transaction) =>
        write({
          ...transaction,
          async get(ref) {
            const value = await transaction.get(ref);
            if (mode === 'stale' && ref.path === accountPath) {
              entered.resolve();
              await release.promise;
            }
            return value;
          },
        }),
      );
      return result;
    });
    const repository = createBudgetRepository({
      ...data,
      currentUid: sessionUid,
      readAuthRevision: sessionRevision,
      sdk: {
        ...data.sdk,
        runTransaction: submit,
        async getDocFromServer(ref) {
          return {
            ...(await data.sdk.getDocFromServer(ref)),
            metadata: { fromCache: false, hasPendingWrites: false },
          };
        },
      },
    });
    const canCreateBudget = vi.fn(() => true);
    const open = (source = connection()) => {
      const fallback = {
        getItem: vi.fn(() => {
          throw new Error('No debe leer MMKV para altas.');
        }),
        setItem: vi.fn(() => {
          throw new Error('No debe escribir MMKV para altas.');
        }),
        removeItem: vi.fn(),
        keys: vi.fn(() => []),
      };
      const { binding, wrapRepository } = createBudgetJournalQa({
        native: {
          resolve: () => ({
            dirname: directory,
            identity: 'fixture',
            entries: ['budget-creation.sqlite'],
          }),
          canProvision: () => false,
          provision: () => {
            throw new Error('El fixture ya está provisionado.');
          },
          seal: vi.fn(),
          consumeAckFault: () => {
            const requested = loseAck;
            loseAck = false;
            return requested;
          },
        },
        open: () => ({ journal: source.journal, close: () => source.db.close() }),
        isEnabled: () => true,
        isCurrentUid: (actor) => actor === sessionUid(),
      });
      return createBudgetStore({
        repository: wrapRepository(repository),
        acceptance: { acceptBudget: vi.fn(), withdrawBudgetAcceptance: vi.fn() },
        user: { canCreateBudget, setUserData: vi.fn() },
        drafts: binding.drafts(fallback),
        creationJournal: {
          journal: binding.journal,
          readServerCount: repository.readBudgetCreationServerCount,
          confirm: repository.confirmBudgetCreation,
          noteConfirmedBudgetCount: vi.fn(),
          acknowledgeBudgetCreation: vi.fn(),
        },
      }).store.getState;
    };
    return {
      first,
      scope,
      data: data.data,
      repository,
      submit,
      canCreateBudget,
      state: open(first),
      open,
      entered: entered.promise,
      release: release.resolve,
      loseCommit: () => {
        failCommit = true;
      },
    };
  }

  async function importDraft(state: ReturnType<typeof boundFixture>['state']) {
    state().inspectBc3Draft().start(document(), false);
  }

  it('reabre y coteja el mismo ID en la última plaza, sin volver a despachar', async () => {
    const { state, open, first, scope, data, submit, canCreateBudget } =
      boundFixture('lost-response');
    await importDraft(state);
    await expect(state().saveDraft()).rejects.toThrow(/respuesta de guardado perdida/);
    const sent = first.journal.read(scope).prepared!.attempt;
    expect(data.get(accountPath)?.totalBudgetsCreated).toBe(FREE_BUDGET_LIMIT);
    first.db.close();
    const disk = connection();
    const reopened = open(disk);
    await reopened().startDraft(true);
    expect(disk.journal.read(scope).prepared?.attempt).toEqual(sent);
    expect(submit).toHaveBeenCalledOnce();
    canCreateBudget.mockClear();
    await expect(reopened().saveDraft()).resolves.toBe(sent.attemptId);
    expect(submit).toHaveBeenCalledOnce();
    expect(canCreateBudget).not.toHaveBeenCalled();
    expect(reopened().activeBudgetId).toBe(sent.attemptId);
    expect(disk.journal.read(scope)).toMatchObject({ editable: null, prepared: null });
    expect(data.get(accountPath)?.totalBudgetsCreated).toBe(FREE_BUDGET_LIMIT);
  });

  it('un callback de transacción de A antes del cambio A→B→A no prepara escrituras remotas', async () => {
    const { state, scope, first, data, entered, release, submit, open } = boundFixture('stale');
    await importDraft(state);
    const saving = expect(state().saveDraft()).rejects.toMatchObject({
      stage: 'scope',
      code: 'stale',
    });
    await Promise.race([entered, saving]);
    const sent = first.journal.read(scope).prepared?.attempt;
    expect(sent).toBeDefined();
    setSessionUid('bg018:qa:b');
    setSessionUid(uid);
    release();
    await saving;
    expect(data.get(accountPath)?.totalBudgetsCreated).toBe(2);
    expect([...data.keys()].filter((path) => path.startsWith(`${accountPath}/budgets/`))).toEqual(
      [],
    );
    first.db.close();
    const disk = connection();
    const reopened = open(disk);
    await reopened().startDraft(true);
    await expect(reopened().saveDraft()).rejects.toThrow(/confirmar/);
    expect(disk.journal.read(scope).prepared?.attempt).toEqual(sent);
    expect(submit).toHaveBeenCalledOnce();
  });

  it.each(['A2', 'raíz ausente', 'NO_WRITE', 'COMMIT ambiguo'] as const)(
    'no pierde la copia ni reenvía después de %s',
    async (fault) => {
      const mode =
        fault === 'NO_WRITE'
          ? 'no-write'
          : fault === 'COMMIT ambiguo'
            ? 'ambiguous'
            : 'lost-response';
      const { state, open, first, scope, data, submit, canCreateBudget, loseCommit } =
        boundFixture(mode);
      await importDraft(state);
      if (mode === 'ambiguous') loseCommit();
      const dispatched = state().saveDraft();
      if (mode === 'ambiguous')
        await expect(dispatched).rejects.toMatchObject({ reason: 'ambiguous' });
      else if (mode === 'no-write')
        await expect(dispatched).rejects.toMatchObject({ outcome: 'NO_WRITE' });
      else await expect(dispatched).rejects.toThrow(/respuesta de guardado perdida/);
      if (fault === 'A2') state().updateInfo({ clientName: 'Cliente A2' });
      const old = connection().journal.read(scope);
      expect(old.prepared).not.toBeNull();
      if (fault === 'raíz ausente')
        data.delete(`${accountPath}/budgets/${old.prepared!.attempt.attemptId}`);
      first.db.close();
      const disk = connection();
      const reopened = open(disk);
      await reopened().startDraft(true);
      canCreateBudget.mockClear();
      await expect(reopened().saveDraft()).rejects.toThrow(
        fault === 'A2' ? /cambios del borrador/ : /confirmar/,
      );
      expect(disk.journal.read(scope)).toEqual(old);
      expect(reopened().activeBudgetId).toBeNull();
      if (fault === 'A2') expect(reopened().draft?.document.business.clientName).toBe('Cliente A2');
      expect(submit).toHaveBeenCalledTimes(mode === 'ambiguous' ? 0 : 1);
      expect(canCreateBudget).not.toHaveBeenCalled();
      expect(data.get(accountPath)?.totalBudgetsCreated).toBe(mode === 'ambiguous' ? 2 : 3);
    },
  );

  it('D3 purga solo el UID explícito e invalida las capturas previas a la purga', async () => {
    const { state, first, scope } = boundFixture('lost-response');
    await importDraft(state);
    await expect(state().saveDraft()).rejects.toThrow(/respuesta de guardado perdida/);
    const second = {
      uid: 'bg018:qa:b',
      draftKey,
      epoch: first.journal.activateAccount('bg018:qa:b', 0),
    };
    first.journal.writeEditable(second, 0, snapshot);
    first.db.close();
    setSessionUid(null);
    const { journal, db } = connection();
    const { binding } = createBudgetJournalQa({
      native: {
        resolve: () => ({
          dirname: directory,
          identity: 'fixture',
          entries: ['budget-creation.sqlite'],
        }),
        canProvision: () => false,
        provision: vi.fn(),
        seal: vi.fn(),
        consumeAckFault: vi.fn(),
      },
      open: () => ({ journal, close: () => db.close() }),
      isEnabled: () => true,
      isCurrentUid: () => false,
    });
    binding.purgeUid(uid);
    expect(journal.read(second).editable).toBe(snapshot);
    expect(() => journal.read(scope)).toThrow(expect.objectContaining({ reason: 'stale' }));
    const epoch = journal.activateAccount(uid, scope.epoch);
    expect(journal.read({ ...scope, epoch })).toMatchObject({ editable: null, prepared: null });
  });

  it('no abre ni provisiona nada sin la capability de ubicación verificada', () => {
    expect(createBudgetCreationBinding()).toBeUndefined();
  });
});
