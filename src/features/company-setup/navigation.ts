import type { SetupDraft } from '@bg/app-core/stores/setup';

export type SetupStep = SetupDraft['step'];

export function setupEntry(search: string) {
  const query = new URLSearchParams(search);
  const manual = query.get('mode') === 'manual';
  const from = query.get('from');
  return {
    mode: manual ? ('manual' as const) : ('onboarding' as const),
    returnTo:
      manual && from === 'catalog' ? '/catalog' : manual && from === 'help' ? '/help' : '/budgets',
  };
}

/** Only local browser history requests a step; query parameters are never progress. */
export function resolveSetupStep(
  mode: SetupDraft['mode'],
  saved: SetupStep,
  hasTrades: boolean,
  historyStep: unknown,
): SetupStep {
  const step =
    historyStep === 'welcome' || historyStep === 'trades' || historyStep === 'review'
      ? historyStep
      : saved;
  if (step === 'review' && (!hasTrades || saved === 'welcome')) return 'trades';
  return step === 'welcome' && mode === 'manual' ? 'trades' : step;
}
