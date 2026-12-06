import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

/**
 * Some indexes (partial or expression indexes, uniqueness rules Prisma cannot express) are
 * written by hand in a migration and are absent from the Prisma schema. `prisma migrate dev`
 * then proposes to drop them in the next migration it generates. This guard fails when a
 * migration drops an index, unless the drop is listed here with its reason.
 */
const ALLOWED_DROPS: Readonly<Record<string, string>> = {
  // P1-07: replaced in the same migration by the unique key that includes the scope.
  role_assignments_tenant_id_user_id_role_id_key: '20261115120000_access_scopes',
};

const MIGRATIONS = path.join(import.meta.dirname, '..', 'prisma', 'migrations');

describe('migrations', () => {
  it('never drop an index written by an earlier migration, unless allowed', () => {
    const drops = readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => {
        const sql = readFileSync(path.join(MIGRATIONS, entry.name, 'migration.sql'), 'utf8');
        return [...sql.matchAll(/DROP INDEX(?: IF EXISTS)?\s+"?([\w.]+)"?/gi)].map((match) => ({
          index: match[1] ?? '',
          migration: entry.name,
        }));
      });
    const unexpected = drops.filter(({ index, migration }) => ALLOWED_DROPS[index] !== migration);
    expect(unexpected).toEqual([]);
  });
});
