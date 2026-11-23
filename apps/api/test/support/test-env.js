// Shared by the Jest global setup and the per-file setup (plain JS: both run outside ts-jest).
import path from 'node:path';

const API_ROOT = path.join(import.meta.dirname, '..', '..');

/**
 * Resolves the two connection URLs of the integration-test database and points the
 * application at it. Integration tests truncate tables: they must never run against a
 * development or production database, hence the dedicated variables and the name check.
 */
export function resolveTestDatabase() {
  for (const file of [path.join(API_ROOT, '.env'), path.join(API_ROOT, '..', '..', '.env')]) {
    try {
      process.loadEnvFile(file);
    } catch {
      // Missing .env files are expected (CI, fresh clone).
    }
  }

  const appUrl = process.env.TEST_DATABASE_URL;
  const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL;
  if (!appUrl || !ownerUrl) {
    throw new Error(
      'Integration tests need TEST_DATABASE_URL (runtime role) and TEST_MIGRATION_DATABASE_URL ' +
        '(owner role). See README, section "Tests d\'intégration".',
    );
  }
  for (const [name, value] of [
    ['TEST_DATABASE_URL', appUrl],
    ['TEST_MIGRATION_DATABASE_URL', ownerUrl],
  ]) {
    const database = new URL(value).pathname.slice(1);
    if (!database.endsWith('_test')) {
      throw new Error(`${name} must target a database whose name ends with "_test".`);
    }
  }

  // The application under test only ever sees the runtime role.
  process.env.DATABASE_URL = appUrl;
  process.env.MIGRATION_DATABASE_URL = ownerUrl;
  process.env.NODE_ENV = 'test';
  // Fixed signing key for tests only (not a secret).
  process.env.AUTH_JWT_SECRET ??= 'test-only-signing-key-not-a-secret-0123456789';
  resolveTestStorage();
  return { appUrl, ownerUrl, apiRoot: API_ROOT };
}

/**
 * Points the application at the S3-compatible storage of the integration tests (MinIO).
 * Like the database, it is required: file tests fail, never skip, without it. The bucket
 * name must end with "-test" because tests write to it freely.
 */
export function resolveTestStorage() {
  const endpoint = process.env.TEST_STORAGE_S3_ENDPOINT;
  const accessKeyId = process.env.TEST_STORAGE_S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.TEST_STORAGE_S3_SECRET_ACCESS_KEY;
  const bucket = process.env.TEST_STORAGE_S3_BUCKET ?? 'qhse-files-test';
  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error(
      'Integration tests need an S3-compatible storage (MinIO): TEST_STORAGE_S3_ENDPOINT, ' +
        'TEST_STORAGE_S3_ACCESS_KEY_ID and TEST_STORAGE_S3_SECRET_ACCESS_KEY. ' +
        'See README, section "Tests d\'intégration".',
    );
  }
  if (!bucket.endsWith('-test')) {
    throw new Error('TEST_STORAGE_S3_BUCKET must end with "-test".');
  }
  process.env.STORAGE_DRIVER = 's3';
  process.env.STORAGE_S3_ENDPOINT = endpoint;
  process.env.STORAGE_S3_BUCKET = bucket;
  process.env.STORAGE_S3_ACCESS_KEY_ID = accessKeyId;
  process.env.STORAGE_S3_SECRET_ACCESS_KEY = secretAccessKey;
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}
