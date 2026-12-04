import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from '@react-native-firebase/firestore';
import type { FirestoreSdk } from '@bg/firebase-api';

type NativeParent = Parameters<typeof doc>[0];
const serverDoc: FirestoreSdk['getDocFromServer'] = getDocFromServer;
const serverQuery: FirestoreSdk['getDocsFromServer'] = getDocsFromServer;

/**
 * RNFB 27 types `doc(documentReference, 'sub', 'id')` like the web SDK but implements it as
 * `parent.doc(path)`, which a `DocumentReference` does not have ("undefined is not a function",
 * found by the phase 0 spike). Resolve those paths from the Firestore root instead.
 */
const nativeDoc: FirestoreSdk['doc'] = (parent, path, ...pathSegments) => {
  const reference = parent as { doc?: unknown; firestore?: unknown; path?: string };
  if (typeof reference.doc === 'function' || !reference.firestore || !reference.path)
    return doc(parent as NativeParent, path as string, ...pathSegments);
  return doc(
    reference.firestore as NativeParent,
    [reference.path, path, ...pathSegments].filter(Boolean).join('/'),
  );
};

/** Use BG-012's explicit offline fallback, not an indistinguishable success from RNFB's cache. */
async function readFromServer<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'firestore/unavailable' || code === 'firestore/deadline-exceeded') {
      const message = error instanceof Error ? error.message : code;
      throw Object.assign(new Error(message, { cause: error }), { code: 'unavailable' });
    }
    throw error;
  }
}

/**
 * React Native Firebase (modular API) injected into the shared repositories of
 * `@bg/firebase-api` (BG-014 D2, spike of phase 0). Same names as the web binding
 * (`src/shared/firebase/firestoreSdk.ts`). Reads that feed session loading, projects and workforce
 * must come from the server: those consumers use a successful read as evidence of recovery.
 */
export const nativeFirestoreSdk: FirestoreSdk = {
  collection,
  deleteDoc,
  deleteField,
  doc: nativeDoc,
  getDoc: (reference) => readFromServer(() => serverDoc(reference)),
  getDocFromServer: serverDoc,
  getDocs: (reference) => readFromServer(() => serverQuery(reference)),
  getDocsFromServer: serverQuery,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
};
