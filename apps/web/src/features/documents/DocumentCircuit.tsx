import {
  DOCUMENT_ACTIONS_REQUIRING_REASON,
  DOCUMENT_REVIEW_INTERVAL_MAX_MONTHS,
  type DocumentVersionAction,
  type DocumentVersionStatus,
  type DocumentVersionView,
  type DocumentView,
  formatDateTime,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Notice,
  SelectField,
  type StatusTone,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { DownloadIcon } from '../../components/ui/icons';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { browser } from '../../lib/browser';
import {
  acknowledgeDocument,
  documentKeys,
  listCandidates,
  requestVersionLink,
  transitionVersion,
} from './api';
import { describeDocumentError } from './errors';

const STATUS_TONES: Record<DocumentVersionStatus, StatusTone> = {
  DRAFT: 'neutral',
  IN_REVIEW: 'info',
  IN_APPROVAL: 'warning',
  PUBLISHED: 'success',
  ABANDONED: 'neutral',
};

export function VersionStatusBadge({ status }: { status: DocumentVersionStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`documents.statuses.${status}`)}</Badge>;
}

/** The version going through its circuit, its people, and the steps open to the caller. */
export function WorkingVersionCard({
  document,
  version,
  onDone,
}: {
  document: DocumentView;
  version: DocumentVersionView;
  onDone: (action: DocumentVersionAction, number: number) => void;
}) {
  const { t } = useTranslation();
  const [action, setAction] = useState<DocumentVersionAction | null>(null);
  const download = useMutation({
    mutationFn: () => requestVersionLink(document.id, version.id),
    onSuccess: (link) => browser.open(link.url),
  });

  const waiting =
    version.status === 'IN_REVIEW'
      ? version.reviewer
      : version.status === 'IN_APPROVAL'
        ? version.approver
        : null;

  return (
    <Card
      className="mb-6"
      title={t('documents.circuit.title', { number: version.versionNumber })}
      aside={<VersionStatusBadge status={version.status} />}
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('documents.circuit.intro')}</p>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
          <div className="min-w-0">
            <dt className="text-sm font-semibold text-fg-muted">
              {t('documents.circuit.reviewer')}
            </dt>
            <dd className="break-all text-fg">
              {version.reviewer?.email ?? t('documents.circuit.notNamed')}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-sm font-semibold text-fg-muted">
              {t('documents.circuit.approver')}
            </dt>
            <dd className="break-all text-fg">
              {version.approver?.email ?? t('documents.circuit.notNamed')}
            </dd>
          </div>
          <div>
            <dt className="text-sm font-semibold text-fg-muted">
              {t('documents.circuit.interval')}
            </dt>
            <dd className="text-fg">
              {version.status === 'DRAFT'
                ? t('documents.circuit.notNamed')
                : version.reviewIntervalMonths
                  ? t('documents.circuit.intervalMonths', { count: version.reviewIntervalMonths })
                  : t('documents.detail.noPeriodicReview')}
            </dd>
          </div>
        </dl>
        <p className="text-fg">
          {waiting
            ? t('documents.circuit.waitingFor', { email: waiting.email })
            : t('documents.circuit.waitingForAuthor')}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            className="gap-2"
            disabled={download.isPending}
            onClick={() => download.mutate()}
          >
            <DownloadIcon className="h-5 w-5" />
            {t('documents.circuit.downloadWorking', { number: version.versionNumber })}
          </Button>
          {version.availableActions.map((available) => (
            <Button
              key={available}
              variant={available === 'abandon' || available === 'return' ? 'ghost' : 'primary'}
              onClick={() => setAction(available)}
            >
              {t(`documents.circuit.actions.${available}.label`)}
            </Button>
          ))}
        </div>
        <div role="alert">
          {download.error ? (
            <Notice tone="danger">{describeDocumentError(download.error, t)}</Notice>
          ) : null}
        </div>
      </div>
      {action ? (
        <TransitionDialog
          document={document}
          version={version}
          action={action}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            onDone(action, version.versionNumber);
          }}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  document,
  version,
  action,
  onClose,
  onDone,
}: {
  document: DocumentView;
  version: DocumentVersionView;
  action: DocumentVersionAction;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = DOCUMENT_ACTIONS_REQUIRING_REASON.includes(action);
  const submitting = action === 'submit';
  const [reason, setReason] = useState('');
  const [reviewerId, setReviewerId] = useState('');
  const [approverId, setApproverId] = useState('');
  const [interval, setInterval] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const candidates = useQuery({
    queryKey: documentKeys.candidates(document.id, 'approver'),
    queryFn: ({ signal }) => listCandidates(document.id, 'approver', signal),
    enabled: submitting,
  });

  const intervalValue = interval.trim() === '' ? null : Number(interval.trim());
  const intervalInvalid =
    intervalValue !== null &&
    (!Number.isInteger(intervalValue) ||
      intervalValue < 1 ||
      intervalValue > DOCUMENT_REVIEW_INTERVAL_MAX_MONTHS);
  const reasonInvalid = needsReason && reason.trim().length < 3;
  const assigneesInvalid = submitting && (!reviewerId || !approverId || reviewerId === approverId);

  const move = useMutation({
    mutationFn: () => {
      const body = {
        action,
        version: document.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
        ...(submitting ? { reviewerId, approverId, reviewIntervalMonths: intervalValue } : {}),
      };
      return transitionVersion(
        document.id,
        version.id,
        body,
        keys.keyFor(['transition', version.id, body]),
      );
    },
    onSuccess: async (result) => {
      queryClient.setQueryData(documentKeys.detail(result.id), result);
      await queryClient.invalidateQueries({ queryKey: documentKeys.all });
      onDone();
    },
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: documentKeys.detail(document.id) }),
  });

  const number = version.versionNumber;
  return (
    <Dialog
      open
      title={t(`documents.circuit.actions.${action}.title`, { number })}
      description={t(`documents.circuit.actions.${action}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={move.isPending}>
            {t('documents.cancel')}
          </Button>
          <Button
            loading={move.isPending}
            onClick={() => {
              if (reasonInvalid || assigneesInvalid || intervalInvalid) {
                setShowErrors(true);
                return;
              }
              move.mutate();
            }}
          >
            {t(`documents.circuit.actions.${action}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {submitting ? (
          candidates.data && candidates.data.length < 2 ? (
            <Notice tone="warning">{t('documents.circuit.noCandidates')}</Notice>
          ) : (
            <>
              <SelectField
                label={t('documents.circuit.reviewerField')}
                value={reviewerId}
                disabled={move.isPending || candidates.isPending}
                error={showErrors && !reviewerId ? t('documents.circuit.personMissing') : undefined}
                onChange={(event) => setReviewerId(event.target.value)}
              >
                <option value="">{t('documents.circuit.choosePerson')}</option>
                {candidates.data?.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.email}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label={t('documents.circuit.approverField')}
                value={approverId}
                disabled={move.isPending || candidates.isPending}
                error={
                  showErrors && !approverId
                    ? t('documents.circuit.personMissing')
                    : showErrors && approverId === reviewerId
                      ? t('documents.circuit.samePerson')
                      : undefined
                }
                onChange={(event) => setApproverId(event.target.value)}
              >
                <option value="">{t('documents.circuit.choosePerson')}</option>
                {candidates.data?.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.email}
                  </option>
                ))}
              </SelectField>
              <TextField
                label={t('documents.circuit.intervalField')}
                hint={t('documents.circuit.intervalHint', {
                  max: DOCUMENT_REVIEW_INTERVAL_MAX_MONTHS,
                })}
                inputMode="numeric"
                value={interval}
                disabled={move.isPending}
                error={
                  showErrors && intervalInvalid
                    ? t('documents.circuit.intervalInvalid', {
                        max: DOCUMENT_REVIEW_INTERVAL_MAX_MONTHS,
                      })
                    : undefined
                }
                onChange={(event) => setInterval(event.target.value)}
              />
            </>
          )
        ) : null}
        {needsReason ? (
          <TextAreaField
            label={t('documents.circuit.reason')}
            value={reason}
            rows={4}
            maxLength={1000}
            disabled={move.isPending}
            error={showErrors && reasonInvalid ? t('documents.circuit.reasonMissing') : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {move.error ? (
            <Notice tone="danger">{describeDocumentError(move.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/** The caller's own reading of the current version, when the document is distributed to them. */
export function AcknowledgePanel({
  document,
  timeZone,
}: {
  document: DocumentView;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const current = document.currentVersion;
  const acknowledge = useMutation({
    mutationFn: (versionId: string) =>
      acknowledgeDocument(document.id, versionId, keys.keyFor(['acknowledge', versionId])),
    onSuccess: async (result) => {
      queryClient.setQueryData(documentKeys.detail(result.id), result);
      await queryClient.invalidateQueries({ queryKey: documentKeys.all });
    },
  });
  if (!document.isRecipient || !current) return null;
  if (document.acknowledgedAt) {
    return (
      <Notice tone="success">
        {t('documents.detail.acknowledged', {
          number: current.versionNumber,
          date: formatDateTime(document.acknowledgedAt, { locale: getCurrentLocale(), timeZone }),
        })}
      </Notice>
    );
  }
  return (
    <div
      aria-labelledby={id}
      role="group"
      className="flex flex-col gap-2 rounded-control border-2 border-info bg-info-surface p-3 text-info-fg"
    >
      <p id={id}>{t('documents.detail.acknowledgePrompt', { number: current.versionNumber })}</p>
      <div>
        <Button loading={acknowledge.isPending} onClick={() => acknowledge.mutate(current.id)}>
          {t('documents.detail.acknowledge', { number: current.versionNumber })}
        </Button>
      </div>
      <div role="alert">
        {acknowledge.error ? (
          <Notice tone="danger">{describeDocumentError(acknowledge.error, t)}</Notice>
        ) : null}
      </div>
    </div>
  );
}
