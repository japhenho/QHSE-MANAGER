import {
  classificationLabel,
  formatDateTime,
  INCIDENT_ACTIONS_REQUIRING_REASON,
  type IncidentAction,
  type IncidentView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Dialog, Notice, SelectField, TextAreaField } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { ListStates } from '../access/ListStates';
import {
  applyTransition,
  getApplicableClassification,
  getIncidentHistory,
  incidentKeys,
  qualifyIncident,
} from './api';
import { describeIncidentError } from './errors';
import { IncidentStatusBadge } from './IncidentStatusBadge';

/** Treatment of a submitted incident: its actions, its qualification, its history. */
export function IncidentReview({ incident }: { incident: IncidentView }) {
  return (
    <div className="mt-6 flex flex-col gap-6">
      <IncidentActions incident={incident} />
      <QualificationPanel incident={incident} />
      <IncidentHistory incident={incident} />
    </div>
  );
}

/** Keeps the screen in step with what the server answered. */
function useIncidentUpdated() {
  const queryClient = useQueryClient();
  return (updated: IncidentView) => {
    queryClient.setQueryData(incidentKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: incidentKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...incidentKeys.all, 'list'] });
  };
}

// ------------------------------------------------------------------ actions

function IncidentActions({ incident }: { incident: IncidentView }) {
  const { t } = useTranslation();
  const [action, setAction] = useState<IncidentAction | null>(null);
  const actions = incident.availableActions.filter((item) => item !== 'submit');
  if (actions.length === 0) return null;
  return (
    <Card title={t('incidents.review.actionsTitle')}>
      <div className="flex flex-wrap gap-3">
        {actions.map((item) => (
          <Button
            key={item}
            variant={item === 'reject' || item === 'send_back' ? 'secondary' : 'primary'}
            onClick={() => setAction(item)}
          >
            {t(`incidents.actions.${item}.label`)}
          </Button>
        ))}
      </div>
      {action ? (
        <TransitionDialog incident={incident} action={action} onClose={() => setAction(null)} />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  incident,
  action,
  onClose,
}: {
  incident: IncidentView;
  action: IncidentAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useIncidentUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = INCIDENT_ACTIONS_REQUIRING_REASON.includes(action);
  const [reason, setReason] = useState('');
  const [showMissing, setShowMissing] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action,
        version: incident.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyTransition(incident.id, body, keys.keyFor(['transition', incident.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (needsReason && !reason.trim()) {
      setShowMissing(true);
      return;
    }
    apply.mutate();
  }

  const formId = `transition-${action}`;
  return (
    <Dialog
      open
      title={t(`incidents.actions.${action}.title`, { number: incident.number })}
      description={t(`incidents.actions.${action}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('incidents.review.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={apply.isPending}>
            {t(`incidents.actions.${action}.confirm`)}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {needsReason ? (
          <TextAreaField
            label={t('incidents.review.reason')}
            hint={t('incidents.review.reasonHint')}
            value={reason}
            rows={4}
            maxLength={2000}
            error={showMissing && !reason.trim() ? t('incidents.review.reasonMissing') : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {apply.error ? (
            <Notice tone="danger">{describeIncidentError(apply.error, t)}</Notice>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------ qualification

type QualificationField = 'eventTypeId' | 'actualSeverityId' | 'potentialSeverityId';

function QualificationPanel({ incident }: { incident: IncidentView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const current = incident.qualification;
  const [editing, setEditing] = useState(false);
  if (!current && !incident.canQualify) return null;

  return (
    <Card title={t('incidents.review.qualificationTitle')}>
      {current && !editing ? (
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
          {(
            [
              ['eventType', current.eventType],
              ['actualSeverity', current.actualSeverity],
              ['potentialSeverity', current.potentialSeverity],
            ] as const
          ).map(([field, ref]) => (
            <div key={field}>
              <dt className="text-sm font-semibold text-fg-muted">
                {t(`incidents.review.fields.${field}`)}
              </dt>
              <dd className="text-fg">{classificationLabel(ref, locale)}</dd>
            </div>
          ))}
          <p className="text-sm text-fg-muted sm:col-span-3">
            {t('incidents.review.qualifiedBy', {
              email: current.qualifiedBy.email,
              date: formatDateTime(current.qualifiedAt, {
                locale,
                timeZone: incident.siteTimeZone,
              }),
            })}
          </p>
        </dl>
      ) : null}
      {!current && !editing ? (
        <p className="text-fg-muted">{t('incidents.review.notQualified')}</p>
      ) : null}
      {incident.canQualify && !editing ? (
        <Button variant="secondary" className="mt-4" onClick={() => setEditing(true)}>
          {current ? t('incidents.review.requalify') : t('incidents.review.qualify')}
        </Button>
      ) : null}
      {incident.canQualify && editing ? (
        <QualificationForm incident={incident} onDone={() => setEditing(false)} />
      ) : null}
    </Card>
  );
}

function QualificationForm({ incident, onDone }: { incident: IncidentView; onDone: () => void }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const updated = useIncidentUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const current = incident.qualification;
  const [values, setValues] = useState<Record<QualificationField, string>>({
    eventTypeId: current?.eventType.id ?? incident.eventType?.id ?? '',
    actualSeverityId: current?.actualSeverity.id ?? incident.severity?.id ?? '',
    potentialSeverityId: current?.potentialSeverity.id ?? '',
  });
  const [showMissing, setShowMissing] = useState(false);
  const options = useQuery({
    queryKey: incidentKeys.applicable(incident.id),
    queryFn: ({ signal }) => getApplicableClassification(incident.id, signal),
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { version: incident.version, ...values };
      return qualifyIncident(incident.id, body, keys.keyFor(['qualify', incident.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onDone();
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (Object.values(values).some((value) => !value)) {
      setShowMissing(true);
      return;
    }
    save.mutate();
  }

  const eventTypes = options.data?.filter((item) => item.kind === 'EVENT_TYPE') ?? [];
  const severities = options.data?.filter((item) => item.kind === 'SEVERITY') ?? [];
  const field = (
    name: QualificationField,
    label: 'eventType' | 'actualSeverity' | 'potentialSeverity',
    items: typeof eventTypes,
  ) => (
    <SelectField
      label={t(`incidents.review.fields.${label}`)}
      value={values[name]}
      disabled={save.isPending}
      error={showMissing && !values[name] ? t('incidents.review.fieldMissing') : undefined}
      onChange={(event) => setValues((before) => ({ ...before, [name]: event.target.value }))}
    >
      <option value="">{t('incidents.fields.choose')}</option>
      {items.map((item) => (
        <option key={item.id} value={item.id}>
          {classificationLabel(item, locale)}
        </option>
      ))}
    </SelectField>
  );

  return (
    <ListStates
      isPending={options.isPending}
      error={options.error}
      isEmpty={false}
      emptyTitle=""
      onRetry={() => void options.refetch()}
    >
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('incidents.review.qualificationHint')}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {field('eventTypeId', 'eventType', eventTypes)}
          {field('actualSeverityId', 'actualSeverity', severities)}
          {field('potentialSeverityId', 'potentialSeverity', severities)}
        </div>
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeIncidentError(save.error, t)}</Notice>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={save.isPending}>
            {t('incidents.review.saveQualification')}
          </Button>
          <Button variant="ghost" onClick={onDone} disabled={save.isPending}>
            {t('incidents.review.cancel')}
          </Button>
        </div>
      </form>
    </ListStates>
  );
}

// ------------------------------------------------------------------ history

const KNOWN_EVENTS = new Set([
  'created',
  'submitted',
  'review_started',
  'qualified',
  'rejected',
  'investigation_started',
  'closure_proposed',
  'sent_back',
  'closed',
  'reopened',
  'attachment_added',
  'attachment_removed',
  'attachment_download_link_issued',
  'pdf_generated',
]);

function IncidentHistory({ incident }: { incident: IncidentView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: incidentKeys.history(incident.id),
    queryFn: ({ signal }) => getIncidentHistory(incident.id, signal),
  });
  return (
    <Card title={t('incidents.review.historyTitle')}>
      <p className="mb-4 text-sm text-fg-muted">{t('incidents.review.historyHint')}</p>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('incidents.review.historyEmpty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^incident\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`incidents.history.${event as 'created'}`)
                    : entry.action}
                </p>
                {entry.toStatus ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {entry.fromStatus ? <IncidentStatusBadge status={entry.fromStatus} /> : null}
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">{t('incidents.review.to')}</span>
                    <IncidentStatusBadge status={entry.toStatus} />
                  </div>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('incidents.review.reasonShown', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: incident.siteTimeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('incidents.review.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
