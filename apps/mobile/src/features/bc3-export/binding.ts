import { Platform } from 'react-native';
import type { ConstructionDocument } from '@bg/domain/construction-document';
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
  /** Android «Compartir copia BC3» (verified private copy + share sheet). */
  androidShare?(
    source: Bc3CopySource,
  ): ReturnType<ReturnType<typeof createBc3CopyRegistry>['open']>;
}

let productBinding: Bc3CopyBinding | undefined;

/**
 * Android «Compartir copia BC3» only, when the binary ships its native module. iOS stays OFF
 * until its copy port proves isolation (`nativeSessionAuthority` installs no port there).
 */
export function getBc3CopyBinding(): Bc3CopyBinding | null {
  if (Platform.OS !== 'android') return null;
  if (productBinding) return productBinding;
  // Metro keeps these literal requires lazy: OFF must not evaluate the exporter.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const share =
    require('../../platform/bc3ShareAndroid.internal') as typeof import('../../platform/bc3ShareAndroid.internal');
  if (!share.hasAndroidBc3Share()) return null;
  const runtime =
    require('../../platform/bc3CopyRuntime.internal') as typeof import('../../platform/bc3CopyRuntime.internal');
  const stores = require('../../state/stores') as typeof import('../../state/stores');
  const { isSessionCurrent } =
    require('@bg/app-core/session') as typeof import('@bg/app-core/session');
  const sync = require('@bg/app-core/sync') as typeof import('@bg/app-core/sync');
  /* eslint-enable @typescript-eslint/no-require-imports */
  productBinding = Object.freeze({
    readSession: stores.readNativeBc3CopySession,
    subscribe(listener: () => void) {
      const stops = [
        stores.useAuthStore.subscribe(listener),
        stores.coordinator.sessionStore.subscribe(listener),
        sync.syncStore.subscribe(listener),
      ];
      return () => stops.forEach((stop) => stop());
    },
    // Only what the server confirmed for this session: no queued or failed write anywhere.
    isSaved: (_record: Bc3CopyRecord, session: Bc3CopySession) =>
      !sync.hasPendingWrites() && isSessionCurrent(session.uid, session.revision),
    androidShare: (source: Bc3CopySource) => runtime.openAndroidBc3Share(source, true),
  });
  return productBinding;
}
