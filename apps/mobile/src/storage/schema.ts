import type { SqlConnection } from './sql';

/**
 * Local schema, versioned by `PRAGMA user_version`. Each step runs once, in order; a
 * step is never edited once shipped, a change is a new step.
 */
const STEPS: readonly string[] = [
  `CREATE TABLE sync_events (
     id TEXT PRIMARY KEY NOT NULL,
     sequence INTEGER NOT NULL,
     payload TEXT NOT NULL
   );
   CREATE TABLE offline_packs (
     site_id TEXT PRIMARY KEY NOT NULL,
     etag TEXT NOT NULL,
     fetched_at TEXT NOT NULL,
     payload TEXT NOT NULL
   );`,
];

export const SCHEMA_VERSION = STEPS.length;

export async function migrate(connection: SqlConnection): Promise<void> {
  const row = await connection.first<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  if (current > SCHEMA_VERSION) throw new Error('The local database is newer than the application');
  for (let step = current; step < SCHEMA_VERSION; step += 1) {
    await connection.exec(
      `BEGIN; ${STEPS[step] ?? ''} PRAGMA user_version = ${String(step + 1)}; COMMIT;`,
    );
  }
}
