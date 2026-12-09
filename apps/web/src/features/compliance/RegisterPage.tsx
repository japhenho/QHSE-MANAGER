import {
  COMPLIANCE_EVIDENCE_MAX_LENGTH,
  COMPLIANCE_REASON_MAX_LENGTH,
  COMPLIANCE_STATUSES,
  type ComplianceAssessmentView,
  type ComplianceRegister,
  type ComplianceRegisterFramework,
  type ComplianceRegisterRequirement,
  type ComplianceStatus,
  formatCalendarDate,
  PERMISSIONS,
  todayIn,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Notice,
  PageHeader,
  SelectField,
  type StatusTone,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { auditPath, capaPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { getAudit, listAudits } from '../audits/api';
import { listActions } from '../capa/api';
import {
  applyToSite,
  complianceKeys,
  getRegister,
  listAssessments,
  listRegisterSites,
  recordAssessment,
  withdrawFromSite,
} from './api';
import { describeComplianceError } from './errors';

const STATUS_TONES: Record<ComplianceStatus | 'NOT_ASSESSED', StatusTone> = {
  COMPLIANT: 'success',
  PARTIAL: 'warning',
  NON_COMPLIANT: 'danger',
  NOT_APPLICABLE: 'neutral',
  NOT_ASSESSED: 'info',
};
const SUMMARY_ORDER = [...COMPLIANCE_STATUSES, 'NOT_ASSESSED'] as const;
const LINK_LIMIT = 100;
const linkClass = 'text-primary underline underline-offset-4';

/** The state of a requirement: always a label, never a colour alone. */
function StatusBadge({ status }: { status: ComplianceStatus | 'NOT_ASSESSED' }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`compliance.assessmentStatuses.${status}`)}</Badge>;
}

/** `/compliance`: the compliance register of a site, an internal self-assessment. */
export default function RegisterPage() {
  const { t } = useTranslation();
  usePageTitle(t('compliance.register.title'));
  const [address, setAddress] = useSearchParams();
  const sites = useQuery({
    queryKey: complianceKeys.sites,
    queryFn: ({ signal }) => listRegisterSites(signal),
  });
  const chosen = address.get('siteId') ?? '';
  const siteId = chosen || (sites.data?.[0]?.id ?? '');
  const register = useQuery({
    queryKey: complianceKeys.register(siteId),
    queryFn: ({ signal }) => getRegister(siteId, signal),
    enabled: siteId !== '',
  });
  return (
    <>
      <PageHeader
        title={t('compliance.register.title')}
        description={t('compliance.register.description')}
      />
      <Notice tone="warning">{t('compliance.register.disclaimer')}</Notice>
      <ListStates
        isPending={sites.isPending}
        error={sites.error}
        isEmpty={sites.data?.length === 0}
        emptyTitle={t('compliance.register.noSites')}
        onRetry={() => void sites.refetch()}
      >
        <div className="mb-6 max-w-md">
          <SelectField
            label={t('compliance.register.site')}
            value={siteId}
            onChange={(event) => setAddress({ siteId: event.target.value })}
          >
            {sites.data?.map((site) => (
              <option key={site.id} value={site.id}>
                {t('compliance.register.siteName', { company: site.companyName, site: site.name })}
              </option>
            ))}
          </SelectField>
        </div>
        {siteId ? (
          <ListStates
            isPending={register.isPending}
            error={register.error}
            isEmpty={false}
            emptyTitle=""
            onRetry={() => void register.refetch()}
          >
            {register.data ? <Register register={register.data} /> : null}
          </ListStates>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps the register in step with what the server answered. */
function useRegisterUpdated() {
  const queryClient = useQueryClient();
  return (updated: ComplianceRegister) => {
    queryClient.setQueryData(complianceKeys.register(updated.site.id), updated);
  };
}

function Register({ register }: { register: ComplianceRegister }) {
  const { t } = useTranslation();
  const [applying, setApplying] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      {register.canAssess && register.available.length > 0 ? (
        <div>
          <Button onClick={() => setApplying(true)}>{t('compliance.register.apply.open')}</Button>
        </div>
      ) : null}
      {register.frameworks.length === 0 ? (
        <Card>
          <p className="text-fg-muted">{t('compliance.register.empty')}</p>
        </Card>
      ) : (
        register.frameworks.map((entry) => (
          <FrameworkCard key={entry.framework.id} register={register} entry={entry} />
        ))
      )}
      {applying ? <ApplyDialog register={register} onClose={() => setApplying(false)} /> : null}
    </div>
  );
}

function FrameworkCard({
  register,
  entry,
}: {
  register: ComplianceRegister;
  entry: ComplianceRegisterFramework;
}) {
  const { t } = useTranslation();
  const [assessing, setAssessing] = useState<ComplianceRegisterRequirement | null>(null);
  const [history, setHistory] = useState<ComplianceRegisterRequirement | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const { framework, version } = entry;
  const canAssess = register.canAssess && !framework.archived && version !== null;
  return (
    <Card
      title={`${framework.code} — ${framework.title}`}
      aside={
        register.canAssess ? (
          <Button variant="secondary" onClick={() => setWithdrawing(true)}>
            {t('compliance.register.withdraw.open')}
          </Button>
        ) : undefined
      }
    >
      <p className="mb-2 text-sm text-fg-muted">
        {t(`compliance.kinds.${framework.kind}`)}
        {' · '}
        {version
          ? t('compliance.register.inForce', { number: version.number, label: version.label })
          : t('compliance.nonePublished')}
        {framework.archived ? ` · ${t('compliance.statuses.ARCHIVED')}` : null}
      </p>
      <ul className="mb-4 flex flex-wrap gap-2" aria-label={t('compliance.register.summary')}>
        {SUMMARY_ORDER.map((status) => (
          <li key={status}>
            <Badge tone={STATUS_TONES[status]}>
              {t('compliance.register.count', {
                label: t(`compliance.assessmentStatuses.${status}`),
                value: entry.summary[status],
              })}
            </Badge>
          </li>
        ))}
      </ul>
      <ol className="flex flex-col gap-4">
        {entry.requirements.map((requirement) => (
          <li
            key={requirement.id}
            className="flex flex-col gap-2 border-t border-line pt-4"
            aria-label={t('compliance.register.requirement', { clause: requirement.clause })}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-sm text-fg-muted">{requirement.clause}</p>
                <p className="break-words whitespace-pre-wrap text-fg">{requirement.text}</p>
              </div>
              <StatusBadge status={requirement.current?.status ?? 'NOT_ASSESSED'} />
            </div>
            {requirement.current ? (
              <CurrentAssessment
                assessment={requirement.current}
                earlierVersion={requirement.earlierVersion}
              />
            ) : null}
            <div className="flex flex-wrap gap-2">
              {canAssess ? (
                <Button
                  aria-label={t('compliance.register.assess.openFor', {
                    clause: requirement.clause,
                  })}
                  onClick={() => setAssessing(requirement)}
                >
                  {t('compliance.register.assess.open')}
                </Button>
              ) : null}
              {requirement.current ? (
                <Button
                  variant="secondary"
                  aria-label={t('compliance.register.history.openFor', {
                    clause: requirement.clause,
                  })}
                  onClick={() => setHistory(requirement)}
                >
                  {t('compliance.register.history.open')}
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      {assessing ? (
        <AssessDialog
          register={register}
          frameworkId={framework.id}
          requirement={assessing}
          onClose={() => setAssessing(null)}
        />
      ) : null}
      {history ? (
        <HistoryDialog
          register={register}
          frameworkId={framework.id}
          requirement={history}
          onClose={() => setHistory(null)}
        />
      ) : null}
      {withdrawing ? (
        <WithdrawDialog register={register} entry={entry} onClose={() => setWithdrawing(false)} />
      ) : null}
    </Card>
  );
}

function CurrentAssessment({
  assessment,
  earlierVersion,
}: {
  assessment: ComplianceAssessmentView;
  earlierVersion: boolean;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="text-fg-muted">
        {t('compliance.register.assessedOn', {
          date: formatCalendarDate(assessment.assessedOn, locale),
          email: assessment.createdBy.email,
        })}
      </p>
      <p className="break-words whitespace-pre-wrap text-fg">{assessment.evidence}</p>
      <Links assessment={assessment} />
      {earlierVersion ? (
        <Notice tone="info">
          {t('compliance.register.earlierVersion', {
            number: assessment.versionNumber,
            clause: assessment.clause,
          })}
        </Notice>
      ) : null}
    </div>
  );
}

function Links({ assessment }: { assessment: ComplianceAssessmentView }) {
  const { t } = useTranslation();
  if (!assessment.auditFinding && !assessment.capaAction) return null;
  return (
    <p className="flex flex-wrap gap-x-4">
      {assessment.auditFinding ? (
        <span>
          {t('compliance.register.finding')}{' '}
          <span className="font-mono">{assessment.auditFinding.reference}</span>
        </span>
      ) : null}
      {assessment.capaAction ? (
        <span>
          {t('compliance.register.action')}{' '}
          <Link to={capaPath(assessment.capaAction.id)} className={linkClass}>
            {assessment.capaAction.number}
          </Link>
        </span>
      ) : null}
    </p>
  );
}

function ApplyDialog({ register, onClose }: { register: ComplianceRegister; onClose: () => void }) {
  const { t } = useTranslation();
  const updated = useRegisterUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [frameworkId, setFrameworkId] = useState(register.available[0]?.id ?? '');
  const apply = useMutation({
    mutationFn: () =>
      applyToSite(register.site.id, frameworkId, keys.keyFor(['apply', frameworkId])),
    onSuccess: (result) => {
      updated(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      title={t('compliance.register.apply.title')}
      description={t('compliance.register.apply.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('compliance.cancel')}
          </Button>
          <Button loading={apply.isPending} disabled={!frameworkId} onClick={() => apply.mutate()}>
            {t('compliance.register.apply.confirm')}
          </Button>
        </>
      }
    >
      <SelectField
        label={t('compliance.register.apply.framework')}
        value={frameworkId}
        disabled={apply.isPending}
        onChange={(event) => setFrameworkId(event.target.value)}
      >
        {register.available.map((item) => (
          <option key={item.id} value={item.id}>
            {`${item.code} — ${item.title}`}
          </option>
        ))}
      </SelectField>
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeComplianceError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

function WithdrawDialog({
  register,
  entry,
  onClose,
}: {
  register: ComplianceRegister;
  entry: ComplianceRegisterFramework;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useRegisterUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const withdraw = useMutation({
    mutationFn: () =>
      withdrawFromSite(
        register.site.id,
        entry.framework.id,
        reason.trim(),
        keys.keyFor(['withdraw', entry.framework.id, reason.trim()]),
      ),
    onSuccess: (result) => {
      updated(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      title={t('compliance.register.withdraw.title', { code: entry.framework.code })}
      description={t('compliance.register.withdraw.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={withdraw.isPending}>
            {t('compliance.cancel')}
          </Button>
          <Button
            loading={withdraw.isPending}
            onClick={() => {
              if (!reason.trim()) {
                setShowErrors(true);
                return;
              }
              withdraw.mutate();
            }}
          >
            {t('compliance.register.withdraw.confirm')}
          </Button>
        </>
      }
    >
      <TextAreaField
        label={t('compliance.fields.reason')}
        value={reason}
        rows={4}
        maxLength={COMPLIANCE_REASON_MAX_LENGTH}
        disabled={withdraw.isPending}
        error={showErrors && !reason.trim() ? t('compliance.fields.required') : undefined}
        onChange={(event) => setReason(event.target.value)}
      />
      <div role="alert">
        {withdraw.error ? (
          <Notice tone="danger">{describeComplianceError(withdraw.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Records the state of a requirement on the site, with what it rests on. */
function AssessDialog({
  register,
  frameworkId,
  requirement,
  onClose,
}: {
  register: ComplianceRegister;
  frameworkId: string;
  requirement: ComplianceRegisterRequirement;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const can = usePermissions();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const siteId = register.site.id;
  const today = todayIn(register.site.timeZone, new Date());
  const [status, setStatus] = useState<ComplianceStatus>(
    requirement.current?.status ?? 'COMPLIANT',
  );
  const [assessedOn, setAssessedOn] = useState(today);
  const [evidence, setEvidence] = useState('');
  const [capaActionId, setCapaActionId] = useState('');
  const [auditId, setAuditId] = useState('');
  const [auditFindingId, setAuditFindingId] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const readsActions = can(PERMISSIONS.CAPA_READ, { anywhere: true });
  const readsAudits = can(PERMISSIONS.AUDIT_READ, { anywhere: true });
  const actions = useQuery({
    queryKey: ['compliance', 'link-actions', siteId],
    queryFn: ({ signal }) =>
      listActions(
        {
          page: 1,
          search: '',
          status: '',
          priority: '',
          overdue: false,
          mine: false,
          active: false,
          siteId,
        },
        signal,
      ),
    enabled: readsActions,
  });
  const audits = useQuery({
    queryKey: ['compliance', 'link-audits', siteId],
    queryFn: ({ signal }) =>
      listAudits({ page: 1, search: '', status: '', year: '', mine: false, siteId }, signal),
    enabled: readsAudits,
  });
  const audit = useQuery({
    queryKey: ['compliance', 'link-audit', auditId],
    queryFn: ({ signal }) => getAudit(auditId, signal),
    enabled: auditId !== '',
  });
  const dateError = !assessedOn
    ? t('compliance.fields.required')
    : assessedOn > today
      ? t('compliance.errors.date_in_future')
      : undefined;
  const evidenceError = evidence.trim() ? undefined : t('compliance.fields.required');
  const save = useMutation({
    mutationFn: () => {
      const body = {
        id: clientId,
        frameworkId,
        requirementId: requirement.id,
        status,
        assessedOn,
        evidence: evidence.trim(),
        auditFindingId: auditFindingId || null,
        capaActionId: capaActionId || null,
      };
      return recordAssessment(siteId, body, keys.keyFor(['assess', body]));
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: complianceKeys.register(siteId) });
      void queryClient.invalidateQueries({
        queryKey: complianceKeys.assessments(siteId, frameworkId, requirement.id),
      });
      onClose();
    },
  });
  const busy = save.isPending;
  return (
    <Dialog
      open
      title={t('compliance.register.assess.title', { clause: requirement.clause })}
      description={requirement.text}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('compliance.cancel')}
          </Button>
          <Button
            loading={busy}
            onClick={() => {
              if (dateError || evidenceError) {
                setShowErrors(true);
                return;
              }
              save.mutate();
            }}
          >
            {t('compliance.register.assess.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label={t('compliance.register.assess.status')}
          value={status}
          disabled={busy}
          onChange={(event) => setStatus(event.target.value as ComplianceStatus)}
        >
          {COMPLIANCE_STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`compliance.assessmentStatuses.${value}`)}
            </option>
          ))}
        </SelectField>
        <TextField
          type="date"
          label={t('compliance.register.assess.date')}
          value={assessedOn}
          max={today}
          disabled={busy}
          error={showErrors ? dateError : undefined}
          onChange={(event) => setAssessedOn(event.target.value)}
        />
        <TextAreaField
          label={t('compliance.register.assess.evidence')}
          hint={t('compliance.register.assess.evidenceHint')}
          value={evidence}
          rows={4}
          maxLength={COMPLIANCE_EVIDENCE_MAX_LENGTH}
          disabled={busy}
          error={showErrors ? evidenceError : undefined}
          onChange={(event) => setEvidence(event.target.value)}
        />
        {readsActions ? (
          <SelectField
            label={t('compliance.register.assess.action')}
            value={capaActionId}
            disabled={busy}
            onChange={(event) => setCapaActionId(event.target.value)}
          >
            <option value="">{t('compliance.register.assess.none')}</option>
            {actions.data?.items.slice(0, LINK_LIMIT).map((item) => (
              <option key={item.id} value={item.id}>
                {`${item.number} — ${item.title}`}
              </option>
            ))}
          </SelectField>
        ) : null}
        {readsAudits ? (
          <>
            <SelectField
              label={t('compliance.register.assess.audit')}
              value={auditId}
              disabled={busy}
              onChange={(event) => {
                setAuditId(event.target.value);
                setAuditFindingId('');
              }}
            >
              <option value="">{t('compliance.register.assess.none')}</option>
              {audits.data?.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {`${item.number} — ${item.title}`}
                </option>
              ))}
            </SelectField>
            {auditId ? (
              <SelectField
                label={t('compliance.register.assess.finding')}
                value={auditFindingId}
                disabled={busy || !audit.data}
                onChange={(event) => setAuditFindingId(event.target.value)}
              >
                <option value="">{t('compliance.register.assess.none')}</option>
                {audit.data?.findingList
                  .filter((finding) => finding.withdrawnAt === null)
                  .map((finding) => (
                    <option key={finding.id} value={finding.id}>
                      {`${finding.reference} — ${finding.description}`}
                    </option>
                  ))}
              </SelectField>
            ) : null}
            {auditId ? (
              <p className="text-sm">
                <Link to={auditPath(auditId)} className={linkClass}>
                  {t('compliance.register.assess.openAudit')}
                </Link>
              </p>
            ) : null}
          </>
        ) : null}
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeComplianceError(save.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/** The assessments of a requirement on the site, newest first, whatever the version. */
function HistoryDialog({
  register,
  frameworkId,
  requirement,
  onClose,
}: {
  register: ComplianceRegister;
  frameworkId: string;
  requirement: ComplianceRegisterRequirement;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const siteId = register.site.id;
  const history = useQuery({
    queryKey: complianceKeys.assessments(siteId, frameworkId, requirement.id),
    queryFn: ({ signal }) => listAssessments(siteId, frameworkId, requirement.id, signal),
  });
  return (
    <Dialog
      open
      title={t('compliance.register.history.title', { clause: requirement.clause })}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('compliance.close')}
        </Button>
      }
    >
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('compliance.register.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4">
          {history.data?.map((item) => (
            <li key={item.id} className="flex flex-col gap-1 border-b border-line pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={item.status} />
                <span className="text-sm text-fg-muted">
                  {t('compliance.register.history.onVersion', {
                    number: item.versionNumber,
                    clause: item.clause,
                  })}
                </span>
              </div>
              <p className="text-sm text-fg-muted">
                {t('compliance.register.assessedOn', {
                  date: formatCalendarDate(item.assessedOn, locale),
                  email: item.createdBy.email,
                })}
              </p>
              <p className="break-words whitespace-pre-wrap text-fg">{item.evidence}</p>
              <Links assessment={item} />
            </li>
          ))}
        </ol>
      </ListStates>
    </Dialog>
  );
}
