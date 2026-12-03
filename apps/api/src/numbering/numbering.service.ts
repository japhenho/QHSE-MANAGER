import { Injectable } from '@nestjs/common';
import { requireTenantContext, type TenantTransaction } from '../tenancy/index.js';

/** Format used the first time a tenant draws from a sequence. */
export interface NumberFormat {
  /** Upper-case letters and digits, starting with a letter (at most 10). */
  readonly prefix: string;
  /** Minimum number of digits, zero-padded (1 to 10). */
  readonly padding: number;
}

/** "PRO" + 4 digits + 42 → "PRO-0042". Longer numbers are never truncated. */
export function formatBusinessNumber(format: NumberFormat, value: number): string {
  return `${format.prefix}-${String(value).padStart(format.padding, '0')}`;
}

/**
 * Readable business numbers (ADR 0004 § 2): sequential per tenant and per sequence key,
 * attributed by the server only.
 *
 * `next()` must be called inside the unit of work that creates the numbered record. The
 * counter row is created or incremented by one statement that keeps its lock until the
 * transaction ends: concurrent creations of the same sequence are serialised, two of
 * them can never get the same number, and a creation that is rolled back gives its
 * number back (no gap). A number handed out is never handed out again (the counter
 * cannot go back: database trigger).
 *
 * The format is the tenant's: stored on its counter row, initialised from `defaults`.
 */
@Injectable()
export class NumberingService {
  async next(tx: TenantTransaction, sequenceKey: string, defaults: NumberFormat): Promise<string> {
    const { tenantId } = requireTenantContext();
    const rows = await tx.$queryRaw<{ prefix: string; padding: number; last_value: number }[]>`
      INSERT INTO number_sequences (tenant_id, sequence_key, prefix, padding, last_value)
      VALUES (${tenantId}::uuid, ${sequenceKey}, ${defaults.prefix}, ${defaults.padding}, 1)
      ON CONFLICT (tenant_id, sequence_key)
      DO UPDATE SET last_value = number_sequences.last_value + 1, updated_at = now()
      RETURNING prefix, padding, last_value`;
    const row = rows[0];
    if (!row) throw new Error(`Number sequence ${sequenceKey} returned no row`);
    return formatBusinessNumber({ prefix: row.prefix, padding: row.padding }, row.last_value);
  }
}
