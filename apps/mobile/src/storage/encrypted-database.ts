import { migrate } from './schema';
import { assertSecretKey, type SecretStore } from './secrets';
import type { SqlConnection, SqlDriver } from './sql';

/**
 * Encrypted local database (ADR 0011, lot P5-06).
 *
 * `PRAGMA key` does nothing, silently, on a SQLite without SQLCipher: the build must be
 * proved first. `PRAGMA cipher_version` answers only under SQLCipher; without an answer,
 * the application refuses to start rather than write anything in clear.
 */
export class EncryptionUnavailableError extends Error {
  constructor() {
    super('SQLCipher is not available in this build');
    this.name = 'EncryptionUnavailableError';
  }
}

/** The database exists but its key does not open it (key lost or file damaged). */
export class DatabaseUnreadableError extends Error {
  constructor() {
    super('The local database cannot be opened with its key');
    this.name = 'DatabaseUnreadableError';
  }
}

export interface DatabaseOwner {
  tenantId: string;
  userId: string;
}

export interface EncryptedDatabaseDeps {
  driver: SqlDriver;
  secrets: SecretStore;
  /** Cryptographically secure random bytes of the platform. */
  randomBytes: (count: number) => Uint8Array;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX_KEY = /^[0-9a-f]{64}$/;
/** 256 random bits (ADR 0011). */
const KEY_BYTES = 32;

/** One database per account and tenant: another account never opens this one. */
export function databaseNameOf(owner: DatabaseOwner): string {
  if (!UUID.test(owner.tenantId) || !UUID.test(owner.userId)) {
    throw new Error('Invalid database owner');
  }
  return `qhse-${owner.tenantId}-${owner.userId}.db`;
}

function keyNameOf(owner: DatabaseOwner): string {
  return assertSecretKey(`db-key.${owner.tenantId}.${owner.userId}`);
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Whether this SQLite is SQLCipher: the only proof that `PRAGMA key` will encrypt. */
export async function hasCipher(connection: SqlConnection): Promise<boolean> {
  const row = await connection.first<{ cipher_version?: unknown }>('PRAGMA cipher_version');
  return typeof row?.cipher_version === 'string' && row.cipher_version.length > 0;
}

/** Startup check, before any screen: an in-memory database, nothing written. */
export async function assertEncryptionAvailable(driver: SqlDriver): Promise<void> {
  const probe = await driver.open(':memory:');
  try {
    if (!(await hasCipher(probe))) throw new EncryptionUnavailableError();
  } finally {
    await probe.close();
  }
}

async function keyOf(deps: EncryptedDatabaseDeps, owner: DatabaseOwner): Promise<string> {
  const name = keyNameOf(owner);
  const stored = await deps.secrets.get(name);
  if (stored !== null) {
    if (!HEX_KEY.test(stored)) throw new DatabaseUnreadableError();
    return stored;
  }
  const bytes = deps.randomBytes(KEY_BYTES);
  if (bytes.length !== KEY_BYTES) throw new Error('The platform gave too few random bytes');
  const created = hex(bytes);
  await deps.secrets.set(name, created);
  return created;
}

/**
 * Opens the database of this account: cipher proved, raw 256-bit key from the secure
 * store (created on first use), key checked by a read, schema brought up to date.
 */
export async function openEncryptedDatabase(
  deps: EncryptedDatabaseDeps,
  owner: DatabaseOwner,
): Promise<SqlConnection> {
  const connection = await deps.driver.open(databaseNameOf(owner));
  try {
    if (!(await hasCipher(connection))) throw new EncryptionUnavailableError();
    const key = await keyOf(deps, owner);
    // A raw key (`x'…'`): no key derivation, the 256 bits are the key itself.
    await connection.exec(`PRAGMA key = "x'${key}'";`);
    try {
      await connection.first('SELECT count(*) AS count FROM sqlite_master');
    } catch {
      throw new DatabaseUnreadableError();
    }
    await migrate(connection);
    return connection;
  } catch (error) {
    await connection.close();
    throw error;
  }
}
