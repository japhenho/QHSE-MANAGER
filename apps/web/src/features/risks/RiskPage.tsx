import {
  formatDateTime,
  RISK_ACTIONS_REQUIRING_REASON,
  RISK_REASON_MAX_LENGTH,
  type RiskAction,
  type RiskAssessmentSummary,
  type RiskView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  DataTable,
  type DataTableColumn,
  Dialog,
  Notice,
  PageHeader,
  TextAreaField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { capaFromRiskPath, riskAssessmentPath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { SourceActions } from '../capa/SourceActions';
import {
  applyRiskTransition,
  createAssessment,
  getRisk,
  getRiskHistory,
  riskKeys,
  updateRisk,
} from './api';
import { describeRiskError } from './errors';
import { AssessmentStatusBadge, RiskStatusBadge } from './RiskBadges';
import { isRiskTextComplete, RiskFields, type RiskText } from './RiskFields';
import { RiskLevelBadge } from './RiskLevelBadge';

/** `/risks/:id`: what the risk is, its assessments, its actions, its history. */
export default function RiskPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const risk = useQuery({
    queryKey: riskKeys.detail(id),
    queryFn: ({ signal }) => getRisk(id, signal),
  });
  const data = risk.data;
  const title = data ? t('risks.riskTitle', { number: data.number, hazard: data.hazard }) : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.risks} className={buttonClasses({ variant: 'secondary' })}>
            {t('risks.back')}
          </Link>
        }
      />
      <ListStates
        isPending={risk.isPending}
        error={risk.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void risk.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <SummaryCard risk={data} />
            {data.canManage ? <EditCard key={data.version} risk={data} /> : null}
            <AssessmentsCard risk={data} />
            <SourceActions
              source={{ type: 'RISK', id: data.id }}
              settled={data.status === 'ARCHIVED'}
              createPath={capaFromRiskPath(data.id)}
              labels={{
                title: t('risks.actionsBlock.title'),
                none: t('risks.actionsBlock.none'),
                create: t('risks.actionsBlock.create'),
              }}
            />
            <HistoryCard risk={data} />
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps the page and the register in step with what the server answered. */
function useRiskUpdated() {
  const queryClient = useQueryClient();
  return (updated: RiskView) => {
    queryClient.setQueryData(riskKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: riskKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...riskKeys.all, 'list'] });
  };
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="mt-1 break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

function SummaryCard({ risk }: { risk: RiskView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const [transition, setTransition] = useState<RiskAction | null>(null);
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: risk.siteTimeZone });
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <RiskStatusBadge status={risk.status} />
        {risk.availableActions.map((action) => (
          <Button key={action} variant="secondary" onClick={() => setTransition(action)}>
            {t(`risks.transitions.${action}.label`)}
          </Button>
        ))}
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('risks.fields.site')}>
          {t('incidents.siteOption', { company: risk.companyName, site: risk.siteName })}
        </Item>
        <Item label={t('risks.fields.activity')}>{risk.activity}</Item>
        <Item label={t('risks.fields.hazard')}>{risk.hazard}</Item>
        <Item label={t('risks.fields.consequences')}>{risk.consequences}</Item>
        <Item label={t('risks.columns.initial')}>
          <RiskLevelBadge level={risk.initialLevel} />
        </Item>
        <Item label={t('risks.columns.residual')}>
          <RiskLevelBadge level={risk.residualLevel} />
        </Item>
        <Item label={t('risks.fields.createdBy')}>
          {t('risks.fields.byOn', { email: risk.createdBy.email, date: date(risk.createdAt) })}
        </Item>
        {risk.archivedAt ? (
          <Item label={t('risks.fields.archivedAt')}>{date(risk.archivedAt)}</Item>
        ) : null}
      </dl>
      {transition ? (
        <TransitionDialog risk={risk} action={transition} onClose={() => setTransition(null)} />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  risk,
  action,
  onClose,
}: {
  risk: RiskView;
  action: RiskAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useRiskUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = RISK_ACTIONS_REQUIRING_REASON.includes(action);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action,
        version: risk.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyRiskTransition(risk.id, body, keys.keyFor(['transition', body]));
    },
    onSuccess: (result) => {
      updated(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      title={t(`risks.transitions.${action}.title`, { number: risk.number })}
      description={t(`risks.transitions.${action}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('risks.cancel')}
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
            {t(`risks.transitions.${action}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('risks.transitions.reason')}
          value={reason}
          rows={4}
          maxLength={RISK_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('risks.fields.required') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? <Notice tone="danger">{describeRiskError(apply.error, t)}</Notice> : null}
      </div>
    </Dialog>
  );
}

function EditCard({ risk }: { risk: RiskView }) {
  const { t } = useTranslation();
  const updated = useRiskUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial: RiskText = {
    activity: risk.activity,
    hazard: risk.hazard,
    consequences: risk.consequences,
  };
  const [values, setValues] = useState(initial);
  const [showErrors, setShowErrors] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const { blocker } = useUnsavedChangesWarning(dirty);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        version: risk.version,
        activity: values.activity.trim(),
        hazard: values.hazard.trim(),
        consequences: values.consequences.trim(),
      };
      return updateRisk(risk.id, body, keys.keyFor(['update', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isRiskTextComplete(values)) {
      setShowErrors(true);
      return;
    }
    save.mutate();
  }
  return (
    <Card title={t('risks.edit.title')}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <UnsavedChangesDialog blocker={blocker} />
        <RiskFields
          values={values}
          onChange={(change) => setValues((before) => ({ ...before, ...change }))}
          disabled={save.isPending}
          showErrors={showErrors}
        />
        <div role="alert">
          {save.error ? <Notice tone="danger">{describeRiskError(save.error, t)}</Notice> : null}
        </div>
        <div>
          <Button type="submit" loading={save.isPending} disabled={!dirty}>
            {t('risks.edit.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function AssessmentsCard({ risk }: { risk: RiskView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const draft = risk.assessments.find((item) => item.status === 'DRAFT');
  const open = useMutation({
    mutationFn: () => createAssessment(risk.id, { id: clientId }, keys.keyFor(['assess', risk.id])),
    onSuccess: (assessment) => {
      void queryClient.invalidateQueries({ queryKey: riskKeys.detail(risk.id) });
      void navigate(riskAssessmentPath(risk.id, assessment.id));
    },
  });
  const columns: DataTableColumn<RiskAssessmentSummary>[] = [
    {
      key: 'number',
      header: t('risks.assessments.number'),
      cell: (item) => (
        <Link
          to={riskAssessmentPath(risk.id, item.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {t('risks.assessments.numbered', { number: item.number })}
        </Link>
      ),
    },
    {
      key: 'status',
      header: t('risks.assessments.status'),
      cell: (item) => <AssessmentStatusBadge status={item.status} />,
    },
    {
      key: 'initial',
      header: t('risks.columns.initial'),
      cell: (item) => <RiskLevelBadge level={item.initialLevel} />,
    },
    {
      key: 'residual',
      header: t('risks.columns.residual'),
      cell: (item) => <RiskLevelBadge level={item.residualLevel} />,
    },
    {
      key: 'validated',
      header: t('risks.assessments.validated'),
      cell: (item) =>
        item.validatedAt && item.validatedBy
          ? t('risks.fields.byOn', {
              email: item.validatedBy.email,
              date: formatDateTime(item.validatedAt, { locale, timeZone: risk.siteTimeZone }),
            })
          : '—',
    },
  ];
  return (
    <Card
      title={t('risks.assessments.title')}
      aside={
        risk.canManage ? (
          draft ? (
            <Link
              to={riskAssessmentPath(risk.id, draft.id)}
              className={buttonClasses({ variant: 'secondary' })}
            >
              {t('risks.assessments.continue')}
            </Link>
          ) : (
            <Button loading={open.isPending} onClick={() => open.mutate()}>
              {risk.assessments.length > 0
                ? t('risks.assessments.reassess')
                : t('risks.assessments.assess')}
            </Button>
          )
        ) : undefined
      }
    >
      <div role="alert">
        {open.error ? <Notice tone="danger">{describeRiskError(open.error, t)}</Notice> : null}
      </div>
      {risk.assessments.length === 0 ? (
        <p className="text-fg-muted">{t('risks.assessments.none')}</p>
      ) : (
        <DataTable
          caption={t('risks.assessments.title')}
          columns={columns}
          rows={risk.assessments}
          rowKey={(item) => item.id}
          minWidth="40rem"
        />
      )}
    </Card>
  );
}

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'archived',
  'restored',
  'assessment_created',
  'assessment_updated',
  'assessment_validated',
  'assessment_superseded',
]);

function HistoryCard({ risk }: { risk: RiskView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: riskKeys.history(risk.id),
    queryFn: ({ signal }) => getRiskHistory(risk.id, signal),
  });
  return (
    <Card title={t('risks.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('risks.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^risk\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`risks.history.${event as 'created'}`, {
                        number: entry.assessmentNumber ?? '?',
                      })
                    : entry.action}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('risks.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: risk.siteTimeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('risks.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
