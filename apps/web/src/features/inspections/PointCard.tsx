import {
  type ChecklistPoint,
  formatFileSize,
  INSPECTION_COMMENT_MAX_LENGTH,
  INSPECTION_CONFORMITY_VALUES,
  INSPECTION_TEXT_ANSWER_MAX_LENGTH,
  type InspectionAnswerValue,
  type InspectionAnswerView,
  type InspectionConformity,
  type InspectionPhotoView,
  type InspectionView,
  isOutOfRange,
  needsPhoto,
} from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  ConfirmDialog,
  FileChooser,
  Notice,
  ProgressBar,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { browser } from '../../lib/browser';
import { prepareImage } from '../../lib/images/prepare-image';
import { textIn } from '../checklists/ChecklistsPage';
import { addPhoto, inspectionKeys, removePhoto, requestPhotoLink, saveAnswer } from './api';
import { describeInspectionError, inspectionErrorReason } from './errors';

/** What the screen shows of an answer before it is saved: typed text, or a choice. */
function draftOf(saved: InspectionAnswerView | null): string {
  if (!saved) return '';
  return String(saved.answer.value);
}

/** The answer a draft makes for a point, or null when it is not one yet. */
export function answerFromDraft(
  point: ChecklistPoint,
  draft: string,
): InspectionAnswerValue | null {
  const text = draft.trim();
  if (text === '') return null;
  switch (point.response.type) {
    case 'CONFORMITY':
      return (INSPECTION_CONFORMITY_VALUES as readonly string[]).includes(text)
        ? { type: 'CONFORMITY', value: text as InspectionConformity }
        : null;
    case 'NUMBER': {
      const value = Number(text.replace(',', '.'));
      return Number.isFinite(value) ? { type: 'NUMBER', value } : null;
    }
    case 'TEXT':
      return { type: 'TEXT', value: text };
  }
}

/**
 * One control point. For the inspector of an inspection in progress, each answer is sent
 * as soon as it is given (one request per answer: a weak connection loses at most the
 * one being sent, and a reload finds everything saved); photos are taken per point.
 * Otherwise the answer is shown read-only.
 */
export function PointCard({
  inspection,
  point,
  position,
  saved,
  missing,
  photos,
  showAnswer,
  onDirtyChange,
}: {
  inspection: InspectionView;
  point: ChecklistPoint;
  /** `1.2`: section and point, 1-based. */
  position: string;
  saved: InspectionAnswerView | null;
  /** What this point still lacks before completion. */
  missing: 'answer' | 'photo' | null;
  photos: InspectionPhotoView[];
  showAnswer: boolean;
  onDirtyChange: (key: string, dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const label = textIn(point.labels, locale, '—');
  const headingId = `point-${point.id}`;
  const active = photos.filter((photo) => photo.archivedAt === null);
  return (
    <li
      aria-labelledby={headingId}
      className={`flex flex-col gap-3 rounded-control border p-3 sm:p-4 ${
        missing ? 'border-warning bg-surface' : 'border-line bg-surface-sunken'
      }`}
    >
      <div className="flex flex-col gap-2">
        <h4 id={headingId} className="font-semibold break-words text-fg">
          {t('inspections.point.title', { position, label })}
        </h4>
        <div className="flex flex-wrap gap-2">
          {point.required ? (
            <Badge tone="neutral">{t('inspections.point.required')}</Badge>
          ) : (
            <Badge tone="neutral">{t('inspections.point.optional')}</Badge>
          )}
          {point.photoRequired ? (
            <Badge tone="info">{t('inspections.point.photoRequired')}</Badge>
          ) : null}
          {point.response.type === 'NUMBER' ? (
            <Badge tone="neutral">{boundsOf(point, t)}</Badge>
          ) : null}
        </div>
      </div>
      {inspection.canAnswer ? (
        <AnswerEditor
          key={saved ? `v${String(saved.version)}` : 'none'}
          inspection={inspection}
          point={point}
          position={position}
          saved={saved}
          onDirtyChange={onDirtyChange}
        />
      ) : showAnswer ? (
        <SavedAnswer point={point} saved={saved} />
      ) : null}
      {missing ? (
        <p className="text-sm font-semibold text-fg">
          {t(
            missing === 'answer'
              ? 'inspections.point.missingAnswer'
              : 'inspections.point.missingPhoto',
          )}
        </p>
      ) : null}
      {showAnswer && (inspection.canAnswer || photos.length > 0) ? (
        <PointPhotos
          inspection={inspection}
          point={point}
          position={position}
          photos={active}
          wanted={point.photoRequired && needsPhoto(point, saved?.answer ?? null)}
        />
      ) : null}
    </li>
  );
}

function boundsOf(point: ChecklistPoint, t: TFunction): string {
  if (point.response.type !== 'NUMBER') return '';
  const { unit, min, max } = point.response;
  const suffix = unit ? ` ${unit}` : '';
  if (min !== null && max !== null) {
    return t('inspections.point.between', { min, max, unit: suffix });
  }
  if (min !== null) return t('inspections.point.atLeast', { min, unit: suffix });
  if (max !== null) return t('inspections.point.atMost', { max, unit: suffix });
  return unit ? t('inspections.point.unit', { unit }) : t('inspections.point.number');
}

// ------------------------------------------------------------------ read-only

function SavedAnswer({
  point,
  saved,
}: {
  point: ChecklistPoint;
  saved: InspectionAnswerView | null;
}) {
  const { t } = useTranslation();
  if (!saved) return <p className="text-fg-muted">{t('inspections.point.unanswered')}</p>;
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium break-words whitespace-pre-wrap text-fg">
        {valueText(point, saved.answer, t)}
      </p>
      {saved.outOfRange ? (
        <p className="text-sm font-semibold text-fg">{t('inspections.point.outOfRange')}</p>
      ) : null}
      {saved.comment ? (
        <p className="break-words whitespace-pre-wrap text-fg-muted">
          {t('inspections.point.commentValue', { comment: saved.comment })}
        </p>
      ) : null}
    </div>
  );
}

function valueText(point: ChecklistPoint, answer: InspectionAnswerValue, t: TFunction): string {
  switch (answer.type) {
    case 'CONFORMITY':
      return t(`inspections.conformity.${answer.value}`);
    case 'NUMBER': {
      const unit = point.response.type === 'NUMBER' ? point.response.unit : null;
      const number = answer.value.toLocaleString(getCurrentLocale());
      return unit ? `${number} ${unit}` : number;
    }
    case 'TEXT':
      return answer.value;
  }
}

// ------------------------------------------------------------------ editing

function AnswerEditor({
  inspection,
  point,
  position,
  saved,
  onDirtyChange,
}: {
  inspection: InspectionView;
  point: ChecklistPoint;
  position: string;
  saved: InspectionAnswerView | null;
  onDirtyChange: (key: string, dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [draft, setDraft] = useState(() => draftOf(saved));
  const [comment, setComment] = useState(saved?.comment ?? '');
  const [invalid, setInvalid] = useState(false);
  const typed = point.response.type !== 'CONFORMITY';
  const dirty =
    (typed && draft !== draftOf(saved)) || comment.trim() !== (saved?.comment ?? '').trim();
  const dirtyKey = `answer:${point.id}`;
  useEffect(() => {
    onDirtyChange(dirtyKey, dirty);
    return () => onDirtyChange(dirtyKey, false);
  }, [dirty, dirtyKey, onDirtyChange]);

  const save = useMutation({
    mutationFn: (answer: InspectionAnswerValue) => {
      const body = { version: saved?.version ?? null, answer, comment: comment.trim() };
      return saveAnswer(inspection.id, point.id, body, keys.keyFor(['answer', point.id, body]));
    },
    onSuccess: (answer) => {
      keys.reset();
      // Kept in the inspection read from the server: no new request per answer.
      queryClient.setQueryData(
        inspectionKeys.detail(inspection.id),
        (before: InspectionView | undefined) =>
          before && {
            ...before,
            answers: [...before.answers.filter((item) => item.pointId !== answer.pointId), answer],
          },
      );
    },
    onError: (error) => {
      // Saved meanwhile from another device: read the inspection again.
      if (inspectionErrorReason(error) === 'stale_version') {
        void queryClient.invalidateQueries({ queryKey: inspectionKeys.detail(inspection.id) });
      }
    },
  });

  function submit(value = draft) {
    const answer = answerFromDraft(point, value);
    if (!answer) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    save.mutate(answer);
  }

  const outOfRange =
    point.response.type === 'NUMBER' &&
    (() => {
      const answer = answerFromDraft(point, draft);
      return answer !== null && isOutOfRange(point, answer);
    })();

  return (
    <div className="flex flex-col gap-3">
      {point.response.type === 'CONFORMITY' ? (
        <div
          role="group"
          aria-label={t('inspections.point.answerOf', { position })}
          className="grid grid-cols-1 gap-2 sm:grid-cols-3"
        >
          {INSPECTION_CONFORMITY_VALUES.map((value) => {
            const chosen = saved?.answer.type === 'CONFORMITY' && saved.answer.value === value;
            return (
              <Button
                key={value}
                variant={chosen ? 'primary' : 'secondary'}
                aria-pressed={chosen}
                disabled={save.isPending}
                className="min-h-12 w-full"
                onClick={() => {
                  setDraft(value);
                  submit(value);
                }}
              >
                {t(`inspections.conformity.${value}`)}
              </Button>
            );
          })}
        </div>
      ) : point.response.type === 'NUMBER' ? (
        <TextField
          label={t('inspections.point.value', { position })}
          inputMode="decimal"
          value={draft}
          disabled={save.isPending}
          error={invalid ? t('inspections.point.notANumber') : undefined}
          hint={outOfRange ? t('inspections.point.outOfRange') : undefined}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : (
        <TextAreaField
          label={t('inspections.point.value', { position })}
          value={draft}
          rows={3}
          maxLength={INSPECTION_TEXT_ANSWER_MAX_LENGTH}
          disabled={save.isPending}
          error={invalid ? t('inspections.point.empty') : undefined}
          onChange={(event) => setDraft(event.target.value)}
        />
      )}
      <TextAreaField
        label={t('inspections.point.comment', { position })}
        value={comment}
        rows={2}
        maxLength={INSPECTION_COMMENT_MAX_LENGTH}
        disabled={save.isPending}
        onChange={(event) => setComment(event.target.value)}
      />
      <div className="flex flex-wrap items-center gap-3">
        {typed || (saved && dirty) ? (
          <Button
            variant="secondary"
            loading={save.isPending}
            disabled={!dirty && saved !== null}
            onClick={() => submit()}
          >
            {t('inspections.point.save', { position })}
          </Button>
        ) : null}
        <p className="text-sm text-fg-muted" aria-live="polite">
          {save.isPending
            ? t('inspections.point.saving')
            : saved && !dirty
              ? t('inspections.point.saved')
              : dirty
                ? t('inspections.point.unsaved')
                : ''}
        </p>
      </div>
      <div role="alert">
        {save.error ? (
          <Notice tone="danger">{describeInspectionError(save.error, t)}</Notice>
        ) : null}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ photos

type UploadState =
  | { step: 'idle' }
  | { step: 'preparing' }
  | { step: 'uploading'; fraction: number }
  | { step: 'failed'; error: unknown }
  | { step: 'cancelled' };

/** Errors a retry of the same upload cannot fix. */
const FINAL_REASONS = new Set([
  'file_type_not_allowed',
  'file_too_large',
  'file_empty',
  'file_infected',
  'not_answerable',
  'too_many_photos',
]);

function PointPhotos({
  inspection,
  point,
  position,
  photos,
  wanted,
}: {
  inspection: InspectionView;
  point: ChecklistPoint;
  position: string;
  photos: InspectionPhotoView[];
  /** The point asks for a photo of the answer given. */
  wanted: boolean;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Kept across retries of the same file: the server adds the photo only once.
  const pending = useRef<{ file: File; originalSize?: number; id: string } | null>(null);
  const [state, setState] = useState<UploadState>({ step: 'idle' });
  useEffect(() => () => abortRef.current?.abort(), []);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: inspectionKeys.photos(inspection.id) });

  async function send() {
    const upload = pending.current;
    if (!upload) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ step: 'uploading', fraction: 0 });
    try {
      await addPhoto(inspection.id, {
        ...upload,
        pointId: point.id,
        signal: controller.signal,
        onProgress: (fraction) => setState({ step: 'uploading', fraction }),
      });
      pending.current = null;
      if (inputRef.current) inputRef.current.value = '';
      setState({ step: 'idle' });
      refresh();
    } catch (error) {
      if (controller.signal.aborted) {
        setState({ step: 'cancelled' });
        return;
      }
      if (inspectionErrorReason(error) === 'id_taken')
        pending.current = { ...upload, id: newClientId() };
      setState({ step: 'failed', error });
    } finally {
      abortRef.current = null;
    }
  }

  async function choose(file: File | undefined) {
    if (!file) return;
    setState({ step: 'preparing' });
    const prepared = await prepareImage(file);
    pending.current = {
      file: prepared.file,
      ...(prepared.compressed ? { originalSize: prepared.originalSize } : {}),
      id: newClientId(),
    };
    await send();
  }

  const busy = state.step === 'preparing' || state.step === 'uploading';
  const failedReason =
    state.step === 'failed' ? (inspectionErrorReason(state.error) ?? '') : undefined;
  const retryable =
    state.step === 'cancelled' ||
    (state.step === 'failed' && !FINAL_REASONS.has(failedReason ?? ''));
  const percent = state.step === 'uploading' ? Math.round(state.fraction * 100) : 0;

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      <p className="text-sm font-semibold text-fg">
        {t('inspections.photos.count', { count: photos.length })}
        {wanted && photos.length === 0 ? ` — ${t('inspections.photos.wanted')}` : ''}
      </p>
      {photos.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {photos.map((photo, index) => (
            <PhotoItem
              key={photo.id}
              inspection={inspection}
              photo={photo}
              name={t('inspections.photos.name', { position, number: index + 1 })}
              onRemoved={refresh}
            />
          ))}
        </ul>
      ) : null}
      {inspection.canAnswer ? (
        <div className="flex flex-col gap-2">
          <FileChooser
            ref={inputRef}
            label={t('inspections.photos.take', { position })}
            accept="image/*"
            capture="environment"
            disabled={busy}
            onChoose={(file) => void choose(file)}
          />
          {state.step === 'preparing' ? (
            <p className="text-sm text-fg-muted" aria-live="polite">
              {t('inspections.photos.preparing')}
            </p>
          ) : null}
          {state.step === 'uploading' ? (
            <div className="flex flex-col gap-2">
              <ProgressBar
                label={t('inspections.photos.progress', { position })}
                percent={percent}
              />
              <p className="text-sm text-fg" aria-live="polite">
                {t('inspections.photos.sending', {
                  percent,
                  size: formatFileSize(pending.current?.file.size ?? 0, locale),
                })}
              </p>
              <Button
                variant="ghost"
                className="self-start"
                onClick={() => abortRef.current?.abort()}
              >
                {t('inspections.photos.cancel')}
              </Button>
            </div>
          ) : null}
          <div role="alert">
            {state.step === 'failed' ? (
              <Notice tone="danger">{describeInspectionError(state.error, t)}</Notice>
            ) : state.step === 'cancelled' ? (
              <Notice tone="info">{t('inspections.photos.cancelled')}</Notice>
            ) : null}
          </div>
          {retryable && pending.current ? (
            <Button variant="secondary" className="self-start" onClick={() => void send()}>
              {t('inspections.photos.retry')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PhotoItem({
  inspection,
  photo,
  name,
  onRemoved,
}: {
  inspection: InspectionView;
  photo: InspectionPhotoView;
  name: string;
  onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const [confirming, setConfirming] = useState(false);
  const download = useMutation({
    mutationFn: () => requestPhotoLink(inspection.id, photo.id),
    onSuccess: (link) => browser.open(link.url),
  });
  const remove = useMutation({
    mutationFn: () => removePhoto(inspection.id, photo.id, keys.keyFor(['remove-photo', photo.id])),
    onSuccess: () => {
      keys.reset();
      setConfirming(false);
      onRemoved();
    },
  });
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-fg">
        {name} · {formatFileSize(photo.file.sizeBytes, locale)}
      </span>
      <Button
        variant="secondary"
        loading={download.isPending}
        aria-label={t('inspections.photos.viewNamed', { name })}
        onClick={() => download.mutate()}
      >
        {t('inspections.photos.view')}
      </Button>
      {photo.canRemove ? (
        <Button
          variant="ghost"
          aria-label={t('inspections.photos.removeNamed', { name })}
          onClick={() => setConfirming(true)}
        >
          {t('inspections.photos.remove')}
        </Button>
      ) : null}
      <div role="alert" className="w-full empty:hidden">
        {download.error ? (
          <Notice tone="danger">{describeInspectionError(download.error, t)}</Notice>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirming}
        title={t('inspections.photos.removeTitle', { name })}
        description={
          remove.error
            ? describeInspectionError(remove.error, t)
            : t('inspections.photos.removeDescription')
        }
        confirmLabel={t('inspections.photos.removeConfirm')}
        cancelLabel={t('inspections.photos.keep')}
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
