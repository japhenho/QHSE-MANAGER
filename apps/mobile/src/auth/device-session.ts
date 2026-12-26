import type {
  AuthenticatedTenant,
  AuthenticatedUser,
  DeviceLoginRequest,
  DeviceSessionResponse,
} from '@qhse/shared';
import type { FetchLike } from '@qhse/sync';
import { ApiFailure, apiBaseOf, call } from '../api/http';
import type { SecretStore } from '../storage/secrets';

/**
 * Session of a field device (ADR 0011): the access token stays in memory; the refresh
 * token, which travels in the body, lives in the system secure store. Leaving keeps the
 * encrypted database of the account: what is not sent leaves with the same account later.
 */
export interface DeviceInfo {
  id: string;
  label: string;
  appVersion: string;
}

export interface SessionProfile {
  apiBase: string;
  user: AuthenticatedUser;
  tenant: AuthenticatedTenant;
}

export interface Credentials {
  serverAddress: string;
  organization: string;
  email: string;
  password: string;
}

const REFRESH_KEY = 'session.refresh';
const PROFILE_KEY = 'session.profile';
const DEVICE_KEY = 'device.id';
/** A token this close to its end is renewed before use. */
const MARGIN_MS = 30_000;

/** The device id, drawn once per installation and kept in the secure store. */
export async function deviceIdOf(secrets: SecretStore, newUuid: () => string): Promise<string> {
  const stored = await secrets.get(DEVICE_KEY);
  if (stored !== null) return stored;
  const created = newUuid();
  await secrets.set(DEVICE_KEY, created);
  return created;
}

export interface DeviceSessionDeps {
  fetch: FetchLike;
  secrets: SecretStore;
  device: DeviceInfo;
  allowInsecure: boolean;
  now?: () => number;
}

export class DeviceSession {
  private access: { token: string; expiresAt: number } | null = null;
  private refreshing: Promise<string> | null = null;
  private current: SessionProfile | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: DeviceSessionDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  get profile(): SessionProfile | null {
    return this.current;
  }

  async login(credentials: Credentials): Promise<SessionProfile> {
    const apiBase = apiBaseOf(credentials.serverAddress, this.deps.allowInsecure);
    const body: DeviceLoginRequest = {
      organization: credentials.organization.trim().toLowerCase(),
      email: credentials.email.trim(),
      password: credentials.password,
      device: { ...this.deps.device, platform: 'ANDROID' },
    };
    const response = await call<DeviceSessionResponse>(
      this.deps.fetch,
      apiBase,
      'POST',
      '/auth/device/login',
      { body },
    );
    return this.accept(apiBase, response.body);
  }

  /**
   * Back to the session kept on the device. `online: false` when the server cannot be
   * reached: the account works on its local data until the network returns.
   */
  async resume(): Promise<{ profile: SessionProfile; online: boolean } | null> {
    const stored = await this.deps.secrets.get(PROFILE_KEY);
    const refresh = await this.deps.secrets.get(REFRESH_KEY);
    if (stored === null || refresh === null) return null;
    this.current = JSON.parse(stored) as SessionProfile;
    try {
      await this.accessToken();
      return { profile: this.current, online: true };
    } catch (error) {
      if (error instanceof ApiFailure && error.failure.kind !== 'http') {
        return { profile: this.current, online: false };
      }
      return null;
    }
  }

  /** A valid access token, renewed once for every concurrent caller when needed. */
  async accessToken(): Promise<string> {
    if (this.access && this.access.expiresAt - MARGIN_MS > this.now()) return this.access.token;
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** The server refused the access token: the next call renews it. */
  invalidateAccess(): void {
    this.access = null;
  }

  async logout(): Promise<void> {
    const refresh = await this.deps.secrets.get(REFRESH_KEY);
    const apiBase = this.current?.apiBase;
    // Local first: the device forgets the session even if the server cannot be told.
    await this.forget();
    if (refresh !== null && apiBase) {
      try {
        await call(this.deps.fetch, apiBase, 'POST', '/auth/device/logout', {
          body: { refreshToken: refresh },
        });
      } catch {
        // The server session then ends with its own expiry; nothing local depends on it.
      }
    }
  }

  private async refresh(): Promise<string> {
    const refreshToken = await this.deps.secrets.get(REFRESH_KEY);
    const profile = this.current;
    if (refreshToken === null || profile === null) {
      throw new ApiFailure({ kind: 'http', status: 401, code: 'UNAUTHENTICATED', reason: null });
    }
    try {
      const response = await call<DeviceSessionResponse>(
        this.deps.fetch,
        profile.apiBase,
        'POST',
        '/auth/device/refresh',
        {
          body: { refreshToken },
        },
      );
      await this.accept(profile.apiBase, response.body);
      return this.access?.token ?? '';
    } catch (error) {
      // Refused for good (expired, revoked device, ended session): sign in again.
      if (
        error instanceof ApiFailure &&
        error.failure.kind === 'http' &&
        error.failure.status === 401
      ) {
        await this.forget();
      }
      throw error;
    }
  }

  private async accept(
    apiBase: string,
    body: DeviceSessionResponse | null,
  ): Promise<SessionProfile> {
    if (!body?.accessToken || !body.refreshToken) {
      throw new ApiFailure({ kind: 'http', status: 502, code: null, reason: null });
    }
    // The new refresh token is kept before it is used: the old one is no longer valid.
    await this.deps.secrets.set(REFRESH_KEY, body.refreshToken);
    const profile: SessionProfile = { apiBase, user: body.user, tenant: body.tenant };
    await this.deps.secrets.set(PROFILE_KEY, JSON.stringify(profile));
    this.current = profile;
    this.access = { token: body.accessToken, expiresAt: this.now() + body.expiresIn * 1000 };
    return profile;
  }

  private async forget(): Promise<void> {
    this.access = null;
    await this.deps.secrets.remove(REFRESH_KEY);
    await this.deps.secrets.remove(PROFILE_KEY);
  }
}
