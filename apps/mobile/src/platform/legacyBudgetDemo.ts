import { getApp } from '@react-native-firebase/app';
import { Platform } from 'react-native';
import { LEGACY_BUDGET_DEMO_PROJECT } from '@bg/app-core/budgetConsultation';
import { isLocalSetupEmulator } from '../../setup-release.cjs';
import { EMULATOR_PORTS, emulatorHost } from './firebase';
import { appVariant } from './variant';

export function isBudgetConsultationDemo() {
  if (
    process.env.EXPO_PUBLIC_BG020_LEGACY_DEMO !== 'true' ||
    appVariant !== 'development' ||
    getApp().options.projectId !== LEGACY_BUDGET_DEMO_PROJECT
  )
    return false;
  const host = emulatorHost();
  const loopback = Platform.OS === 'ios' && host === 'localhost' ? '127.0.0.1' : host;
  return isLocalSetupEmulator(Platform.OS, loopback, Object.values(EMULATOR_PORTS));
}
