import { useSyncExternalStore } from 'react';
import type { User } from 'firebase/auth';
import { needsSetup, setupCohort } from '@bg/app-core/setupEligibility';
import { isEmptyBudgetHistory } from '@bg/app-core/budgetConsultation';
import { createSetupStore } from '@bg/app-core/stores/setup';
import {
  buildStarterCatalog,
  type StarterSelection,
} from '@bg/domain/catalog/starter/buildStarterCatalog';
import { DEMO_SETUP_AUTO_FROM_UTC } from '@bg/domain/catalog/starter/version';
import { useAuthStore } from '@/entities/auth';
import { useBudgetStore } from '@/entities/budget';
import { fetchCatalog, useCatalogStore } from '@/entities/catalog';
import { applySetupProfile, fetchProfile, skipSetup } from '@/entities/profile';
import { isBrowserDisconnected, useNetworkStore } from '@/shared/model/network';
import { isSessionCurrent, sessionRevision, withTimeout } from '@/shared/model/session';
import { setupDraftStorage } from '@/shared/platform';
import { budgetConsultationEnabled } from '@/shared/firebase/legacyBudgetDemo';
import { readStarterDataset } from './dataset';

export const setupDataset = readStarterDataset();
export function setupProposal(selection: StarterSelection) {
  return setupDataset && selection.tradeIds.length
    ? buildStarterCatalog(selection, setupDataset)
    : null;
}
const online = () => useNetworkStore.getState().online && !isBrowserDisconnected();

export const webSetup = setupDataset
  ? createSetupStore({
      dataset: setupDataset,
      drafts: setupDraftStorage,
      catalog: useCatalogStore.getState(),
      profile: { fetchProfile, skipSetup },
      applySetupProfile,
      online,
    })
  : null;

const subscribeDisabled = () => () => {};
const disabledState = () => null;

export function useSetupStore() {
  return useSyncExternalStore(
    webSetup?.store.subscribe ?? subscribeDisabled,
    webSetup?.store.getState ?? disabledState,
  );
}

export function webSetupCohort(user: User) {
  return setupCohort(
    user.metadata?.creationTime,
    setupDataset?.kind === 'demo' ? DEMO_SETUP_AUTO_FROM_UTC : null,
  );
}

export type SetupAccess = 'eligible' | 'ineligible' | 'settled' | 'unavailable';

/** Never infer an account's cohort or the contents of its catalog from cached store state. */
export async function checkSetupAccess(user: User): Promise<SetupAccess> {
  const cohort = webSetupCohort(user);
  if (cohort !== 'new') return 'ineligible';
  if (budgetConsultationEnabled && !isEmptyBudgetHistory(useBudgetStore.getState()))
    return 'ineligible';
  const { uid } = user;
  const revision = sessionRevision();
  const assertCurrent = () => {
    if (!isSessionCurrent(uid, revision) || useAuthStore.getState().user?.uid !== uid || !online())
      throw new Error('La comprobación del asistente ya no está activa.');
  };
  try {
    assertCurrent();
    const [profile, catalog] = await withTimeout(
      Promise.all([
        fetchProfile(uid, 'server', assertCurrent),
        fetchCatalog(uid, 'server', assertCurrent),
      ]),
      5000,
    );
    assertCurrent();
    if (profile?.setup) return 'settled';
    if (!catalog) return 'unavailable';
    return needsSetup({ cohort, source: 'server', profile, catalog }) ? 'eligible' : 'ineligible';
  } catch {
    return 'unavailable';
  }
}

// Offline exit dismisses automatic entry for this session, not the persisted draft.
let deferredSession: number | null = null;

export function deferAutomaticSetup() {
  deferredSession = sessionRevision();
}

export function isAutomaticSetupDeferred() {
  return deferredSession === sessionRevision();
}
