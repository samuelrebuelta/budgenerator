import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createBudgetStore } from "@bg/app-core/stores/budget";
import {
  sessionRevision,
  sessionUid,
  setSessionUid,
} from "@bg/app-core/session";
import { FREE_BUDGET_LIMIT } from "@bg/domain/lib/utils";
import { createBudgetRepository } from "@bg/firebase-api/budget";
import { expect, it, vi } from "vitest";
import { memoryFirestore } from "../packages/firebase-api/tests/memoryFirestore";
import { user } from "../packages/domain/tests/fixtures";
import {
  createBudgetJournalProductAdapter,
  type BudgetJournalProductPort,
} from "../apps/mobile/src/platform/budgetJournalProductAdapter";

const uid = "fixture:a";
const epoch = 7;
const scope = { uid, draftKey: "budget" };
const absent = 5;

function hostPort(base: string): BudgetJournalProductPort {
  const binary = process.env.BG018_PRODUCT_PORT_HOST;
  if (!binary) throw new Error("Ejecutar con verify-product-port-host.sh");
  function call(
    operation: string,
    actor = uid,
    accountEpoch = epoch,
    generation = 0,
    input = "",
    prepared = 0,
  ) {
    const child = spawnSync(
      binary!,
      [
        base,
        operation,
        actor,
        `${accountEpoch}`,
        `${generation}`,
        `${prepared}`,
      ],
      {
        input,
        encoding: "utf8",
        maxBuffer: 2 * 1024 * 1024,
      },
    );
    if (child.status !== 0)
      throw new Error("Falló el proceso de prueba del puerto");
    const boundary = child.stdout.indexOf("\n");
    if (boundary < 0) throw new Error("Respuesta host inválida");
    const [code, revision, preparedGeneration, pending, state] = child.stdout
      .slice(0, boundary)
      .split(" ")
      .map(Number);
    if (code !== 0 && code !== absent)
      throw new Error("Operación host rechazada");
    return {
      code,
      generation: revision!,
      preparedGeneration: preparedGeneration!,
      hasPrepared: pending === 1,
      state,
      body: child.stdout.slice(boundary + 1),
    };
  }
  const prepared = (result: ReturnType<typeof call>) => ({
    generation: result.generation,
    preparedGeneration: result.preparedGeneration,
    canonical: result.body,
  });
  return {
    provisionNew() {
      call("provision");
    },
    readSlot(actor, accountEpoch) {
      const slot = call("slot", actor, accountEpoch);
      if (slot.code === absent) return null;
      return {
        generation: slot.generation,
        hasPrepared: slot.hasPrepared,
        editable: slot.body || null,
      };
    },
    writeEditable(actor, accountEpoch, generation, editable) {
      return call("edit", actor, accountEpoch, generation, editable ?? "")
        .generation;
    },
    readBack(actor, accountEpoch, generation) {
      const result = call("back", actor, accountEpoch, generation);
      return result.code === absent ? null : prepared(result);
    },
    prepareDispatch(actor, accountEpoch, generation, canonical) {
      return prepared(
        call("prepare", actor, accountEpoch, generation, canonical),
      );
    },
    markConfirmed(
      actor,
      accountEpoch,
      generation,
      preparedGeneration,
      canonical,
    ) {
      return call(
        "confirm",
        actor,
        accountEpoch,
        generation,
        canonical,
        preparedGeneration,
      ).generation;
    },
    purgeExiting(actor, accountEpoch, generation) {
      const result = call("purge", actor, accountEpoch, generation);
      if (result.state === 3) return "purged";
      if (result.state === 4) return "blocked";
      throw new Error("Valla de purga no acreditada");
    },
  };
}

it.runIf(Boolean(process.env.BG018_PRODUCT_PORT_HOST))(
  "store sobre TS → motor C real: un ID y una cuota al perder el ACK y abrir otro store",
  async () => {
    const base = mkdtempSync(join(tmpdir(), "bg018-product-port-"));
    setSessionUid(uid);
    try {
      const port = hostPort(base);
      const adapter = createBudgetJournalProductAdapter(port)!;
      expect(() => adapter.provisionNew(() => false)).toThrow();
      adapter.provisionNew(() => true);
      // Fixture synthetic only: generation admitted by a future authenticated binder, not by this adapter.
      const db = new DatabaseSync(
        join(base, "BG018ProductSQLite", "budget-creation.sqlite"),
      );
      try {
        db.prepare("INSERT INTO account VALUES (?,?,'active')").run(uid, epoch);
        db.prepare(
          "INSERT INTO slot(uid,draft_key,revision) VALUES (?,'budget',1)",
        ).run(uid);
      } finally {
        db.close();
      }
      const data = memoryFirestore();
      const profile = `users/${uid}`;
      data.data.set(profile, {
        ...user(uid),
        totalBudgetsCreated: FREE_BUDGET_LIMIT - 1,
      });
      const transaction = vi.fn();
      const repository = createBudgetRepository({
        ...data,
        currentUid: sessionUid,
        readAuthRevision: sessionRevision,
        sdk: {
          ...data.sdk,
          runTransaction(database, action, options) {
            transaction();
            return data.sdk.runTransaction(database, action, options);
          },
          async getDocFromServer(ref) {
            return {
              ...(await data.sdk.getDocFromServer(ref)),
              metadata: { fromCache: false, hasPendingWrites: false },
            };
          },
        },
      });
      const createBudget = vi.fn<typeof repository.createBudget>(
        async (...args) => {
          await repository.createBudget(...args);
          throw new Error("ACK de fixture perdido");
        },
      );
      const forbiddenFallback = vi.fn((): never => {
        throw new Error("Fallback ordinario no permitido");
      });
      const revision = sessionRevision();
      const capture = {
        uid,
        epoch,
        isCurrent: () => sessionUid() === uid && sessionRevision() === revision,
      };
      const open = (source: BudgetJournalProductPort) => {
        const binding =
          createBudgetJournalProductAdapter(source)!.bind(capture);
        return {
          binding,
          state: createBudgetStore({
            repository: { ...repository, createBudget },
            acceptance: async () => ({
              acceptBudget: vi.fn(),
              withdrawBudgetAcceptance: vi.fn(),
            }),
            user: { canCreateBudget: vi.fn(() => true), setUserData: vi.fn() },
            drafts: binding.drafts({
              getItem: forbiddenFallback,
              setItem: forbiddenFallback,
              removeItem: forbiddenFallback,
              keys: () => [],
            }),
            creationJournal: {
              journal: binding.journal,
              readServerCount: repository.readBudgetCreationServerCount,
              confirm: repository.confirmBudgetCreation,
              noteConfirmedBudgetCount: vi.fn(),
              acknowledgeBudgetCreation: vi.fn(),
            },
          }).store.getState,
        };
      };
      expect(createBudgetJournalProductAdapter()).toBeUndefined();
      const first = open(port);
      await expect(
        first.binding.journal.read({ uid: "fixture:b", draftKey: "budget" }),
      ).rejects.toMatchObject({ reason: "invalid" });
      await expect(
        first.binding.journal.read({ uid, draftKey: "budget:lead:fixture" }),
      ).rejects.toMatchObject({ reason: "invalid" });
      await first.state().startDraft();
      await expect(first.state().saveDraft()).rejects.toThrow(
        "ACK de fixture perdido",
      );
      const sent = await first.binding.journal.read(scope);
      expect(sent?.attemptId).toBeTruthy();
      const second = open(hostPort(base));
      await second.state().startDraft(true);
      expect(await second.binding.journal.read(scope)).toEqual(sent);
      await expect(second.state().saveDraft()).resolves.toBe(sent?.attemptId);
      expect((await repository.fetchBudgets(uid)).map(({ id }) => id)).toEqual([
        sent?.attemptId,
      ]);
      expect(data.data.get(profile)?.totalBudgetsCreated).toBe(
        FREE_BUDGET_LIMIT,
      );
      expect(transaction).toHaveBeenCalledOnce();
      expect(createBudget).toHaveBeenCalledOnce();
      expect(forbiddenFallback).not.toHaveBeenCalled();
      expect(await second.binding.journal.read(scope)).toBeNull();
      const exitGeneration = port.readSlot(uid, epoch)!.generation;
      expect(() =>
        adapter.purgeExiting({ uid, epoch }, exitGeneration, () => false),
      ).toThrow();
      setSessionUid(null);
      expect(
        adapter.purgeExiting(
          { uid, epoch },
          exitGeneration,
          () => sessionUid() === null,
        ),
      ).toBe("purged");
      await expect(second.binding.journal.read(scope)).rejects.toThrow();
    } finally {
      setSessionUid(null);
      rmSync(base, { recursive: true, force: true });
    }
  },
);
