// Runs once before the integration tests: the database must be reachable and migrated.
// Any failure here aborts the whole run — a missing database never skips tests silently.
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { resolveTestDatabase, resolveTestStorage } from './test-env.js';

export default async function globalSetup() {
  const { ownerUrl, apiRoot } = resolveTestDatabase();

  const client = new pg.Client({ connectionString: ownerUrl, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query('SELECT 1');
  } catch (error) {
    const reason = error instanceof Error ? (error.code ?? error.name) : 'unknown';
    throw new Error(
      `Integration test database unreachable with the owner role (${reason}). ` +
        'Start PostgreSQL and run the database init script first (see README).',
      { cause: error },
    );
  } finally {
    await client.end().catch(() => undefined);
  }

  const { endpoint } = resolveTestStorage();
  try {
    // Any HTTP answer proves the storage is reachable (S3 answers 403 to anonymous calls).
    await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
  } catch (error) {
    throw new Error(
      `Integration test storage unreachable at ${endpoint}. Start MinIO first (see README).`,
      { cause: error },
    );
  }

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: apiRoot,
    env: process.env,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}
