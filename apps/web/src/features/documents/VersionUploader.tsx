import { type DocumentVersionView, type DocumentView, formatFileSize } from '@qhse/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, buttonClasses } from '../../components/ui';
import { UploadIcon } from '../../components/ui/icons';
import { getCurrentLocale } from '../../i18n';
import { newClientId } from '../../lib/api';
import { Notice } from '../account/PublicPage';
import { addVersion } from './api';
import { describeDocumentError, documentErrorReason } from './errors';
import { fileErrorReason } from '../files/errors';

type UploadState =
  | { step: 'idle' }
  | { step: 'uploading'; fraction: number }
  | { step: 'failed'; error: unknown }
  | { step: 'cancelled' };

interface Selection {
  file: File;
  /** Kept across retries of this file: the server adds the version only once. */
  id: string;
}

/** Errors a retry of the same request cannot fix. */
const FINAL_REASONS = new Set([
  'file_type_not_allowed',
  'file_too_large',
  'file_empty',
  'file_infected',
  'archived',
  'stale_version',
]);

/**
 * Publishes a new version: the file, an optional note, the document version the user
 * read. Progress, cancellation and retry under the same identifier, like any upload.
 */
export function VersionUploader({
  document,
  onPublished,
  onReload,
}: {
  document: DocumentView;
  onPublished: (version: DocumentVersionView) => void;
  /** Fetches the document again after someone else published a version. */
  onReload: () => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [state, setState] = useState<UploadState>({ step: 'idle' });
  const locale = getCurrentLocale();

  useEffect(() => () => abortRef.current?.abort(), []);

  function choose(file: File | undefined) {
    setState({ step: 'idle' });
    setSelection(file ? { file, id: newClientId() } : null);
  }

  async function send() {
    if (!selection) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ step: 'uploading', fraction: 0 });
    try {
      const version = await addVersion({
        documentId: document.id,
        version: document.version,
        file: selection.file,
        changeNote: changeNote.trim(),
        id: selection.id,
        signal: controller.signal,
        onProgress: (fraction) => setState({ step: 'uploading', fraction }),
      });
      setState({ step: 'idle' });
      setSelection(null);
      setChangeNote('');
      if (inputRef.current) inputRef.current.value = '';
      onPublished(version);
    } catch (error) {
      if (controller.signal.aborted) {
        setState({ step: 'cancelled' });
        return;
      }
      // The identifier is already bound to another content: start afresh.
      if (documentErrorReason(error) === 'id_taken') {
        setSelection({ ...selection, id: newClientId() });
      }
      setState({ step: 'failed', error });
    } finally {
      abortRef.current = null;
    }
  }

  const uploading = state.step === 'uploading';
  const percent = uploading ? Math.round(state.fraction * 100) : 0;
  const failedReason =
    state.step === 'failed'
      ? (documentErrorReason(state.error) ?? fileErrorReason(state.error))
      : undefined;
  const retryable =
    state.step === 'cancelled' ||
    (state.step === 'failed' && !FINAL_REASONS.has(failedReason ?? ''));

  return (
    <section
      aria-labelledby={`${inputId}-title`}
      className="mb-6 flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
    >
      <h2 id={`${inputId}-title`} className="text-lg font-semibold text-fg">
        {t('documents.upload.title')}
      </h2>
      <p className="text-sm text-fg-muted">{t('documents.upload.hint')}</p>

      <div className="flex flex-wrap items-center gap-3">
        {/* The native button of a file input is written by the browser, in its own
            language: the input is hidden and its label serves as the button. */}
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          disabled={uploading}
          onChange={(event) => choose(event.target.files?.[0])}
          className="peer sr-only"
        />
        <label
          htmlFor={inputId}
          className={buttonClasses({
            variant: 'secondary',
            className:
              'cursor-pointer peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus peer-disabled:cursor-not-allowed peer-disabled:opacity-60',
          })}
        >
          {t('documents.upload.choose')}
        </label>
        <p className="text-sm break-all text-fg-muted">
          {selection
            ? `${selection.file.name} · ${formatFileSize(selection.file.size, locale)}`
            : t('documents.upload.noneChosen')}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${inputId}-note`} className="font-semibold text-fg">
          {t('documents.upload.changeNote')}
        </label>
        <textarea
          id={`${inputId}-note`}
          rows={2}
          maxLength={500}
          disabled={uploading}
          value={changeNote}
          onChange={(event) => setChangeNote(event.target.value)}
          className="w-full rounded-control border-2 border-line-strong bg-surface-sunken px-3 py-2 text-base text-fg"
        />
      </div>

      {uploading ? (
        <div className="flex flex-col gap-2">
          <div
            role="progressbar"
            aria-label={t('documents.upload.progressLabel')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-3 w-full overflow-hidden rounded-full bg-surface-sunken"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="text-sm text-fg" aria-live="polite">
            {t('documents.upload.sending', { percent })}
          </p>
        </div>
      ) : null}

      <div aria-live="polite" className="flex flex-col gap-2">
        {state.step === 'cancelled' ? (
          <Notice tone="info">{t('documents.upload.cancelled')}</Notice>
        ) : null}
        {state.step === 'failed' ? (
          <Notice tone="danger">{describeDocumentError(state.error, t)}</Notice>
        ) : null}
        {failedReason === 'stale_version' ? (
          <div>
            <Button variant="secondary" onClick={onReload}>
              {t('documents.upload.reload')}
            </Button>
          </div>
        ) : null}
        {retryable && selection ? (
          <p className="text-sm text-fg-muted">{t('documents.upload.retryHint')}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {uploading ? (
          <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
            {t('documents.upload.cancel')}
          </Button>
        ) : (
          <Button onClick={() => void send()} disabled={!selection} className="gap-2">
            <UploadIcon className="h-5 w-5" />
            {retryable && selection ? t('documents.upload.retry') : t('documents.upload.send')}
          </Button>
        )}
      </div>
    </section>
  );
}
