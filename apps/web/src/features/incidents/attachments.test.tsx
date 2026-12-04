import {
  type IncidentAttachmentList,
  type IncidentAttachmentView,
  type IncidentView,
  PERMISSIONS,
} from '@qhse/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../../i18n/locales';
import { browser } from '../../lib/browser';
import { FakeXhr } from '../../test/fake-xhr';
import { identityWith, jsonResponse, renderApp } from '../../test/render-app';

// The browser's image codec is absent from jsdom: a photo is "reduced" to 1 000 bytes.
vi.mock('../../lib/images/prepare-image', async (original) => ({
  ...(await original<typeof import('../../lib/images/prepare-image')>()),
  prepareImage: vi.fn(async (file: File) =>
    file.type.startsWith('image/')
      ? {
          file: new File([new Uint8Array(1000)], 'IMG_0001.jpg', { type: 'image/jpeg' }),
          originalSize: file.size,
          compressed: true,
        }
      : { file, originalSize: file.size, compressed: false },
  ),
}));

const att = translations.fr.incidents.attachments;
const INCIDENT_ID = '0193a000-0000-7000-8000-000000000201';
const UPLOAD_URL = `/api/v1/incidents/${INCIDENT_ID}/attachments`;
const REPORTER = identityWith([PERMISSIONS.INCIDENT_READ, PERMISSIONS.INCIDENT_REPORT]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const INCIDENT: IncidentView = {
  id: INCIDENT_ID,
  number: 'INC-0001',
  status: 'SUBMITTED',
  siteId: '0193a000-0000-7000-8000-0000000000e1',
  siteName: 'DÉMO Terminal',
  companyId: '0193a000-0000-7000-8000-0000000000c1',
  companyName: 'DÉMO Société',
  siteTimeZone: 'Africa/Brazzaville',
  occurredAt: '2026-12-01T07:30:00.000Z',
  occurredAtLocal: '2026-12-01T08:30',
  eventType: null,
  severity: null,
  title: 'DÉMO Fuite sur raccord',
  description: 'DÉMO Égouttures sous la pompe.',
  locationDetail: null,
  reportedBy: { id: '0193a000-0000-7000-8000-000000000001', email: 'demo.user@example.test' },
  version: 3,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:15:00.000Z',
  submittedAt: '2026-12-01T09:15:00.000Z',
  availableActions: [],
  missingFields: [],
  qualification: null,
  canQualify: false,
  investigation: null,
  canOpenInvestigation: false,
};

function attachment(overrides: Partial<IncidentAttachmentView> = {}): IncidentAttachmentView {
  return {
    id: '0193a000-0000-7000-8000-000000000401',
    caption: 'DÉMO Vue du raccord',
    originalSizeBytes: 4_200_000,
    file: {
      id: '0193a000-0000-7000-8000-000000000501',
      originalName: 'IMG_0001.jpg',
      mediaType: 'image/jpeg',
      sizeBytes: 350_000,
      sha256: 'a'.repeat(64),
      scanStatus: 'NOT_SCANNED',
    },
    createdBy: { id: '0193a000-0000-7000-8000-000000000001', email: 'demo.user@example.test' },
    createdAt: '2026-12-01T09:20:00.000Z',
    archivedAt: null,
    archivedBy: null,
    canRemove: true,
    ...overrides,
  };
}

interface Call {
  call: string;
  idempotencyKey: string | null;
}

function stubApi(lists: IncidentAttachmentList[], extra: Record<string, () => Response> = {}) {
  const calls: Call[] = [];
  let reads = 0;
  const handlers: Record<string, () => Response> = {
    [`GET /incidents/${INCIDENT_ID}`]: () => jsonResponse(INCIDENT),
    [`GET /incidents/${INCIDENT_ID}/history`]: () => jsonResponse([]),
    [`GET /incidents/${INCIDENT_ID}/attachments`]: () => {
      const list = lists[Math.min(reads, lists.length - 1)];
      reads += 1;
      return jsonResponse(list);
    },
    ...extra,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const call = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push({ call, idempotencyKey: new Headers(init.headers).get('Idempotency-Key') });
      const handler = handlers[call];
      if (!handler) throw new Error(`Unexpected API call: ${call}`);
      return handler();
    }),
  );
  return calls;
}

const open = () =>
  renderApp(`/incidents/${INCIDENT_ID}`, { status: 'authenticated', identity: REPORTER });
const region = () => screen.findByRole('region', { name: att.title });
const pdf = () => new File([new Uint8Array(2048)], 'rapport.pdf', { type: 'application/pdf' });

beforeEach(() => {
  FakeXhr.attempts = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('incident attachments (lot P2-04)', () => {
  it('lists the attachments with their weights, the removed ones apart, and no adding without the right', async () => {
    stubApi([
      {
        items: [
          attachment(),
          attachment({
            id: '0193a000-0000-7000-8000-000000000402',
            caption: null,
            originalSizeBytes: null,
            file: { ...attachment().file, originalName: 'ancien.pdf', sizeBytes: 2048 },
            archivedAt: '2026-12-01T10:00:00.000Z',
            archivedBy: { id: 'x', email: 'demo.qhse@example.test' },
            canRemove: false,
          }),
        ],
        canAdd: false,
        limit: 20,
      },
    ]);
    open();
    const panel = await region();
    expect(await within(panel).findByText('DÉMO Vue du raccord')).toBeInTheDocument();
    expect(within(panel).getByText(/réduite, 4\sMo à l’origine/)).toBeInTheDocument();
    const [first] = within(panel).getAllByRole('listitem');
    expect(first).toHaveTextContent(/Ajoutée par demo\.user@example\.test le 01\/12\/2026 10:20/);
    expect(within(panel).getByText(att.removedTitle.replace('{{count}}', '1'))).toBeInTheDocument();
    expect(within(panel).getByText(/Retirée par demo\.qhse@example\.test/)).toBeInTheDocument();
    expect(within(panel).queryByText(att.addTitle)).not.toBeInTheDocument();
  });

  it('reduces a photo, sends it with its caption, original weight and a client id', async () => {
    const calls = stubApi([
      { items: [], canAdd: true, limit: 20 },
      { items: [attachment()], canAdd: true, limit: 20 },
    ]);
    const { user } = open();
    const panel = await region();
    const photo = new File([new Uint8Array(4_200_000)], 'IMG_0001.png', { type: 'image/png' });
    await user.upload(await within(panel).findByLabelText(att.takePhoto), photo);
    expect(
      await within(panel).findByText(/IMG_0001\.jpg · 1\s000\soctets \(au lieu de 4\sMo\)/),
    ).toBeInTheDocument();
    expect(within(panel).getByLabelText(att.takePhoto)).toHaveAttribute('capture', 'environment');
    await user.type(within(panel).getByLabelText(att.caption), 'DÉMO Vue du raccord');
    await user.click(within(panel).getByRole('button', { name: att.send }));

    const attempt = FakeXhr.attempts[0] as FakeXhr;
    expect(attempt.url).toContain(UPLOAD_URL);
    expect(attempt.form?.get('id')).toMatch(UUID);
    expect(attempt.form?.get('caption')).toBe('DÉMO Vue du raccord');
    expect(attempt.form?.get('originalSize')).toBe('4200000');
    expect((attempt.form?.get('file') as File).name).toBe('IMG_0001.jpg');
    attempt.progress(500, 1000);
    expect(await within(panel).findByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
    attempt.respond(201, attachment());

    expect(await within(panel).findByText(att.added)).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.filter((entry) => entry.call.endsWith('/attachments'))).toHaveLength(2),
    );
    expect(within(panel).getByLabelText(att.caption)).toHaveValue('');
  });

  it('sends a document as it is, and resumes a failed upload under the same identifier', async () => {
    stubApi([{ items: [], canAdd: true, limit: 20 }]);
    const { user } = open();
    const panel = await region();
    await user.upload(await within(panel).findByLabelText(att.chooseFile), pdf());
    await user.click(within(panel).getByRole('button', { name: att.send }));
    const first = FakeXhr.attempts[0] as FakeXhr;
    expect(first.form?.get('originalSize')).toBeNull();
    first.fail();
    expect(await within(panel).findByText(att.retryHint)).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: att.retry }));
    const second = FakeXhr.attempts[1] as FakeXhr;
    expect(second.form?.get('id')).toBe(first.form?.get('id'));
    await user.click(within(panel).getByRole('button', { name: att.cancel }));
    expect(second.aborted).toBe(true);
    expect(await within(panel).findByText(att.cancelled)).toBeInTheDocument();
  });

  it('explains a refusal that a retry cannot fix', async () => {
    stubApi([{ items: [], canAdd: true, limit: 20 }]);
    const { user } = open();
    const panel = await region();
    await user.upload(await within(panel).findByLabelText(att.chooseFile), pdf());
    await user.click(within(panel).getByRole('button', { name: att.send }));
    (FakeXhr.attempts[0] as FakeXhr).respond(409, {
      code: 'CONFLICT',
      message: 'developer message',
      details: { reason: 'too_many_attachments' },
    });
    expect(
      await within(panel).findByText(translations.fr.incidents.errors.too_many_attachments),
    ).toBeInTheDocument();
    expect(within(panel).queryByText(att.retryHint)).not.toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: att.send })).toBeInTheDocument();
  });

  it('removes after a confirmation, with an idempotency key, and downloads by a signed link', async () => {
    const removed = attachment({
      archivedAt: '2026-12-01T10:00:00.000Z',
      archivedBy: { id: 'x', email: 'demo.user@example.test' },
      canRemove: false,
    });
    const calls = stubApi(
      [
        { items: [attachment()], canAdd: true, limit: 20 },
        { items: [removed], canAdd: true, limit: 20 },
      ],
      {
        [`POST /incidents/${INCIDENT_ID}/attachments/${removed.id}/archive`]: () =>
          jsonResponse(removed),
        [`POST /incidents/${INCIDENT_ID}/attachments/${removed.id}/download-link`]: () =>
          jsonResponse({
            url: 'http://localhost:3000/api/v1/files/content/abc.def',
            expiresAt: '2026-12-01T10:05:00.000Z',
          }),
      },
    );
    const opened = vi.spyOn(browser, 'open').mockImplementation(() => undefined);
    const { user } = open();
    const panel = await region();

    await user.click(
      await within(panel).findByRole('button', {
        name: att.downloadNamed.replace('{{name}}', 'DÉMO Vue du raccord'),
      }),
    );
    await waitFor(() =>
      expect(opened).toHaveBeenCalledWith('http://localhost:3000/api/v1/files/content/abc.def'),
    );

    await user.click(
      within(panel).getByRole('button', {
        name: att.removeNamed.replace('{{name}}', 'DÉMO Vue du raccord'),
      }),
    );
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: att.removeConfirm }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    const archive = calls.find((entry) => entry.call.endsWith('/archive'));
    expect(archive?.idempotencyKey).toMatch(UUID);
    expect(
      await within(panel).findByText(att.removedTitle.replace('{{count}}', '1')),
    ).toBeInTheDocument();
    expect(within(panel).getByText(att.empty)).toBeInTheDocument();
  });
});
