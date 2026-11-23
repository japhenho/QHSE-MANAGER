import {
  type AuthSessionResponse,
  type CurrentUserResponse,
  isLocale,
  isPermissionKey,
  type Locale,
  type LoginRequest,
  type PermissionKey,
} from '@qhse/shared';
import { useSyncExternalStore } from 'react';
import { changeLocale, getCurrentLocale } from '../../i18n';
import { apiFetch, registerAuthBridge } from '../api';

/**
 * Session of the signed-in user.
 *
 * The access token lives in this module's memory only — never in localStorage nor
 * sessionStorage, where any injected script could read it. The refresh token is an
 * HttpOnly cookie the page cannot read at all. After a reload the session is restored
 * by one silent call to the refresh endpoint.
 */
export type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; identity: CurrentUserResponse };

let state: AuthState = { status: 'loading' };
let accessToken: string | undefined;
const listeners = new Set<() => void>();

function setState(next: AuthState, token: string | undefined): void {
  state = next;
  accessToken = token;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAuthState(): AuthState {
  return state;
}

export function useAuth(): AuthState {
  return useSyncExternalStore(subscribe, getAuthState);
}

/**
 * Returns a function telling whether the signed-in user holds a permission. Use it to
 * hide what the user cannot do; never as a security control — the server checks.
 */
export function usePermissions(): (
  permission: PermissionKey,
  options?: { anywhere?: boolean },
) => boolean {
  const auth = useAuth();
  const identity = auth.status === 'authenticated' ? auth.identity : undefined;
  // By default a permission counts when held for the whole tenant. `anywhere` also
  // accepts one held on a narrower scope (a company, a site, a department): use it for
  // screens whose content the server filters by scope.
  return (permission, options) =>
    (options?.anywhere ? identity?.permissionsAnywhere : identity?.permissions)?.includes(
      permission,
    ) ?? false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseSession(data: unknown): AuthSessionResponse {
  if (!isRecord(data) || typeof data['accessToken'] !== 'string') throw new TypeError('session');
  const { user, tenant } = data;
  if (!isRecord(user) || typeof user['id'] !== 'string' || typeof user['email'] !== 'string') {
    throw new TypeError('session.user');
  }
  // An unknown language (a newer server) is treated as "not chosen yet".
  user['locale'] = isLocale(user['locale']) ? user['locale'] : null;
  if (
    !isRecord(tenant) ||
    typeof tenant['id'] !== 'string' ||
    typeof tenant['slug'] !== 'string' ||
    typeof tenant['name'] !== 'string'
  ) {
    throw new TypeError('session.tenant');
  }
  // Unknown keys (a newer server) are ignored rather than trusted.
  const keys = (value: unknown) => (Array.isArray(value) ? value.filter(isPermissionKey) : []);
  const permissions = keys(data['permissions']);
  // A permission held for the whole tenant is, by definition, held somewhere.
  const permissionsAnywhere = [...new Set([...permissions, ...keys(data['permissionsAnywhere'])])];
  return { ...(data as unknown as AuthSessionResponse), permissions, permissionsAnywhere };
}

/** The language saved on the profile wins over the one of this device. */
function applyProfileLocale(locale: Locale | null): void {
  if (locale !== null && locale !== getCurrentLocale()) void changeLocale(locale);
}

function accept(session: AuthSessionResponse): string {
  applyProfileLocale(session.user.locale);
  setState(
    {
      status: 'authenticated',
      identity: {
        user: session.user,
        tenant: session.tenant,
        permissions: session.permissions,
        permissionsAnywhere: session.permissionsAnywhere,
      },
    },
    session.accessToken,
  );
  return session.accessToken;
}

const SESSION_CALL = { method: 'POST', withCredentials: true, authenticated: false } as const;

let renewal: Promise<string | undefined> | undefined;

/**
 * Exchanges the refresh cookie for a new access token. Concurrent callers share one
 * request: the refresh token is single-use, two parallel exchanges would compete.
 * Resolves to undefined — and the state becomes anonymous — when there is no valid
 * session. A network failure rejects and leaves the state untouched.
 */
export function renewSession(): Promise<string | undefined> {
  renewal ??= apiFetch('/auth/refresh', { ...SESSION_CALL, parse: parseSession })
    .then(accept)
    .catch((error: unknown) => {
      if ((error as { status?: number }).status === 401) {
        setState({ status: 'anonymous' }, undefined);
        return undefined;
      }
      throw error;
    })
    .finally(() => {
      renewal = undefined;
    });
  return renewal;
}

/**
 * Called once at start-up. Any failure (no session, server unreachable) leads to the
 * login screen: the app never stays stuck on a loading state.
 */
export async function restoreSession(): Promise<void> {
  if (state.status !== 'loading') return;
  try {
    await renewSession();
  } catch {
    setState({ status: 'anonymous' }, undefined);
  }
}

export async function signIn(credentials: LoginRequest): Promise<void> {
  const session = await apiFetch('/auth/login', {
    ...SESSION_CALL,
    body: credentials,
    parse: parseSession,
  });
  accept(session);
}

/** Always ends the local session, even if the server cannot be reached. */
export async function signOut(): Promise<void> {
  try {
    await apiFetch('/auth/logout', SESSION_CALL);
  } catch {
    // The cookie may survive offline; the server session then ends by inactivity.
  } finally {
    setState({ status: 'anonymous' }, undefined);
  }
}

/**
 * Switches the interface language at once, and — when someone is signed in — saves it
 * on their profile so that it follows them to their next session and other devices.
 * Resolves to false when the profile could not be updated (offline…): the language is
 * then applied on this device only.
 */
export async function chooseLocale(locale: Locale): Promise<boolean> {
  await changeLocale(locale);
  if (state.status !== 'authenticated') return true;
  if (state.identity.user.locale === locale) return true;
  try {
    const identity = await apiFetch('/auth/me', {
      method: 'PATCH',
      body: { locale },
      parse: (data) => parseSession({ ...(data as object), accessToken: accessToken ?? '' }),
    });
    if (state.status === 'authenticated') {
      setState(
        {
          status: 'authenticated',
          identity: {
            ...state.identity,
            user: { ...state.identity.user, locale: identity.user.locale },
          },
        },
        accessToken,
      );
    }
    return true;
  } catch {
    return false;
  }
}

/** Test helper: puts the store in a given state without calling the API. */
export function setAuthStateForTests(next: AuthState, token?: string): void {
  setState(next, token);
}

registerAuthBridge({
  getAccessToken: () => accessToken,
  // A failed renewal (network) is reported as "no token": the original 401 surfaces.
  renewSession: () => renewSession().catch(() => undefined),
});
