import type { DraftStorage } from "@bg/app-core/ports";
import { DRAFT_KEY_PREFIX } from "@bg/app-core/stores/budget";
import {
  BudgetCreationJournalError,
  createBudgetCreationJournal,
  readBudgetCreationAttempt,
  type BudgetCreationJournal,
  type BudgetCreationScope,
} from "@bg/app-core/stores/budgetCreationJournal";

type Epoch = { readonly uid: string; readonly epoch: number };
type Session = Epoch & { readonly isCurrent: () => boolean };
type Slot = {
  readonly generation: number;
  readonly editable: string | null;
  readonly hasPrepared: boolean;
};
type Prepared = {
  readonly generation: number;
  readonly preparedGeneration: number;
  readonly canonical: string;
};

/** Exact typed wire for BgBudgetJournalProduct. No paths, FD, SQLite or enrollment operations. */
export interface BudgetJournalProductPort {
  provisionNew(): void;
  readSlot(uid: string, epoch: number): Slot | null;
  writeEditable(
    uid: string,
    epoch: number,
    generation: number,
    editable: string | null,
  ): number;
  prepareDispatch(
    uid: string,
    epoch: number,
    generation: number,
    canonical: string,
  ): Prepared;
  readBack(uid: string, epoch: number, generation: number): Prepared | null;
  markConfirmed(
    uid: string,
    epoch: number,
    generation: number,
    preparedGeneration: number,
    canonical: string,
  ): number;
  purgeExiting(
    uid: string,
    epoch: number,
    generation: number,
  ): "purged" | "blocked";
}

const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0;

function native<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof BudgetCreationJournalError) throw error;
    throw new BudgetCreationJournalError("storage");
  }
}

/** Unmounted composition. `port` must come from the trusted gated module, not a JS flag. */
export function createBudgetJournalProductAdapter(
  capability?: BudgetJournalProductPort,
) {
  if (!capability) return undefined;
  const port = capability;
  return {
    provisionNew(verifyExplicitNew: () => boolean) {
      if (!native(verifyExplicitNew))
        throw new BudgetCreationJournalError("stale");
      // Independent native authorization is still required; no grant travels across JS.
      native(() => port.provisionNew());
    },
    purgeExiting(
      { uid, epoch }: Epoch,
      generation: number,
      verifyExiting: () => boolean,
    ) {
      if (
        !uid ||
        !positive(epoch) ||
        (generation !== 0 && !positive(generation)) ||
        !native(verifyExiting)
      )
        throw new BudgetCreationJournalError("stale");
      const result = native(() => port.purgeExiting(uid, epoch, generation));
      if (result !== "purged" && result !== "blocked")
        throw new BudgetCreationJournalError("storage");
      return result;
    },
    bind({ uid, epoch, isCurrent }: Session) {
      const ordinary = { uid, draftKey: "budget" } as const;
      function requireCurrent(scope: BudgetCreationScope = ordinary) {
        if (scope.uid !== uid || scope.draftKey !== "budget")
          throw new BudgetCreationJournalError("invalid");
        if (!uid || !positive(epoch) || !isCurrent())
          throw new BudgetCreationJournalError("stale");
      }
      function slot(): Slot {
        requireCurrent();
        const row = native(() => port.readSlot(uid, epoch));
        requireCurrent();
        if (
          !row ||
          !positive(row.generation) ||
          typeof row.hasPrepared !== "boolean" ||
          (row.editable !== null && typeof row.editable !== "string")
        )
          throw new BudgetCreationJournalError("storage");
        return row;
      }
      function receipt(row: Slot) {
        const prepared = native(() =>
          port.readBack(uid, epoch, row.generation),
        );
        requireCurrent();
        if (prepared === null && !row.hasPrepared) return null;
        if (
          !prepared ||
          !row.hasPrepared ||
          prepared.generation !== row.generation ||
          !positive(prepared.preparedGeneration) ||
          prepared.preparedGeneration > row.generation ||
          typeof prepared.canonical !== "string"
        )
          throw new BudgetCreationJournalError("storage");
        return prepared;
      }
      const codec = createBudgetCreationJournal({
        async read(scope) {
          requireCurrent(scope);
          return receipt(slot())?.canonical ?? null;
        },
        async update(scope, change) {
          requireCurrent(scope);
          const row = slot();
          const canonical = change(receipt(row)?.canonical ?? null);
          if (typeof canonical !== "string")
            throw new BudgetCreationJournalError("invalid");
          requireCurrent(scope);
          const prepared = native(() =>
            port.prepareDispatch(uid, epoch, row.generation, canonical),
          );
          requireCurrent(scope);
          if (
            !prepared ||
            !positive(prepared.generation) ||
            prepared.generation !== row.generation + 1 ||
            prepared.preparedGeneration !== prepared.generation ||
            prepared.canonical !== canonical
          )
            throw new BudgetCreationJournalError("ambiguous");
        },
      });
      const journal: BudgetCreationJournal = {
        read: codec.read,
        hasPrepared(scope) {
          requireCurrent(scope);
          return receipt(slot()) !== null;
        },
        prepareAndDispatch(scope, input, stillCurrent, dispatch) {
          requireCurrent(scope);
          return codec.prepareAndDispatch(
            scope,
            input,
            () => isCurrent() && stillCurrent(),
            dispatch,
          );
        },
        async clearConfirmed(expected, stillCurrent) {
          if (!stillCurrent() || !isCurrent()) return false;
          requireCurrent(expected);
          const row = slot();
          const prepared = receipt(row);
          const stored = readBudgetCreationAttempt(
            prepared?.canonical ?? null,
            ordinary,
          );
          if (
            !stored ||
            !prepared ||
            stored.attemptId !== expected.attemptId ||
            stored.version !== expected.version ||
            stored.phase !== expected.phase ||
            stored.snapshot !== expected.snapshot ||
            stored.sourceLeadId !== expected.sourceLeadId ||
            stored.totalBudgetsCreatedBefore !==
              expected.totalBudgetsCreatedBefore ||
            row.generation !== prepared.preparedGeneration ||
            row.editable !== stored.snapshot ||
            !stillCurrent()
          )
            return false;
          requireCurrent(expected);
          const generation = native(() =>
            port.markConfirmed(
              uid,
              epoch,
              row.generation,
              prepared.preparedGeneration,
              prepared.canonical,
            ),
          );
          requireCurrent(expected);
          if (!positive(generation) || generation !== row.generation + 1)
            throw new BudgetCreationJournalError("ambiguous");
          return true;
        },
      };
      const ordinaryKey = `${DRAFT_KEY_PREFIX}:${uid}:budget`;
      const isOrdinary = (key: string) =>
        key.startsWith(`${DRAFT_KEY_PREFIX}:`) && key.endsWith(":budget");
      function scopedKey(key: string, actor?: string) {
        if (!isOrdinary(key)) return false;
        if (actor !== uid || key !== ordinaryKey)
          throw new BudgetCreationJournalError("invalid");
        requireCurrent();
        return true;
      }
      function persist(editable: string | null) {
        const row = slot();
        if (editable === row.editable) return;
        if (row.hasPrepared) throw new BudgetCreationJournalError("occupied");
        const generation = native(() =>
          port.writeEditable(uid, epoch, row.generation, editable),
        );
        requireCurrent();
        if (!positive(generation) || generation !== row.generation + 1)
          throw new BudgetCreationJournalError("ambiguous");
      }
      return {
        journal,
        drafts(fallback: DraftStorage): DraftStorage {
          return {
            getItem(key, actor) {
              return scopedKey(key, actor)
                ? slot().editable
                : fallback.getItem(key, actor);
            },
            setItem(key, value, actor) {
              if (scopedKey(key, actor)) persist(value);
              else fallback.setItem(key, value, actor);
            },
            removeItem(key, actor) {
              if (scopedKey(key, actor)) persist(null);
              else fallback.removeItem(key, actor);
            },
            keys(prefix, actor) {
              return fallback
                .keys(prefix, actor)
                .filter((key) => !isOrdinary(key));
            },
          };
        },
      };
    },
  };
}
