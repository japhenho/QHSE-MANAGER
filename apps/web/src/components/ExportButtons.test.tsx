import { EXPORT_MAX_ROWS, formatNumber, PERMISSIONS, type PermissionKey } from '@qhse/shared';
import { getDefaultNormalizer, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../i18n/locales';
import { browser } from '../lib/browser';
import { identityWith, jsonResponse, renderApp, scopedIdentity } from '../test/render-app';

const fr = translations.fr;
const exports = fr.exports;
const EMPTY_PAGE = { items: [], page: 1, pageSize: 25, total: 0 };
const CSV = '﻿Numéro;Titre\r\nACT-0001;DÉMO Remplacer le joint\r\n';

interface Call {
  path: string;
  search: URLSearchParams;
  authorization: string | null;
}

/** The list answers an empty page; its export answers `exported`. */
function stubApi(list: string, exported: () => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const path = url.pathname.replace('/api/v1', '');
      calls.push({
        path,
        search: url.searchParams,
        authorization: new Headers(init.headers).get('Authorization'),
      });
      if (path === list) return jsonResponse(EMPTY_PAGE);
      if (path === `${list}/export`) return exported();
      if (path.endsWith('-sites')) return jsonResponse([]);
      throw new Error(`Unexpected API call: ${path}`);
    }),
  );
  return calls;
}

const csvFile = () =>
  new Response(CSV, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="actions-2026-12-05.csv"',
    },
  });

const exportGroup = () => screen.findByRole('group', { name: exports.group });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('list exports', () => {
  it('are offered only with the export permission of the list, even on one site', async () => {
    stubApi('/capa', csvFile);
    const reader: PermissionKey[] = [PERMISSIONS.CAPA_READ];
    const { unmount } = renderApp('/capa', {
      status: 'authenticated',
      identity: identityWith(reader),
    });
    await screen.findByRole('heading', { name: fr.capa.title, level: 1 });
    expect(screen.queryByRole('group', { name: exports.group })).not.toBeInTheDocument();
    unmount();

    renderApp('/capa', {
      status: 'authenticated',
      identity: scopedIdentity([PERMISSIONS.CAPA_READ, PERMISSIONS.CAPA_EXPORT]),
    });
    const group = await exportGroup();
    expect(within(group).getByRole('button', { name: exports.csvLabel })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: exports.xlsxLabel })).toBeInTheDocument();
  });

  it('send the filters of the list, every page, in the interface language, and save the file', async () => {
    const calls = stubApi('/capa', csvFile);
    const saved = vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp('/capa');

    await user.click(await screen.findByRole('checkbox', { name: fr.capa.filters.overdue }));
    await user.click(within(await exportGroup()).getByRole('button', { name: exports.csvLabel }));

    await screen.findByText(exports.done.replace('{{name}}', 'actions-2026-12-05.csv'));
    const call = calls.find((item) => item.path === '/capa/export');
    expect(call?.authorization).toBe('Bearer test-access-token');
    expect(Object.fromEntries(call?.search ?? [])).toEqual({
      sort: 'dueDate',
      order: 'asc',
      overdue: 'true',
      format: 'csv',
      locale: 'fr',
    });
    expect(saved).toHaveBeenCalledTimes(1);
    const [blob, name] = saved.mock.calls[0] ?? [];
    expect(name).toBe('actions-2026-12-05.csv');
    expect(new Uint8Array(await (blob as Blob).arrayBuffer()).slice(0, 3)).toEqual(
      new Uint8Array([0xef, 0xbb, 0xbf]),
    );
  });

  it('ask the register for XLSX with its own filters', async () => {
    const calls = stubApi(
      '/risks',
      () =>
        new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': 'attachment; filename="risques-2026-12-05.xlsx"',
          },
        }),
    );
    const saved = vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp('/risks');

    await user.click(within(await exportGroup()).getByRole('button', { name: exports.xlsxLabel }));

    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(saved.mock.calls[0]?.[1]).toBe('risques-2026-12-05.xlsx');
    const call = calls.find((item) => item.path === '/risks/export');
    expect(call?.search.get('status')).toBe('ACTIVE');
    expect(call?.search.get('format')).toBe('xlsx');
    expect(call?.search.has('page')).toBe(false);
  });

  it('explain a refusal over the maximum, and save nothing', async () => {
    stubApi('/incidents', () =>
      jsonResponse(
        {
          code: 'BAD_REQUEST',
          message: 'developer message',
          details: { reason: 'export_too_large', count: 7250, max: EXPORT_MAX_ROWS },
        },
        422,
      ),
    );
    const saved = vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp('/incidents');

    await user.click(within(await exportGroup()).getByRole('button', { name: exports.csvLabel }));

    const message = exports.tooLarge
      .replace('{{count}}', formatNumber(7250, 'fr'))
      .replace('{{max}}', formatNumber(EXPORT_MAX_ROWS, 'fr'));
    const shown = await screen.findByText(message, {
      normalizer: getDefaultNormalizer({ trim: false, collapseWhitespace: false }),
    });
    expect(shown.closest('[role="alert"]')).not.toBeNull();
    expect(screen.queryByText('developer message')).not.toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
  });

  it('are on the inspection list too', async () => {
    const calls = stubApi('/inspections', csvFile);
    vi.spyOn(browser, 'save').mockImplementation(() => undefined);
    const { user } = renderApp('/inspections');

    await user.click(within(await exportGroup()).getByRole('button', { name: exports.csvLabel }));

    await waitFor(() =>
      expect(calls.some((item) => item.path === '/inspections/export')).toBe(true),
    );
  });
});
