/**
 * The system secure store (Android Keystore through `expo-secure-store`): the database
 * keys, the refresh token and the device id live there, never in the database or the logs.
 * Keys use letters, digits, `.`, `-` and `_` only.
 */
export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const KEY = /^[A-Za-z0-9._-]+$/;

export function assertSecretKey(key: string): string {
  if (!KEY.test(key)) throw new Error('Invalid secure store key');
  return key;
}
