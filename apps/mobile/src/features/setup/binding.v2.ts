import { DEMO_STARTER_DATASET_V2 } from '@bg/domain/catalog/starter/demoCatalogV2';
import { bindDemoSetup } from './bindDemoSetup';

export const getSetupBinding = bindDemoSetup('v2', DEMO_STARTER_DATASET_V2);
