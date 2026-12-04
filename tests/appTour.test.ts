import { expect, it } from 'vitest';
import {
  consumeAfterSetupTourPending,
  isAfterSetupTourPending,
  isWelcomeTourPending,
  markAfterSetupTourPending,
  markWelcomeTourComplete,
  markWelcomeTourPending,
} from '../src/features/app-tour/model';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

it('starts the welcome tour only for a pending, not-yet-completed account', () => {
  const session = memoryStorage();
  const local = memoryStorage();
  markWelcomeTourPending('new-user', session);

  expect(isWelcomeTourPending('new-user', session, local)).toBe(true);
  expect(isWelcomeTourPending('existing-user', session, local)).toBe(false);

  markWelcomeTourComplete('new-user', session, local);
  expect(isWelcomeTourPending('new-user', session, local)).toBe(false);
  expect(session.length).toBe(0);
});

it('still reads the session marker if persistent storage is blocked', () => {
  const session = memoryStorage();
  markWelcomeTourPending('session-user', session);
  markWelcomeTourPending('other-user', memoryStorage());
  const blockedLocal = {
    getItem: () => {
      throw new Error('storage blocked');
    },
  };

  expect(isWelcomeTourPending('session-user', session, blockedLocal)).toBe(true);
});

it('keeps the after-setup marker scoped to its UID and invisible to the legacy tour', () => {
  const session = memoryStorage();
  markAfterSetupTourPending('setup-user', session);

  expect(isAfterSetupTourPending('setup-user', session)).toBe(true);
  expect(isAfterSetupTourPending('other-user', session)).toBe(false);
  expect(isWelcomeTourPending('setup-user', session, memoryStorage())).toBe(false);
});

it('replaces only a legacy marker of the same UID when setup arms the new variant', () => {
  const session = memoryStorage();
  const local = memoryStorage();
  markWelcomeTourPending('setup-user', session);
  markAfterSetupTourPending('setup-user', session);
  expect(isWelcomeTourPending('setup-user', session, local)).toBe(false);

  markWelcomeTourPending('other-user', session);
  markAfterSetupTourPending('setup-user', session);
  expect(isWelcomeTourPending('other-user', session, local)).toBe(true);
});

it('consumes only the visiting UID once, without losing either pending account', () => {
  const session = memoryStorage();
  markAfterSetupTourPending('first', session);
  markAfterSetupTourPending('second', session);
  expect(consumeAfterSetupTourPending('unrelated', session)).toBe(false);
  expect(consumeAfterSetupTourPending('first', session)).toBe(true);
  expect(consumeAfterSetupTourPending('first', session)).toBe(false);
  expect(isAfterSetupTourPending('second', session)).toBe(true);
  expect(consumeAfterSetupTourPending('second', memoryStorage())).toBe(false);
  expect(consumeAfterSetupTourPending('second', session)).toBe(true);
});
