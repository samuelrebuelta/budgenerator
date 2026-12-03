import {
  confirmPriceReview,
  inspectPriceReview,
  type ConstructionDocument,
  type PriceReviewEntry,
  type PriceReviewPlan,
  type PriceReviewReceipt,
  type PriceReviewScope,
} from '@bg/domain/construction-document';
import { UserFacingError } from '@bg/domain/lib/errors';
import { createBc3CopyController, type Bc3CopyPort } from './bc3Copy.internal';

type Controller = ReturnType<typeof createBc3CopyController>;
type Prepared = ReturnType<Controller['prepare']>;
declare const approvalBrand: unique symbol;
type PriceApproval = { readonly [approvalBrand]: true };

type ReadySession = { uid: string; incarnation: symbol; revision: number; ready: boolean };
type LiveDocument = { document: ConstructionDocument; id: string; revision: number };

export interface Bc3CopySource {
  /** Trusted mobile session authority, not a React render snapshot or a Firebase user object. */
  readSession(): ReadySession | null;
  readFocus(): symbol | null;
  readDocument(): LiveDocument | null;
}

export type Bc3CopyRetirement = 'drained' | 'pending' | 'unknown';

export interface Bc3CopyBinding {
  port: Bc3CopyPort;
  /** Synchronous logical revoke; throw if not confirmed. Must not wait on I/O. */
  invalidate(): void;
  /** Synchronous process-wide evidence from the native arbiter, not Promise settlement. */
  retirementStatus(): Bc3CopyRetirement;
}

type Candidate = {
  document: ConstructionDocument;
  scope: PriceReviewScope;
};

interface Authority {
  session: ReadySession;
  focus: symbol;
  live: LiveDocument;
  exact: string;
}

interface Active {
  id: symbol;
  source: Bc3CopySource;
  authority: Authority;
  binding: Bc3CopyBinding;
  controller: Controller;
  reviewPlan?: PriceReviewPlan;
  approval?: { token: PriceApproval; receipt: PriceReviewReceipt };
}

interface Retirement {
  status: () => Bc3CopyRetirement;
  invalidate?: () => void;
  revokeController?: () => void;
  retrying: boolean;
}

function readAuthority(source: Bc3CopySource): Authority | null {
  try {
    const session = source.readSession();
    const focus = source.readFocus();
    const live = source.readDocument();
    if (!session?.ready || !session.uid || !focus || !live) return null;
    return {
      session: { ...session },
      focus,
      live: { ...live },
      exact: JSON.stringify(live.document),
    };
  } catch {
    return null;
  }
}

function sameAuthority(previous: Authority, next: Authority | null): boolean {
  return (
    !!next &&
    previous.session.uid === next.session.uid &&
    previous.session.incarnation === next.session.incarnation &&
    previous.session.revision === next.session.revision &&
    previous.focus === next.focus &&
    previous.live.id === next.live.id &&
    previous.live.revision === next.live.revision &&
    previous.live.document === next.live.document &&
    previous.exact === next.exact
  );
}

function statusOf(read: () => Bc3CopyRetirement): Bc3CopyRetirement {
  try {
    const status = read();
    if (status === 'drained' || status === 'pending') return status;
  } catch {
    // Do not leak provider diagnostics or interpret a failed probe as release.
  }
  return 'unknown';
}

/** Production composition owns one instance per JS runtime. The native arbiter spans runtimes. */
export function createBc3CopyRegistry() {
  let active: Active | null = null;
  let journal: Retirement | null = null;
  let opening = false;
  let fenceRevision = 0;

  function retryRetirement(): Bc3CopyRetirement {
    const entry = journal;
    if (!entry) return active || opening ? 'unknown' : 'drained';
    if (entry.retrying) return 'unknown';
    entry.retrying = true;
    try {
      try {
        entry.invalidate?.();
        delete entry.invalidate;
      } catch {
        // Retry only the unconfirmed steps. Never release the global slot on an exception.
      } finally {
        try {
          entry.revokeController?.();
          delete entry.revokeController;
        } catch {
          // C3 already dropped the snapshots; only opaque retirement metadata remains.
        }
      }
      if (entry.invalidate || entry.revokeController) return 'unknown';
      const status = statusOf(entry.status);
      if (status === 'drained') journal = null;
      return status;
    } finally {
      entry.retrying = false;
    }
  }

  function fence(): Bc3CopyRetirement {
    fenceRevision++;
    if (active) {
      const { binding, controller, authority } = active;
      const { uid } = authority.session;
      active = null; // No more delivery or admission before calling either revoke.
      journal = {
        status: binding.retirementStatus,
        invalidate: binding.invalidate,
        revokeController: () => controller.revokeUid(uid),
        retrying: false,
      };
    }
    return retryRetirement();
  }

  function current(id: symbol): Active | null {
    const entry = active;
    if (!entry || entry.id !== id) return null;
    const live = readAuthority(entry.source);
    if (active !== entry) return null;
    if (sameAuthority(entry.authority, live)) return entry;
    fence();
    return null;
  }

  function candidate(entry: Active): Candidate {
    const { live, session } = entry.authority;
    return {
      document: live.document,
      scope: {
        uid: session.uid,
        sessionRevision: session.revision,
        documentId: live.id,
        documentRevision: live.revision,
      },
    };
  }

  function reviewAgain(): never {
    throw new UserFacingError('Vuelve a revisar los precios de esta copia BC3.');
  }

  function handle(id: symbol) {
    let dispatched = false;
    return {
      isCurrent: () => current(id) !== null,
      candidate(): Candidate | null {
        const entry = current(id);
        return entry ? candidate(entry) : null;
      },
      inspectPrices(): PriceReviewPlan {
        const entry = current(id);
        if (!entry || dispatched) return reviewAgain();
        const { document, scope } = candidate(entry);
        const plan = inspectPriceReview(document, { channel: 'bc3', scope });
        if (current(id) !== entry || dispatched) return reviewAgain();
        delete entry.approval;
        entry.reviewPlan = plan;
        return plan;
      },
      approvePrices(plan: PriceReviewPlan, confirmed: readonly PriceReviewEntry[]): PriceApproval {
        const entry = current(id);
        if (!entry || dispatched || entry.reviewPlan !== plan) return reviewAgain();
        const receipt = confirmPriceReview(plan, confirmed);
        if (current(id) !== entry || dispatched || entry.reviewPlan !== plan) return reviewAgain();
        delete entry.reviewPlan;
        const token = Object.freeze({}) as PriceApproval;
        entry.approval = { token, receipt };
        return token;
      },
      prepare(name: string, approval?: PriceApproval, now?: Date): Prepared {
        const entry = current(id);
        if (!entry || dispatched)
          throw new UserFacingError(
            'La sesión o el documento ha cambiado. Vuelve a preparar la copia BC3.',
          );
        let review: PriceReviewReceipt | undefined;
        if (approval !== undefined) {
          if (entry.approval?.token !== approval) return reviewAgain();
          review = entry.approval.receipt;
          delete entry.approval;
        }
        const { document, scope } = candidate(entry);
        return entry.controller.prepare(document, {
          name,
          scope,
          review,
          now,
          current: () => current(id)?.authority.live,
        });
      },
      async save(prepared: Prepared, acknowledged: readonly string[]) {
        const controller = current(id)?.controller;
        if (!controller || dispatched) return null;
        dispatched = true;
        try {
          const result = await controller.save(prepared, acknowledged);
          return current(id) ? result : null;
        } catch (error) {
          if (!current(id)) return null;
          throw error;
        }
      },
      retire() {
        if (active?.id === id) fence();
      },
    };
  }

  function open(source: Bc3CopySource, load: () => Bc3CopyBinding | null) {
    if (active || journal || opening) return null;
    opening = true;
    const revision = fenceRevision;
    try {
      const authority = readAuthority(source);
      if (!authority || revision !== fenceRevision) return null;
      const binding = load();
      if (!binding) return null;
      const status = statusOf(binding.retirementStatus);
      if (status !== 'drained') {
        journal = { status: binding.retirementStatus, retrying: false };
        return null;
      }
      if (!sameAuthority(authority, readAuthority(source)) || revision !== fenceRevision)
        return null;
      const id = Symbol();
      const controller = createBc3CopyController(
        binding.port,
        () => current(id)?.authority.session ?? null,
      );
      active = { id, source, authority, binding, controller };
      return handle(id);
    } finally {
      opening = false;
    }
  }

  return { open, fence, retryRetirement };
}
