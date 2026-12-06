import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCurrentLocale } from '../../i18n';
import { LOCALE_STORAGE_KEY } from '../../i18n/locale-storage';
import { translations } from '../../i18n/locales';
import { jsonResponse, renderApp, TEST_IDENTITY } from '../../test/render-app';
import { getAuthState } from './session';

const identity = (locale: 'fr' | 'en' | null) => ({
  ...TEST_IDENTITY,
  user: { ...TEST_IDENTITY.user, locale },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('language preference', () => {
  it('switching the language while signed in applies at once and saves it on the profile', async () => {
    const calls: { method?: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        if (String(input).endsWith('/auth/me')) {
          calls.push({ method: init.method, body: JSON.parse(String(init.body)) });
          return jsonResponse(identity('en'));
        }
        throw new Error(`Unexpected call ${String(input)}`);
      }),
    );
    const { user } = renderApp('/');

    await user.click(await screen.findByRole('button', { name: 'English' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: translations.en.dashboard.title }),
    ).toBeInTheDocument();
    await waitFor(() => expect(calls).toEqual([{ method: 'PATCH', body: { locale: 'en' } }]));
    await waitFor(() => {
      const state = getAuthState();
      expect(state.status === 'authenticated' && state.identity.user.locale).toBe('en');
    });
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
  });

  it('keeps the language on this device and says so when the profile cannot be updated', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const { user } = renderApp('/');

    await user.click(await screen.findByRole('button', { name: 'English' }));

    expect(await screen.findByText(translations.en.language.saveFailed)).toBeInTheDocument();
    expect(getCurrentLocale()).toBe('en');
  });

  it('on sign-in, the language saved on the profile wins over the one of this device', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ accessToken: 'a.b.c', expiresIn: 900, ...identity('en') })),
    );
    expect(getCurrentLocale()).toBe('fr');
    renderApp('/', { status: 'loading' }); // the session is restored at start-up

    expect(
      await screen.findByRole('heading', { level: 1, name: translations.en.dashboard.title }),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
  });

  it('an account that never chose a language keeps the one of this device', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ accessToken: 'a.b.c', expiresIn: 900, ...identity(null) })),
    );
    renderApp('/', { status: 'loading' });

    expect(
      await screen.findByRole('heading', { level: 1, name: translations.fr.dashboard.title }),
    ).toBeInTheDocument();
  });

  it('switching on the login screen changes the language without calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { user } = renderApp('/login', { status: 'anonymous' });

    await user.click(await screen.findByRole('button', { name: 'English' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: translations.en.auth.title }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
