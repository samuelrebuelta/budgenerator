import * as Haptics from 'expo-haptics';
import { allowSavedMutation } from '../budgets/offline';

/** Keep the same BG-012 warning as other native editors, before a saved change. */
export function allowMenuMutation() {
  if (allowSavedMutation()) return true;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  return false;
}
