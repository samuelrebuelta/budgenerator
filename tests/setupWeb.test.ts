import { describe, expect, it } from 'vitest';
import { resolveSetupStep, setupEntry } from '@/features/company-setup/navigation';

describe('web setup navigation', () => {
  it('setup_step_query_never_skips_validation', () => {
    expect(setupEntry('?step=review&uid=another&from=https://example.test')).toEqual({
      mode: 'onboarding',
      returnTo: '/budgets',
    });
    expect(resolveSetupStep('onboarding', 'welcome', false, null)).toBe('welcome');
    expect(resolveSetupStep('onboarding', 'review', false, 'review')).toBe('trades');
    expect(resolveSetupStep('onboarding', 'review', true, 'welcome')).toBe('welcome');
  });

  it('only accepts safe return destinations and never shows a manual welcome', () => {
    expect(setupEntry('?mode=manual&from=catalog')).toEqual({
      mode: 'manual',
      returnTo: '/catalog',
    });
    expect(setupEntry('?mode=manual&from=//example.test').returnTo).toBe('/budgets');
    expect(resolveSetupStep('manual', 'welcome', false, 'welcome')).toBe('trades');
  });
});
