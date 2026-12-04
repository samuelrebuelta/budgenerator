import type { FirestoreLike, FirestoreSdk } from './firestorePort.js';

/** The account has a single catalog document. */
export const CATALOG_DOCUMENT_ID = 'main';

export function catalogDocumentRef(sdk: FirestoreSdk, database: FirestoreLike, uid: string) {
  return sdk.doc(database, 'users', uid, 'catalog', CATALOG_DOCUMENT_ID);
}
