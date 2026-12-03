import type { ConstructionDocument } from '@bg/domain/construction-document';
import type { AndroidBc3DestinationSelection } from '../../platform/bc3CopyAndroid.internal';
import type { Bc3CopySource, createBc3CopyRegistry } from '../../platform/bc3CopyRegistry.internal';

export type Bc3CopySession = NonNullable<ReturnType<Bc3CopySource['readSession']>>;

export interface Bc3CopyRecord {
  id: string;
  revision: number;
  document: ConstructionDocument;
}

export interface Bc3CopyBinding {
  /** Reconciled authority, including a new incarnation even on a new login of the same UID. */
  readSession(): Bc3CopySession | null;
  /** Notify synchronously of invalidation, including session changes and lost save provenance. */
  subscribe(listener: () => void): () => void;
  /** Prove this exact record/content is saved for this session, not an optimistic/offline snapshot. */
  isSaved(record: Bc3CopyRecord, session: Bc3CopySession): boolean;
  /** Explicit Android QA composition only; never supplied by the production getter. */
  androidDownloads?(
    source: Bc3CopySource,
    selection: AndroidBc3DestinationSelection,
  ): ReturnType<ReturnType<typeof createBc3CopyRegistry>['open']>;
}

/** OFF: no authoritative Auth/D3 session and save proof are composed in product. */
export function getBc3CopyBinding(): Bc3CopyBinding | null {
  return null;
}
