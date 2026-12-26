import Constants from 'expo-constants';
import { platformFetch } from './api/http';
import { expoRandomBytes, expoRandomUuid, expoSecretStore, expoSqlDriver } from './storage/expo';
import type { AppDeps } from '../App';

/** The real device: SQLCipher, Android Keystore, platform fetch and randomness. */
export function platformDeps(): AppDeps {
  return {
    driver: expoSqlDriver,
    secrets: expoSecretStore,
    randomBytes: expoRandomBytes,
    newUuid: expoRandomUuid,
    fetch: platformFetch,
    // Plain http only in a development build (a local server); never in a release.
    allowInsecure: __DEV__,
    appVersion: Constants.expoConfig?.version ?? '0.0.0',
    deviceLabel: Constants.deviceName ?? 'Android',
  };
}
