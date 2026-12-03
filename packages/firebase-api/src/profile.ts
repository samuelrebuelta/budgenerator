import type { CompanyProfile } from '@bg/domain/types';
import { chapterSlots } from '@bg/domain/construction-document';
import { catalogDocumentRef } from './catalogDocument.js';
import {
  runGuarded,
  unguardedMutation,
  type FirestoreLike,
  type FirestoreSdk,
  type MutationGuard,
  type TransactionLike,
} from './firestorePort.js';
import {
  readContentInTransaction,
  RevisionConflictError,
  type StoredRoot,
} from './storedDocument.js';

export interface ProfileRepositoryOptions {
  sdk: FirestoreSdk;
  database: FirestoreLike;
  guardMutation?: MutationGuard;
}

const profileDoc = (sdk: FirestoreSdk, database: FirestoreLike, uid: string) =>
  sdk.doc(database, 'users', uid, 'profile', 'data');
const legacyProfileDoc = (sdk: FirestoreSdk, database: FirestoreLike, uid: string) =>
  sdk.doc(database, 'users', uid, 'settings', 'profile');

export const PROFILE_BUSINESS_FIELDS = [
  'name',
  'cif',
  'address',
  'phone',
  'email',
  'privacyPolicyUrl',
  'logo',
] as const satisfies readonly (keyof CompanyProfile)[];

export async function readProfileInTransaction(
  sdk: FirestoreSdk,
  database: FirestoreLike,
  transaction: TransactionLike,
  uid: string,
  assertCurrent?: () => void,
) {
  const ref = profileDoc(sdk, database, uid);
  assertCurrent?.();
  const canonical = await transaction.get(ref);
  assertCurrent?.();
  if (canonical.exists()) return { ref, exists: true, profile: canonical.data() as CompanyProfile };
  const legacy = await transaction.get(legacyProfileDoc(sdk, database, uid));
  assertCurrent?.();
  return {
    ref,
    exists: false,
    profile: legacy.exists() ? (legacy.data() as CompanyProfile) : null,
  };
}

/** Company profile of `users/{uid}/profile/data`, copying the legacy location on ordinary reads. */
export function createProfileRepository({
  sdk,
  database,
  guardMutation = unguardedMutation,
}: ProfileRepositoryOptions) {
  async function fetchProfile(
    uid: string,
    source: 'default' | 'server' = 'default',
    assertCurrent?: () => void,
  ): Promise<CompanyProfile | null> {
    const read = async (ref: ReturnType<typeof profileDoc>) => {
      assertCurrent?.();
      const snap = await (source === 'server' ? sdk.getDocFromServer(ref) : sdk.getDoc(ref));
      assertCurrent?.();
      if (source === 'server' && (snap.metadata?.fromCache || snap.metadata?.hasPendingWrites))
        throw new Error('No se ha podido confirmar el perfil en el servidor.');
      return snap;
    };
    const snap = await read(profileDoc(sdk, database, uid));
    if (snap.exists()) return snap.data() as CompanyProfile;

    const legacy = await read(legacyProfileDoc(sdk, database, uid));
    if (!legacy.exists()) return null;
    if (source === 'server') return legacy.data() as CompanyProfile;
    return sdk.runTransaction(database, async (transaction) => {
      const current = await readProfileInTransaction(
        sdk,
        database,
        transaction,
        uid,
        assertCurrent,
      );
      assertCurrent?.();
      // The legacy location is read-only in Rules. Never overwrite a concurrent canonical write.
      if (!current.exists && current.profile) transaction.set(current.ref, current.profile);
      return current.profile;
    });
  }

  async function saveProfile(
    uid: string,
    patch: Partial<CompanyProfile>,
    { assertCurrent, initialEmail }: { assertCurrent?: () => void; initialEmail?: string } = {},
  ) {
    const fields = Object.fromEntries(
      PROFILE_BUSINESS_FIELDS.flatMap((key) => {
        const value = patch[key];
        return value === undefined ? [] : [[key, value]];
      }),
    );
    if (!Object.keys(fields).length) return;
    await runGuarded(guardMutation, () => {
      assertCurrent?.();
      return sdk.runTransaction(database, async (transaction) => {
        const current = await readProfileInTransaction(
          sdk,
          database,
          transaction,
          uid,
          assertCurrent,
        );
        assertCurrent?.();
        // The account email is read-only in the client. Initialize it only if the logical
        // profile has no contact yet, never replacing a saved (possibly legacy) email.
        const changes =
          initialEmail && current.profile?.email === undefined
            ? { email: initialEmail, ...fields }
            : fields;
        if (current.exists) transaction.update(current.ref, changes);
        else transaction.set(current.ref, { ...current.profile, ...changes });
      });
    });
  }

  function skipSetup(
    uid: string,
    isCurrent = () => true,
    expectedRevision?: number,
  ): Promise<'skipped' | 'already-settled'> {
    const assertCurrent = () => {
      if (!isCurrent()) throw new Error('La sesión del perfil ya no está activa.');
    };
    return runGuarded(guardMutation, () => {
      assertCurrent();
      return sdk.runTransaction(database, async (transaction) => {
        const current = await readProfileInTransaction(
          sdk,
          database,
          transaction,
          uid,
          assertCurrent,
        );
        assertCurrent();
        if (current.profile?.setup) return 'already-settled';

        // Reading the root and content in the same transaction makes a concurrent catalog
        // edit invalidate this attempt, including edits from another tab after the preview.
        const catalogRef = catalogDocumentRef(sdk, database, uid);
        const snap = await transaction.get(catalogRef);
        assertCurrent();
        if (!snap.exists()) throw new RevisionConflictError();
        const root = snap.data() as StoredRoot;
        if (
          root.kind !== 'catalog' ||
          (expectedRevision !== undefined && root.revision !== expectedRevision)
        )
          throw new RevisionConflictError();
        const document = await readContentInTransaction(
          sdk,
          transaction,
          catalogRef,
          root,
          assertCurrent,
        );
        assertCurrent();
        if (chapterSlots(document).some(({ items }) => items.length))
          throw new RevisionConflictError();

        const patch = { setup: { status: 'skipped' } };
        if (current.exists) transaction.update(current.ref, patch);
        else transaction.set(current.ref, { ...current.profile, ...patch });
        return 'skipped';
      });
    });
  }

  return { fetchProfile, saveProfile, skipSetup };
}

export type ProfileRepository = ReturnType<typeof createProfileRepository>;
