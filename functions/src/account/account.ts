import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  DocumentReference,
  GeoPoint,
  Timestamp,
  type DocumentSnapshot,
} from 'firebase-admin/firestore';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { projectProtectedCreationReceipt } from '../budget/protectedCreation.js';
import { requireRecentLogin } from '../core/auth.js';
import { adminAuth, firestore } from '../core/firebase.js';
import { httpsError, logEvent, pseudonym } from '../core/observability.js';
import { isPaymentDemoRuntime } from '../project/paymentContracts.js';
import { paymentDeletionFence } from '../project/paymentDeletionFence.js';
import { SHORT_LINK_COLLECTION } from '../quoteEstimator.js';
import {
  PRIVACY_NOTICE_COLLECTION,
  PRIVACY_NOTICE_OWNER_COLLECTION,
  findOwnerPrivacyNotice,
} from '../privacyNotice.js';
import {
  runPaymentAccountDeletion,
  type PaymentAccountDeletionQa,
} from './paymentDeletionRecovery.js';
import {
  deleteEnrolledReceiptAccount,
  deletionPending,
  isReceiptQaNamespace,
  requireReceiptDeletionIdentity,
} from './receiptDeletion.js';

const BATCH_LIMIT = 400;

/** Fields never exported: push credentials and their hashes are server secrets. */
const PRIVATE_DEVICE_FIELDS = new Set([
  'fid',
  'fidHash',
  'registrationToken',
  'registrationTokenHash',
]);

async function deleteQuery(query: FirebaseFirestore.Query, exactVersion = false) {
  let deleted = 0;
  for (;;) {
    const page = await query.limit(BATCH_LIMIT).get();
    if (page.empty) return deleted;
    const batch = firestore.batch();
    for (const document of page.docs) {
      if (exactVersion) batch.delete(document.ref, { lastUpdateTime: document.updateTime });
      else batch.delete(document.ref);
    }
    await batch.commit();
    deleted += page.size;
    if (page.size < BATCH_LIMIT) return deleted;
  }
}

async function deleteEstimatorTokens(uid: string, receiptQa: boolean) {
  // Read the link first: it may be the only remaining reference to a token's counters.
  const link = await firestore.doc(`quoteEstimatorLinks/${uid}`).get();
  const tokens = await firestore.collection('publicQuoteTokens').where('ownerUid', '==', uid).get();
  const linkedToken = link.get('token');
  const tokenIds = new Set(tokens.docs.map((document) => document.id));
  if (receiptQa) {
    // Never adopt a linked token that the owner query cannot attribute to this account.
    if (link.exists && (typeof linkedToken !== 'string' || !tokenIds.has(linkedToken)))
      throw deletionPending();
    for (const token of tokens.docs) {
      const batch = firestore.batch();
      batch.delete(token.ref, { lastUpdateTime: token.updateTime });
      batch.delete(firestore.doc(`quoteEstimateRateLimits/${token.id}`));
      batch.delete(firestore.doc(`quoteLeadRateLimits/${token.id}`));
      await batch.commit();
    }
    if (link.updateTime) await link.ref.delete({ lastUpdateTime: link.updateTime });
    return tokenIds.size;
  }
  try {
    if (link.exists) {
      if (
        typeof linkedToken !== 'string' ||
        !linkedToken ||
        linkedToken.includes('/') ||
        !link.updateTime
      )
        throw new Error('Invalid estimator link');
      tokenIds.add(linkedToken);
    }
    for (const token of tokenIds) {
      // Exactly three deletes per commit. If Firestore rejects a group (including
      // its request-size limit), never split it and lose the token's durable reference.
      const batch = firestore.batch();
      batch.delete(firestore.doc(`publicQuoteTokens/${token}`));
      batch.delete(firestore.doc(`quoteEstimateRateLimits/${token}`));
      batch.delete(firestore.doc(`quoteLeadRateLimits/${token}`));
      await batch.commit();
    }
    if (link.updateTime) await link.ref.delete({ lastUpdateTime: link.updateTime });
  } catch {
    throw new HttpsError('unavailable', 'No se pudo completar el borrado.', {
      reason: 'account_sweep_incomplete',
    });
  }
  return tokenIds.size;
}

/** Short link and hosted privacy notice: public documents created for the estimator. */
async function deleteEstimatorSharing(uid: string, receiptQa: boolean) {
  const slugs = await deleteQuery(
    firestore.collection(SHORT_LINK_COLLECTION).where('ownerUid', '==', uid),
    receiptQa,
  );
  if (receiptQa) return { slugs, privacyNotice: false };
  const noticeId = await findOwnerPrivacyNotice(uid);
  if (noticeId) await firestore.doc(`${PRIVACY_NOTICE_COLLECTION}/${noticeId}`).delete();
  await firestore.doc(`${PRIVACY_NOTICE_OWNER_COLLECTION}/${uid}`).delete();
  return { slugs, privacyNotice: Boolean(noticeId) };
}

export interface DeleteAccountResult {
  deleted: true;
  authUserDeleted: boolean;
}

/** Bind a reauthenticated client intent to the UID on the callable's actual token. */
export function deleteAccountForRequest(
  { auth, data }: CallableRequest<unknown>,
  qa?: PaymentAccountDeletionQa,
) {
  const uid = requireRecentLogin({ auth });
  const receiptQa = isReceiptQaNamespace(uid);
  // Already published clients send no payload. Only ordinary accounts may use that path.
  if (receiptQa || data != null) {
    const expectedUid = (data as { expectedUid?: unknown } | null)?.expectedUid;
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      Object.keys(data).length !== 1 ||
      !Object.hasOwn(data, 'expectedUid') ||
      typeof expectedUid !== 'string' ||
      expectedUid.trim().length === 0 ||
      expectedUid.length > 128
    )
      throw httpsError(
        'invalid-argument',
        'Solicitud de borrado no válida.',
        'account_delete_invalid_payload',
      );
    if (expectedUid !== uid)
      throw httpsError(
        'permission-denied',
        'La sesión ya no coincide con la solicitud.',
        'account_uid_mismatch',
      );
  }
  if (receiptQa) {
    requireReceiptDeletionIdentity(uid, auth);
    return deleteReceiptAccountData(uid);
  }
  // The callable supplies no QA ports; no runtime flag can activate this path on its own.
  if (qa) {
    const authTime = auth?.token.auth_time;
    if (
      typeof authTime !== 'number' ||
      !Number.isSafeInteger(authTime) ||
      authTime * 1000 > Date.now()
    )
      throw httpsError(
        'unauthenticated',
        'Por seguridad, vuelve a introducir tu contraseña.',
        'recent_login_required',
      );
    return deleteAccountForQa(uid, qa);
  }
  return deleteAccountData(uid);
}

async function sweepAccount(uid: string, receiptQa = false) {
  // Hosted notices have no owner field to verify. They are outside the synthetic QA contract.
  if (receiptQa && (await firestore.doc(`${PRIVACY_NOTICE_OWNER_COLLECTION}/${uid}`).get()).exists)
    throw deletionPending();
  const tokens = await deleteEstimatorTokens(uid, receiptQa);
  const sharing = await deleteEstimatorSharing(uid, receiptQa);
  const sharedBudgets = await deleteQuery(
    firestore.collection('sharedBudgets').where('ownerUid', '==', uid),
    receiptQa,
  );
  const pushIndexes = await deleteQuery(
    firestore.collection('pushInstallationIndex').where('uid', '==', uid),
    receiptQa,
  );
  const jobs = await deleteQuery(
    firestore.collection('leadNotificationJobs').where('uid', '==', uid),
    receiptQa,
  );
  await firestore.doc(`notificationDeviceCounts/${uid}`).delete();
  // The SDK rejects recursiveDelete if an individual delete permanently fails.
  await firestore.recursiveDelete(firestore.doc(`users/${uid}`));
  return { tokens, ...sharing, sharedBudgets, pushIndexes, jobs };
}

async function deleteAccountForQa(
  uid: string,
  qa: PaymentAccountDeletionQa,
): Promise<DeleteAccountResult> {
  if (
    !(await runPaymentAccountDeletion(
      uid,
      async () => {
        await sweepAccount(uid);
      },
      qa,
    ))
  )
    throw deletionPending();
  return { deleted: true, authUserDeleted: true };
}

// Even with QA off, an in-flight or unknown generation must not be overwritten by the old writer.
async function claimLegacyFence(ref: DocumentReference) {
  const claim = { phase: 'legacy-sweeping', generation: randomUUID() };
  await firestore.runTransaction(
    async (tx) => {
      const current = await tx.get(ref);
      if (current.exists) {
        const state = current.data();
        if (
          state?.phase !== 'legacy-retryable' ||
          typeof state.generation !== 'string' ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(state.generation) ||
          !isDeepStrictEqual(state, { phase: 'legacy-retryable', generation: state.generation })
        )
          throw deletionPending();
        tx.set(ref, claim);
      } else tx.create(ref, claim);
    },
    { maxAttempts: 1 },
  );

  return (sweepFailed: boolean) =>
    firestore.runTransaction(
      async (tx) => {
        if (!isDeepStrictEqual((await tx.get(ref)).data(), claim)) throw deletionPending();
        if (sweepFailed) tx.set(ref, { ...claim, phase: 'legacy-retryable' });
        else tx.delete(ref);
      },
      { maxAttempts: 1 },
    );
}

/** Internal writer; the callable must validate the exact production binding first. */
export async function deleteReceiptAccountData(uid: string): Promise<DeleteAccountResult> {
  const swept = await deleteEnrolledReceiptAccount(uid, () => sweepAccount(uid, true));
  logEvent('info', 'account_deleted', { subject: pseudonym(uid), ...swept, authUserDeleted: true });
  return { deleted: true, authUserDeleted: true };
}

/** BG-014 and the existing DEMO path. This route never writes the QA schema. */
export async function deleteAccountData(uid: string): Promise<DeleteAccountResult> {
  if (isReceiptQaNamespace(uid)) throw deletionPending();
  const finishLegacy = isPaymentDemoRuntime()
    ? await claimLegacyFence(paymentDeletionFence(uid))
    : undefined;
  let swept;
  try {
    swept = await sweepAccount(uid);
  } catch (error) {
    // The local sweep has settled. Preserve the barrier and allow only this known legacy phase to retry.
    await finishLegacy?.(true);
    throw error;
  }

  let authUserDeleted = false;
  try {
    await adminAuth().deleteUser(uid);
    authUserDeleted = true;
  } catch (error) {
    if ((error as { code?: unknown })?.code !== 'auth/user-not-found') throw error;
  }
  await finishLegacy?.(false);
  logEvent('info', 'account_deleted', {
    subject: pseudonym(uid),
    ...swept,
    authUserDeleted,
  });
  return { deleted: true, authUserDeleted };
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function toJson(value: unknown): Json {
  if (value === null || value === undefined) return null;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof DocumentReference) return value.path;
  if (value instanceof GeoPoint) return { latitude: value.latitude, longitude: value.longitude };
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (Array.isArray(value)) return value.map(toJson);
  if (typeof value === 'object') {
    const result: Record<string, Json> = {};
    for (const [key, item] of Object.entries(value)) result[key] = toJson(item);
    return result;
  }
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean')
    return value;
  return String(value);
}

function exportedDocument(snapshot: DocumentSnapshot) {
  const data = { ...(snapshot.data() ?? {}) };
  if (snapshot.ref.parent.id === 'pushDevices')
    for (const field of PRIVATE_DEVICE_FIELDS) delete data[field];
  return { path: snapshot.ref.path, data: toJson(data) };
}

async function collectTree(
  reference: DocumentReference,
  output: ReturnType<typeof exportedDocument>[],
  protectedReceiptPath: string,
) {
  const snapshot = await reference.get();
  if (reference.path === protectedReceiptPath) {
    if (snapshot.exists)
      output.push({
        path: reference.path,
        data: toJson(projectProtectedCreationReceipt(snapshot.data())),
      });
    // This technical document has no exportable descendants, even when it is missing.
    return;
  }
  if (snapshot.exists) output.push(exportedDocument(snapshot));
  for (const collection of await reference.listCollections()) {
    for (const child of await collection.listDocuments())
      await collectTree(child, output, protectedReceiptPath);
  }
}

/** Right of access (art. 15 RGPD): account data as JSON, with private technical fields excluded. */
export async function exportAccountData(uid: string) {
  const documents: ReturnType<typeof exportedDocument>[] = [];
  const accountPath = `users/${uid}`;
  await collectTree(
    firestore.doc(accountPath),
    documents,
    `${accountPath}/protectedBudgetCreation/receipt`,
  );
  const shared = await firestore.collection('sharedBudgets').where('ownerUid', '==', uid).get();
  for (const snapshot of shared.docs) documents.push(exportedDocument(snapshot));
  const link = await firestore.doc(`quoteEstimatorLinks/${uid}`).get();
  if (link.exists) documents.push(exportedDocument(link));
  const slugs = await firestore
    .collection(SHORT_LINK_COLLECTION)
    .where('ownerUid', '==', uid)
    .get();
  for (const snapshot of slugs.docs) documents.push(exportedDocument(snapshot));
  const noticeId = await findOwnerPrivacyNotice(uid);
  if (noticeId) {
    const notice = await firestore.doc(`${PRIVACY_NOTICE_COLLECTION}/${noticeId}`).get();
    if (notice.exists) documents.push(exportedDocument(notice));
  }

  let authRecord: Json = null;
  try {
    const user = await adminAuth().getUser(uid);
    authRecord = {
      uid: user.uid,
      email: user.email ?? null,
      emailVerified: user.emailVerified,
      createdAt: user.metadata.creationTime,
      lastSignInAt: user.metadata.lastSignInTime,
    };
  } catch (error) {
    if ((error as { code?: unknown })?.code !== 'auth/user-not-found') throw error;
  }
  logEvent('info', 'account_exported', { subject: pseudonym(uid), documents: documents.length });
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    account: authRecord,
    documents,
  };
}
