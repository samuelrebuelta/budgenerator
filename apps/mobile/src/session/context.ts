import { createContext, use } from 'react';
import type { AdmittedDeviceSession } from './nativeSessionAuthority';

export type SessionStatus = 'loading' | 'signedOut' | 'signedIn';

export interface Session {
  status: SessionStatus;
  uid: string | null;
  /** Authority held by this render, never inferred from the current SDK user. */
  admitted: AdmittedDeviceSession | null;
  /** The device holds only this account's data (previous account wiped, D3). */
  deviceReady: boolean;
  /** The previous account could not be wiped; the session stays blocked until a retry works. */
  resetError: string | null;
  retryReset: () => void;
  /** Action label for `retryReset`; the save pilot uses it to sign out a foreign account. */
  retryLabel?: string;
}

export const SessionContext = createContext<Session>({
  status: 'loading',
  uid: null,
  admitted: null,
  deviceReady: false,
  resetError: null,
  retryReset: () => undefined,
});

export function useSession(): Session {
  return use(SessionContext);
}
