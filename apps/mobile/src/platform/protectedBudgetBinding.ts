import { createContext, use, useSyncExternalStore } from 'react';
import type { ProtectedBudgetDraftStorage } from '@bg/app-core/stores/protectedBudgetDraft';
import type { MutationGuard } from '@bg/firebase-api/firestorePort';
import type { ProtectedBudgetCreationBinding } from '@bg/firebase-api/protectedBudgetCreation';

export interface ProtectedBudgetDependencies {
  transport: ProtectedBudgetCreationBinding;
  storage: ProtectedBudgetDraftStorage;
  guardMutation?: MutationGuard;
  readAccess(): Readonly<{ read: boolean; write: boolean }>;
  /** Synchronously notifies on each transition, including OFF→ON within one render. */
  subscribeAccess(listener: () => void): () => void;
}

// No native transport, callable names or storage are installed by default.
const Context = createContext<ProtectedBudgetDependencies | undefined>(undefined);
export const ProtectedBudgetBinding = Context.Provider;

function off() {
  return false;
}

function subscribeOff() {
  return () => {};
}

export function useProtectedBudgetBinding() {
  const binding = use(Context);
  const enabled = useSyncExternalStore(
    binding?.subscribeAccess ?? subscribeOff,
    binding ? () => binding.readAccess().read === true : off,
  );
  return enabled ? binding : undefined;
}

export function useProtectedBudgetWriteAccess(binding: ProtectedBudgetDependencies) {
  return useSyncExternalStore(binding.subscribeAccess, () => binding.readAccess().write === true);
}
