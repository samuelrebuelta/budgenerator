/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  setupFiles: ['./tests/setup.ts', '@shopify/flash-list/jestSetup'],
  testMatch: ['<rootDir>/tests/**/*.test.{ts,tsx}'],
  // pnpm keeps packages under node_modules/.pnpm/<name>@<version>/node_modules/<name>.
  transformIgnorePatterns: [
    'node_modules/(?!(?:\\.pnpm/)?((jest-)?react-native|@react-native(-community)?|@react-native-firebase|expo(nent)?|@expo(nent)?[/+].*|expo-.*|react-navigation|@react-navigation/.*|@shopify[/+]flash-list|standard-navigation|@formatjs))',
  ],
  // The workspace packages use NodeNext-style `.js` specifiers that point at TypeScript sources.
  moduleNameMapper: {
    '^@mobile/budget-journal-qa$': '<rootDir>/src/platform/budgetJournalQaBinding.ts',
    '^@mobile/setup-binding$': '<rootDir>/src/features/setup/binding.ts',
    '^\\.\\./\\.\\./\\.\\./assets/trades/(electricidad|carpinteria-madera|reformas-integrales)\\.png$':
      '<rootDir>/assets/images/icon.png',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  // The first render of each screen suite transforms and loads Expo Router, FlashList and the
  // stores; on the 2-core GitHub runner that alone took longer than Jest's default 5 s.
  testTimeout: 30000,
};
