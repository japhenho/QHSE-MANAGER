import {
  EXPORT_MAX_ROWS,
  type ExportErrorReason,
  type ExportFormat,
  formatNumber,
} from '@qhse/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentLocale } from '../i18n';
import { apiDownload, isApiRequestError } from '../lib/api';
import { browser } from '../lib/browser';
import { describeError } from '../lib/errors';
import { Button, Notice } from './ui';

interface ExportRefusal {
  reason: ExportErrorReason;
  count?: number;
  max?: number;
}

function refusalOf(error: unknown): ExportRefusal | undefined {
  if (!isApiRequestError(error) || error.kind !== 'http') return undefined;
  const details = error.apiError?.details as Partial<ExportRefusal> | undefined;
  return details?.reason === 'export_too_large' ? (details as ExportRefusal) : undefined;
}

type Outcome = { kind: 'done'; name: string } | { kind: 'failed'; message: string };

/**
 * Exports a list as the user sees it (lot P2-15): the same filters, every page, as a CSV
 * or XLSX file written in the interface language. The server keeps to the user's scope
 * and refuses beyond its maximum; the refusal is explained here.
 *
 * @param path the list's path (`/capa`); the export is `<path>/export`.
 * @param filters the list's filters, without paging.
 */
export function ExportButtons({ path, filters }: { path: string; filters: URLSearchParams }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<ExportFormat | undefined>();
  const [outcome, setOutcome] = useState<Outcome | undefined>();

  async function exportAs(format: ExportFormat) {
    const locale = getCurrentLocale();
    const query = new URLSearchParams(filters);
    query.set('format', format);
    query.set('locale', locale);
    setBusy(format);
    setOutcome(undefined);
    try {
      // A large export takes the server longer than a page of the list.
      const file = await apiDownload(`${path}/export?${query.toString()}`, { timeoutMs: 60_000 });
      const name = file.fileName ?? `export.${format}`;
      browser.save(file.blob, name);
      setOutcome({ kind: 'done', name });
    } catch (error) {
      const refusal = refusalOf(error);
      setOutcome({
        kind: 'failed',
        message: refusal
          ? t('exports.tooLarge', {
              count: formatNumber(refusal.count ?? EXPORT_MAX_ROWS + 1, locale),
              max: formatNumber(refusal.max ?? EXPORT_MAX_ROWS, locale),
            })
          : describeError(error, t),
      });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="mb-4 flex flex-col gap-2">
      <div
        role="group"
        aria-label={t('exports.group')}
        className="flex flex-wrap items-center gap-2"
      >
        <span className="text-sm font-semibold text-fg-muted" aria-hidden="true">
          {t('exports.group')}
        </span>
        {(['csv', 'xlsx'] as const).map((format) => (
          <Button
            key={format}
            variant="secondary"
            loading={busy === format}
            disabled={busy !== undefined && busy !== format}
            aria-label={t(format === 'csv' ? 'exports.csvLabel' : 'exports.xlsxLabel')}
            onClick={() => void exportAs(format)}
          >
            {t(format === 'csv' ? 'exports.csv' : 'exports.xlsx')}
          </Button>
        ))}
      </div>
      <div role="status" aria-live="polite">
        {busy !== undefined ? <span className="sr-only">{t('exports.busy')}</span> : null}
        {outcome?.kind === 'done' ? (
          <Notice tone="success">{t('exports.done', { name: outcome.name })}</Notice>
        ) : null}
      </div>
      <div role="alert">
        {outcome?.kind === 'failed' ? <Notice tone="danger">{outcome.message}</Notice> : null}
      </div>
    </div>
  );
}
