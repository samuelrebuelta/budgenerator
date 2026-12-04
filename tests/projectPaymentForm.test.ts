import { expect, it } from 'vitest';
import {
  isPaymentDemoEnabled,
  formatPaymentCents,
} from '@/pages/project-detail/projectPaymentForm';

it('keeps the last cent visible at the safe integer limit', () => {
  expect(formatPaymentCents(Number.MAX_SAFE_INTEGER)).toMatch(/,91\s€$/);
});

it('requires the explicit flag, dedicated demo project, emulator and loopback', () => {
  const local = {
    flag: 'true',
    emulators: 'true',
    projectId: 'demo-bg019-payments',
    hostname: '127.0.0.1',
  };
  expect(isPaymentDemoEnabled(local)).toBe(true);
  for (const change of [
    { flag: undefined },
    { projectId: 'budgenerator' },
    { emulators: undefined },
    { hostname: 'example.test' },
  ]) {
    expect(isPaymentDemoEnabled({ ...local, ...change })).toBe(false);
  }
});
