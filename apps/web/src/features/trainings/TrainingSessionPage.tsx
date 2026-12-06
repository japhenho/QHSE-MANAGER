import {
  classificationLabel,
  formatDateTime,
  TRAINER_MAX_LENGTH,
  TRAINING_ATTENDANCES,
  TRAINING_REASON_MAX_LENGTH,
  TRAINING_RESULTS,
  TRAINING_SESSION_ACTIONS_REQUIRING_REASON,
  type TrainingAttendance,
  type TrainingParticipantView,
  type TrainingResult,
  type TrainingSessionAction,
  type TrainingSessionView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  DataTable,
  type DataTableColumn,
  Dialog,
  Notice,
  PageHeader,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { browser } from '../../lib/browser';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  addTrainingParticipant,
  downloadTrainingAttestation,
  getTrainingSession,
  recordTrainingParticipant,
  removeTrainingParticipant,
  trainingKeys,
  transitionTrainingSession,
  updateTrainingSession,
} from './api';
import { describeTrainingError } from './errors';
import { TrainingStatusBadge } from './TrainingBadges';
import { periodLabel } from './TrainingSessionsPage';

/**
 * `/training-sessions/:id`: a session, its participants with their attendance and
 * results while planned, its validation (which grants the delivered qualification) or
 * cancellation, and the attestation of each participant who passed.
 */
export default function TrainingSessionPage() {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const { id = '' } = useParams();
  const session = useQuery({
    queryKey: trainingKeys.detail(id),
    queryFn: ({ signal }) => getTrainingSession(id, signal),
  });
  const data = session.data;
  const title = data
    ? t('trainings.session.pageTitle', {
        number: data.number,
        course: classificationLabel(data.course, locale),
      })
    : '…';
  usePageTitle(title);

  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.trainingSessions} className={buttonClasses({ variant: 'secondary' })}>
            {t('trainings.session.back')}
          </Link>
        }
      />
      <ListStates
        isPending={session.isPending}
        error={session.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void session.refetch()}
      >
        {data ? <SessionBody session={data} /> : null}
      </ListStates>
    </>
  );
}

/** Keeps the screen in step with what the server answered. */
function useSessionUpdated() {
  const queryClient = useQueryClient();
  return (updated: TrainingSessionView) => {
    queryClient.setQueryData(trainingKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: [...trainingKeys.all, 'list'] });
  };
}

function SessionBody({ session }: { session: TrainingSessionView }) {
  return (
    <div className="flex flex-col gap-6">
      <Summary session={session} />
      {session.canEdit ? (
        <PlanningCard key={`p:${String(session.version)}`} session={session} />
      ) : null}
      <ActionsCard session={session} />
      <ParticipantsCard session={session} />
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words text-fg">{children}</dd>
    </div>
  );
}

// ------------------------------------------------------------------ summary

function Summary({ session }: { session: TrainingSessionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: session.site.timeZone });
  const course = session.courseDetail;
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <TrainingStatusBadge status={session.status} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('trainings.fields.course')}>
          {`${course.code} — ${classificationLabel(course, locale)}`}
        </Item>
        <Item label={t('trainings.fields.site')}>
          {t('incidents.siteOption', {
            company: session.site.companyName,
            site: session.site.name,
          })}
        </Item>
        <Item label={t('trainings.fields.dates')}>
          {periodLabel(session.startsOn, session.endsOn, locale, t)}
        </Item>
        <Item label={t('trainings.fields.trainer')}>{session.trainer}</Item>
        <Item label={t('trainings.fields.delivers')}>
          {course.qualificationType
            ? t('trainings.courses.deliversValue', {
                type: classificationLabel(course.qualificationType, locale),
                validity:
                  course.validityMonths === null
                    ? t('trainings.courses.typeValidity')
                    : t('trainings.courses.months', { count: course.validityMonths }),
              })
            : t('trainings.courses.deliversNothing')}
        </Item>
        <Item label={t('trainings.fields.createdBy')}>
          {t('trainings.fields.byOn', {
            email: session.createdBy.email,
            date: date(session.createdAt),
          })}
        </Item>
        {session.validatedAt ? (
          <Item label={t('trainings.fields.validatedBy')}>
            {t('trainings.fields.byOn', {
              email: session.validatedBy?.email ?? '—',
              date: date(session.validatedAt),
            })}
          </Item>
        ) : null}
        {session.cancelledAt ? (
          <Item label={t('trainings.fields.cancelledBy')}>
            {t('trainings.fields.byOn', {
              email: session.cancelledBy?.email ?? '—',
              date: date(session.cancelledAt),
            })}
          </Item>
        ) : null}
        {session.cancellationReason ? (
          <Item label={t('trainings.fields.cancellationReason')}>{session.cancellationReason}</Item>
        ) : null}
      </dl>
    </Card>
  );
}

// ------------------------------------------------------------------ planning

function PlanningCard({ session }: { session: TrainingSessionView }) {
  const { t } = useTranslation();
  const updated = useSessionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial = { startsOn: session.startsOn, endsOn: session.endsOn, trainer: session.trainer };
  const [values, setValues] = useState(initial);
  const dirty =
    values.startsOn !== initial.startsOn ||
    values.endsOn !== initial.endsOn ||
    values.trainer !== initial.trainer;
  const { blocker } = useUnsavedChangesWarning(dirty);
  const backwards = values.endsOn < values.startsOn;
  const incomplete = values.startsOn === '' || values.endsOn === '' || values.trainer.trim() === '';
  const save = useMutation({
    mutationFn: () => {
      const body = {
        version: session.version,
        ...(values.startsOn === initial.startsOn ? {} : { startsOn: values.startsOn }),
        ...(values.endsOn === initial.endsOn ? {} : { endsOn: values.endsOn }),
        ...(values.trainer === initial.trainer ? {} : { trainer: values.trainer.trim() }),
      };
      return updateTrainingSession(session.id, body, keys.keyFor(['planning', body]));
    },
    // The card is drawn again from the new version: its input is then saved.
    onSuccess: updated,
  });
  const set = (field: keyof typeof initial, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));
  return (
    <Card title={t('trainings.session.planningTitle')}>
      <UnsavedChangesDialog blocker={blocker} />
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && !incomplete && !backwards) save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField
            type="date"
            label={t('trainings.fields.startsOn')}
            hint={t('trainings.fields.dayHint', { zone: session.site.timeZone })}
            value={values.startsOn}
            disabled={save.isPending}
            onChange={(event) => set('startsOn', event.target.value)}
          />
          <TextField
            type="date"
            label={t('trainings.fields.endsOn')}
            value={values.endsOn}
            min={values.startsOn || undefined}
            disabled={save.isPending}
            error={backwards ? t('trainings.errors.invalid_period') : undefined}
            onChange={(event) => set('endsOn', event.target.value)}
          />
          <TextField
            label={t('trainings.fields.trainer')}
            value={values.trainer}
            maxLength={TRAINER_MAX_LENGTH}
            disabled={save.isPending}
            onChange={(event) => set('trainer', event.target.value)}
          />
        </div>
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeTrainingError(save.error, t)}</Notice>
          ) : null}
        </div>
        <Button
          type="submit"
          className="self-start"
          loading={save.isPending}
          disabled={!dirty || incomplete || backwards}
        >
          {t('trainings.session.savePlanning')}
        </Button>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ actions

function ActionsCard({ session }: { session: TrainingSessionView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<TrainingSessionAction | null>(null);
  const waiting = session.status === 'PLANNED' && session.blockers.length > 0;
  if (session.availableActions.length === 0 && !waiting) return null;
  return (
    <Card title={t('trainings.actions.title')}>
      {waiting ? (
        <div className="mb-3 flex flex-col gap-1 text-fg-muted">
          <p>{t('trainings.actions.blocked')}</p>
          <ul className="list-disc ps-6">
            {session.blockers.map((blocker) => (
              <li key={blocker}>{t(`trainings.blockers.${blocker}`)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {session.availableActions.map((item) => (
          <Button
            key={item}
            variant={item === 'cancel' ? 'secondary' : 'primary'}
            onClick={() => setTransition(item)}
          >
            {t(`trainings.actions.${item}.label`)}
          </Button>
        ))}
      </div>
      {transition ? (
        <TransitionDialog
          session={session}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  session,
  transition,
  onClose,
}: {
  session: TrainingSessionView;
  transition: TrainingSessionAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useSessionUpdated();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = TRAINING_SESSION_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: session.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return transitionTrainingSession(
        session.id,
        body,
        keys.keyFor(['transition', session.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      // Validation grants qualifications: the people's pages read them again.
      void queryClient.invalidateQueries({ queryKey: ['qualifications'] });
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: trainingKeys.detail(session.id) }),
  });
  return (
    <Dialog
      open
      title={t(`trainings.actions.${transition}.title`, { number: session.number })}
      description={t(`trainings.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('trainings.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (needsReason && !reason.trim()) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t(`trainings.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('trainings.actions.reason')}
          value={reason}
          rows={4}
          maxLength={TRAINING_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('trainings.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeTrainingError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ participants

const personName = (person: { lastName: string; firstName: string; number: string }) =>
  `${person.lastName} ${person.firstName} (${person.number})`;

function ParticipantsCard({ session }: { session: TrainingSessionView }) {
  const { t } = useTranslation();
  const updated = useSessionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [personId, setPersonId] = useState('');
  const [clientId, setClientId] = useState(newClientId);
  const failed = (cause: unknown) => setError(describeTrainingError(cause, t));

  const add = useMutation({
    mutationFn: () =>
      addTrainingParticipant(
        session.id,
        { id: clientId, personId },
        keys.keyFor(['add', clientId, personId]),
      ),
    onSuccess: (result) => {
      setPersonId('');
      setClientId(newClientId());
      setError(undefined);
      updated(result);
    },
    onError: failed,
  });
  const record = useMutation({
    mutationFn: ({
      participant,
      attendance,
      result,
    }: {
      participant: TrainingParticipantView;
      attendance: TrainingAttendance | null;
      result: TrainingResult | null;
    }) => {
      const body = { version: participant.version, attendance, result };
      return recordTrainingParticipant(
        session.id,
        participant.id,
        body,
        keys.keyFor(['record', participant.id, body]),
      );
    },
    onSuccess: (result) => {
      setError(undefined);
      updated(result);
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: (participant: TrainingParticipantView) =>
      removeTrainingParticipant(
        session.id,
        participant.id,
        { version: participant.version },
        keys.keyFor(['remove', participant.id, participant.version]),
      ),
    onSuccess: (result) => {
      setError(undefined);
      updated(result);
    },
    onError: failed,
  });
  const [downloading, setDownloading] = useState<string | undefined>();
  async function attestation(participant: TrainingParticipantView) {
    setDownloading(participant.id);
    setError(undefined);
    setNotice(undefined);
    try {
      const file = await downloadTrainingAttestation(
        session.id,
        participant.id,
        getCurrentLocale(),
      );
      const name = file.fileName ?? 'attestation.pdf';
      browser.save(file.blob, name);
      setNotice(t('trainings.participants.downloaded', { name }));
    } catch (cause) {
      failed(cause);
    } finally {
      setDownloading(undefined);
    }
  }
  const busy = record.isPending || remove.isPending;

  const columns: DataTableColumn<TrainingParticipantView>[] = [
    {
      key: 'person',
      header: t('trainings.participants.columns.person'),
      cell: (item) => (
        <span className="flex flex-col">
          <span className="font-medium">{personName(item.person)}</span>
          {item.person.archived ? (
            <span className="text-sm text-fg-muted">{t('trainings.participants.archived')}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'attendance',
      header: t('trainings.participants.columns.attendance'),
      cell: (item) =>
        session.canEdit ? (
          <SelectField
            size="md"
            label={t('trainings.participants.attendanceOf', { name: personName(item.person) })}
            value={item.attendance ?? ''}
            disabled={busy}
            onChange={(event) => {
              const attendance =
                event.target.value === '' ? null : (event.target.value as TrainingAttendance);
              record.mutate({
                participant: item,
                attendance,
                result: attendance === 'PRESENT' ? item.result : null,
              });
            }}
          >
            <option value="">{t('trainings.participants.notRecorded')}</option>
            {TRAINING_ATTENDANCES.map((value) => (
              <option key={value} value={value}>
                {t(`trainings.attendances.${value}`)}
              </option>
            ))}
          </SelectField>
        ) : item.attendance ? (
          t(`trainings.attendances.${item.attendance}`)
        ) : (
          t('trainings.participants.notRecorded')
        ),
    },
    {
      key: 'result',
      header: t('trainings.participants.columns.result'),
      cell: (item) =>
        session.canEdit && item.attendance === 'PRESENT' ? (
          <SelectField
            size="md"
            label={t('trainings.participants.resultOf', { name: personName(item.person) })}
            value={item.result ?? ''}
            disabled={busy}
            onChange={(event) =>
              record.mutate({
                participant: item,
                attendance: item.attendance,
                result: event.target.value === '' ? null : (event.target.value as TrainingResult),
              })
            }
          >
            <option value="">{t('trainings.participants.notRecorded')}</option>
            {TRAINING_RESULTS.map((value) => (
              <option key={value} value={value}>
                {t(`trainings.results.${value}`)}
              </option>
            ))}
          </SelectField>
        ) : item.result ? (
          t(`trainings.results.${item.result}`)
        ) : (
          '—'
        ),
    },
    {
      key: 'actions',
      header: t('trainings.participants.columns.actions'),
      cell: (item) => (
        <span className="flex flex-wrap gap-2">
          {item.qualificationId ? (
            <span className="text-sm text-fg-muted">{t('trainings.participants.granted')}</span>
          ) : null}
          {item.canDownloadAttestation ? (
            <Button
              variant="secondary"
              loading={downloading === item.id}
              onClick={() => void attestation(item)}
            >
              {t('trainings.participants.attestation', { name: personName(item.person) })}
            </Button>
          ) : null}
          {session.canEdit ? (
            <Button variant="ghost" disabled={busy} onClick={() => remove.mutate(item)}>
              {t('trainings.participants.remove', { name: personName(item.person) })}
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  return (
    <Card title={t('trainings.participants.title', { count: session.participants.length })}>
      <div className="flex flex-col gap-4">
        <div role="alert">{error ? <Notice tone="danger">{error}</Notice> : null}</div>
        <div role="status" aria-live="polite">
          {notice ? <Notice tone="success">{notice}</Notice> : null}
        </div>
        {session.participants.length === 0 ? (
          <p className="text-fg-muted">{t('trainings.participants.empty')}</p>
        ) : (
          <DataTable
            caption={t('trainings.participants.caption')}
            columns={columns}
            rows={session.participants}
            rowKey={(item) => item.id}
            minWidth="48rem"
          />
        )}
        {session.canEdit ? (
          <form
            noValidate
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (personId !== '') add.mutate();
            }}
          >
            <div className="min-w-0 grow sm:max-w-md">
              <SelectField
                label={t('trainings.participants.add')}
                hint={
                  session.candidates.length === 0
                    ? t('trainings.participants.noCandidate')
                    : undefined
                }
                value={personId}
                disabled={add.isPending || session.candidates.length === 0}
                onChange={(event) => setPersonId(event.target.value)}
              >
                <option value="">{t('trainings.choose')}</option>
                {session.candidates.map((person) => (
                  <option key={person.id} value={person.id}>
                    {personName(person)}
                  </option>
                ))}
              </SelectField>
            </div>
            <Button type="submit" loading={add.isPending} disabled={personId === ''}>
              {t('trainings.participants.addConfirm')}
            </Button>
          </form>
        ) : null}
      </div>
    </Card>
  );
}
