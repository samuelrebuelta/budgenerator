import { DEMO_STARTER_DATASET } from '@bg/domain/catalog/starter/demoCatalog';
import { bindDemoSetup } from './bindDemoSetup';

export const getSetupBinding = bindDemoSetup('v1', DEMO_STARTER_DATASET);
