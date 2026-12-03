export type StarterRelease =
  | { mode: 'off' }
  | { mode: 'demo'; projectId: string; edition: 'v1' | 'v2'; ports: readonly number[] };
export function assertStarterRelease(env: Record<string, string | undefined>): StarterRelease;
export function isLocalSetupEmulator(os: string, host: string, ports: readonly number[]): boolean;
