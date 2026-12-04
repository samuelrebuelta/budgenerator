import { useSyncExternalStore } from 'react';
import { isLocalPaymentDemoConnected } from './firebase';

let enabled = false;
const listeners = new Set<() => void>();

export function isLocalPaymentsEnabled() {
  return enabled && isLocalPaymentDemoConnected();
}

/** Local QA opt-in: bootstrap supplies the raw Expo flag after Firebase binds the emulators. */
export function configureLocalPaymentsDemo(optIn: string | undefined) {
  const next = optIn === 'demo-bg019-payments' && isLocalPaymentDemoConnected();
  if (next === enabled) return;
  enabled = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLocalPaymentsEnabled() {
  return useSyncExternalStore(subscribe, isLocalPaymentsEnabled);
}
