import type { FirestoreLike, FirestoreSdk } from '@bg/firebase-api/firestorePort';
import { createProjectReceiptsRepository } from '@bg/firebase-api/projectReceipts';
import { isSessionCurrent } from './session.js';

export interface ProjectReceiptScope {
  readonly uid: string;
  readonly revision: number;
  readonly projectId: string;
}

export interface ProjectReceiptGuard {
  isCurrent: () => boolean;
  isOnline: () => boolean;
}

type Repository = ReturnType<typeof createProjectReceiptsRepository>;
export type ProjectReceiptPort = {
  get: () => ReturnType<Repository['get']>;
  record: (attempt: Parameters<Repository['record']>[1]) => ReturnType<Repository['record']>;
};

/** Bind one request to the captured project. The view supplies its live session/route fence. */
export function openProjectReceipts(
  sdk: FirestoreSdk,
  database: FirestoreLike,
  { uid, revision, projectId }: ProjectReceiptScope,
  guard: ProjectReceiptGuard,
): ProjectReceiptPort {
  const repository = createProjectReceiptsRepository({
    sdk,
    database,
    uid,
    isSessionCurrent: (expectedUid) =>
      expectedUid === uid && isSessionCurrent(uid, revision) && guard.isCurrent(),
    isOnline: guard.isOnline,
  });
  return {
    get: () => repository.get(projectId),
    record: (attempt) => repository.record(projectId, attempt),
  };
}
