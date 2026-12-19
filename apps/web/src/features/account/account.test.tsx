import { PERMISSIONS, type UserSummary } from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { identityWith, jsonResponse, renderApp, TEST_IDENTITY } from '../../test/render-app';

const fr = translations.fr;
const TOKEN = `0193a000-0000-7000-8000-0000000000aa.${'A'.repeat(43)}`;
const STRONG = 'une phrase de passe solide';

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function stubApi(handlers: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call = {
        method: init.method ?? 'GET',
        path: url.pathname.replace('/api/v1', ''),
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      const handler = handlers[`${call.method} ${call.path}`];
      if (!handler) throw new Error(`Unexpected API call: ${call.method} ${call.path}`);
      return handler(call);
    }),
  );
  return calls;
}

const error = (status: number, code: string, details: object) =>
  jsonResponse({ code, message: 'developer text', details }, status);
const noContent = () => new Response(null, { status: 204 });

async function choosePassword(
  user: ReturnType<typeof renderApp>['user'],
  password = STRONG,
  confirm = password,
) {
  await user.type(await screen.findByLabelText(fr.account.password.new), password);
  await user.type(screen.getByLabelText(fr.account.password.confirm), confirm);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('activation link', () => {
  it('reads the secret from the fragment, removes it from the address bar, and activates', async () => {
    const calls = stubApi({ 'POST /auth/activate': noContent });
    const replace = vi.spyOn(window.history, 'replaceState');
    const { user } = renderApp(`/activate#${TOKEN}`, { status: 'anonymous' });

    expect(
      await screen.findByRole('heading', { level: 1, name: fr.account.activate.title }),
    ).toBeInTheDocument();
    expect(replace).toHaveBeenCalled();
    await choosePassword(user);
    await user.click(screen.getByRole('button', { name: fr.account.activate.submit }));

    expect(await screen.findByText(fr.account.activate.done)).toBeInTheDocument();
    expect(calls).toEqual([
      { method: 'POST', path: '/auth/activate', body: { token: TOKEN, password: STRONG } },
    ]);
    expect(screen.getByRole('link', { name: fr.account.toLogin })).toHaveAttribute(
      'href',
      '/login',
    );
  });

  it('checks the two entries and the length before calling the API', async () => {
    const calls = stubApi({});
    const { user } = renderApp(`/activate#${TOKEN}`, { status: 'anonymous' });

    await choosePassword(user, STRONG, 'autre chose encore');
    await user.click(screen.getByRole('button', { name: fr.account.activate.submit }));
    expect(await screen.findByText(fr.account.mismatch)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(fr.account.password.new));
    await user.type(screen.getByLabelText(fr.account.password.new), 'court');
    await user.click(screen.getByRole('button', { name: fr.account.activate.submit }));
    expect(await screen.findByText(fr.account.errors.weak.too_short)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('explains a password refused by the server policy, and a used or expired link', async () => {
    let attempt = 0;
    stubApi({
      'POST /auth/activate': () =>
        (attempt += 1) === 1
          ? error(400, 'BAD_REQUEST', { reason: 'weak_password', problem: 'too_common' })
          : error(400, 'BAD_REQUEST', { reason: 'invalid_link' }),
    });
    const { user } = renderApp(`/activate#${TOKEN}`, { status: 'anonymous' });

    await choosePassword(user);
    await user.click(screen.getByRole('button', { name: fr.account.activate.submit }));
    expect(await screen.findByText(fr.account.errors.weak.too_common)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: fr.account.activate.submit }));
    expect(await screen.findByText(fr.account.errors.invalid_link)).toBeInTheDocument();
  });

  it('says so when the link is incomplete, without calling the API', async () => {
    const calls = stubApi({});
    renderApp('/activate', { status: 'anonymous' });
    expect(await screen.findByText(fr.account.missingLink)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('the reset link works the same way on its own page', async () => {
    const calls = stubApi({ 'POST /auth/password/reset': noContent });
    const { user } = renderApp(`/reset-password#${TOKEN}`, { status: 'anonymous' });

    await choosePassword(user);
    await user.click(await screen.findByRole('button', { name: fr.account.reset.submit }));
    expect(await screen.findByText(fr.account.reset.done)).toBeInTheDocument();
    expect(calls[0]?.path).toBe('/auth/password/reset');
  });
});

describe('forgotten password', () => {
  it('is reachable from the login screen and always gives the same neutral answer', async () => {
    const calls = stubApi({
      'POST /auth/password/forgot': () => new Response(null, { status: 202 }),
    });
    const { user } = renderApp('/login', { status: 'anonymous' });

    await user.click(await screen.findByRole('link', { name: fr.account.forgot.link }));
    await screen.findByRole('heading', { level: 1, name: fr.account.forgot.title });
    await user.type(await screen.findByLabelText(fr.auth.organization), 'demo-org');
    await user.type(screen.getByLabelText(fr.auth.email), 'someone@example.test');
    await user.click(screen.getByRole('button', { name: fr.account.forgot.submit }));

    expect(await screen.findByText(fr.account.forgot.done)).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({ organization: 'demo-org', email: 'someone@example.test' });
  });
});

describe('my account', () => {
  it('changes the password and confirms that the other sessions were closed', async () => {
    const calls = stubApi({
      'POST /auth/password': noContent,
      'GET /devices/mine': () => jsonResponse([]),
    });
    const { user } = renderApp('/');

    await user.click(await screen.findByRole('link', { name: new RegExp(fr.account.myAccount) }));
    await user.type(
      await screen.findByLabelText(fr.account.password.current),
      'ancien mot de passe',
    );
    await choosePassword(user);
    await user.click(screen.getByRole('button', { name: fr.account.password.submit }));

    expect(await screen.findByText(fr.account.password.changed)).toBeInTheDocument();
    expect(calls.find((call) => call.path === '/auth/password')?.body).toEqual({
      currentPassword: 'ancien mot de passe',
      newPassword: STRONG,
    });
    expect(screen.getByLabelText(fr.account.password.current)).toHaveValue('');
  });

  it('explains a wrong current password', async () => {
    stubApi({
      'POST /auth/password': () => error(400, 'BAD_REQUEST', { reason: 'wrong_password' }),
      'GET /devices/mine': () => jsonResponse([]),
    });
    const { user } = renderApp('/account');

    await user.type(await screen.findByLabelText(fr.account.password.current), 'faux');
    await choosePassword(user);
    await user.click(screen.getByRole('button', { name: fr.account.password.submit }));
    expect(await screen.findByText(fr.account.errors.wrong_password)).toBeInTheDocument();
  });
});

describe('user administration', () => {
  const INVITED: UserSummary = {
    id: '0193a000-0000-7000-8000-0000000000u3',
    email: 'new.hire@example.test',
    status: 'INVITED',
    assignments: [],
  };
  const ACTIVE: UserSummary = {
    id: '0193a000-0000-7000-8000-0000000000u4',
    email: 'worker@example.test',
    status: 'ACTIVE',
    assignments: [],
  };
  const DISABLED: UserSummary = {
    id: '0193a000-0000-7000-8000-0000000000u5',
    email: 'gone@example.test',
    status: 'DISABLED',
    assignments: [],
  };
  const SELF: UserSummary = { ...TEST_IDENTITY.user, status: 'ACTIVE', assignments: [] };
  const LINK = {
    url: `http://localhost:5173/activate#${TOKEN}`,
    expiresAt: '2026-11-26T10:00:00.000Z',
  };
  const page = (items: UserSummary[]) =>
    jsonResponse({ items, page: 1, pageSize: 25, total: items.length });
  const base = {
    'GET /users': () => page([SELF, INVITED, ACTIVE, DISABLED]),
    'GET /roles': () => jsonResponse({ items: [], page: 1, pageSize: 100, total: 0 }),
    'GET /companies': () => jsonResponse({ items: [], page: 1, pageSize: 100, total: 0 }),
    'GET /sites': () => jsonResponse({ items: [], page: 1, pageSize: 100, total: 0 }),
    'GET /departments': () => jsonResponse({ items: [], page: 1, pageSize: 100, total: 0 }),
  };
  const rowOf = async (email: string) =>
    (await screen.findByText(email, { selector: 'p' })).closest('li') as HTMLElement;

  it('invites someone and shows the link to hand over when no e-mail is sent', async () => {
    const calls = stubApi({
      ...base,
      'POST /users/invitations': () =>
        jsonResponse({ user: INVITED, emailSent: false, link: LINK }, 201),
    });
    const { user } = renderApp('/users');

    await user.type(await screen.findByLabelText(fr.users.invite.email), 'New.Hire@example.test');
    await user.selectOptions(screen.getByLabelText(fr.users.invite.locale), 'English');
    await user.click(screen.getByRole('button', { name: fr.users.invite.submit }));

    const panel = await screen.findByRole('region', {
      name: fr.users.link.title.replace('{{email}}', INVITED.email),
    });
    expect(within(panel).getByLabelText(fr.users.link.field)).toHaveValue(LINK.url);
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      email: 'new.hire@example.test',
      locale: 'en',
    });
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0); // the link is kept nowhere
  });

  it('only confirms when the invitation was e-mailed', async () => {
    stubApi({
      ...base,
      'POST /users/invitations': () =>
        jsonResponse({ user: INVITED, emailSent: true, link: null }, 201),
    });
    const { user } = renderApp('/users');

    await user.type(await screen.findByLabelText(fr.users.invite.email), 'new.hire@example.test');
    await user.click(screen.getByRole('button', { name: fr.users.invite.submit }));
    expect(
      await screen.findByText(fr.users.link.emailSent.replace('{{email}}', INVITED.email)),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(fr.users.link.field)).not.toBeInTheDocument();
  });

  it('explains an e-mail already used', async () => {
    stubApi({
      ...base,
      'POST /users/invitations': () => error(409, 'CONFLICT', { reason: 'email_taken' }),
    });
    const { user } = renderApp('/users');
    await user.type(await screen.findByLabelText(fr.users.invite.email), 'worker@example.test');
    await user.click(screen.getByRole('button', { name: fr.users.invite.submit }));
    expect(await screen.findByText(fr.account.errors.email_taken)).toBeInTheDocument();
  });

  it('offers the actions that fit each status, and never disabling oneself', async () => {
    stubApi(base);
    renderApp('/users');

    const invited = await rowOf(INVITED.email);
    expect(within(invited).getByText(fr.users.statusInvited)).toBeInTheDocument();
    expect(
      within(invited).getByRole('button', { name: fr.users.actions.resend }),
    ).toBeInTheDocument();
    expect(
      within(await rowOf(ACTIVE.email)).getByRole('button', { name: fr.users.actions.reset }),
    ).toBeInTheDocument();
    expect(
      within(await rowOf(DISABLED.email)).getByRole('button', { name: fr.users.actions.enable }),
    ).toBeInTheDocument();
    expect(
      within(await rowOf(DISABLED.email)).queryByRole('button', { name: fr.users.actions.disable }),
    ).not.toBeInTheDocument();
    expect(
      within(await rowOf(SELF.email)).queryByRole('button', { name: fr.users.actions.disable }),
    ).not.toBeInTheDocument();
  });

  it('disables after confirmation, and explains the last-administrator refusal', async () => {
    const calls = stubApi({
      ...base,
      [`POST /users/${ACTIVE.id}/disable`]: () =>
        error(409, 'CONFLICT', { reason: 'last_administrator' }),
    });
    const { user } = renderApp('/users');

    const row = await rowOf(ACTIVE.email);
    await user.click(within(row).getByRole('button', { name: fr.users.actions.disable }));
    expect(calls.some((call) => call.path.endsWith('/disable'))).toBe(false);
    await user.click(within(row).getByRole('button', { name: fr.users.actions.disableConfirmYes }));
    expect(await within(row).findByText(fr.account.errors.last_administrator)).toBeInTheDocument();
  });

  it('issues a reset link for an active user', async () => {
    stubApi({
      ...base,
      [`POST /users/${ACTIVE.id}/password-reset`]: () =>
        jsonResponse({
          user: ACTIVE,
          emailSent: false,
          link: { ...LINK, url: `http://localhost:5173/reset-password#${TOKEN}` },
        }),
    });
    const { user } = renderApp('/users');

    await user.click(
      within(await rowOf(ACTIVE.email)).getByRole('button', { name: fr.users.actions.reset }),
    );
    expect(
      await screen.findByDisplayValue(`http://localhost:5173/reset-password#${TOKEN}`),
    ).toBeInTheDocument();
  });

  it('shows neither the invitation form nor the actions without user:manage', async () => {
    stubApi({ 'GET /users': () => page([SELF, ACTIVE]) });
    renderApp('/users', {
      status: 'authenticated',
      identity: identityWith([PERMISSIONS.USER_READ]),
    });

    await rowOf(ACTIVE.email);
    expect(screen.queryByLabelText(fr.users.invite.email)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: fr.users.actions.reset })).not.toBeInTheDocument();
  });

  it('refreshes the list after enabling an account', async () => {
    let enabled = false;
    stubApi({
      ...base,
      'GET /users': () => page([SELF, enabled ? { ...DISABLED, status: 'ACTIVE' } : DISABLED]),
      [`POST /users/${DISABLED.id}/enable`]: () => {
        enabled = true;
        return jsonResponse({ ...DISABLED, status: 'ACTIVE' });
      },
    });
    const { user } = renderApp('/users');

    await user.click(
      within(await rowOf(DISABLED.email)).getByRole('button', { name: fr.users.actions.enable }),
    );
    await waitFor(async () =>
      expect(
        within(await rowOf(DISABLED.email)).getByText(fr.users.statusActive),
      ).toBeInTheDocument(),
    );
  });
});
