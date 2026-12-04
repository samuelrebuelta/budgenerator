type BuildEnv = Record<string, string | boolean | undefined>;

export function assertStarterRelease(input: {
  mode: string;
  projectId?: unknown;
  usesEmulators?: unknown;
  manifest?: unknown;
  contentDigest?: unknown;
}): void;

export function validateWebStarterRelease(env: BuildEnv): 'off' | 'demo';
export function validateStarterDeploy(env: BuildEnv): 'off';
