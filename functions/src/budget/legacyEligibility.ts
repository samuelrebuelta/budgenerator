import { evaluateLegacyBudgetConversion } from '../../../packages/domain/src/budget/legacyConversion.js';

/** uid comes from server auth; budgetId is the single document segment under that account. */
export type BudgetScope = Readonly<{ uid: string; budgetId: string }>;

/** Opaque snapshot version, supplied by the privileged source reader, never by a client. */
export type VersionedBudgetScope = BudgetScope & Readonly<{ version: string }>;

const inverseKinds = ['project', 'lead', 'publication'] as const;
type InverseKind = (typeof inverseKinds)[number];

type SourceRead =
  | { status: 'missing' | 'unsupported-schema' }
  | { status: 'found'; binding: VersionedBudgetScope; source: unknown };

type InverseLinkRead = {
  /** True only for a confirmed exact match, even if the rest of the search is incomplete. */
  found: boolean;
  coverage: 'complete' | 'truncated' | 'unsupported-schema';
};

type HistoryRead =
  | { status: 'unaccredited' }
  | { status: 'attested-unlinked-draft'; binding: VersionedBudgetScope; expiresAt: number };

export interface LegacyBudgetEligibilityPorts {
  readSource(scope: BudgetScope): Promise<SourceRead>;
  /** Reads the exact owner/ID in this scope at its version; do not mark ambiguous reads complete. */
  readInverseLink(scope: VersionedBudgetScope, kind: InverseKind): Promise<InverseLinkRead>;
  /** Privileged history source only. No production implementation is configured. */
  readHistory?(scope: VersionedBudgetScope): Promise<HistoryRead>;
  now(): number;
}

export type LegacyBudgetEligibility =
  | { status: 'eligible' }
  | { status: 'blocked'; reason: 'direct-link' | 'incompatible-state' | 'not-representable' }
  | { status: 'blocked'; reason: 'inverse-link'; kind: InverseKind }
  | {
      status: 'unknown';
      reason:
        | 'scope-mismatch'
        | 'source-incomplete'
        | 'coverage-incomplete'
        | 'read-failed'
        | 'history-unaccredited'
        | 'history-expired';
    };

function safeSegment(value: string) {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 128 &&
    value !== '.' &&
    value !== '..' &&
    !value.includes('/')
  );
}

function sameScope(left: BudgetScope, right: BudgetScope) {
  return left.uid === right.uid && left.budgetId === right.budgetId;
}

function directBlock(source: unknown): 'direct-link' | 'incompatible-state' | undefined {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return;
  const recorded = (key: string) => {
    const value: unknown = Object.getOwnPropertyDescriptor(source, key)?.value;
    return typeof value === 'string' && value.length > 0;
  };
  // An explicit reference blocks as-is: do not infer reciprocity or require the counterpart to exist.
  if (recorded('sourceLeadId') || recorded('projectId')) return 'direct-link';
  if (recorded('acceptedAt')) return 'incompatible-state';
}

/** Internal read-only decision. Never returns IDs, data, evidence, preview or a commit token. */
export async function evaluateLegacyBudgetEligibility(
  scope: BudgetScope,
  ports: LegacyBudgetEligibilityPorts,
): Promise<LegacyBudgetEligibility> {
  try {
    const target = { uid: scope.uid, budgetId: scope.budgetId };
    if (!safeSegment(target.uid) || !safeSegment(target.budgetId))
      return { status: 'unknown', reason: 'scope-mismatch' };
    const snapshot = await ports.readSource(target);
    if (snapshot.status !== 'found') return { status: 'unknown', reason: 'source-incomplete' };
    const version = snapshot.binding.version;
    if (!sameScope(target, snapshot.binding) || typeof version !== 'string' || version.length === 0)
      return { status: 'unknown', reason: 'scope-mismatch' };
    const binding = { ...target, version };

    const knownBlock = directBlock(snapshot.source);
    if (knownBlock) return { status: 'blocked', reason: knownBlock };
    const conversion = evaluateLegacyBudgetConversion(snapshot.source, target.budgetId);
    if (conversion.status === 'blocked') {
      switch (conversion.issue.code) {
        case 'incompatible-state':
        case 'unsupported-format':
          return { status: 'blocked', reason: 'incompatible-state' };
        case 'invalid-field':
        case 'invalid-json':
        case 'unsupported-field':
        case 'input-limit':
          // An unfamiliar or incomplete payload is not negative evidence; check inverse links too.
          break;
        default:
          return { status: 'blocked', reason: 'not-representable' };
      }
    }

    const links = await Promise.allSettled(
      inverseKinds.map(async (kind) => ({
        kind,
        observation: await ports.readInverseLink(binding, kind),
      })),
    );
    for (const link of links) {
      if (link.status === 'fulfilled' && link.value.observation?.found === true)
        return { status: 'blocked', reason: 'inverse-link', kind: link.value.kind };
    }
    if (links.some((link) => link.status === 'rejected'))
      return { status: 'unknown', reason: 'read-failed' };
    if (conversion.status === 'blocked') return { status: 'unknown', reason: 'source-incomplete' };
    if (
      !links.every(
        (link) =>
          link.status === 'fulfilled' &&
          link.value.observation?.found === false &&
          link.value.observation.coverage === 'complete',
      )
    )
      return { status: 'unknown', reason: 'coverage-incomplete' };

    const history = await ports.readHistory?.(binding);
    if (history?.status !== 'attested-unlinked-draft')
      return { status: 'unknown', reason: 'history-unaccredited' };
    if (!sameScope(binding, history.binding) || history.binding.version !== binding.version)
      return { status: 'unknown', reason: 'scope-mismatch' };
    const now = ports.now();
    if (!Number.isSafeInteger(now) || !Number.isSafeInteger(history.expiresAt))
      return { status: 'unknown', reason: 'history-unaccredited' };
    if (history.expiresAt <= now) return { status: 'unknown', reason: 'history-expired' };
    return { status: 'eligible' };
  } catch {
    return { status: 'unknown', reason: 'read-failed' };
  }
}
