import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';

const listeners = new Set<() => void>();
let reduced = true;
let stopWatching: (() => void) | undefined;

function watch() {
  let active = true;
  let receivedEvent = false;
  const update = (value: boolean) => {
    if (!active || value === reduced) return;
    reduced = value;
    listeners.forEach((listener) => listener());
  };
  const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
    receivedEvent = true;
    update(value);
  });
  void Promise.resolve()
    .then(() => AccessibilityInfo.isReduceMotionEnabled())
    .then((value) => {
      if (!receivedEvent && typeof value === 'boolean') update(value);
    })
    .catch(() => undefined);

  return () => {
    active = false;
    subscription.remove();
    reduced = true;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  stopWatching ??= watch();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stopWatching?.();
      stopWatching = undefined;
    }
  };
}

const getSnapshot = () => reduced;

/** One native subscription, and no custom motion until the preference is known. */
export function useReduceMotion() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
