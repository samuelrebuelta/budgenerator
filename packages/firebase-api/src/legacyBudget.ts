import {
  findCanonicalBudgetMarker,
  readLegacyBudget,
  type LegacyBudgetReadResult,
  type LegacyBudgetView,
} from '@bg/domain/budget/legacy';
import type {
  DocumentSnapshotLike,
  FirestoreLike,
  FirestoreSdk,
  QuerySnapshotLike,
} from './firestorePort.js';

type Unreadable = {
  status: 'legacy-unreadable';
  id: string;
  issue:
    | Extract<LegacyBudgetReadResult, { status: 'unreadable' }>['issue']
    | {
        code: 'no-details';
        path: '$';
      };
};

type Canonical = { status: 'canonical'; id: string };
type ExistingBudget =
  Canonical | Unreadable | { status: 'legacy-readable'; id: string; budget: LegacyBudgetView };

export type LegacyBudgetDetail = ExistingBudget | { status: 'missing' };

export type LegacyBudgetListEntry =
  | Canonical
  | Unreadable
  | {
      status: 'legacy-readable';
      id: string;
      clientName: string;
      date: string;
      budgetNumber: string;
      createdAt: string;
      total: number;
    };

export interface LegacyBudgetListSummary {
  total: number;
  canonical: number;
  legacyReadable: number;
  legacyUnreadable: number;
  entries: readonly LegacyBudgetListEntry[];
}

export interface LegacyBudgetReadOptions {
  sdk: Pick<FirestoreSdk, 'doc' | 'getDocFromServer'>;
  database: FirestoreLike;
}

export type LegacyBudgetReadErrorCode =
  | 'invalid-path'
  | 'permission-denied'
  | 'unauthenticated'
  | 'unavailable'
  | 'deadline-exceeded'
  | 'read-failed';

export class LegacyBudgetReadError extends Error {
  readonly code: LegacyBudgetReadErrorCode;

  constructor(code: LegacyBudgetReadErrorCode) {
    super('No se ha podido consultar el presupuesto.');
    this.name = 'LegacyBudgetReadError';
    this.code = code;
  }
}

function safeReadError(error: unknown): LegacyBudgetReadError {
  // SDK messages, paths and unexpected codes may include private data.
  try {
    const raw: unknown =
      typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
    const code = typeof raw === 'string' ? raw.replace(/^firestore\//, '') : undefined;
    if (
      code === 'permission-denied' ||
      code === 'unauthenticated' ||
      code === 'unavailable' ||
      code === 'deadline-exceeded'
    )
      return new LegacyBudgetReadError(code);
  } catch {
    // An uninspectable error receives the same generic diagnostic.
  }
  return new LegacyBudgetReadError('read-failed');
}

function classifyExistingBudget(snapshot: DocumentSnapshotLike): ExistingBudget {
  const { id } = snapshot;
  const root: unknown = snapshot.data();
  if (root == null)
    return { status: 'legacy-unreadable', id, issue: { code: 'no-details', path: '$' } };
  // Firestore hands back a decoded root, not an embedded JSON string.
  if (typeof root !== 'object')
    return { status: 'legacy-unreadable', id, issue: { code: 'invalid-field', path: '$' } };
  if (findCanonicalBudgetMarker(root)) return { status: 'canonical', id };
  const result = readLegacyBudget(root);
  if (result.status === 'unreadable') {
    return { status: 'legacy-unreadable', id, issue: result.issue };
  }
  return { status: 'legacy-readable', id, budget: { ...result.budget, id } };
}

function validSegment(value: string) {
  return value.trim().length > 0 && value !== '.' && value !== '..' && !value.includes('/');
}

/** Reads only the private root from the server, using the active account's UID. */
export async function fetchLegacyBudget(
  { sdk, database }: LegacyBudgetReadOptions,
  uid: string,
  id: string,
): Promise<LegacyBudgetDetail> {
  if (!validSegment(uid) || !validSegment(id)) throw new LegacyBudgetReadError('invalid-path');
  try {
    const snapshot = await sdk.getDocFromServer(sdk.doc(database, 'users', uid, 'budgets', id));
    if (snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites)
      throw new LegacyBudgetReadError('unavailable');
    return snapshot.exists() ? classifyExistingBudget(snapshot) : { status: 'missing' };
  } catch (error) {
    throw safeReadError(error);
  }
}

/** Classifies all roots in an already-authorized query snapshot, without further I/O. */
export function summarizeLegacyBudgetSnapshot(
  snapshot: QuerySnapshotLike,
): LegacyBudgetListSummary {
  const entries: LegacyBudgetListEntry[] = [];
  let canonical = 0;
  let legacyReadable = 0;
  let legacyUnreadable = 0;
  try {
    for (const doc of snapshot.docs) {
      const state = classifyExistingBudget(doc);
      if (state.status === 'legacy-readable') {
        legacyReadable++;
        const { info, createdAt, totals } = state.budget;
        entries.push({
          status: state.status,
          id: state.id,
          clientName: info.clientName,
          date: info.date,
          budgetNumber: info.budgetNumber,
          createdAt,
          total: totals.total,
        });
      } else {
        if (state.status === 'canonical') canonical++;
        else legacyUnreadable++;
        entries.push(state);
      }
    }
  } catch (error) {
    throw safeReadError(error);
  }
  return { total: entries.length, canonical, legacyReadable, legacyUnreadable, entries };
}
