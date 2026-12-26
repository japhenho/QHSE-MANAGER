/** Native modules the screens reach, replaced for Node. */
jest.mock(
  'react-native-safe-area-context',
  () =>
    jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default,
);
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'fr' }] }));
