import { getApp } from '@react-native-firebase/app';
import { hasLocalSetupConfiguration, initFirebase, isEmbeddedSetupRuntime } from './firebase';

/** Admission policy, not an assertion that the native SDK actually applied the endpoints. */
export function canUseSetupDemo(edition?: 'v1' | 'v2') {
  if (!isEmbeddedSetupRuntime() || !hasLocalSetupConfiguration(getApp().options.projectId, edition))
    return false;
  initFirebase();
  return true;
}
