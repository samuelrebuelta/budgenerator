import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Timestamp } from 'firebase-admin/firestore';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { adminApp, adminAuth, firestore } from '../core/firebase.js';
import { httpsError } from '../core/observability.js';

const PROJECT = 'budgenerator';
const RESERVED_PREFIX = 'bg019-receipt-qa-';
const RESERVED_UID =
  /^bg019-receipt-qa-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ONCE = { maxAttempts: 1 };

export function isReceiptQaNamespace(uid: string) {
  // Never send this namespace to legacy, even if enrollment is missing or in flight.
  return uid.startsWith(RESERVED_PREFIX);
}

export function deletionPending() {
  return new HttpsError('failed-precondition', 'El borrado sigue pendiente.', {
    reason: 'account_deletion_pending',
  });
}

export function requireReceiptDeletionIdentity(uid: string, auth: CallableRequest['auth']) {
  const token = auth?.token;
  if (
    !RESERVED_UID.test(uid) ||
    !token ||
    token.uid !== uid ||
    token.sub !== uid ||
    token.aud !== PROJECT ||
    token.iss !== `https://securetoken.google.com/${PROJECT}` ||
    !token.firebase ||
    token.firebase.tenant !== undefined
  )
    throw deletionPending();
  if (
    !Number.isSafeInteger(token.auth_time) ||
    token.auth_time < 1 ||
    token.auth_time * 1000 > Date.now()
  )
    throw httpsError(
      'unauthenticated',
      'Por seguridad, vuelve a introducir tu contraseña.',
      'recent_login_required',
    );

  // Configuration and the actual handles must agree before the first application-data read.
  // Fail closed on incompatible internals of the locked Firestore SDK; never probe app data.
  try {
    const config: unknown = JSON.parse(process.env.FIREBASE_CONFIG ?? 'null');
    const projectAliases = [process.env.GCLOUD_PROJECT, process.env.GOOGLE_CLOUD_PROJECT].filter(
      (value) => value !== undefined,
    );
    const binding = firestore as unknown as {
      projectId?: string;
      _settings?: Record<string, unknown>;
    };
    const settings = binding._settings;
    if (
      (config as { projectId?: unknown } | null)?.projectId === PROJECT &&
      projectAliases.length > 0 &&
      projectAliases.every((value) => value === PROJECT) &&
      [
        'FIRESTORE_EMULATOR_HOST',
        'FIREBASE_AUTH_EMULATOR_HOST',
        'FUNCTIONS_EMULATOR',
        'FIREBASE_EMULATOR_HUB',
        'FIREBASE_DEBUG_MODE',
        'FIREBASE_DEBUG_FEATURES',
        'GOOGLE_APPLICATION_CREDENTIALS',
        'GOOGLE_CLOUD_UNIVERSE_DOMAIN',
      ].every((name) => process.env[name] === undefined) &&
      adminApp.name === '[DEFAULT]' &&
      adminApp.options.projectId === PROJECT &&
      adminAuth().app === adminApp &&
      binding.projectId === PROJECT &&
      firestore.databaseId === '(default)' &&
      settings &&
      settings.projectId === PROJECT &&
      settings.databaseId === '(default)' &&
      [
        'host',
        'apiEndpoint',
        'servicePath',
        'port',
        'ssl',
        'grpc',
        'credentials',
        'keyFilename',
        'universeDomain',
        'customHeaders',
      ].every((key) => settings[key] === undefined)
    )
      return;
  } catch {
    // Unknown configuration or an unresolved SDK identity is not evidence of PRO.
  }
  throw deletionPending();
}

/** Use only after the callable has bound the reserved UID and both Admin handles. */
export async function deleteEnrolledReceiptAccount<T>(uid: string, sweep: () => Promise<T>) {
  if (!RESERVED_UID.test(uid)) throw deletionPending();
  const scope = firestore.doc(`receiptQaAccess/${uid}`);
  const projectId = `qa-work-${uid}`;
  const grants = scope.collection('projects').limit(2);
  const fenceId = createHash('sha256').update(`bg019-account-deletion:${uid}`).digest('hex');
  const fence = firestore.doc(`paymentAccountDeletionFences/${fenceId}`);
  const generation = randomUUID();
  const claim = { phase: 'receipt-qa-sweeping', generation };
  const revoked = { expiresAt: Timestamp.fromMillis(0), deletionGeneration: generation };

  const readGrant = async (tx: FirebaseFirestore.Transaction) => {
    if ((await tx.get(scope)).exists) throw deletionPending();
    const current = await tx.get(grants);
    if (current.size !== 1 || current.docs[0].id !== projectId) throw deletionPending();
    return current.docs[0];
  };
  await firestore.runTransaction(async (tx) => {
    if ((await tx.get(fence)).exists) throw deletionPending();
    const grant = await readGrant(tx);
    if (Object.keys(grant.data()).length !== 1 || !(grant.get('expiresAt') instanceof Timestamp))
      throw deletionPending();
    tx.create(fence, claim);
    tx.update(grant.ref, revoked, { lastUpdateTime: grant.updateTime });
  }, ONCE);

  const readClaim = async (tx: FirebaseFirestore.Transaction, version?: Timestamp) => {
    const current = await tx.get(fence);
    const grant = await readGrant(tx);
    const now = current.updateTime;
    if (
      !now ||
      !current.createTime?.isEqual(now) ||
      (version && !now.isEqual(version)) ||
      !grant.updateTime.isEqual(now) ||
      !isDeepStrictEqual(current.data(), claim) ||
      !isDeepStrictEqual(grant.data(), revoked)
    )
      throw deletionPending();
    return { version: now, grant };
  };
  const { version } = await firestore.runTransaction(readClaim, ONCE);
  const swept = await sweep();
  await firestore.runTransaction((tx) => readClaim(tx, version), ONCE);
  // Auth is not transactional with Firestore. No UID reuse and no parallel Auth Admin writer.
  // Only an acknowledged delete authorizes the following Firestore CAS (not user-not-found).
  await adminAuth().deleteUser(uid);
  await firestore.runTransaction(async (tx) => {
    const { grant } = await readClaim(tx, version);
    tx.delete(grant.ref, { lastUpdateTime: version });
    tx.update(fence, { phase: 'receipt-qa-deleted' }, { lastUpdateTime: version });
  }, ONCE);
  return swept;
}
