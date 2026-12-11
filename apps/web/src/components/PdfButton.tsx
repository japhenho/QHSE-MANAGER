import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentLocale } from '../i18n';
import { apiDownload } from '../lib/api';
import { browser } from '../lib/browser';
import { describeError } from '../lib/errors';
import { Button, Notice } from './ui';

type Outcome = { kind: 'done'; name: string } | { kind: 'failed'; message: string };

/**
 * Downloads the printed record of a file (lot P2-16): a PDF written by the server in the
 * interface language, with the status at this instant. The server audits each
 * generation, so the file's history is read again afterwards.
 *
 * @param path the record's path (`/incidents/<id>`); the PDF is `<path>/pdf`.
 * @param historyKey the query of the record's history.
 * @param document another document than the record: its full path (`/equipment-labels/
 *   sheet`), its query, and the words of its button.
 */
export function PdfButton({
  path,
  historyKey,
  document,
}: {
  path: string;
  historyKey: QueryKey;
  document?: { path: string; query: Record<string, string>; button: string; label: string };
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | undefined>();

  async function download() {
    setBusy(true);
    setOutcome(undefined);
    try {
      const query = new URLSearchParams({ ...document?.query, locale: getCurrentLocale() });
      const url = document?.path ?? `${path}/pdf`;
      // Laying out a long record takes the server longer than reading it.
      const file = await apiDownload(`${url}?${query.toString()}`, { timeoutMs: 60_000 });
      const name = file.fileName ?? 'record.pdf';
      browser.save(file.blob, name);
      setOutcome({ kind: 'done', name });
      void queryClient.invalidateQueries({ queryKey: historyKey });
    } catch (error) {
      setOutcome({ kind: 'failed', message: describeError(error, t) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex max-w-sm flex-col gap-2 sm:items-end">
      <Button
        variant="secondary"
        loading={busy}
        aria-label={document?.label ?? t('pdf.label')}
        onClick={() => void download()}
      >
        {document?.button ?? t('pdf.button')}
      </Button>
      <div role="status" aria-live="polite">
        {busy ? <span className="sr-only">{t('pdf.busy')}</span> : null}
        {outcome?.kind === 'done' ? (
          <Notice tone="success">{t('pdf.done', { name: outcome.name })}</Notice>
        ) : null}
      </div>
      <div role="alert">
        {outcome?.kind === 'failed' ? <Notice tone="danger">{outcome.message}</Notice> : null}
      </div>
    </div>
  );
}
