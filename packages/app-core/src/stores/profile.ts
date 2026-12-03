import { createStore } from 'zustand/vanilla';
import type { CompanyProfile } from '@bg/domain/types';
import { PROFILE_BUSINESS_FIELDS, type ProfileRepository } from '@bg/firebase-api/profile';
import type { ImageNormalizer } from '../ports.js';
import { WriteQueue } from '../writeQueue.js';
import { registerOfflineStore } from '../offlineStateCache.js';
import { withTimeout, isSessionCurrent, sessionRevision, sessionUid } from '../session.js';
import { networkStore } from '../network.js';

const EMPTY_PROFILE: CompanyProfile = {
  name: '',
  cif: '',
  address: '',
  phone: '',
  email: '',
};

export interface ProfileState<TImage> {
  profile: CompanyProfile;
  loaded: boolean;
  dirty: boolean;
  /** null + dirty is an older snapshot whose edited fields cannot be inferred. */
  draftPatch: Partial<CompanyProfile> | null;
  loadProfile: (uid: string, authEmail?: string) => Promise<void>;
  updateProfile: (patch: Partial<CompanyProfile>) => void;
  saveProfile: () => Promise<void>;
  /** Returns true only if this confirmation replaced the legacy draft. */
  discardLegacyDraftAndReload: () => Promise<boolean>;
  uploadLogo: (image: TImage) => Promise<void>;
  removeLogo: () => Promise<void>;
}

export function hasLegacyProfileDraft({
  dirty,
  draftPatch,
}: Pick<ProfileState<unknown>, 'dirty' | 'draftPatch'>) {
  return dirty && draftPatch == null;
}

export interface ProfileStoreOptions<TImage> {
  repository: Pick<ProfileRepository, 'fetchProfile' | 'saveProfile'>;
  /** Resizes and encodes the picked logo (web: canvas, mobile: expo-image-manipulator). */
  normalizeLogo: ImageNormalizer<TImage>;
}

/** Company profile with a draft that survives refreshes until it is saved. */
export function createProfileStore<TImage>({
  repository,
  normalizeLogo,
}: ProfileStoreOptions<TImage>) {
  const getUid = sessionUid;
  let publication = 0;
  let activeDiscard: symbol | undefined;
  let signedInEmail: string | undefined;
  type Generations = Partial<Record<(typeof PROFILE_BUSINESS_FIELDS)[number], number>>;
  let generation = 0;
  let edited: Generations = {};
  let acknowledged: Generations = {};
  const writes = new WriteQueue<{
    patch: Partial<CompanyProfile>;
    generations: Generations;
    revision: number;
    initialEmail?: string;
  }>('profile:', async (uid, { patch, generations, revision, initialEmail }) => {
    const current = () => isSessionCurrent(uid, revision);
    if (!current()) return;
    const pending = store.getState().draftPatch;
    const changes: Partial<CompanyProfile> = {};
    // A newer draft may still contain this field, but that does not make an older queued
    // generation eligible to send again after it has already been acknowledged.
    for (const key of PROFILE_BUSINESS_FIELDS) {
      if (
        pending?.[key] !== undefined &&
        patch[key] !== undefined &&
        (generations[key] ?? 0) > (acknowledged[key] ?? -1)
      )
        changes[key] = patch[key];
    }
    if (!Object.keys(changes).length) return;
    await repository.saveProfile(uid, changes, {
      assertCurrent: () => {
        if (!current()) throw new Error('La sesión del perfil ya no está activa.');
      },
      initialEmail,
    });
    if (!current()) return;
    const pendingAfterSave = store.getState().draftPatch;
    if (!pendingAfterSave) return;
    const remaining = { ...pendingAfterSave };
    for (const key of PROFILE_BUSINESS_FIELDS) {
      if (changes[key] === undefined) continue;
      const sent = generations[key] ?? 0;
      acknowledged[key] = sent;
      if ((edited[key] ?? 0) === sent) delete remaining[key];
    }
    store.setState({ draftPatch: remaining, dirty: Object.keys(remaining).length > 0 });
  });

  const store = createStore<ProfileState<TImage>>()((set, get) => ({
    profile: { ...EMPTY_PROFILE },
    loaded: false,
    dirty: false,
    draftPatch: null,

    loadProfile: async (uid, authEmail?: string) => {
      const revision = sessionRevision();
      const current = () => isSessionCurrent(uid, revision);
      if (!current()) return;
      signedInEmail = authEmail;
      if (get().dirty) {
        set({ loaded: true });
        return;
      }
      const startedAt = publication;
      let data: CompanyProfile | null;
      try {
        data = await repository.fetchProfile(uid, 'default', () => {
          if (!current()) throw new Error('La sesión del perfil ya no está activa.');
        });
      } catch (error) {
        if (current()) throw error;
        return;
      }
      if (!current() || startedAt !== publication) return;
      if (get().dirty) {
        set({ loaded: true });
        return;
      }
      const profile = { ...EMPTY_PROFILE, ...data, email: data?.email ?? authEmail ?? '' };
      set({ profile, loaded: true });
    },

    updateProfile: (patch) => {
      const { profile, draftPatch, dirty } = get();
      const changes: Partial<CompanyProfile> = {};
      for (const key of PROFILE_BUSINESS_FIELDS) {
        if (patch[key] !== undefined && patch[key] !== profile[key]) {
          changes[key] = patch[key];
          edited[key] = ++generation;
        }
      }
      if (Object.keys(changes).length)
        set({
          profile: { ...profile, ...changes },
          draftPatch: dirty && !draftPatch ? null : { ...draftPatch, ...changes },
          dirty: true,
        });
    },

    saveProfile: async () => {
      const uid = getUid();
      if (!uid) return;
      const revision = sessionRevision();
      const { draftPatch, dirty } = get();
      if (dirty && !draftPatch)
        throw new Error(
          'El borrador anterior sigue guardado en este dispositivo. Puedes descartarlo y cargar el perfil guardado desde Mi empresa.',
        );
      if (!draftPatch || !Object.keys(draftPatch).length) return;
      writes.schedule(uid, {
        patch: draftPatch,
        generations: { ...edited },
        revision,
        initialEmail: signedInEmail,
      });
      try {
        await withTimeout(writes.flush());
      } catch (error) {
        if (isSessionCurrent(uid, revision)) throw error;
      }
    },

    discardLegacyDraftAndReload: async () => {
      const uid = getUid();
      const revision = sessionRevision();
      const draft = get();
      if (!uid || activeDiscard || !hasLegacyProfileDraft(draft)) return false;
      const { recoveryVersion } = networkStore.getState();
      const assertOnline = () => {
        const network = networkStore.getState();
        if (!network.online || network.recoveryVersion !== recoveryVersion)
          throw new Error('Necesitas una conexión estable para cargar el perfil guardado.');
      };
      assertOnline();
      const attempt = Symbol('discardLegacyDraft');
      activeDiscard = attempt;
      const current = () => activeDiscard === attempt && isSessionCurrent(uid, revision);
      try {
        const saved = await withTimeout(
          repository.fetchProfile(uid, 'server', () => {
            if (!current()) throw new Error('La sesión del perfil ya no está activa.');
            assertOnline();
          }),
        );
        if (!current()) return false;
        assertOnline();
        if (!hasLegacyProfileDraft(get()) || get().profile !== draft.profile)
          throw new Error(
            'El borrador cambió mientras se cargaba el perfil. Revisa los cambios y vuelve a confirmar.',
          );
        publication++;
        set({
          profile: { ...EMPTY_PROFILE, ...saved },
          loaded: true,
          dirty: false,
          draftPatch: null,
        });
        return true;
      } catch (error) {
        if (!current()) return false;
        throw error;
      } finally {
        if (activeDiscard === attempt) activeDiscard = undefined;
      }
    },

    uploadLogo: async (image) => {
      const uid = getUid();
      if (!uid) return;
      const revision = sessionRevision();
      const dataUrl = await normalizeLogo(image);
      if (!isSessionCurrent(uid, revision)) return;
      get().updateProfile({ logo: dataUrl });
      await get().saveProfile();
    },

    removeLogo: async () => {
      const uid = getUid();
      if (!uid) return;
      get().updateProfile({ logo: '' });
      await get().saveProfile();
    },
  }));

  registerOfflineStore('profile', store, getUid, (state) => ({
    profile: state.profile,
    loaded: state.loaded,
    dirty: state.dirty,
    draftPatch: state.draftPatch,
  }));

  return {
    store,
    applySetupProfile(uid: string, revision: number, profile: Partial<CompanyProfile>) {
      if (!isSessionCurrent(uid, revision)) return;
      publication++;
      const current = store.getState();
      if (!current.loaded && !current.dirty) {
        store.setState({
          profile: {
            ...EMPTY_PROFILE,
            ...profile,
            email: profile.email ?? signedInEmail ?? '',
          },
          loaded: true,
        });
        return;
      }
      // Only setup-owned changes: a delayed reply must not replace a more recent business edit
      // or undo a decision from another request in the same session.
      const { setup, trades, name } = current.profile;
      const nameIsDirty = hasLegacyProfileDraft(current) || current.draftPatch?.name !== undefined;
      const next = {
        ...current.profile,
        ...(!nameIsDirty && !name.trim() && profile.name ? { name: profile.name } : {}),
        ...(setup?.status !== 'completed' && profile.setup ? { setup: profile.setup } : {}),
        ...(profile.trades ? { trades: [...new Set([...(trades ?? []), ...profile.trades])] } : {}),
      };
      store.setState({ profile: next, loaded: true });
    },
    reset() {
      writes.clear();
      activeDiscard = undefined;
      signedInEmail = undefined;
      edited = {};
      acknowledged = {};
      store.setState({
        profile: { ...EMPTY_PROFILE },
        loaded: false,
        dirty: false,
        draftPatch: null,
      });
    },
  };
}
