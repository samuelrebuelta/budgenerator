import type { ComponentType } from 'react';
import type { Href } from 'expo-router';
import type { StarterDataset } from '@bg/domain/catalog/starter/version';
import type { createSetupStore, SetupStoreOptions } from '@bg/app-core/stores/setup';

export interface SetupWizardProps {
  uid: string;
  mode: 'onboarding' | 'manual';
  onExit: (destination?: Href) => void;
}

export interface SetupBinding {
  autoFromUtc: string;
  dataset: StarterDataset;
  Wizard: ComponentType<SetupWizardProps>;
  createStore: (options: Omit<SetupStoreOptions, 'dataset'>) => ReturnType<typeof createSetupStore>;
}

/** Safe by construction: Metro only substitutes the demo module for authorized local QA. */
export function getSetupBinding(): SetupBinding | null {
  return null;
}
