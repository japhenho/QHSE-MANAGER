import {
  assertEncryptionAvailable,
  DatabaseUnreadableError,
  databaseNameOf,
  EncryptionUnavailableError,
  openEncryptedDatabase,
} from './encrypted-database';
import { SCHEMA_VERSION } from './schema';
import { fakeRandomBytes, memorySecrets, nodeSqlDriver } from '../test/node-sql';

const OWNER = {
  tenantId: '0190a1b2-0000-7000-8000-000000000001',
  userId: '0190a1b2-0000-7000-8000-0000000000aa',
};
const KEY_NAME = `db-key.${OWNER.tenantId}.${OWNER.userId}`;

describe('encrypted local database', () => {
  it('without SQLCipher the startup check refuses, and no database is opened with a key', async () => {
    const driver = nodeSqlDriver({ cipher: false });
    await expect(assertEncryptionAvailable(driver)).rejects.toBeInstanceOf(
      EncryptionUnavailableError,
    );
    const secrets = memorySecrets();
    await expect(
      openEncryptedDatabase({ driver, secrets, randomBytes: fakeRandomBytes }, OWNER),
    ).rejects.toBeInstanceOf(EncryptionUnavailableError);
    // Nothing was written: no key drawn, no statement run on the file.
    expect(secrets.values.size).toBe(0);
    expect(driver.log.get(databaseNameOf(OWNER))).toEqual([]);
  });

  it('with SQLCipher the key is drawn once, kept in the secure store, and set before anything else', async () => {
    const driver = nodeSqlDriver({ cipher: true });
    await expect(assertEncryptionAvailable(driver)).resolves.toBeUndefined();
    const secrets = memorySecrets();
    const deps = { driver, secrets, randomBytes: fakeRandomBytes };
    const first = await openEncryptedDatabase(deps, OWNER);
    const key = secrets.values.get(KEY_NAME);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const statements = driver.log.get(databaseNameOf(OWNER)) ?? [];
    expect(statements[0]).toBe(`PRAGMA key = "x'${String(key)}'";`);
    expect(await first.first('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    await first.run('INSERT INTO offline_packs VALUES (?, ?, ?, ?)', ['s', 'e', 't', '{}']);
    await first.close();

    const again = await openEncryptedDatabase(deps, OWNER);
    expect(secrets.values.get(KEY_NAME)).toBe(key);
    expect(await again.all('SELECT site_id FROM offline_packs')).toEqual([{ site_id: 's' }]);
  });

  it('a key that no longer opens the file stops the opening instead of starting afresh', async () => {
    const driver = nodeSqlDriver({ cipher: true });
    const secrets = memorySecrets();
    await (
      await openEncryptedDatabase({ driver, secrets, randomBytes: fakeRandomBytes }, OWNER)
    ).close();
    secrets.values.set(KEY_NAME, 'f'.repeat(64));
    await expect(
      openEncryptedDatabase({ driver, secrets, randomBytes: fakeRandomBytes }, OWNER),
    ).rejects.toBeInstanceOf(DatabaseUnreadableError);
    secrets.values.set(KEY_NAME, 'not a key');
    await expect(
      openEncryptedDatabase({ driver, secrets, randomBytes: fakeRandomBytes }, OWNER),
    ).rejects.toBeInstanceOf(DatabaseUnreadableError);
  });

  it('one database per account and tenant; an owner that is not a pair of ids is refused', () => {
    expect(databaseNameOf(OWNER)).toBe(`qhse-${OWNER.tenantId}-${OWNER.userId}.db`);
    expect(databaseNameOf({ ...OWNER, userId: '0190a1b2-0000-7000-8000-0000000000bb' })).not.toBe(
      databaseNameOf(OWNER),
    );
    expect(() => databaseNameOf({ ...OWNER, userId: '../other' })).toThrow();
  });
});
