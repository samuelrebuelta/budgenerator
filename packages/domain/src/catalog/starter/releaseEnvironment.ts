export function isStarterDemoEnvironment({
  projectId,
  usesEmulators,
  expectedProjectId = projectId,
}: {
  projectId: string | undefined;
  usesEmulators: boolean;
  expectedProjectId?: string;
}): boolean {
  return (
    usesEmulators === true &&
    typeof projectId === 'string' &&
    /^demo-[a-z0-9][a-z0-9-]*$/.test(projectId) &&
    projectId === expectedProjectId
  );
}

export function resolveStarterDemoEdition(mode: unknown, edition: unknown): 'v1' | 'v2' | null {
  if (edition === undefined) return mode === 'demo' ? 'v1' : null;
  if (mode === 'demo' && (edition === 'v1' || edition === 'v2')) return edition;
  throw new Error('BG-015: VITE_STARTER_DEMO_EDITION solo admite v1 o v2 en modo demo.');
}
