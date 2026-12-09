import {
  formatDateTime,
  PERMIT_ACTIONS_REQUIRING_REASON,
  PERMIT_DESCRIPTION_MAX_LENGTH,
  PERMIT_LOCATION_MAX_LENGTH,
  PERMIT_REASON_MAX_LENGTH,
  PERMIT_WORKERS_MAX,
  type PermitAction,
  type PermitView,
  type PermitWorkerView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  Badge,
  Button,
  buttonClasses,
  Card,
  Checkbox,
  Dialog,
  Notice,
  PageHeader,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { PdfButton } from '../../components/PdfButton';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { inspectionPath, ROUTES, taskAnalysisPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { PERMISSION_LABELS } from '../access/labels';
import {
  getPermit,
  getPermitHistory,
  getPermitOptions,
  type PermitDraftBody,
  permitKeys,
  type PermitTransitionBody,
  transitionPermit,
  updatePermit,
} from './permit-api';
import { describeCondition, describePermitBlocker, describePermitError } from './permit-errors';
import { LockoutCard } from './LockoutCard';
import { SimopsCard } from './SimopsCard';
import { PermitStatusBadge } from './PermitBadges';

/**
 * `/permits/:id`: a work permit. Written while a draft, then submitted, approved step by
 * step, activated once every condition holds, suspended, extended, completed and closed.
 */
export default function PermitPage() {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const { id = '' } = useParams();
  const permit = useQuery({
    queryKey: permitKeys.detail(id),
    queryFn: ({ signal }) => getPermit(id, signal),
  });
  const data = permit.data;
  const title = data
    ? t('permits.pageTitle', { number: data.number, type: data.type.title[locale] })
    : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <>
            {data ? (
              <PdfButton path={`/permits/${data.id}`} historyKey={permitKeys.history(data.id)} />
            ) : null}
            <Link to={ROUTES.permits} className={buttonClasses({ variant: 'secondary' })}>
              {t('permits.back')}
            </Link>
          </>
        }
      />
      <ListStates
        isPending={permit.isPending}
        error={permit.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void permit.refetch()}
      >
        {data ? <PermitBody permit={data} /> : null}
      </ListStates>
    </>
  );
}

/** Keeps the screen in step with what the server answered. */
function usePermitUpdated() {
  const queryClient = useQueryClient();
  return (updated: PermitView) => {
    queryClient.setQueryData(permitKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: permitKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...permitKeys.all, 'list'] });
  };
}

function PermitBody({ permit }: { permit: PermitView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<PermitAction | null>(null);
  const updated = usePermitUpdated();
  return (
    <div className="flex flex-col gap-6">
      <Summary permit={permit} />
      {permit.definition ? null : <Notice tone="warning">{t('permits.typeUnavailable')}</Notice>}
      {permit.canEdit ? (
        <Editor key={permit.version} permit={permit} onSubmit={() => setTransition('submit')} />
      ) : (
        <ReadContent permit={permit} />
      )}
      <ApprovalsCard permit={permit} />
      <LockoutCard permit={permit} onUpdated={updated} />
      <SimopsCard permit={permit} onUpdated={updated} />
      <ActivationCard permit={permit} />
      <ActionsCard permit={permit} onChoose={setTransition} />
      <HistoryCard permit={permit} />
      {transition ? (
        <TransitionDialog
          permit={permit}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

function useDates(permit: PermitView) {
  const locale = getCurrentLocale();
  return (iso: string | null) =>
    iso ? formatDateTime(iso, { locale, timeZone: permit.site.timeZone }) : '—';
}

// ------------------------------------------------------------------ summary

function Summary({ permit }: { permit: PermitView }) {
  const { t } = useTranslation();
  const date = useDates(permit);
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <PermitStatusBadge status={permit.status} />
        {permit.type.versionNumber !== null ? (
          <span className="text-sm text-fg-muted">
            {t(permit.status === 'DRAFT' ? 'permits.versionFollowed' : 'permits.versionFixed', {
              code: permit.type.code,
              number: permit.type.versionNumber,
            })}
          </span>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('permits.fields.site')}>
          {t('incidents.siteOption', { company: permit.site.companyName, site: permit.site.name })}
        </Item>
        <Item label={t('permits.fields.location')}>{permit.location || '—'}</Item>
        <Item label={t('permits.fields.startsAt')}>{date(permit.startsAt)}</Item>
        <Item label={t('permits.fields.endsAt')}>{date(permit.endsAt)}</Item>
        <Item label={t('permits.fields.createdBy')}>
          {t('permits.fields.byOn', {
            email: permit.createdBy.email,
            date: date(permit.createdAt),
          })}
        </Item>
        {permit.extensionCount > 0 ? (
          <Item label={t('permits.fields.extensions')}>{permit.extensionCount}</Item>
        ) : null}
        {permit.approvedAt ? (
          <Item label={t('permits.fields.approvedAt')}>{date(permit.approvedAt)}</Item>
        ) : null}
        {permit.activatedAt ? (
          <Item label={t('permits.fields.activatedAt')}>{date(permit.activatedAt)}</Item>
        ) : null}
        {permit.completedAt ? (
          <Item label={t('permits.fields.completedAt')}>{date(permit.completedAt)}</Item>
        ) : null}
        {permit.closedAt ? (
          <Item label={t('permits.fields.closedAt')}>{date(permit.closedAt)}</Item>
        ) : null}
      </dl>
    </Card>
  );
}

// ------------------------------------------------------------------ editor

interface Draft {
  location: string;
  description: string;
  startsAtLocal: string;
  endsAtLocal: string;
  responsiblePersonId: string;
  workerIds: string[];
  taskAnalysisId: string;
  zoneId: string;
}

const draftOf = (permit: PermitView): Draft => ({
  location: permit.location,
  description: permit.description,
  startsAtLocal: permit.startsAtLocal ?? '',
  endsAtLocal: permit.endsAtLocal ?? '',
  responsiblePersonId: permit.responsible?.id ?? '',
  workerIds: permit.workers.map((worker) => worker.id),
  taskAnalysisId: permit.taskAnalysis?.id ?? '',
  zoneId: permit.zone?.id ?? '',
});

const orNull = (value: string) => (value === '' ? null : value);

function Editor({ permit, onSubmit }: { permit: PermitView; onSubmit: () => void }) {
  const { t } = useTranslation();
  const updated = usePermitUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [values, setValues] = useState<Draft>(() => draftOf(permit));
  const dirty = JSON.stringify(values) !== JSON.stringify(draftOf(permit));
  const { blocker } = useUnsavedChangesWarning(dirty);
  const options = useQuery({
    queryKey: permitKeys.options(permit.site.id),
    queryFn: ({ signal }) => getPermitOptions(permit.site.id, signal),
  });
  const save = useMutation({
    mutationFn: () => {
      const body: PermitDraftBody = {
        version: permit.version,
        location: values.location.trim(),
        description: values.description.trim(),
        startsAtLocal: orNull(values.startsAtLocal),
        endsAtLocal: orNull(values.endsAtLocal),
        responsiblePersonId: orNull(values.responsiblePersonId),
        workerIds: values.workerIds,
        taskAnalysisId: orNull(values.taskAnalysisId),
        zoneId: orNull(values.zoneId),
      };
      return updatePermit(permit.id, body, keys.keyFor(['save', body]));
    },
    // The editor is drawn again from the new version: its input is then saved.
    onSuccess: updated,
  });
  const busy = save.isPending;
  const set = <K extends keyof Draft>(field: K, value: Draft[K]) =>
    setValues((before) => ({ ...before, [field]: value }));
  const toggleWorker = (personId: string, on: boolean) =>
    set(
      'workerIds',
      on
        ? [...values.workerIds, personId]
        : values.workerIds.filter((workerId) => workerId !== personId),
    );
  const people = options.data?.people ?? [];
  const zone = permit.site.timeZone;
  const canSubmit = permit.availableActions.includes('submit');

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dirty) save.mutate();
  }

  return (
    <form noValidate onSubmit={submitForm} className="flex flex-col gap-6">
      <UnsavedChangesDialog blocker={blocker} />
      <Card title={t('permits.editor.title')}>
        <div className="flex flex-col gap-4">
          <TextField
            label={t('permits.fields.location')}
            value={values.location}
            maxLength={PERMIT_LOCATION_MAX_LENGTH}
            disabled={busy}
            onChange={(event) => set('location', event.target.value)}
          />
          {(options.data?.zones.length ?? 0) > 0 || permit.zone ? (
            <SelectField
              label={t('permits.fields.zone')}
              hint={t('permits.fields.zoneHint')}
              value={values.zoneId}
              disabled={busy || !options.isSuccess}
              onChange={(event) => set('zoneId', event.target.value)}
            >
              <option value="">{t('permits.fields.noZone')}</option>
              {permit.zone && !options.data?.zones.some((zone) => zone.id === permit.zone?.id) ? (
                <option
                  value={permit.zone.id}
                >{`${permit.zone.code} — ${permit.zone.name}`}</option>
              ) : null}
              {options.data?.zones.map((zone) => (
                <option key={zone.id} value={zone.id}>
                  {`${zone.code} — ${zone.name}`}
                </option>
              ))}
            </SelectField>
          ) : null}
          <TextAreaField
            label={t('permits.fields.description')}
            hint={t('permits.fields.descriptionHint')}
            value={values.description}
            rows={4}
            maxLength={PERMIT_DESCRIPTION_MAX_LENGTH}
            disabled={busy}
            onChange={(event) => set('description', event.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              type="datetime-local"
              label={t('permits.fields.startsAt')}
              hint={t('permits.fields.localHint', { zone })}
              value={values.startsAtLocal}
              disabled={busy}
              onChange={(event) => set('startsAtLocal', event.target.value)}
            />
            <TextField
              type="datetime-local"
              label={t('permits.fields.endsAt')}
              hint={
                permit.definition
                  ? t('permits.fields.maxHours', { hours: permit.definition.maxDurationHours })
                  : t('permits.fields.localHint', { zone })
              }
              value={values.endsAtLocal}
              disabled={busy}
              onChange={(event) => set('endsAtLocal', event.target.value)}
            />
          </div>
          <SelectField
            label={t('permits.fields.responsible')}
            value={values.responsiblePersonId}
            disabled={busy || !options.isSuccess}
            onChange={(event) => set('responsiblePersonId', event.target.value)}
          >
            <option value="">{t('permits.choose')}</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {`${person.name} (${person.number})`}
              </option>
            ))}
          </SelectField>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-semibold text-fg">
              {t('permits.fields.workers', { max: PERMIT_WORKERS_MAX })}
            </legend>
            {options.isSuccess && people.length === 0 ? (
              <p className="text-fg-muted">{t('permits.editor.noPeople')}</p>
            ) : null}
            {people.map((person) => {
              const checked = values.workerIds.includes(person.id);
              return (
                <Checkbox
                  key={person.id}
                  label={`${person.name} (${person.number})`}
                  checked={checked}
                  disabled={busy || (!checked && values.workerIds.length >= PERMIT_WORKERS_MAX)}
                  onChange={(event) => toggleWorker(person.id, event.target.checked)}
                />
              );
            })}
          </fieldset>
          <SelectField
            label={t('permits.fields.taskAnalysis')}
            hint={
              permit.definition?.taskAnalysisRequired
                ? t('permits.fields.taskAnalysisRequired')
                : undefined
            }
            value={values.taskAnalysisId}
            disabled={busy || !options.isSuccess}
            onChange={(event) => set('taskAnalysisId', event.target.value)}
          >
            <option value="">{t('permits.fields.noTaskAnalysis')}</option>
            {options.data?.taskAnalyses.map((analysis) => (
              <option key={analysis.id} value={analysis.id}>
                {`${analysis.number} — ${analysis.title}`}
              </option>
            ))}
          </SelectField>
          <Requirements permit={permit} />
          {permit.blockers.length > 0 ? (
            <Notice tone="info">
              <p className="font-semibold">{t('permits.editor.blockersTitle')}</p>
              <ul className="list-disc ps-6">
                {permit.blockers.map((item) => (
                  <li key={item.kind}>{describePermitBlocker(item, t)}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
          <div role="alert">
            {save.error ? (
              <Notice tone="danger">{describePermitError(save.error, t)}</Notice>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={busy} disabled={!dirty}>
              {t('permits.editor.save')}
            </Button>
            {canSubmit ? (
              <Button variant="secondary" disabled={dirty || busy} onClick={onSubmit}>
                {t('permits.actions.submit.label')}
              </Button>
            ) : null}
          </div>
          {canSubmit && dirty ? (
            <p className="text-sm text-fg-muted">{t('permits.editor.saveFirst')}</p>
          ) : null}
        </div>
      </Card>
    </form>
  );
}

/** What the type asks before activation, in words. */
function Requirements({ permit }: { permit: PermitView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const definition = permit.definition;
  if (!definition) return null;
  const items = [
    ...permit.requiredQualifications.map((type) =>
      t('permits.requirements.qualification', { name: type.labels[locale] ?? type.code }),
    ),
    ...(definition.taskAnalysisRequired ? [t('permits.requirements.taskAnalysis')] : []),
    ...(definition.checklistTemplateId ? [t('permits.requirements.checklist')] : []),
    ...(definition.lockoutRequired ? [t('permits.requirements.lockout')] : []),
    ...(definition.contractorsClearedRequired ? [t('permits.requirements.contractors')] : []),
  ];
  if (items.length === 0) return null;
  return (
    <div>
      <p className="font-semibold text-fg">{t('permits.requirements.title')}</p>
      <ul className="list-disc ps-6 text-fg">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ read

function WorkerLine({ permit, worker }: { permit: PermitView; worker: PermitWorkerView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const check = worker.check;
  const missing = (check?.missingTypeIds ?? []).map((typeId) => {
    const type = permit.requiredQualifications.find((item) => item.id === typeId);
    return type ? (type.labels[locale] ?? type.code) : typeId;
  });
  const eligible = check ? check.fit && missing.length === 0 : null;
  return (
    <li className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <span className="break-words">{`${worker.name} (${worker.number})`}</span>
        {eligible === null ? null : (
          <Badge tone={eligible ? 'success' : 'danger'}>
            {t(eligible ? 'permits.workers.eligible' : 'permits.workers.notEligible')}
          </Badge>
        )}
      </span>
      {check && !check.fit ? (
        <span className="text-sm text-fg-muted">{t('permits.workers.notFit')}</span>
      ) : null}
      {missing.length > 0 ? (
        <span className="text-sm text-fg-muted">
          {t('permits.workers.missing', { names: missing.join(', ') })}
        </span>
      ) : null}
    </li>
  );
}

function ReadContent({ permit }: { permit: PermitView }) {
  const { t } = useTranslation();
  return (
    <Card title={t('permits.editor.title')}>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Item label={t('permits.fields.description')}>{permit.description || '—'}</Item>
        </div>
        <Item label={t('permits.fields.responsible')}>
          {permit.responsible ? `${permit.responsible.name} (${permit.responsible.number})` : '—'}
        </Item>
        {permit.zone ? (
          <Item label={t('permits.fields.zone')}>
            {`${permit.zone.code} — ${permit.zone.name}`}
          </Item>
        ) : null}
        <Item label={t('permits.fields.taskAnalysis')}>
          {permit.taskAnalysis ? (
            <Link
              to={taskAnalysisPath(permit.taskAnalysis.id)}
              className="font-semibold text-primary underline underline-offset-4"
            >
              {`${permit.taskAnalysis.number} — ${permit.taskAnalysis.title}`}
            </Link>
          ) : (
            '—'
          )}
        </Item>
        {permit.inspection ? (
          <Item label={t('permits.fields.inspection')}>
            <Link
              to={inspectionPath(permit.inspection.id)}
              className="font-semibold text-primary underline underline-offset-4"
            >
              {permit.inspection.number}
            </Link>
          </Item>
        ) : null}
        <div className="sm:col-span-2">
          <dt className="text-sm font-semibold text-fg-muted">{t('permits.fields.workersRead')}</dt>
          <dd>
            {permit.workers.length === 0 ? (
              '—'
            ) : (
              <ul className="flex flex-col gap-2">
                {permit.workers.map((worker) => (
                  <WorkerLine key={worker.id} permit={permit} worker={worker} />
                ))}
              </ul>
            )}
          </dd>
        </div>
      </dl>
      <div className="mt-4">
        <Requirements permit={permit} />
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ approvals

function ApprovalsCard({ permit }: { permit: PermitView }) {
  const { t } = useTranslation();
  const date = useDates(permit);
  if (permit.status === 'DRAFT' || permit.steps.length === 0) return null;
  return (
    <Card title={t('permits.approvals.title')}>
      <ol className="flex flex-col gap-4">
        {permit.steps.map((step) => {
          const given = permit.approvals.filter((approval) => approval.stepId === step.id);
          const done = step.given >= step.count;
          return (
            <li key={step.id} className="flex flex-col gap-1">
              <p className="flex flex-wrap items-center gap-2 font-medium text-fg">
                {t('permits.approvals.step', {
                  number: step.number,
                  permission: t(PERMISSION_LABELS[step.permission]),
                })}
                <Badge tone={done ? 'success' : 'warning'}>
                  {t('permits.approvals.count', { given: step.given, count: step.count })}
                </Badge>
              </p>
              {given.length > 0 ? (
                <ul className="ps-4 text-sm text-fg-muted">
                  {given.map((approval) => (
                    <li key={approval.id}>
                      {t('permits.fields.byOn', {
                        email: approval.approver.email,
                        date: date(approval.approvedAt),
                      })}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
      {permit.definition?.approvals.separationOfDuties ? (
        <p className="mt-4 text-sm text-fg-muted">{t('permits.approvals.separation')}</p>
      ) : null}
    </Card>
  );
}

// ------------------------------------------------------------------ activation

function ActivationCard({ permit }: { permit: PermitView }) {
  const { t } = useTranslation();
  const activation = permit.activation;
  if (!activation) return null;
  return (
    <Card title={t('permits.conditions.title')}>
      <p className="mb-3 text-fg-muted">{t('permits.conditions.description')}</p>
      <ul className="flex flex-col gap-2">
        {activation.conditions.map((item) => (
          <li key={item.condition} className="flex flex-wrap items-center gap-2">
            <Badge tone={item.met ? 'success' : 'danger'}>
              {t(item.met ? 'permits.conditions.met' : 'permits.conditions.unmet')}
            </Badge>
            <span>{describeCondition(item.condition, t)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ------------------------------------------------------------------ actions

function ActionsCard({
  permit,
  onChoose,
}: {
  permit: PermitView;
  onChoose: (action: PermitAction) => void;
}) {
  const { t } = useTranslation();
  // Submitting is offered by the editor, next to the save.
  const actions = permit.availableActions.filter((action) => action !== 'submit');
  if (actions.length === 0) return null;
  return (
    <Card title={t('permits.actions.title')}>
      <div className="flex flex-wrap gap-3">
        {actions.map((action) => (
          <Button
            key={action}
            variant={action === 'approve' || action === 'activate' ? 'primary' : 'secondary'}
            onClick={() => onChoose(action)}
          >
            {t(`permits.actions.${action}.label`)}
          </Button>
        ))}
      </div>
    </Card>
  );
}

function TransitionDialog({
  permit,
  transition,
  onClose,
}: {
  permit: PermitView;
  transition: PermitAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const updated = usePermitUpdated();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = PERMIT_ACTIONS_REQUIRING_REASON.includes(transition);
  const needsEnd = transition === 'extend';
  const needsInspection = transition === 'activate' && !!permit.definition?.checklistTemplateId;
  const [reason, setReason] = useState('');
  const [endsAtLocal, setEndsAtLocal] = useState(permit.endsAtLocal ?? '');
  const [inspectionId, setInspectionId] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body: PermitTransitionBody = {
        action: transition,
        version: permit.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
        ...(needsEnd ? { endsAtLocal } : {}),
        ...(needsInspection ? { inspectionId } : {}),
      };
      return transitionPermit(permit.id, body, keys.keyFor(['transition', permit.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: permitKeys.detail(permit.id) }),
  });
  const missingReason = needsReason && !reason.trim();
  const missingEnd = needsEnd && endsAtLocal === '';
  const missingInspection = needsInspection && inspectionId === '';
  return (
    <Dialog
      open
      title={t(`permits.actions.${transition}.title`, { number: permit.number })}
      description={t(`permits.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('permits.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (missingReason || missingEnd || missingInspection) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t(`permits.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {needsEnd ? (
          <TextField
            type="datetime-local"
            label={t('permits.actions.newEnd')}
            hint={
              permit.definition
                ? t('permits.actions.extensionHint', {
                    count: permit.definition.extensions.maxCount,
                    hours: permit.definition.extensions.maxHours ?? '—',
                  })
                : undefined
            }
            value={endsAtLocal}
            disabled={apply.isPending}
            error={showErrors && missingEnd ? t('permits.fields.required') : undefined}
            onChange={(event) => setEndsAtLocal(event.target.value)}
          />
        ) : null}
        {needsInspection ? (
          <SelectField
            label={t('permits.actions.inspection')}
            hint={t('permits.actions.inspectionHint')}
            value={inspectionId}
            disabled={apply.isPending}
            error={showErrors && missingInspection ? t('permits.fields.required') : undefined}
            onChange={(event) => setInspectionId(event.target.value)}
          >
            <option value="">{t('permits.choose')}</option>
            {permit.activation?.inspections.map((inspection) => (
              <option key={inspection.id} value={inspection.id}>
                {`${inspection.number} — ${formatDateTime(inspection.completedAt, {
                  locale,
                  timeZone: permit.site.timeZone,
                })}`}
              </option>
            ))}
          </SelectField>
        ) : null}
        {needsReason ? (
          <TextAreaField
            label={t('permits.actions.reason')}
            value={reason}
            rows={4}
            maxLength={PERMIT_REASON_MAX_LENGTH}
            disabled={apply.isPending}
            error={showErrors && missingReason ? t('permits.actions.reasonMissing') : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {apply.error ? (
            <Notice tone="danger">{describePermitError(apply.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ history

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'submitted',
  'approval_recorded',
  'approved',
  'rejected',
  'activated',
  'suspended',
  'resumed',
  'extended',
  'completed',
  'closed',
  'pdf_generated',
  'isolation_added',
  'isolation_updated',
  'isolation_applied',
  'isolation_verified',
  'isolation_removed',
  'isolation_cancelled',
  'simops_accepted',
  'simops_refused',
]);

function HistoryCard({ permit }: { permit: PermitView }) {
  const { t } = useTranslation();
  const date = useDates(permit);
  const history = useQuery({
    queryKey: permitKeys.history(permit.id),
    queryFn: ({ signal }) => getPermitHistory(permit.id, signal),
  });
  return (
    <Card title={t('permits.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('permits.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^permit\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`permits.history.${event as 'created'}`, {
                        step: entry.stepNumber ?? '',
                        equipment: entry.equipment ?? '',
                        other: entry.otherNumber ?? '',
                      })
                    : entry.action}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('permits.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {date(entry.occurredAt)}
                  {' · '}
                  {entry.actorEmail ?? t('permits.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
