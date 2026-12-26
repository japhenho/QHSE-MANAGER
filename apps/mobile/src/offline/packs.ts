import type { OfflinePack, OfflineSiteList, OfflineSiteSummary } from '@qhse/shared';
import type { FetchLike } from '@qhse/sync';
import { ApiFailure, call } from '../api/http';
import type { CachedPack, PackCache } from '../storage/pack-cache';

export interface PackSource {
  fetch: FetchLike;
  apiBase: string;
  accessToken: () => Promise<string>;
  cache: PackCache;
  now?: () => Date;
}

export type PackRefresh =
  | { kind: 'updated'; entry: CachedPack }
  | { kind: 'unchanged'; entry: CachedPack }
  /** The site is no longer offered to this account: its pack left the device. */
  | { kind: 'withdrawn' };

/** Sites whose pack this account can take (`GET /offline/sites`). */
export async function offeredSites(source: PackSource): Promise<OfflineSiteSummary[]> {
  const response = await call<OfflineSiteList>(
    source.fetch,
    source.apiBase,
    'GET',
    '/offline/sites',
    {
      token: await source.accessToken(),
    },
  );
  return response.body?.items ?? [];
}

/**
 * Takes or refreshes the pack of a site (ADR 0012, § 3): the stored tag is sent, an
 * unchanged pack answers `304` and only its date moves; a site that answers `404` is no
 * longer visible to the account, and its pack is removed from the device.
 */
export async function refreshPack(source: PackSource, siteId: string): Promise<PackRefresh> {
  const now = (source.now ?? (() => new Date()))().toISOString();
  const cached = await source.cache.get(siteId);
  let response;
  try {
    response = await call<OfflinePack>(
      source.fetch,
      source.apiBase,
      'GET',
      `/offline/sites/${encodeURIComponent(siteId)}/pack`,
      {
        token: await source.accessToken(),
        ...(cached ? { ifNoneMatch: cached.etag } : {}),
      },
    );
  } catch (error) {
    if (
      error instanceof ApiFailure &&
      error.failure.kind === 'http' &&
      error.failure.status === 404
    ) {
      await source.cache.remove(siteId);
      return { kind: 'withdrawn' };
    }
    throw error;
  }
  if (response.status === 304 && cached) {
    await source.cache.confirm(siteId, now);
    return { kind: 'unchanged', entry: { ...cached, fetchedAt: now } };
  }
  if (!response.body || !response.etag) {
    throw new ApiFailure({ kind: 'http', status: 502, code: null, reason: null });
  }
  const entry: CachedPack = { etag: response.etag, fetchedAt: now, pack: response.body };
  await source.cache.put(entry);
  return { kind: 'updated', entry };
}

export interface HomeSite extends OfflineSiteSummary {
  /** When the pack on the device was last confirmed; `null` when not downloaded. */
  fetchedAt: string | null;
}

/**
 * The sites of the home screen. Online: the sites offered now, and the packs of sites no
 * longer offered leave the device. Without network: the sites whose pack is on the device.
 */
export async function sitesForHome(
  source: PackSource,
): Promise<{ sites: HomeSite[]; online: boolean }> {
  const cached = await source.cache.all();
  const byId = new Map(cached.map((entry) => [entry.pack.site.id, entry]));
  let offered: OfflineSiteSummary[];
  try {
    offered = await offeredSites(source);
  } catch (error) {
    if (error instanceof ApiFailure && error.failure.kind !== 'http') {
      const sites = cached
        .map(({ pack, fetchedAt }) => ({
          id: pack.site.id,
          name: pack.site.name,
          companyName: pack.site.companyName,
          timeZone: pack.site.timeZone,
          fetchedAt,
        }))
        .sort((a, b) => a.companyName.localeCompare(b.companyName) || a.name.localeCompare(b.name));
      return { sites, online: false };
    }
    throw error;
  }
  const kept = new Set(offered.map((site) => site.id));
  for (const id of byId.keys()) {
    if (!kept.has(id)) await source.cache.remove(id);
  }
  return {
    sites: offered.map((site) => ({ ...site, fetchedAt: byId.get(site.id)?.fetchedAt ?? null })),
    online: true,
  };
}
