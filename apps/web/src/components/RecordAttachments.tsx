import {
  formatDateTime,
  formatFileSize,
  INCIDENT_ATTACHMENT_CAPTION_MAX_LENGTH,
} from '@qhse/shared';
import { type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type TFunction } from 'i18next';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentLocale } from '../i18n';
import { IdempotencyKeys, newClientId } from '../lib/api';
import { browser } from '../lib/browser';
import { prepareImage, type PreparedFile } from '../lib/images/prepare-image';
import { ListStates } from '../features/access/ListStates';
import { describeFileError, fileErrorReason } from '../features/files/errors';
import { Button, Card, ConfirmDialog, FileChooser, Notice, ProgressBar, TextField } from './ui';

/** What the panel shows of one file a record carries (incident attachment, CAPA evidence). */
export interface RecordFileView {
  id: string;
  caption: string | null;
  originalSizeBytes: number | null;
  file: { originalName: string; sizeBytes: number };
  createdBy: { email: string };
  createdAt: string;
  archivedAt: string | null;
  archivedBy: { email: string } | null;
  canRemove: boolean;
}

export interface RecordFileUpload {
  file: File;
  caption: string;
  /** Weight of the file the user chose, sent only when the client compressed it. */
  originalSize?: number;
  /** Chosen once per selected file: a retry sends the same one. */
  id: string;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

/** How a record's files are read and changed, and how its errors read. */
export interface RecordFileSource {
  queryKey: QueryKey;
  list: (
    signal: AbortSignal,
  ) => Promise<{ items: RecordFileView[]; canAdd: boolean; limit: number }>;
  add: (upload: RecordFileUpload) => Promise<unknown>;
  remove: (itemId: string, idempotencyKey: string) => Promise<unknown>;
  link: (itemId: string) => Promise<{ url: string }>;
  /** The record's own error reason, if the error carries one. */
  errorReason: (error: unknown) => string | undefined;
  describeError: (error: unknown, t: TFunction) => string;
  /** Called after a change (refresh of the record's history...). */
  onChanged?: () => void;
}

/** Where the panel's texts live: same keys in both namespaces. */
export type RecordFileLabels = 'incidents.attachments' | 'capa.evidence' | 'spills.photos';

/** Errors a retry of the same upload cannot fix. */
const FINAL_REASONS = new Set([
  'file_type_not_allowed',
  'file_too_large',
  'file_empty',
  'file_infected',
  'not_editable',
  'too_many_attachments',
  'too_many_evidence',
]);

function describe(source: RecordFileSource, error: unknown, t: TFunction): string {
  if (!source.errorReason(error) && fileErrorReason(error)) return describeFileError(error, t);
  return source.describeError(error, t);
}

/**
 * Photos and documents a record carries (incident attachments, lot P2-04; CAPA evidence,
 * lot P2-07): listed for whoever sees the record, added and removed where the server
 * allows it. A photo is reduced before it is sent; an upload can be cancelled and resumed.
 */
export function RecordAttachments({
  source,
  labels,
  timeZone,
}: {
  source: RecordFileSource;
  labels: RecordFileLabels;
  /** Time zone of the record's site, for the dates. */
  timeZone: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const attachments = useQuery({
    queryKey: source.queryKey,
    queryFn: ({ signal }) => source.list(signal),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: source.queryKey });
    source.onChanged?.();
  };
  const items = attachments.data?.items ?? [];
  const active = items.filter((item) => item.archivedAt === null);
  const removed = items.filter((item) => item.archivedAt !== null);
  const full = attachments.data !== undefined && active.length >= attachments.data.limit;
  const common = { source, labels, timeZone };

  return (
    <Card title={t(`${labels}.title`)} className="mt-6">
      <ListStates
        isPending={attachments.isPending}
        error={attachments.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void attachments.refetch()}
      >
        <div className="flex flex-col gap-5">
          {active.length === 0 ? (
            <p className="text-fg-muted">{t(`${labels}.empty`)}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {active.map((item) => (
                <AttachmentItem key={item.id} {...common} item={item} onRemoved={refresh} />
              ))}
            </ul>
          )}
          {removed.length > 0 ? (
            <details className="rounded-control border border-line p-3">
              <summary className="min-h-11 cursor-pointer py-2 font-semibold text-fg">
                {t(`${labels}.removedTitle`, { count: removed.length })}
              </summary>
              <ul className="mt-3 flex flex-col gap-3">
                {removed.map((item) => (
                  <AttachmentItem key={item.id} {...common} item={item} />
                ))}
              </ul>
            </details>
          ) : null}
          {full ? (
            <Notice tone="info">
              {t(`${labels}.limitReached`, { limit: attachments.data?.limit })}
            </Notice>
          ) : null}
          {attachments.data?.canAdd ? <AttachmentAdder {...common} onAdded={refresh} /> : null}
        </div>
      </ListStates>
    </Card>
  );
}

// ------------------------------------------------------------------ one item

interface Common {
  source: RecordFileSource;
  labels: RecordFileLabels;
  timeZone: string;
}

function AttachmentItem({
  source,
  labels,
  timeZone,
  item,
  onRemoved,
}: Common & {
  item: RecordFileView;
  onRemoved?: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const [confirming, setConfirming] = useState(false);
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone });
  const name = item.caption ?? item.file.originalName;

  const download = useMutation({
    mutationFn: () => source.link(item.id),
    onSuccess: (link) => browser.open(link.url),
  });
  const remove = useMutation({
    mutationFn: () => source.remove(item.id, keys.keyFor(['remove-attachment', item.id])),
    onSuccess: () => {
      keys.reset();
      setConfirming(false);
      onRemoved?.();
    },
  });

  const size = formatFileSize(item.file.sizeBytes, locale);
  return (
    <li className="flex flex-col gap-2 rounded-control border border-line bg-surface-sunken p-3">
      <p className="font-medium break-words text-fg">{name}</p>
      {item.caption ? (
        <p className="text-sm break-all text-fg-muted">{item.file.originalName}</p>
      ) : null}
      <p className="text-sm text-fg-muted">
        {item.originalSizeBytes !== null && item.originalSizeBytes !== item.file.sizeBytes
          ? t(`${labels}.reducedWeight`, {
              size,
              original: formatFileSize(item.originalSizeBytes, locale),
            })
          : size}
      </p>
      <p className="text-sm text-fg-muted">
        {t(`${labels}.addedBy`, {
          email: item.createdBy.email,
          date: date(item.createdAt),
        })}
      </p>
      {item.archivedAt && item.archivedBy ? (
        <p className="text-sm text-fg-muted">
          {t(`${labels}.removedBy`, {
            email: item.archivedBy.email,
            date: date(item.archivedAt),
          })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          loading={download.isPending}
          onClick={() => download.mutate()}
          aria-label={t(`${labels}.downloadNamed`, { name })}
        >
          {t(`${labels}.download`)}
        </Button>
        {item.canRemove && onRemoved ? (
          <Button
            variant="ghost"
            onClick={() => setConfirming(true)}
            aria-label={t(`${labels}.removeNamed`, { name })}
          >
            {t(`${labels}.remove`)}
          </Button>
        ) : null}
      </div>
      <div role="alert">
        {download.error ? (
          <Notice tone="danger">{describe(source, download.error, t)}</Notice>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirming}
        title={t(`${labels}.removeTitle`, { name })}
        description={
          remove.error ? describe(source, remove.error, t) : t(`${labels}.removeDescription`)
        }
        confirmLabel={t(`${labels}.removeConfirm`)}
        cancelLabel={t(`${labels}.keep`)}
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => {
          remove.reset();
          setConfirming(false);
        }}
      />
    </li>
  );
}

// ------------------------------------------------------------------ adding

type UploadState =
  | { step: 'idle' }
  | { step: 'preparing' }
  | { step: 'uploading'; fraction: number }
  | { step: 'failed'; error: unknown }
  | { step: 'cancelled' }
  | { step: 'added' };

interface Selection {
  prepared: PreparedFile;
  /** Kept across retries of this file: the server adds the attachment only once. */
  id: string;
}

function AttachmentAdder({ source, labels, onAdded }: Common & { onAdded: () => void }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const photoRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [caption, setCaption] = useState('');
  const [state, setState] = useState<UploadState>({ step: 'idle' });

  useEffect(() => () => abortRef.current?.abort(), []);

  async function choose(file: File | undefined) {
    setSelection(null);
    if (!file) {
      setState({ step: 'idle' });
      return;
    }
    setState({ step: 'preparing' });
    const prepared = await prepareImage(file);
    setSelection({ prepared, id: newClientId() });
    setState({ step: 'idle' });
  }

  async function send() {
    if (!selection) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ step: 'uploading', fraction: 0 });
    try {
      await source.add({
        file: selection.prepared.file,
        caption: caption.trim(),
        ...(selection.prepared.compressed ? { originalSize: selection.prepared.originalSize } : {}),
        id: selection.id,
        signal: controller.signal,
        onProgress: (fraction) => setState({ step: 'uploading', fraction }),
      });
      setSelection(null);
      setCaption('');
      for (const input of [photoRef.current, fileRef.current]) if (input) input.value = '';
      setState({ step: 'added' });
      onAdded();
    } catch (error) {
      if (controller.signal.aborted) {
        setState({ step: 'cancelled' });
        return;
      }
      // The identifier is already bound to another content: start afresh.
      if (source.errorReason(error) === 'id_taken') {
        setSelection({ ...selection, id: newClientId() });
      }
      setState({ step: 'failed', error });
    } finally {
      abortRef.current = null;
    }
  }

  const busy = state.step === 'uploading' || state.step === 'preparing';
  const percent = state.step === 'uploading' ? Math.round(state.fraction * 100) : 0;
  const failedReason =
    state.step === 'failed'
      ? (source.errorReason(state.error) ?? fileErrorReason(state.error))
      : undefined;
  const retryable =
    state.step === 'cancelled' ||
    (state.step === 'failed' && !FINAL_REASONS.has(failedReason ?? ''));
  const prepared = selection?.prepared;

  return (
    <section
      aria-label={t(`${labels}.addTitle`)}
      className="flex flex-col gap-3 border-t border-line pt-4"
    >
      <h3 className="font-semibold text-fg">{t(`${labels}.addTitle`)}</h3>
      <p className="text-sm text-fg-muted">{t(`${labels}.hint`)}</p>
      <div className="flex flex-wrap gap-3">
        <FileChooser
          ref={photoRef}
          label={t(`${labels}.takePhoto`)}
          accept="image/*"
          capture="environment"
          disabled={busy}
          onChoose={(file) => void choose(file)}
        />
        <FileChooser
          ref={fileRef}
          label={t(`${labels}.chooseFile`)}
          disabled={busy}
          onChoose={(file) => void choose(file)}
        />
      </div>
      <p className="text-sm break-all text-fg-muted" aria-live="polite">
        {state.step === 'preparing'
          ? t(`${labels}.preparing`)
          : prepared
            ? prepared.compressed
              ? t(`${labels}.readyReduced`, {
                  name: prepared.file.name,
                  size: formatFileSize(prepared.file.size, locale),
                  original: formatFileSize(prepared.originalSize, locale),
                })
              : t(`${labels}.ready`, {
                  name: prepared.file.name,
                  size: formatFileSize(prepared.file.size, locale),
                })
            : t(`${labels}.noneChosen`)}
      </p>
      <TextField
        label={t(`${labels}.caption`)}
        value={caption}
        maxLength={INCIDENT_ATTACHMENT_CAPTION_MAX_LENGTH}
        disabled={busy}
        onChange={(event) => setCaption(event.target.value)}
      />

      {state.step === 'uploading' ? (
        <div className="flex flex-col gap-2">
          <ProgressBar label={t(`${labels}.progressLabel`)} percent={percent} />
          <p className="text-sm text-fg" aria-live="polite">
            {t(`${labels}.sending`, { percent })}
          </p>
        </div>
      ) : null}

      <div aria-live="polite" className="flex flex-col gap-2">
        {state.step === 'added' ? <Notice tone="success">{t(`${labels}.added`)}</Notice> : null}
        {state.step === 'cancelled' ? (
          <Notice tone="info">{t(`${labels}.cancelled`)}</Notice>
        ) : null}
        {state.step === 'failed' ? (
          <Notice tone="danger">{describe(source, state.error, t)}</Notice>
        ) : null}
        {retryable && selection ? (
          <p className="text-sm text-fg-muted">{t(`${labels}.retryHint`)}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {state.step === 'uploading' ? (
          <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
            {t(`${labels}.cancel`)}
          </Button>
        ) : (
          <Button onClick={() => void send()} disabled={!selection || busy}>
            {retryable && selection ? t(`${labels}.retry`) : t(`${labels}.send`)}
          </Button>
        )}
      </div>
    </section>
  );
}
