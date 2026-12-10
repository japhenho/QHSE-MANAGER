import {
  classificationLabel,
  EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS,
  EQUIPMENT_CHECK_PERFORMER_MAX_LENGTH,
  EQUIPMENT_CHECK_RESULTS,
  EQUIPMENT_CHECK_TEXT_MAX_LENGTH,
  type EquipmentCheckPlanView,
  type EquipmentCheckResult,
  type EquipmentChecksView,
  type EquipmentCheckView,
  type EquipmentView,
  formatCalendarDate,
  formatDateTime,
  formatFileSize,
  PERMISSIONS,
  recordEquipmentCheckFieldsSchema,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { capaFromEquipmentCheckPath } from '../../app/navigation';
import {
  Button,
  buttonClasses,
  Card,
  Checkbox,
  Dialog,
  FileChooser,
  Notice,
  ProgressBar,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { browser } from '../../lib/browser';
import { ListStates } from '../access/ListStates';
import {
  addEquipmentCheckPlan,
  endEquipmentCheckPlan,
  equipmentKeys,
  getEquipmentChecks,
  recordEquipmentCheck,
  requestCheckReportLink,
  updateEquipmentCheckPlan,
} from './api';
import { AvailabilityBadge, CheckResultBadge, DueStateBadge } from './EquipmentBadges';
import { describeEquipmentError } from './errors';

const REPORT_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';

/** After a change: the checks, the history and the due lists are read again. */
function useApply(equipmentId: string) {
  const queryClient = useQueryClient();
  return (view: EquipmentChecksView) => {
    queryClient.setQueryData(equipmentKeys.checks(equipmentId), view);
    void queryClient.invalidateQueries({ queryKey: equipmentKeys.history(equipmentId) });
    void queryClient.invalidateQueries({ queryKey: equipmentKeys.allDue });
  };
}

type Opened =
  | { kind: 'plan'; plan?: EquipmentCheckPlanView }
  | { kind: 'end'; plan: EquipmentCheckPlanView }
  | { kind: 'record'; plan: EquipmentCheckPlanView; corrects?: EquipmentCheckView };

/** Plans, checks and availability of a piece of equipment (lot P4-02). */
export function EquipmentChecksCard({ equipment }: { equipment: EquipmentView }) {
  const { t } = useTranslation();
  const checks = useQuery({
    queryKey: equipmentKeys.checks(equipment.id),
    queryFn: ({ signal }) => getEquipmentChecks(equipment.id, signal),
  });
  const [opened, setOpened] = useState<Opened | null>(null);
  const data = checks.data;
  return (
    <Card
      title={t('equipment.checks.title')}
      aside={data ? <AvailabilityBadge availability={data.availability} /> : undefined}
    >
      <ListStates
        isPending={checks.isPending}
        error={checks.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void checks.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <Plans equipment={equipment} view={data} onOpen={setOpened} />
            <Checks equipment={equipment} view={data} onOpen={setOpened} />
          </div>
        ) : null}
      </ListStates>
      {opened?.kind === 'plan' && data ? (
        <PlanDialog
          equipment={equipment}
          view={data}
          plan={opened.plan}
          onClose={() => setOpened(null)}
        />
      ) : null}
      {opened?.kind === 'end' ? (
        <EndPlanDialog equipment={equipment} plan={opened.plan} onClose={() => setOpened(null)} />
      ) : null}
      {opened?.kind === 'record' && data ? (
        <RecordDialog
          equipment={equipment}
          today={data.today}
          plan={opened.plan}
          corrects={opened.corrects}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </Card>
  );
}

function Plans({
  equipment,
  view,
  onOpen,
}: {
  equipment: EquipmentView;
  view: EquipmentChecksView;
  onOpen: (opened: Opened) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  return (
    <section className="flex flex-col gap-3" aria-labelledby={`plans-${equipment.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`plans-${equipment.id}`} className="font-semibold text-fg">
          {t('equipment.checks.plansTitle')}
        </h3>
        {view.canPlan ? (
          <Button variant="secondary" onClick={() => onOpen({ kind: 'plan' })}>
            {t('equipment.checks.addPlan')}
          </Button>
        ) : null}
      </div>
      {view.plans.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('equipment.checks.noPlan')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {view.plans.map((plan) => {
            const label = classificationLabel(plan.checkType, locale);
            return (
              <li
                key={plan.id}
                className="flex min-w-0 flex-col gap-2 rounded-md border border-line p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 font-medium break-words">{label}</span>
                  <span className="text-sm text-fg-muted">
                    {t(`equipment.checkKinds.${plan.checkType.kind}`)}
                    {' · '}
                    {t('equipment.checks.everyMonths', { count: plan.intervalMonths })}
                    {' · '}
                    {plan.mandatory
                      ? t('equipment.checks.mandatory')
                      : t('equipment.checks.optional')}
                  </span>
                </div>
                {plan.endedAt ? (
                  <p className="text-sm text-fg-muted">
                    {t('equipment.checks.ended', {
                      when: formatDateTime(plan.endedAt, {
                        locale,
                        timeZone: equipment.site.timeZone,
                      }),
                      reason: plan.endReason ?? '',
                    })}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>
                      {t('equipment.checks.nextDue', {
                        day: formatCalendarDate(plan.nextDueOn, locale),
                      })}
                    </span>
                    <DueStateBadge state={plan.dueState} />
                    {plan.lastResult ? (
                      <>
                        <span className="text-fg-muted">{t('equipment.checks.lastResult')}</span>
                        <CheckResultBadge result={plan.lastResult} />
                      </>
                    ) : (
                      <span className="text-fg-muted">{t('equipment.checks.neverChecked')}</span>
                    )}
                  </div>
                )}
                {!plan.endedAt && (view.canRecord || view.canPlan) ? (
                  <div className="flex flex-wrap gap-2">
                    {view.canRecord ? (
                      <Button onClick={() => onOpen({ kind: 'record', plan })}>
                        {t('equipment.checks.record', { type: label })}
                      </Button>
                    ) : null}
                    {view.canPlan ? (
                      <>
                        <Button variant="secondary" onClick={() => onOpen({ kind: 'plan', plan })}>
                          {t('equipment.checks.editPlan', { type: label })}
                        </Button>
                        <Button variant="ghost" onClick={() => onOpen({ kind: 'end', plan })}>
                          {t('equipment.checks.endPlan', { type: label })}
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Checks({
  equipment,
  view,
  onOpen,
}: {
  equipment: EquipmentView;
  view: EquipmentChecksView;
  onOpen: (opened: Opened) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const can = usePermissions();
  const [error, setError] = useState<string | undefined>();
  const download = useMutation({
    mutationFn: (checkId: string) => requestCheckReportLink(equipment.id, checkId),
    onSuccess: (link) => browser.open(link.url),
    onError: (failure) => setError(describeEquipmentError(failure, t)),
  });
  const mayAct = can(PERMISSIONS.CAPA_MANAGE, { anywhere: true });
  const activePlans = new Map(
    view.plans.filter((plan) => plan.endedAt === null).map((plan) => [plan.id, plan]),
  );
  return (
    <section className="flex flex-col gap-3" aria-labelledby={`checks-${equipment.id}`}>
      <h3 id={`checks-${equipment.id}`} className="font-semibold text-fg">
        {t('equipment.checks.checksTitle')}
      </h3>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {view.checks.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('equipment.checks.noCheck')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {view.checks.map((check) => {
            const plan = activePlans.get(check.planId);
            return (
              <li
                key={check.id}
                className="flex min-w-0 flex-col gap-1 rounded-md border border-line p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold">{check.reference}</span>
                  <span className="min-w-0 break-words">
                    {classificationLabel(check.checkType, locale)}
                  </span>
                  <CheckResultBadge result={check.result} />
                  {check.correctedBy ? (
                    <span className="text-sm text-fg-muted">
                      {t('equipment.checks.correctedBy', {
                        reference: check.correctedBy.reference,
                      })}
                    </span>
                  ) : null}
                </div>
                <p className="text-sm text-fg">
                  {t('equipment.checks.performed', {
                    day: formatCalendarDate(check.performedOn, locale),
                    by: check.performedBy,
                  })}
                </p>
                {check.observations ? (
                  <p className="break-words whitespace-pre-wrap text-fg">{check.observations}</p>
                ) : null}
                {check.corrects ? (
                  <p className="text-sm break-words whitespace-pre-wrap text-fg">
                    {t('equipment.checks.corrects', {
                      reference: check.corrects.reference,
                      reason: check.correctionReason ?? '',
                    })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {t('equipment.byOn', {
                    who: check.recordedBy.email,
                    when: formatDateTime(check.recordedAt, {
                      locale,
                      timeZone: equipment.site.timeZone,
                    }),
                  })}
                </p>
                <div className="flex flex-wrap gap-2">
                  {check.report ? (
                    <Button
                      variant="secondary"
                      loading={download.isPending && download.variables === check.id}
                      onClick={() => {
                        setError(undefined);
                        download.mutate(check.id);
                      }}
                    >
                      {t('equipment.checks.downloadReport', {
                        name: check.report.name,
                        size: formatFileSize(check.report.sizeBytes, locale),
                      })}
                    </Button>
                  ) : null}
                  {view.canRecord && plan && !check.correctedBy ? (
                    <Button
                      variant="ghost"
                      onClick={() => onOpen({ kind: 'record', plan, corrects: check })}
                    >
                      {t('equipment.checks.correct', { reference: check.reference })}
                    </Button>
                  ) : null}
                  {check.actionable && mayAct && equipment.status !== 'DECOMMISSIONED' ? (
                    <Link
                      to={capaFromEquipmentCheckPath(equipment.id, check.id)}
                      className={buttonClasses({ variant: 'secondary' })}
                    >
                      {t('equipment.checks.createAction', { reference: check.reference })}
                    </Link>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ------------------------------------------------------------------- dialogs

function PlanDialog({
  equipment,
  view,
  plan,
  onClose,
}: {
  equipment: EquipmentView;
  view: EquipmentChecksView;
  /** The plan being changed; absent for a new plan. */
  plan?: EquipmentCheckPlanView;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const apply = useApply(equipment.id);
  const keys = useRef(new IdempotencyKeys()).current;
  const [clientId] = useState(newClientId);
  const planned = new Set(
    view.plans.filter((item) => item.endedAt === null).map((item) => item.checkType.id),
  );
  const offered = view.checkTypes.filter((type) => !planned.has(type.id));
  const [checkTypeId, setCheckTypeId] = useState(plan?.checkType.id ?? '');
  const [interval, setIntervalText] = useState(plan ? String(plan.intervalMonths) : '');
  const [mandatory, setMandatory] = useState(plan?.mandatory ?? true);
  const [firstDueOn, setFirstDueOn] = useState(plan?.firstDueOn ?? view.today);
  const [showErrors, setShowErrors] = useState(false);

  const chosen = view.checkTypes.find((type) => type.id === checkTypeId);
  const intervalValue = interval.trim() === '' ? undefined : Number(interval);
  const intervalValid =
    intervalValue === undefined ||
    (Number.isInteger(intervalValue) &&
      intervalValue >= 1 &&
      intervalValue <= EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS);
  const valid = (plan || checkTypeId !== '') && intervalValid && firstDueOn !== '';

  const save = useMutation({
    mutationFn: () => {
      if (plan) {
        const body = {
          version: plan.version,
          ...(intervalValue !== undefined && intervalValue !== plan.intervalMonths
            ? { intervalMonths: intervalValue }
            : {}),
          ...(mandatory !== plan.mandatory ? { mandatory } : {}),
          ...(firstDueOn !== plan.firstDueOn ? { firstDueOn } : {}),
        };
        return updateEquipmentCheckPlan(
          equipment.id,
          plan.id,
          body,
          keys.keyFor(['plan', plan.id, body]),
        );
      }
      const body = {
        id: clientId,
        checkTypeId,
        mandatory,
        firstDueOn,
        ...(intervalValue !== undefined ? { intervalMonths: intervalValue } : {}),
      };
      return addEquipmentCheckPlan(equipment.id, body, keys.keyFor(['plan', body]));
    },
    onSuccess: (result) => {
      apply(result);
      onClose();
    },
  });
  const unchanged =
    plan !== undefined &&
    (intervalValue ?? plan.intervalMonths) === plan.intervalMonths &&
    mandatory === plan.mandatory &&
    firstDueOn === plan.firstDueOn;

  return (
    <Dialog
      open
      title={
        plan
          ? t('equipment.checks.planDialog.editTitle', {
              type: classificationLabel(plan.checkType, locale),
            })
          : t('equipment.checks.planDialog.addTitle', { number: equipment.number })
      }
      description={t('equipment.checks.planDialog.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('equipment.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            disabled={unchanged}
            onClick={() => {
              if (!valid) {
                setShowErrors(true);
                return;
              }
              save.mutate();
            }}
          >
            {plan ? t('equipment.checks.planDialog.save') : t('equipment.checks.planDialog.add')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {plan ? null : offered.length === 0 ? (
          <Notice tone="info">{t('equipment.checks.planDialog.noType')}</Notice>
        ) : (
          <SelectField
            label={t('equipment.checks.planDialog.type')}
            value={checkTypeId}
            disabled={save.isPending}
            error={
              showErrors && checkTypeId === ''
                ? t('equipment.checks.planDialog.typeMissing')
                : undefined
            }
            onChange={(event) => setCheckTypeId(event.target.value)}
          >
            <option value="">{t('equipment.choose')}</option>
            {offered.map((type) => (
              <option key={type.id} value={type.id}>
                {classificationLabel(type, locale)}
              </option>
            ))}
          </SelectField>
        )}
        <TextField
          label={t('equipment.checks.planDialog.interval')}
          hint={
            chosen && !plan
              ? t('equipment.checks.planDialog.intervalDefault', { count: chosen.intervalMonths })
              : t('equipment.checks.planDialog.intervalHint', {
                  max: EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS,
                })
          }
          inputMode="numeric"
          value={interval}
          disabled={save.isPending}
          error={
            showErrors && !intervalValid
              ? t('equipment.checks.planDialog.intervalInvalid')
              : undefined
          }
          onChange={(event) => setIntervalText(event.target.value)}
        />
        <TextField
          type="date"
          label={t('equipment.checks.planDialog.firstDueOn')}
          hint={t('equipment.checks.planDialog.firstDueOnHint')}
          value={firstDueOn}
          disabled={save.isPending}
          error={
            showErrors && firstDueOn === ''
              ? t('equipment.checks.planDialog.dateMissing')
              : undefined
          }
          onChange={(event) => setFirstDueOn(event.target.value)}
        />
        <Checkbox
          label={t('equipment.checks.planDialog.mandatory')}
          description={t('equipment.checks.planDialog.mandatoryHint')}
          checked={mandatory}
          disabled={save.isPending}
          onChange={(event) => setMandatory(event.target.checked)}
        />
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeEquipmentError(save.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

function EndPlanDialog({
  equipment,
  plan,
  onClose,
}: {
  equipment: EquipmentView;
  plan: EquipmentCheckPlanView;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const apply = useApply(equipment.id);
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const end = useMutation({
    mutationFn: () => {
      const body = { version: plan.version, reason: reason.trim() };
      return endEquipmentCheckPlan(
        equipment.id,
        plan.id,
        body,
        keys.keyFor(['end', plan.id, body]),
      );
    },
    onSuccess: (result) => {
      apply(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      title={t('equipment.checks.endDialog.title', {
        type: classificationLabel(plan.checkType, locale),
      })}
      description={t('equipment.checks.endDialog.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={end.isPending}>
            {t('equipment.cancel')}
          </Button>
          <Button
            loading={end.isPending}
            onClick={() => {
              if (!reason.trim()) {
                setShowErrors(true);
                return;
              }
              end.mutate();
            }}
          >
            {t('equipment.checks.endDialog.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextAreaField
          label={t('equipment.actions.reason')}
          value={reason}
          rows={4}
          maxLength={EQUIPMENT_CHECK_TEXT_MAX_LENGTH}
          disabled={end.isPending}
          error={showErrors && !reason.trim() ? t('equipment.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <div role="alert">
          {end.error ? <Notice tone="danger">{describeEquipmentError(end.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}

function RecordDialog({
  equipment,
  today,
  plan,
  corrects,
  onClose,
}: {
  equipment: EquipmentView;
  today: string;
  plan: EquipmentCheckPlanView;
  /** The check this one corrects, if any. */
  corrects?: EquipmentCheckView;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const apply = useApply(equipment.id);
  // One identifier for this dialog: a retried upload records the check once.
  const [clientId] = useState(newClientId);
  const [performedOn, setPerformedOn] = useState(corrects?.performedOn ?? today);
  const [performedBy, setPerformedBy] = useState(corrects?.performedBy ?? '');
  const [result, setResult] = useState<EquipmentCheckResult>('CONFORMING');
  const [observations, setObservations] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [file, setFile] = useState<File | undefined>();
  const [progress, setProgress] = useState<number | undefined>();
  const [showErrors, setShowErrors] = useState(false);

  const fields = {
    id: clientId,
    planId: plan.id,
    performedOn,
    performedBy,
    result,
    observations,
    ...(corrects ? { correctsCheckId: corrects.id, correctionReason } : {}),
  };
  const parsed = recordEquipmentCheckFieldsSchema.safeParse(fields);
  const future = performedOn > today;
  const missingObservations = result !== 'CONFORMING' && !observations.trim();
  const missingReason = corrects !== undefined && !correctionReason.trim();

  const record = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error('invalid');
      return recordEquipmentCheck(equipment.id, {
        ...parsed.data,
        id: clientId,
        ...(file ? { file } : {}),
        onProgress: setProgress,
      });
    },
    onSuccess: (view) => {
      setProgress(undefined);
      apply(view);
      onClose();
    },
    onError: () => setProgress(undefined),
  });

  return (
    <Dialog
      open
      title={
        corrects
          ? t('equipment.checks.recordDialog.correctTitle', { reference: corrects.reference })
          : t('equipment.checks.recordDialog.title', {
              type: classificationLabel(plan.checkType, locale),
            })
      }
      description={t('equipment.checks.recordDialog.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={record.isPending}>
            {t('equipment.cancel')}
          </Button>
          <Button
            loading={record.isPending}
            onClick={() => {
              if (!parsed.success || future) {
                setShowErrors(true);
                return;
              }
              record.mutate();
            }}
          >
            {t('equipment.checks.recordDialog.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          type="date"
          label={t('equipment.checks.recordDialog.performedOn')}
          value={performedOn}
          max={today}
          disabled={record.isPending}
          error={
            showErrors && (performedOn === '' || future)
              ? t('equipment.checks.recordDialog.dateInvalid')
              : undefined
          }
          onChange={(event) => setPerformedOn(event.target.value)}
        />
        <TextField
          label={t('equipment.checks.recordDialog.performedBy')}
          hint={t('equipment.checks.recordDialog.performedByHint')}
          value={performedBy}
          maxLength={EQUIPMENT_CHECK_PERFORMER_MAX_LENGTH}
          disabled={record.isPending}
          error={
            showErrors && !performedBy.trim()
              ? t('equipment.checks.recordDialog.performedByMissing')
              : undefined
          }
          onChange={(event) => setPerformedBy(event.target.value)}
        />
        <SelectField
          label={t('equipment.checks.recordDialog.result')}
          value={result}
          disabled={record.isPending}
          onChange={(event) => setResult(event.target.value as EquipmentCheckResult)}
        >
          {EQUIPMENT_CHECK_RESULTS.map((value) => (
            <option key={value} value={value}>
              {t(`equipment.checkResults.${value}`)}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label={t('equipment.checks.recordDialog.observations')}
          hint={t('equipment.checks.recordDialog.observationsHint')}
          value={observations}
          rows={4}
          maxLength={EQUIPMENT_CHECK_TEXT_MAX_LENGTH}
          disabled={record.isPending}
          error={
            showErrors && missingObservations
              ? t('equipment.checks.recordDialog.observationsMissing')
              : undefined
          }
          onChange={(event) => setObservations(event.target.value)}
        />
        {corrects ? (
          <TextAreaField
            label={t('equipment.checks.recordDialog.correctionReason')}
            value={correctionReason}
            rows={3}
            maxLength={EQUIPMENT_CHECK_TEXT_MAX_LENGTH}
            disabled={record.isPending}
            error={showErrors && missingReason ? t('equipment.actions.reasonMissing') : undefined}
            onChange={(event) => setCorrectionReason(event.target.value)}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <FileChooser
            label={
              file
                ? t('equipment.checks.recordDialog.replaceReport')
                : t('equipment.checks.recordDialog.addReport')
            }
            accept={REPORT_TYPES}
            disabled={record.isPending}
            onChoose={setFile}
          />
          <span className="min-w-0 text-sm break-words text-fg-muted">
            {file
              ? t('equipment.checks.recordDialog.reportChosen', {
                  name: file.name,
                  size: formatFileSize(file.size, locale),
                })
              : t('equipment.checks.recordDialog.noReport')}
          </span>
        </div>
        {progress !== undefined && record.isPending ? (
          <ProgressBar
            percent={Math.round(progress * 100)}
            label={t('equipment.checks.recordDialog.uploading')}
          />
        ) : null}
        <div role="alert">
          {record.error ? (
            <Notice tone="danger">{describeEquipmentError(record.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
