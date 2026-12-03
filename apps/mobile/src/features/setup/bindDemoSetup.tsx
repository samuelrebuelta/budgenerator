import { DEMO_SETUP_AUTO_FROM_UTC, type StarterDataset } from '@bg/domain/catalog/starter/version';
import { createSetupStore } from '@bg/app-core/stores/setup';
import { canUseSetupDemo } from '../../platform/setupEnvironment';
import type { SetupBinding } from './binding';
import { SetupWizard } from './SetupWizard';

export function bindDemoSetup(edition: 'v1' | 'v2', dataset: StarterDataset) {
  const binding: SetupBinding = {
    autoFromUtc: DEMO_SETUP_AUTO_FROM_UTC,
    dataset,
    Wizard: (props) => <SetupWizard {...props} dataset={dataset} />,
    createStore: (options) => createSetupStore({ ...options, dataset }),
  };
  return () => (canUseSetupDemo(edition) ? binding : null);
}
