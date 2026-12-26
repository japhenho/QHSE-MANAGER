import type { OfflinePack } from '@qhse/shared';
import type { SqlConnection } from './sql';

export interface CachedPack {
  etag: string;
  /** When the server last confirmed this pack (`200` or `304`), ISO 8601 UTC. */
  fetchedAt: string;
  pack: OfflinePack;
}

/** The last pack received for each site, kept in the encrypted database with its tag. */
export class PackCache {
  constructor(private readonly connection: SqlConnection) {}

  async get(siteId: string): Promise<CachedPack | null> {
    const row = await this.connection.first<{ etag: string; fetched_at: string; payload: string }>(
      'SELECT etag, fetched_at, payload FROM offline_packs WHERE site_id = ?',
      [siteId],
    );
    if (!row) return null;
    return {
      etag: row.etag,
      fetchedAt: row.fetched_at,
      pack: JSON.parse(row.payload) as OfflinePack,
    };
  }

  async all(): Promise<CachedPack[]> {
    const rows = await this.connection.all<{ etag: string; fetched_at: string; payload: string }>(
      'SELECT etag, fetched_at, payload FROM offline_packs',
    );
    return rows.map((row) => ({
      etag: row.etag,
      fetchedAt: row.fetched_at,
      pack: JSON.parse(row.payload) as OfflinePack,
    }));
  }

  async put(entry: CachedPack): Promise<void> {
    await this.connection.run(
      'INSERT INTO offline_packs (site_id, etag, fetched_at, payload) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT (site_id) DO UPDATE SET etag = excluded.etag, ' +
        'fetched_at = excluded.fetched_at, payload = excluded.payload',
      [entry.pack.site.id, entry.etag, entry.fetchedAt, JSON.stringify(entry.pack)],
    );
  }

  /** The server confirmed the pack unchanged (`304`). */
  async confirm(siteId: string, at: string): Promise<void> {
    await this.connection.run('UPDATE offline_packs SET fetched_at = ? WHERE site_id = ?', [
      at,
      siteId,
    ]);
  }

  /** The site is no longer offered to this account: its pack leaves the device. */
  async remove(siteId: string): Promise<void> {
    await this.connection.run('DELETE FROM offline_packs WHERE site_id = ?', [siteId]);
  }
}
