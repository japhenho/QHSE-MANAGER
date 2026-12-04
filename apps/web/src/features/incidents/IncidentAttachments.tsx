import {
  formatDateTime,
  formatFileSize,
  INCIDENT_ATTACHMENT_CAPTION_MAX_LENGTH,
  type IncidentAttachmentView,
  type IncidentView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type TFunction } from 'i18next';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  ConfirmDialog,
  FileChooser,
  Notice,
  ProgressBar,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { browser } from '../../lib/browser';
import { prepareImage, type PreparedFile } from '../../lib/images/prepare-image';
import { ListStates } from '../access/ListStates';
import { describeFileError, fileErrorReason } from '../files/errors';
import {
  addAttachment,
  incidentKeys,
  listAttachments,
  removeAttachment,
  requestAttachmentLink,
} from './api';
import { describeIncidentError, incidentErrorReason } from './errors';

/** Errors a retry of the same upload cannot fix. */
const FINAL_REASONS = new Set([
  'file_type_not_allowed',
  'file_too_large',
  'file_empty',
  'file_infected',
  'not_editable',
  'too_many_attachments',
]);

function describeAttachmentError(error: unknown, t: TFunction): string {
  if (!incidentErrorReason(error) && fileErrorReason(error)) return describeFileError(error, t);
  return describeIncidentError(error, t);
}

/**
 * Photos and documents of an incident (lot P2-04): listed for whoever sees the incident,
 * added and removed where the server allows it. A photo is reduced before it is sent.
 */
export function IncidentAttachments({ incident }: { incident: IncidentView }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const attachments = useQuery({
    queryKey: incidentKeys.attachments(incident.id),
    queryFn: ({ signal }) => listAttachments(incident.id, signal),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: incidentKeys.attachments(incident.id) });
    void queryClient.invalidateQueries({ queryKey: incidentKeys.history(incident.id) });
  };
  const items = attachments.data?.items ?? [];
  const active = items.filter((item) => item.archivedAt === null);
  const removed = items.filter((item) => item.archivedAt !== null);
  const full = attachments.data !== undefined && active.length >= attachments.data.limit;

  return (
    <Card title={t('incidents.attachments.title')} className="mt-6">
      <ListStates
        isPending={attachments.isPending}
        error={attachments.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void attachments.refetch()}
      >
        <div className="flex flex-col gap-5">
          {active.length === 0 ? (
            <p className="text-fg-muted">{t('incidents.attachments.empty')}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {active.map((item) => (
                <AttachmentItem key={item.id} incident={incident} item={item} onRemoved={refresh} />
              ))}
            </ul>
          )}
          {removed.length > 0 ? (
            <details className="rounded-control border border-line p-3">
              <summary className="min-h-11 cursor-pointer py-2 font-semibold text-fg">
                {t('incidents.attachments.removedTitle', { count: removed.length })}
              </summary>
              <ul className="mt-3 flex flex-col gap-3">
                {removed.map((item) => (
                  <AttachmentItem key={item.id} incident={incident} item={item} />
                ))}
              </ul>
            </details>
          ) : null}
          {full ? (
            <Notice tone="info">
              {t('incidents.attachments.limitReached', { limit: attachments.data?.limit })}
            </Notice>
          ) : null}
          {attachments.data?.canAdd ? (
            <AttachmentAdder incident={incident} onAdded={refresh} />
          ) : null}
        </div>
      </ListStates>
    </Card>
  );
}

// ------------------------------------------------------------------ one item

function AttachmentItem({
  incident,
  item,
  onRemoved,
}: {
  incident: IncidentView;
  item: IncidentAttachmentView;
  onRemoved?: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const [confirming, setConfirming] = useState(false);
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: incident.siteTimeZone });
  const name = item.caption ?? item.file.originalName;

  const download = useMutation({
    mutationFn: () => requestAttachmentLink(incident.id, item.id),
    onSuccess: (link) => browser.open(link.url),
  });
  const remove = useMutation({
    mutationFn: () =>
      removeAttachment(incident.id, item.id, keys.keyFor(['remove-attachment', item.id])),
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
          ? t('incidents.attachments.reducedWeight', {
              size,
              original: formatFileSize(item.originalSizeBytes, locale),
            })
          : size}
      </p>
      <p className="text-sm text-fg-muted">
        {t('incidents.attachments.addedBy', {
          email: item.createdBy.email,
          date: date(item.createdAt),
        })}
      </p>
      {item.archivedAt && item.archivedBy ? (
        <p className="text-sm text-fg-muted">
          {t('incidents.attachments.removedBy', {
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
          aria-label={t('incidents.attachments.downloadNamed', { name })}
        >
          {t('incidents.attachments.download')}
        </Button>
        {item.canRemove && onRemoved ? (
          <Button
            variant="ghost"
            onClick={() => setConfirming(true)}
            aria-label={t('incidents.attachments.removeNamed', { name })}
          >
            {t('incidents.attachments.remove')}
          </Button>
        ) : null}
      </div>
      <div role="alert">
        {download.error ? (
          <Notice tone="danger">{describeAttachmentError(download.error, t)}</Notice>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirming}
        title={t('incidents.attachments.removeTitle', { name })}
        description={
          remove.error
            ? describeAttachmentError(remove.error, t)
            : t('incidents.attachments.removeDescription')
        }
        confirmLabel={t('incidents.attachments.removeConfirm')}
        cancelLabel={t('incidents.attachments.keep')}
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

function AttachmentAdder({ incident, onAdded }: { incident: IncidentView; onAdded: () => void }) {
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
      await addAttachment({
        incidentId: incident.id,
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
      if (incidentErrorReason(error) === 'id_taken') {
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
      ? (incidentErrorReason(state.error) ?? fileErrorReason(state.error))
      : undefined;
  const retryable =
    state.step === 'cancelled' ||
    (state.step === 'failed' && !FINAL_REASONS.has(failedReason ?? ''));
  const prepared = selection?.prepared;

  return (
    <section
      aria-label={t('incidents.attachments.addTitle')}
      className="flex flex-col gap-3 border-t border-line pt-4"
    >
      <h3 className="font-semibold text-fg">{t('incidents.attachments.addTitle')}</h3>
      <p className="text-sm text-fg-muted">{t('incidents.attachments.hint')}</p>
      <div className="flex flex-wrap gap-3">
        <FileChooser
          ref={photoRef}
          label={t('incidents.attachments.takePhoto')}
          accept="image/*"
          capture="environment"
          disabled={busy}
          onChoose={(file) => void choose(file)}
        />
        <FileChooser
          ref={fileRef}
          label={t('incidents.attachments.chooseFile')}
          disabled={busy}
          onChoose={(file) => void choose(file)}
        />
      </div>
      <p className="text-sm break-all text-fg-muted" aria-live="polite">
        {state.step === 'preparing'
          ? t('incidents.attachments.preparing')
          : prepared
            ? prepared.compressed
              ? t('incidents.attachments.readyReduced', {
                  name: prepared.file.name,
                  size: formatFileSize(prepared.file.size, locale),
                  original: formatFileSize(prepared.originalSize, locale),
                })
              : t('incidents.attachments.ready', {
                  name: prepared.file.name,
                  size: formatFileSize(prepared.file.size, locale),
                })
            : t('incidents.attachments.noneChosen')}
      </p>
      <TextField
        label={t('incidents.attachments.caption')}
        value={caption}
        maxLength={INCIDENT_ATTACHMENT_CAPTION_MAX_LENGTH}
        disabled={busy}
        onChange={(event) => setCaption(event.target.value)}
      />

      {state.step === 'uploading' ? (
        <div className="flex flex-col gap-2">
          <ProgressBar label={t('incidents.attachments.progressLabel')} percent={percent} />
          <p className="text-sm text-fg" aria-live="polite">
            {t('incidents.attachments.sending', { percent })}
          </p>
        </div>
      ) : null}

      <div aria-live="polite" className="flex flex-col gap-2">
        {state.step === 'added' ? (
          <Notice tone="success">{t('incidents.attachments.added')}</Notice>
        ) : null}
        {state.step === 'cancelled' ? (
          <Notice tone="info">{t('incidents.attachments.cancelled')}</Notice>
        ) : null}
        {state.step === 'failed' ? (
          <Notice tone="danger">{describeAttachmentError(state.error, t)}</Notice>
        ) : null}
        {retryable && selection ? (
          <p className="text-sm text-fg-muted">{t('incidents.attachments.retryHint')}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {state.step === 'uploading' ? (
          <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
            {t('incidents.attachments.cancel')}
          </Button>
        ) : (
          <Button onClick={() => void send()} disabled={!selection || busy}>
            {retryable && selection
              ? t('incidents.attachments.retry')
              : t('incidents.attachments.send')}
          </Button>
        )}
      </div>
    </section>
  );
}
