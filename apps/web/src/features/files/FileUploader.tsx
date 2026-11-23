import {
  FILE_MEDIA_TYPES,
  type FileMediaType,
  type FilePolicy,
  type FileView,
  formatFileSize,
} from '@qhse/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, buttonClasses } from '../../components/ui';
import { UploadIcon } from '../../components/ui/icons';
import { getCurrentLocale } from '../../i18n';
import { newClientId } from '../../lib/api';
import { Notice } from '../account/PublicPage';
import { uploadFile } from './api';
import { describeFileError, fileErrorReason } from './errors';

type UploadState =
  | { step: 'idle' }
  | { step: 'uploading'; fraction: number }
  | { step: 'failed'; error: unknown }
  | { step: 'cancelled' }
  | { step: 'done'; file: FileView };

interface Selection {
  file: File;
  /** Kept across retries of this file: the server stores it only once. */
  id: string;
}

/** Extensions offered by the file picker (a hint: the server checks the content). */
function acceptAttribute(types: readonly FileMediaType[]): string {
  const extensions = types.map((type) => `.${FILE_MEDIA_TYPES[type]}`);
  if (types.includes('image/jpeg')) extensions.push('.jpeg');
  return [...extensions, ...types].join(',');
}

/**
 * Upload with progress, cancellation and retry. A selected file gets one client
 * identifier for all its attempts: retrying after a lost answer or a dropped
 * connection never stores the file twice.
 */
export function FileUploader({
  policy,
  onUploaded,
}: {
  policy: FilePolicy;
  onUploaded: (file: FileView) => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [state, setState] = useState<UploadState>({ step: 'idle' });
  const [localError, setLocalError] = useState<string | null>(null);
  const locale = getCurrentLocale();

  useEffect(() => () => abortRef.current?.abort(), []);

  const typeNames = policy.allowedTypes
    .map((type) => t(`files.types.${FILE_MEDIA_TYPES[type]}`))
    .join(', ');

  function choose(file: File | undefined) {
    setState({ step: 'idle' });
    setLocalError(null);
    if (!file) {
      setSelection(null);
      return;
    }
    if (file.size === 0) setLocalError(t('files.errors.file_empty'));
    else if (file.size > policy.maxBytes) setLocalError(t('files.errors.file_too_large'));
    setSelection({ file, id: newClientId() });
  }

  async function send() {
    if (!selection || localError) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ step: 'uploading', fraction: 0 });
    try {
      const stored = await uploadFile({
        file: selection.file,
        id: selection.id,
        signal: controller.signal,
        onProgress: (fraction) => setState({ step: 'uploading', fraction }),
      });
      setState({ step: 'done', file: stored });
      setSelection(null);
      if (inputRef.current) inputRef.current.value = '';
      onUploaded(stored);
    } catch (error) {
      if (controller.signal.aborted) {
        setState({ step: 'cancelled' });
        return;
      }
      // The identifier is already bound to another content: start afresh.
      if (fileErrorReason(error) === 'id_taken') setSelection({ ...selection, id: newClientId() });
      setState({ step: 'failed', error });
    } finally {
      abortRef.current = null;
    }
  }

  const uploading = state.step === 'uploading';
  const percent = uploading ? Math.round(state.fraction * 100) : 0;
  const retryable =
    state.step === 'cancelled' ||
    (state.step === 'failed' &&
      !['file_type_not_allowed', 'file_too_large', 'file_empty', 'file_infected'].includes(
        fileErrorReason(state.error) ?? '',
      ));

  return (
    <section
      aria-labelledby={`${inputId}-title`}
      className="mb-6 flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
    >
      <h2 id={`${inputId}-title`} className="text-lg font-semibold text-fg">
        {t('files.upload.title')}
      </h2>
      <p className="text-sm text-fg-muted">
        {t('files.upload.accepted', {
          types: typeNames,
          size: formatFileSize(policy.maxBytes, locale),
        })}
        {policy.scanEnabled ? null : ` ${t('files.upload.noAntivirus')}`}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        {/* The native button of a file input is written by the browser, in its own
            language: the input is hidden and its label serves as the button. */}
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={acceptAttribute(policy.allowedTypes)}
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
          {t('files.upload.choose')}
        </label>
        <p className="text-sm break-all text-fg-muted">
          {selection
            ? `${selection.file.name} · ${formatFileSize(selection.file.size, locale)}`
            : t('files.upload.noneChosen')}
        </p>
      </div>

      {localError ? <Notice tone="danger">{localError}</Notice> : null}

      {uploading ? (
        <div className="flex flex-col gap-2">
          <div
            role="progressbar"
            aria-label={t('files.upload.progressLabel')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-3 w-full overflow-hidden rounded-full bg-surface-sunken"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>{' '}
          <p className="text-sm text-fg" aria-live="polite">
            {t('files.upload.sending', { percent })}
          </p>
        </div>
      ) : null}

      <div aria-live="polite" className="flex flex-col gap-2">
        {state.step === 'done' ? (
          <Notice tone="success">
            {t('files.upload.done', { name: state.file.originalName })}
          </Notice>
        ) : null}
        {state.step === 'cancelled' ? (
          <Notice tone="info">{t('files.upload.cancelled')}</Notice>
        ) : null}
        {state.step === 'failed' && selection ? (
          <Notice tone="danger">
            {t('files.upload.failed', { name: selection.file.name })}{' '}
            {describeFileError(state.error, t)}
          </Notice>
        ) : null}
        {retryable && selection ? (
          <p className="text-sm text-fg-muted">{t('files.upload.retryHint')}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {uploading ? (
          <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
            {t('files.upload.cancel')}
          </Button>
        ) : (
          <Button
            onClick={() => void send()}
            disabled={!selection || localError !== null}
            className="gap-2"
          >
            <UploadIcon className="h-5 w-5" />
            {retryable && selection ? t('files.upload.retry') : t('files.upload.send')}
          </Button>
        )}
      </div>
    </section>
  );
}
