import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['functions/tests/projectPayments.demo.test.ts'],
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
