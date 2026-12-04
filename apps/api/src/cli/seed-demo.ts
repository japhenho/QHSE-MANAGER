/**
 * Development command: creates a demonstration tenant, every name labelled "DÉMO".
 *
 *   printf '%s' "$DEMO_PASSWORD" | pnpm demo:seed [--slug demo]
 *
 * Refused when NODE_ENV=production. The password of the four demonstration accounts is
 * read from standard input, never from the command line. Runs with the OWNER database
 * role (MIGRATION_DATABASE_URL). Prints the tenant, the accounts (no password) and the
 * counts as one JSON line.
 */
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { z } from 'zod';
import { hashPassword } from '../auth/password.service.js';
import { loadEnvFiles } from '../config/index.js';
import { TenantAlreadyExistsError } from '../tenancy/provisioning/create-tenant.js';
import { DemoSeedRefusedError, seedDemo } from '../tenancy/provisioning/seed-demo.js';

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { slug: { type: 'string' } }, strict: true });
  loadEnvFiles();
  // Checked first: in production nothing is read nor connected.
  if (process.env['NODE_ENV'] === 'production') {
    console.error(new DemoSeedRefusedError().message);
    return 2;
  }
  if (process.stdin.isTTY) {
    console.error('Provide the password on standard input (see the header of this command).');
    return 2;
  }
  const password = (await text(process.stdin)).replace(/\r?\n$/, '');
  const connectionString = process.env['MIGRATION_DATABASE_URL'];
  if (!connectionString) {
    console.error('MIGRATION_DATABASE_URL is required (owner role).');
    return 2;
  }

  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const result = await seedDemo(
      client,
      { slug: values.slug, password, nodeEnv: process.env['NODE_ENV'] },
      hashPassword,
    );
    console.log(JSON.stringify(result));
    return 0;
  } catch (error) {
    if (error instanceof z.ZodError) {
      for (const issue of error.issues) console.error(`${issue.path.join('.')}: ${issue.message}`);
      return 2;
    }
    if (error instanceof DemoSeedRefusedError || error instanceof TenantAlreadyExistsError) {
      console.error(error.message);
      return error instanceof DemoSeedRefusedError ? 2 : 1;
    }
    const code =
      (error as { code?: string }).code ?? (error instanceof Error ? error.name : 'unknown');
    console.error(`Demonstration seed failed (${code}).`);
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

process.exitCode = await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Unexpected error');
  return 2;
});
