import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { assertSecretKey, type SecretStore } from './secrets';
import type { SqlConnection, SqlDriver, SqlValue } from './sql';

/** `expo-sqlite`, built with SQLCipher (`useSQLCipher` in `app.json`). */
export const expoSqlDriver: SqlDriver = {
  async open(name: string): Promise<SqlConnection> {
    const database = await SQLite.openDatabaseAsync(name);
    const params = (values: readonly SqlValue[] | undefined) => [...(values ?? [])];
    return {
      exec: (sql) => database.execAsync(sql),
      run: async (sql, values) => {
        await database.runAsync(sql, params(values));
      },
      first: (sql, values) => database.getFirstAsync(sql, params(values)),
      all: (sql, values) => database.getAllAsync(sql, params(values)),
      close: () => database.closeAsync(),
    };
  },
};

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const expoSecretStore: SecretStore = {
  get: (key) => SecureStore.getItemAsync(assertSecretKey(key), OPTIONS),
  set: (key, value) => SecureStore.setItemAsync(assertSecretKey(key), value, OPTIONS),
  remove: (key) => SecureStore.deleteItemAsync(assertSecretKey(key), OPTIONS),
};

export const expoRandomBytes = (count: number): Uint8Array => Crypto.getRandomBytes(count);
export const expoRandomUuid = (): string => Crypto.randomUUID();
