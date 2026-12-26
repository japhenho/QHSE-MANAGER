/**
 * Component and unit tests under Node (lot P5-06). With pnpm, packages live under
 * `node_modules/.pnpm/<name>@<version>/node_modules/<name>`: the React Native and Expo
 * packages must still be transformed, so the ignore pattern accepts that prefix.
 */
module.exports = {
  preset: 'jest-expo/android',
  setupFiles: ['<rootDir>/src/test/setup.ts'],
  testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx'],
  transformIgnorePatterns: [
    '/node_modules/(?!(\\.pnpm/[^/]+/node_modules/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|react-native-safe-area-context))',
  ],
};
