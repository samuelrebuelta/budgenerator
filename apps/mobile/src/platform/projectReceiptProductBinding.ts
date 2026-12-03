import { getAuth } from '@react-native-firebase/auth';
import type { ProjectReceiptScope } from '@bg/app-core/projectReceiptBinding';
import { isSessionCurrent } from '@bg/app-core/session';
import {
  nativeSessionAuthority,
  type AdmittedDeviceSession,
} from '../session/nativeSessionAuthority';
import { isLocalProjectReceiptsEnabled, isProductionProjectReceiptsRuntime } from './firebase';
import { projectReceiptProductMetadata } from './projectReceiptProductMetadata';

export type NativeReceiptScope = ProjectReceiptScope & { readonly actor: AdmittedDeviceSession };

// Match receiptQaScope in the separate Rules candidate, but never treat shape as opt-in.
const qaUid =
  /^bg019-receipt-qa-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function matchesApprovedPair(uid: string, projectId: string) {
  const metadata = projectReceiptProductMetadata;
  return (
    typeof metadata === 'object' &&
    metadata !== null &&
    Object.keys(metadata).length === 2 &&
    Object.hasOwn(metadata, 'uid') &&
    Object.hasOwn(metadata, 'projectId') &&
    metadata.uid === uid &&
    metadata.projectId === projectId &&
    qaUid.test(uid) &&
    projectId === `qa-work-${uid}`
  );
}

/** UI eligibility only, never a grant or evidence of access to the server history. */
export function isNativeProjectReceiptScopeCurrent({
  actor,
  uid,
  revision,
  projectId,
}: NativeReceiptScope) {
  if (
    actor.uid !== uid ||
    !nativeSessionAuthority.isAdmitted(actor) ||
    !isSessionCurrent(uid, revision)
  )
    return false;
  if (isLocalProjectReceiptsEnabled()) return getAuth().currentUser?.uid === uid;
  if (!matchesApprovedPair(uid, projectId) || !isProductionProjectReceiptsRuntime()) return false;

  const auth = getAuth();
  const user = auth.currentUser;
  return auth.emulatorConfig === null && user?.uid === uid && user.tenantId === null;
}
