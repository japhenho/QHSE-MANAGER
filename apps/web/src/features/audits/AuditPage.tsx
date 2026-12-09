import {
  AUDIT_ACTIONS_REQUIRING_REASON,
  AUDIT_CONCLUSION_MAX_LENGTH,
  AUDIT_FINDING_CLASSES,
  AUDIT_FINDING_TEXT_MAX_LENGTH,
  AUDIT_REASON_MAX_LENGTH,
  AUDIT_REQUIREMENT_MAX_LENGTH,
  AUDIT_SCOPE_MAX_LENGTH,
  AUDIT_TITLE_MAX_LENGTH,
  type AuditAction,
  type AuditFindingClass,
  type AuditFindingView,
  type AuditView,
  formatCalendarDate,
  formatDateTime,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  Dialog,
  Notice,
  PageHeader,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { PdfButton } from '../../components/PdfButton';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { capaFromAuditFindingPath, ROUTES } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { SourceActions } from '../capa/SourceActions';
import { textIn } from '../checklists/ChecklistsPage';
import {
  addFinding,
  applyAuditTransition,
  auditKeys,
  type FindingBody,
  getAudit,
  getAuditHistory,
  getAuditPlanningOptions,
  saveConclusion,
  updateAudit,
  type UpdateAuditBody,
  updateFinding,
  withdrawFinding,
} from './api';
import { describeAuditError } from './errors';
import { AuditStatusBadge, FindingClassBadge } from './AuditBadges';
import { type Team, TeamFields } from './TeamFields';

type DirtyChange = (key: string, dirty: boolean) => void;

/**
 * `/audits/:id`: the audit, its team, its grid (frozen at the start) with the findings
 * recorded by the team, the lead's conclusion, its follow-up and its history.
 */
export default function AuditPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const audit = useQuery({
    queryKey: auditKeys.detail(id),
    queryFn: ({ signal }) => getAudit(id, signal),
  });
  const data = audit.data;
  const title = data ? t('audits.pageTitle', { number: data.number, title: data.title }) : '…';
  usePageTitle(title);
  // One warning for the page (a router has one blocker): any input not saved yet.
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const onDirtyChange = useCallback<DirtyChange>((key, value) => {
    setDirty((before) => {
      if (before.has(key) === value) return before;
      const next = new Set(before);
      if (value) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const { blocker } = useUnsavedChangesWarning(dirty.size > 0);

  return (
    <>
      <UnsavedChangesDialog blocker={blocker} />
      <PageHeader
        title={title}
        actions={
          <>
            {data ? (
              <PdfButton path={`/audits/${data.id}`} historyKey={auditKeys.history(data.id)} />
            ) : null}
            <Link to={ROUTES.audits} className={buttonClasses({ variant: 'secondary' })}>
              {t('audits.back')}
            </Link>
          </>
        }
      />
      <ListStates
        isPending={audit.isPending}
        error={audit.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void audit.refetch()}
      >
        {data ? <AuditBody audit={data} onDirtyChange={onDirtyChange} /> : null}
      </ListStates>
    </>
  );
}

function AuditBody({ audit, onDirtyChange }: { audit: AuditView; onDirtyChange: DirtyChange }) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState<FindingTarget | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <Summary audit={audit} />
      {audit.canEdit ? (
        <PlanningCard
          key={`p:${String(audit.version)}`}
          audit={audit}
          onDirtyChange={onDirtyChange}
        />
      ) : null}
      <ActionsCard audit={audit} />
      {audit.status === 'IN_PROGRESS' && !audit.canRecord ? (
        <Notice tone="info">{t('audits.findings.readOnly')}</Notice>
      ) : null}
      <ConclusionCard
        key={`c:${String(audit.version)}`}
        audit={audit}
        onDirtyChange={onDirtyChange}
      />
      <GridCard audit={audit} onRecord={setRecording} />
      <GeneralFindingsCard audit={audit} onRecord={setRecording} />
      <FindingActions audit={audit} />
      <HistoryCard audit={audit} />
      {recording ? (
        <FindingDialog audit={audit} target={recording} onClose={() => setRecording(null)} />
      ) : null}
    </div>
  );
}

/** Keeps the screen in step with what the server answered. */
function useAuditUpdated() {
  const queryClient = useQueryClient();
  return (updated: AuditView) => {
    queryClient.setQueryData(auditKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: auditKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...auditKeys.all, 'list'] });
  };
}

function Item({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'flex flex-col gap-1 sm:col-span-2' : 'flex flex-col gap-1'}>
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

// ------------------------------------------------------------------ summary

function Summary({ audit }: { audit: AuditView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: audit.site.timeZone });
  const steps = [
    ['startedAt', audit.startedAt],
    ['completedAt', audit.completedAt],
    ['closedAt', audit.closedAt],
    ['cancelledAt', audit.cancelledAt],
  ] as const;
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <AuditStatusBadge status={audit.status} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('audits.fields.site')}>
          {t('incidents.siteOption', { company: audit.site.companyName, site: audit.site.name })}
        </Item>
        <Item label={t('audits.fields.plannedDate')}>
          {formatCalendarDate(audit.plannedDate, locale)}
        </Item>
        <Item label={t('audits.fields.scope')} wide>
          {audit.scope}
        </Item>
        <Item label={t('audits.fields.template')}>
          {`${audit.template.number} — ${textIn(audit.template.title, locale, '—')}`}
          {audit.checklist
            ? ` · ${t('audits.fields.versionValue', { number: audit.checklist.versionNumber })}`
            : ''}
        </Item>
        <Item label={t('audits.fields.lead')}>{audit.lead.email}</Item>
        <Item label={t('audits.fields.members')}>
          {audit.members.length === 0
            ? t('audits.team.none')
            : audit.members.map((member) => member.email).join(', ')}
        </Item>
        <Item label={t('audits.fields.createdBy')}>
          {t('audits.fields.byOn', { email: audit.createdBy, date: date(audit.createdAt) })}
        </Item>
        {steps.map(([key, value]) =>
          value ? (
            <Item key={key} label={t(`audits.fields.${key}`)}>
              {date(value)}
            </Item>
          ) : null,
        )}
      </dl>
    </Card>
  );
}

// ------------------------------------------------------------------ planning

function PlanningCard({ audit, onDirtyChange }: { audit: AuditView; onDirtyChange: DirtyChange }) {
  const { t } = useTranslation();
  const updated = useAuditUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial = {
    title: audit.title,
    scope: audit.scope,
    plannedDate: audit.plannedDate,
  };
  const initialTeam: Team = {
    leadAuditorId: audit.lead.id,
    memberIds: audit.members.map((member) => member.id),
  };
  const [values, setValues] = useState(initial);
  const [team, setTeam] = useState<Team>(initialTeam);
  const options = useQuery({
    queryKey: auditKeys.options(audit.site.id),
    queryFn: ({ signal }) => getAuditPlanningOptions(audit.site.id, signal),
  });
  const sameMembers =
    team.memberIds.length === initialTeam.memberIds.length &&
    team.memberIds.every((id) => initialTeam.memberIds.includes(id));
  const changes: Omit<UpdateAuditBody, 'version'> = {
    ...(values.title.trim() === initial.title ? {} : { title: values.title.trim() }),
    ...(values.scope.trim() === initial.scope ? {} : { scope: values.scope.trim() }),
    ...(values.plannedDate === initial.plannedDate ? {} : { plannedDate: values.plannedDate }),
    ...(team.leadAuditorId === initialTeam.leadAuditorId
      ? {}
      : { leadAuditorId: team.leadAuditorId }),
    ...(sameMembers ? {} : { memberIds: team.memberIds }),
  };
  const dirty = Object.keys(changes).length > 0;
  const valid =
    values.title.trim() !== '' &&
    values.scope.trim() !== '' &&
    values.plannedDate !== '' &&
    team.leadAuditorId !== '';
  useEffect(() => {
    onDirtyChange('planning', dirty);
    return () => onDirtyChange('planning', false);
  }, [dirty, onDirtyChange]);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: audit.version, ...changes };
      return updateAudit(audit.id, body, keys.keyFor(['planning', body]));
    },
    // The card is drawn again from the new version: its input is then saved.
    onSuccess: updated,
  });
  return (
    <Card title={t('audits.planning.title')}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && valid) save.mutate();
        }}
      >
        <TextField
          label={t('audits.fields.title')}
          value={values.title}
          maxLength={AUDIT_TITLE_MAX_LENGTH}
          disabled={save.isPending}
          error={values.title.trim() === '' ? t('audits.fields.required') : undefined}
          onChange={(event) => setValues((before) => ({ ...before, title: event.target.value }))}
        />
        <TextAreaField
          label={t('audits.fields.scope')}
          rows={3}
          value={values.scope}
          maxLength={AUDIT_SCOPE_MAX_LENGTH}
          disabled={save.isPending}
          error={values.scope.trim() === '' ? t('audits.fields.required') : undefined}
          onChange={(event) => setValues((before) => ({ ...before, scope: event.target.value }))}
        />
        <TextField
          type="date"
          label={t('audits.fields.plannedDate')}
          hint={t('audits.fields.plannedDateHint', { zone: audit.site.timeZone })}
          value={values.plannedDate}
          disabled={save.isPending}
          onChange={(event) =>
            setValues((before) => ({ ...before, plannedDate: event.target.value }))
          }
        />
        {options.isSuccess ? (
          <TeamFields
            candidates={options.data.auditors}
            current={[audit.lead, ...audit.members]}
            team={team}
            onChange={setTeam}
            disabled={save.isPending}
          />
        ) : null}
        <div role="alert">
          {save.error ? <Notice tone="danger">{describeAuditError(save.error, t)}</Notice> : null}
        </div>
        <Button
          type="submit"
          className="self-start"
          loading={save.isPending}
          disabled={!dirty || !valid}
        >
          {t('audits.planning.save')}
        </Button>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ actions

function ActionsCard({ audit }: { audit: AuditView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<AuditAction | null>(null);
  const actions = audit.availableActions;
  const waiting = audit.status === 'IN_PROGRESS' && audit.canConclude && audit.blockers.length > 0;
  if (actions.length === 0 && !waiting) return null;
  return (
    <Card title={t('audits.actions.title')}>
      {waiting ? <p className="mb-3 text-fg-muted">{t('audits.actions.blocked')}</p> : null}
      <div className="flex flex-wrap gap-3">
        {actions.map((item) => (
          <Button
            key={item}
            variant={item === 'cancel' ? 'secondary' : 'primary'}
            onClick={() => setTransition(item)}
          >
            {t(`audits.actions.${item}.label`)}
          </Button>
        ))}
      </div>
      {transition ? (
        <TransitionDialog
          audit={audit}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  audit,
  transition,
  onClose,
}: {
  audit: AuditView;
  transition: AuditAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useAuditUpdated();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = AUDIT_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: audit.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyAuditTransition(audit.id, body, keys.keyFor(['transition', audit.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: auditKeys.detail(audit.id) }),
  });
  return (
    <Dialog
      open
      title={t(`audits.actions.${transition}.title`, { number: audit.number })}
      description={t(`audits.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('audits.cancel')}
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
            {t(`audits.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('audits.actions.reason')}
          value={reason}
          rows={4}
          maxLength={AUDIT_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('audits.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? <Notice tone="danger">{describeAuditError(apply.error, t)}</Notice> : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ conclusion

function ConclusionCard({
  audit,
  onDirtyChange,
}: {
  audit: AuditView;
  onDirtyChange: DirtyChange;
}) {
  const { t } = useTranslation();
  const updated = useAuditUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial = audit.conclusion ?? '';
  const [text, setText] = useState(initial);
  const dirty = audit.canConclude && text.trim() !== initial;
  useEffect(() => {
    onDirtyChange('conclusion', dirty);
    return () => onDirtyChange('conclusion', false);
  }, [dirty, onDirtyChange]);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: audit.version, conclusion: text.trim() };
      return saveConclusion(audit.id, body, keys.keyFor(['conclusion', body]));
    },
    onSuccess: updated,
  });
  if (audit.status === 'PLANNED' || audit.status === 'CANCELLED') {
    return audit.conclusion ? (
      <Card title={t('audits.conclusion.title')}>
        <p className="break-words whitespace-pre-wrap text-fg">{audit.conclusion}</p>
      </Card>
    ) : null;
  }
  return (
    <Card title={t('audits.conclusion.title')}>
      {audit.canConclude ? (
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (dirty) save.mutate();
          }}
        >
          <TextAreaField
            label={t('audits.conclusion.label')}
            hint={t('audits.conclusion.hint')}
            rows={5}
            value={text}
            maxLength={AUDIT_CONCLUSION_MAX_LENGTH}
            disabled={save.isPending}
            onChange={(event) => setText(event.target.value)}
          />
          <div role="alert">
            {save.error ? <Notice tone="danger">{describeAuditError(save.error, t)}</Notice> : null}
          </div>
          <Button type="submit" className="self-start" loading={save.isPending} disabled={!dirty}>
            {t('audits.conclusion.save')}
          </Button>
        </form>
      ) : audit.conclusion ? (
        <p className="break-words whitespace-pre-wrap text-fg">{audit.conclusion}</p>
      ) : (
        <p className="text-fg-muted">{t('audits.conclusion.none')}</p>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ findings

/** What a finding dialog records: a new finding (on a point or general), or an edit. */
type FindingTarget =
  { kind: 'new'; pointId: string | null } | { kind: 'edit'; finding: AuditFindingView };

function FindingItem({
  audit,
  finding,
  onEdit,
}: {
  audit: AuditView;
  finding: AuditFindingView;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const [withdrawing, setWithdrawing] = useState(false);
  const withdrawn = finding.withdrawnAt !== null;
  return (
    <li className="flex flex-col gap-1 rounded-control border border-line bg-surface-sunken p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-semibold text-fg">{finding.reference}</span>
        <FindingClassBadge classification={finding.classification} />
        {withdrawn ? (
          <span className="text-sm text-fg-muted">{t('audits.findings.withdrawn')}</span>
        ) : null}
      </div>
      <p
        className={
          withdrawn
            ? 'break-words whitespace-pre-wrap text-fg-muted line-through'
            : 'break-words whitespace-pre-wrap text-fg'
        }
      >
        {finding.description}
      </p>
      {finding.requirement ? (
        <p className="break-words text-sm text-fg">
          {t('audits.findings.requirementValue', { requirement: finding.requirement })}
        </p>
      ) : null}
      <p className="text-sm text-fg-muted">
        {t('audits.findings.recordedBy', {
          email: finding.createdBy.email,
          date: formatDateTime(finding.createdAt, { locale, timeZone: audit.site.timeZone }),
        })}
      </p>
      {audit.canRecord && !withdrawn ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"

            aria-label={t('audits.findings.editNamed', { reference: finding.reference })}
            onClick={onEdit}
          >
            {t('audits.findings.edit')}
          </Button>
          <Button
            variant="secondary"

            aria-label={t('audits.findings.withdrawNamed', { reference: finding.reference })}
            onClick={() => setWithdrawing(true)}
          >
            {t('audits.findings.withdraw')}
          </Button>
        </div>
      ) : null}
      {withdrawing ? (
        <WithdrawDialog audit={audit} finding={finding} onClose={() => setWithdrawing(false)} />
      ) : null}
    </li>
  );
}

function FindingList({
  audit,
  findings,
  onRecord,
  empty,
}: {
  audit: AuditView;
  findings: AuditFindingView[];
  onRecord: (target: FindingTarget) => void;
  empty?: string;
}) {
  if (findings.length === 0) return empty ? <p className="text-fg-muted">{empty}</p> : null;
  return (
    <ul className="flex flex-col gap-2">
      {findings.map((finding) => (
        <FindingItem
          key={`${finding.id}:${String(finding.version)}`}
          audit={audit}
          finding={finding}
          onEdit={() => onRecord({ kind: 'edit', finding })}
        />
      ))}
    </ul>
  );
}

function GridCard({
  audit,
  onRecord,
}: {
  audit: AuditView;
  onRecord: (target: FindingTarget) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  if (!audit.checklist) {
    return audit.status === 'PLANNED' ? (
      <Notice tone="info">{t('audits.grid.notFrozen')}</Notice>
    ) : null;
  }
  return (
    <Card title={t('audits.grid.title', { number: audit.checklist.versionNumber })}>
      <div className="flex flex-col gap-6">
        {audit.checklist.definition.sections.map((section, s) => (
          <section
            key={section.id}
            aria-labelledby={`section-${section.id}`}
            className="flex flex-col gap-3"
          >
            <h3 id={`section-${section.id}`} className="text-lg font-semibold text-fg">
              {t('audits.grid.section', {
                number: s + 1,
                title: textIn(section.labels, locale, '—'),
              })}
            </h3>
            <ol className="flex flex-col gap-3">
              {section.points.map((point, p) => {
                const position = `${String(s + 1)}.${String(p + 1)}`;
                const findings = audit.findingList.filter((item) => item.pointId === point.id);
                return (
                  <li key={point.id} className="flex flex-col gap-2 border-l-2 border-line pl-3">
                    <p className="font-medium text-fg">
                      {t('audits.grid.point', {
                        position,
                        label: textIn(point.labels, locale, '—'),
                      })}
                    </p>
                    <FindingList audit={audit} findings={findings} onRecord={onRecord} />
                    {audit.canRecord ? (
                      <Button
                        variant="secondary"

                        className="self-start"
                        onClick={() => onRecord({ kind: 'new', pointId: point.id })}
                      >
                        {t('audits.findings.addOnPoint', { position })}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
      </div>
    </Card>
  );
}

function GeneralFindingsCard({
  audit,
  onRecord,
}: {
  audit: AuditView;
  onRecord: (target: FindingTarget) => void;
}) {
  const { t } = useTranslation();
  if (audit.status === 'PLANNED') return null;
  const general = audit.findingList.filter((item) => item.pointId === null);
  return (
    <Card title={t('audits.findings.generalTitle')}>
      <div className="flex flex-col gap-3">
        <FindingList
          audit={audit}
          findings={general}
          onRecord={onRecord}
          empty={t('audits.findings.noGeneral')}
        />
        {audit.canRecord ? (
          <Button className="self-start" onClick={() => onRecord({ kind: 'new', pointId: null })}>
            {t('audits.findings.addGeneral')}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

/** The CAPA actions of each finding that takes some, once the audit is completed. */
function FindingActions({ audit }: { audit: AuditView }) {
  const { t } = useTranslation();
  return (
    <>
      {audit.findingList
        .filter((finding) => finding.actionable)
        .map((finding) => (
          <SourceActions
            key={finding.id}
            source={{ type: 'AUDIT_FINDING', id: finding.id }}
            settled={false}
            createPath={capaFromAuditFindingPath(audit.id, finding.id)}
            labels={{
              title: t('audits.findings.actionsTitle', { reference: finding.reference }),
              none: t('audits.findings.noActions'),
              create: t('audits.findings.createAction'),
            }}
          />
        ))}
    </>
  );
}

function FindingDialog({
  audit,
  target,
  onClose,
}: {
  audit: AuditView;
  target: FindingTarget;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const updated = useAuditUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const editing = target.kind === 'edit' ? target.finding : null;
  const initial: FindingBody = editing
    ? {
        classification: editing.classification,
        pointId: editing.pointId,
        description: editing.description,
        requirement: editing.requirement ?? '',
      }
    : {
        classification: 'MINOR_NONCONFORMITY',
        pointId: target.kind === 'new' ? target.pointId : null,
        description: '',
        requirement: '',
      };
  const [values, setValues] = useState<FindingBody>(initial);
  const [showErrors, setShowErrors] = useState(false);
  const save = useMutation({
    mutationFn: () => {
      const clean: FindingBody = {
        ...values,
        description: values.description.trim(),
        requirement: values.requirement.trim(),
      };
      if (!editing) {
        const body = { id: clientId, ...clean };
        return addFinding(audit.id, body, keys.keyFor(['finding', body]));
      }
      const body = {
        version: editing.version,
        ...(clean.classification === initial.classification
          ? {}
          : { classification: clean.classification }),
        ...(clean.pointId === initial.pointId ? {} : { pointId: clean.pointId }),
        ...(clean.description === initial.description ? {} : { description: clean.description }),
        ...(clean.requirement === initial.requirement ? {} : { requirement: clean.requirement }),
      };
      return updateFinding(audit.id, editing.id, body, keys.keyFor(['finding', editing.id, body]));
    },
    onSuccess: (result) => {
      updated(result);
      onClose();
    },
  });
  const unchanged =
    editing !== null &&
    values.classification === initial.classification &&
    values.pointId === initial.pointId &&
    values.description.trim() === initial.description &&
    values.requirement.trim() === initial.requirement;
  const points =
    audit.checklist?.definition.sections.flatMap((section, s) =>
      section.points.map((point, p) => ({
        id: point.id,
        label: t('audits.grid.point', {
          position: `${String(s + 1)}.${String(p + 1)}`,
          label: textIn(point.labels, locale, '—'),
        }),
      })),
    ) ?? [];
  return (
    <Dialog
      open
      title={
        editing
          ? t('audits.findings.editTitle', { reference: editing.reference })
          : t('audits.findings.addTitle')
      }
      description={t('audits.findings.dialogDescription')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('audits.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            disabled={unchanged}
            onClick={() => {
              if (!values.description.trim()) {
                setShowErrors(true);
                return;
              }
              save.mutate();
            }}
          >
            {t('audits.findings.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label={t('audits.findings.classification')}
          value={values.classification}
          disabled={save.isPending}
          onChange={(event) =>
            setValues((before) => ({
              ...before,
              classification: event.target.value as AuditFindingClass,
            }))
          }
        >
          {AUDIT_FINDING_CLASSES.map((key) => (
            <option key={key} value={key}>
              {t(`audits.classes.${key}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('audits.findings.point')}
          value={values.pointId ?? ''}
          disabled={save.isPending}
          onChange={(event) =>
            setValues((before) => ({ ...before, pointId: event.target.value || null }))
          }
        >
          <option value="">{t('audits.findings.general')}</option>
          {points.map((point) => (
            <option key={point.id} value={point.id}>
              {point.label}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label={t('audits.findings.description')}
          rows={4}
          value={values.description}
          maxLength={AUDIT_FINDING_TEXT_MAX_LENGTH}
          disabled={save.isPending}
          error={showErrors && !values.description.trim() ? t('audits.fields.required') : undefined}
          onChange={(event) =>
            setValues((before) => ({ ...before, description: event.target.value }))
          }
        />
        <TextField
          label={t('audits.findings.requirement')}
          hint={t('audits.findings.requirementHint')}
          value={values.requirement}
          maxLength={AUDIT_REQUIREMENT_MAX_LENGTH}
          disabled={save.isPending}
          onChange={(event) =>
            setValues((before) => ({ ...before, requirement: event.target.value }))
          }
        />
        <div role="alert">
          {save.error ? <Notice tone="danger">{describeAuditError(save.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}

function WithdrawDialog({
  audit,
  finding,
  onClose,
}: {
  audit: AuditView;
  finding: AuditFindingView;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useAuditUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const withdraw = useMutation({
    mutationFn: () => {
      const body = { version: finding.version };
      return withdrawFinding(
        audit.id,
        finding.id,
        body,
        keys.keyFor(['withdraw', finding.id, body]),
      );
    },
    onSuccess: (result) => {
      updated(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      title={t('audits.findings.withdrawTitle', { reference: finding.reference })}
      description={t('audits.findings.withdrawDescription')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={withdraw.isPending}>
            {t('audits.findings.keep')}
          </Button>
          <Button loading={withdraw.isPending} onClick={() => withdraw.mutate()}>
            {t('audits.findings.withdrawConfirm')}
          </Button>
        </>
      }
    >
      <div role="alert">
        {withdraw.error ? (
          <Notice tone="danger">{describeAuditError(withdraw.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ history

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'started',
  'completed',
  'closed',
  'cancelled',
  'conclusion_saved',
  'finding_recorded',
  'finding_updated',
  'finding_withdrawn',
  'pdf_generated',
]);

function HistoryCard({ audit }: { audit: AuditView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: auditKeys.history(audit.id),
    queryFn: ({ signal }) => getAuditHistory(audit.id, signal),
  });
  return (
    <Card title={t('audits.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('audits.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^audit\./, '');
            const statusChanged = entry.toStatus !== null && entry.fromStatus !== entry.toStatus;
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`audits.history.${event as 'created'}`)
                    : entry.action}
                  {entry.findingReference ? ` — ${entry.findingReference}` : ''}
                </p>
                {statusChanged && entry.toStatus ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    {entry.fromStatus ? <AuditStatusBadge status={entry.fromStatus} /> : null}
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">{t('audits.history.to')}</span>
                    <AuditStatusBadge status={entry.toStatus} />
                  </div>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('audits.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: audit.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('audits.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
