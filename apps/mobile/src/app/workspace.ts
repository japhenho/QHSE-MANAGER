import type { Locale, UpdateProfileRequest } from '@qhse/shared';
import type { FetchLike, SyncEngine, SyncRunReport } from '@qhse/sync';
import { call } from '../api/http';
import type { DeviceSession, SessionProfile } from '../auth/device-session';
import { openEncryptedDatabase, type EncryptedDatabaseDeps } from '../storage/encrypted-database';
import { PackCache } from '../storage/pack-cache';
import type { SqlConnection } from '../storage/sql';
import { refreshPack, sitesForHome } from '../offline/packs';
import { openEntries } from '../screens/HomeScreen';
import { createQueue } from '../sync/queue';

/** Everything an open account works with: its encrypted database, queue and packs. */
export interface Workspace {
  profile: SessionProfile;
  connection: SqlConnection;
  queue: SyncEngine;
  packs: PackCache;
}

export interface WorkspaceDeps extends EncryptedDatabaseDeps {
  fetch: FetchLike;
  newUuid: () => string;
}

export async function openWorkspace(
  deps: WorkspaceDeps,
  session: DeviceSession,
  profile: SessionProfile,
  deviceId: string,
): Promise<Workspace> {
  const connection = await openEncryptedDatabase(deps, {
    tenantId: profile.tenant.id,
    userId: profile.user.id,
  });
  return {
    profile,
    connection,
    packs: new PackCache(connection),
    queue: createQueue({
      connection,
      fetch: deps.fetch,
      apiBase: profile.apiBase,
      deviceId,
      accessToken: () => session.accessToken(),
      newId: deps.newUuid,
    }),
  };
}

/** What the screens of an open account call. */
export function workspaceActions(
  deps: WorkspaceDeps,
  session: DeviceSession,
  workspace: Workspace,
) {
  const source = {
    fetch: deps.fetch,
    apiBase: workspace.profile.apiBase,
    accessToken: () => session.accessToken(),
    cache: workspace.packs,
  };
  return {
    loadSites: () => sitesForHome(source),
    refreshPack: (siteId: string) => refreshPack(source, siteId),
    summary: () => workspace.queue.summary(),
    events: () => workspace.queue.events(),
    pendingCount: async () => openEntries(await workspace.queue.summary()),
    /** A refused access token is renewed once, then the queue is sent again. */
    send: async (): Promise<SyncRunReport> => {
      const report = await workspace.queue.run({ ignoreDelay: true });
      if (report.stopped !== 'unauthenticated') return report;
      session.invalidateAccess();
      return workspace.queue.run({ ignoreDelay: true });
    },
    /** The chosen language goes to the profile (`PATCH /auth/me`); offline it stays local. */
    saveLocale: async (locale: Locale) => {
      const body: UpdateProfileRequest = { locale };
      await call(deps.fetch, workspace.profile.apiBase, 'PATCH', '/auth/me', {
        token: await session.accessToken(),
        body,
      });
    },
  };
}
