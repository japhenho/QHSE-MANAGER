import {
  assessRisk,
  formatDateTime,
  RISK_MEASURE_MAX_LENGTH,
  RISK_MEASURE_STATUSES,
  RISK_MEASURES_MAX,
  riskAssessmentBlockers,
  type RiskAssessmentView,
  type RiskLevel,
  type RiskMatrixDefinition,
  type RiskMeasure,
  type RiskMeasureStatus,
  type RiskRating,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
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
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { riskPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { labelIn, LevelLegend, MatrixGrid } from '../risk-matrices/MatrixGrid';
import { applyAssessmentTransition, getAssessment, riskKeys, updateAssessment } from './api';
import { describeRiskError } from './errors';
import { AssessmentStatusBadge } from './RiskBadges';
import { RiskLevelBadge } from './RiskLevelBadge';

/** `/risks/:id/assessments/:assessmentId`: rate a draft, or read a validated assessment. */
export default function RiskAssessmentPage() {
  const { t } = useTranslation();
  const { id = '', assessmentId = '' } = useParams();
  const assessment = useQuery({
    queryKey: riskKeys.assessment(id, assessmentId),
    queryFn: ({ signal }) => getAssessment(id, assessmentId, signal),
  });
  const data = assessment.data;
  const title = data
    ? t('risks.assessment.title', { risk: data.riskNumber, number: data.number })
    : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={riskPath(id)} className={buttonClasses({ variant: 'secondary' })}>
            {t('risks.backToRisk')}
          </Link>
        }
      />
      <ListStates
        isPending={assessment.isPending}
        error={assessment.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void assessment.refetch()}
      >
        {data ? <AssessmentContent key={data.version} assessment={data} /> : null}
      </ListStates>
    </>
  );
}

interface Draft {
  initial: RiskRating;
  residual: RiskRating;
  measures: RiskMeasure[];
}

function draftOf(assessment: RiskAssessmentView): Draft {
  return {
    initial: assessment.initial,
    residual: assessment.residual,
    measures: assessment.measures,
  };
}

function AssessmentContent({ assessment }: { assessment: RiskAssessmentView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [values, setValues] = useState<Draft>(() => draftOf(assessment));
  const [validating, setValidating] = useState(false);
  const editable = assessment.canEdit && assessment.status === 'DRAFT';
  const dirty = JSON.stringify(values) !== JSON.stringify(draftOf(assessment));
  const { blocker } = useUnsavedChangesWarning(editable && dirty);
  const definition = assessment.matrix?.definition ?? null;
  /** The server computes the levels again; these follow the choices as they are made. */
  const levels = definition
    ? assessRisk(definition, values.initial, values.residual)
    : { initial: null, residual: null };
  const blockers = riskAssessmentBlockers(definition, values);

  function refresh(result: RiskAssessmentView) {
    queryClient.setQueryData(riskKeys.assessment(result.riskId, result.id), result);
    void queryClient.invalidateQueries({ queryKey: riskKeys.detail(result.riskId) });
    void queryClient.invalidateQueries({ queryKey: riskKeys.history(result.riskId) });
    void queryClient.invalidateQueries({ queryKey: [...riskKeys.all, 'list'] });
  }

  const save = useMutation({
    mutationFn: () => {
      const body = {
        version: assessment.version,
        initial: values.initial,
        residual: values.residual,
        measures: values.measures.map((measure) => ({
          description: measure.description.trim(),
          status: measure.status,
        })),
      };
      return updateAssessment(assessment.riskId, assessment.id, body, keys.keyFor(['save', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      refresh(result);
    },
  });
  const [showErrors, setShowErrors] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values.measures.every(isMeasureComplete)) {
      setShowErrors(true);
      return;
    }
    save.mutate();
  }

  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: assessment.siteTimeZone });
  const matrix = assessment.matrix;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <AssessmentStatusBadge status={assessment.status} />
          {matrix ? (
            <span className="text-sm text-fg-muted">
              {t(`risks.assessment.matrix.${matrix.origin}`, { number: matrix.number })}
            </span>
          ) : null}
        </div>
        <p className="text-fg-muted">
          {t('risks.fields.byOn', {
            email: assessment.createdBy.email,
            date: date(assessment.createdAt),
          })}
          {assessment.validatedAt && assessment.validatedBy
            ? ` · ${t('risks.assessment.validatedByOn', {
                email: assessment.validatedBy.email,
                date: date(assessment.validatedAt),
              })}`
            : null}
        </p>
        {assessment.status === 'DRAFT' && matrix ? (
          <p className="mt-2 text-sm text-fg-muted">{t('risks.assessment.followsMatrix')}</p>
        ) : null}
      </Card>

      {!matrix ? <Notice tone="warning">{t('risks.assessment.noMatrix')}</Notice> : null}

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
        <UnsavedChangesDialog blocker={blocker} />
        <div className="grid gap-6 lg:grid-cols-2">
          <RatingCard
            kind="initial"
            definition={definition}
            rating={values.initial}
            level={levels.initial}
            editable={editable}
            disabled={save.isPending}
            onChange={(initial) => setValues((before) => ({ ...before, initial }))}
          />
          <RatingCard
            kind="residual"
            definition={definition}
            rating={values.residual}
            level={levels.residual}
            editable={editable}
            disabled={save.isPending}
            onChange={(residual) => setValues((before) => ({ ...before, residual }))}
          />
        </div>
        <MeasuresCard
          measures={values.measures}
          editable={editable}
          disabled={save.isPending}
          showErrors={showErrors}
          onChange={(measures) => setValues((before) => ({ ...before, measures }))}
        />
        {editable ? (
          <Card>
            <div className="flex flex-col gap-4">
              {blockers.length > 0 ? (
                <Notice tone="info">
                  {blockers.map((reason) => t(`risks.blockers.${reason}`)).join(' ')}
                </Notice>
              ) : (
                <Notice tone="success">{t('risks.assessment.ready')}</Notice>
              )}
              <div role="alert">
                {save.error ? (
                  <Notice tone="danger">{describeRiskError(save.error, t)}</Notice>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-3">
                <Button type="submit" loading={save.isPending} disabled={!dirty}>
                  {t('risks.assessment.save')}
                </Button>
                {assessment.availableActions.includes('validate') ? (
                  <Button
                    variant="secondary"
                    disabled={dirty || save.isPending}
                    onClick={() => setValidating(true)}
                  >
                    {t('risks.assessment.validate.label')}
                  </Button>
                ) : null}
              </div>
              {dirty && assessment.availableActions.includes('validate') ? (
                <p className="text-sm text-fg-muted">{t('risks.assessment.saveFirst')}</p>
              ) : null}
            </div>
          </Card>
        ) : null}
      </form>

      {matrix ? (
        <Card title={t('risks.assessment.matrixTitle')}>
          <div className="flex flex-col gap-4">
            <MatrixGrid definition={matrix.definition} />
            <LevelLegend levels={matrix.definition.levels} />
          </div>
        </Card>
      ) : null}

      {validating ? (
        <ValidateDialog
          assessment={assessment}
          onDone={refresh}
          onClose={() => setValidating(false)}
        />
      ) : null}
    </div>
  );
}

function isMeasureComplete(measure: RiskMeasure): boolean {
  return measure.description.trim() !== '';
}

function RatingCard({
  kind,
  definition,
  rating,
  level,
  editable,
  disabled,
  onChange,
}: {
  kind: 'initial' | 'residual';
  definition: RiskMatrixDefinition | null;
  rating: RiskRating;
  level: RiskLevel | null;
  editable: boolean;
  disabled: boolean;
  onChange: (rating: RiskRating) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const scale = (axis: 'likelihood' | 'severity') =>
    (definition?.[axis] ?? []).map((step, index) => ({
      rank: index + 1,
      label: labelIn(step.labels, locale, t('riskMatrices.grid.untitledStep', { rank: index + 1 })),
    }));
  const named = (axis: 'likelihood' | 'severity', rank: number | null) => {
    if (rank === null) return t('risks.assessment.notRated');
    const step = scale(axis).find((item) => item.rank === rank);
    return step ? `${rank} — ${step.label}` : String(rank);
  };
  const field = (axis: 'likelihood' | 'severity') =>
    editable && definition ? (
      <SelectField
        label={t(`risks.assessment.${axis}`)}
        value={rating[axis] ?? ''}
        disabled={disabled}
        onChange={(event) =>
          onChange({
            ...rating,
            [axis]: event.target.value === '' ? null : Number(event.target.value),
          })
        }
      >
        <option value="">{t('risks.choose')}</option>
        {scale(axis).map((step) => (
          <option key={step.rank} value={step.rank}>
            {step.rank} — {step.label}
          </option>
        ))}
      </SelectField>
    ) : (
      <div>
        <p className="text-sm text-fg-muted">{t(`risks.assessment.${axis}`)}</p>
        <p className="mt-1 text-fg">{named(axis, rating[axis])}</p>
      </div>
    );
  return (
    <Card title={t(`risks.assessment.${kind}.title`)}>
      <p className="mb-4 text-sm text-fg-muted">{t(`risks.assessment.${kind}.hint`)}</p>
      <div className="flex flex-col gap-4">
        {field('likelihood')}
        {field('severity')}
        <div>
          <p className="text-sm text-fg-muted">{t('risks.assessment.level')}</p>
          <p className="mt-1" aria-live="polite">
            <RiskLevelBadge level={level} />
          </p>
          {level?.requiresMeasures ? (
            <p className="mt-2 text-sm text-fg-muted">{t('risks.assessment.requiresMeasures')}</p>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function MeasuresCard({
  measures,
  editable,
  disabled,
  showErrors,
  onChange,
}: {
  measures: RiskMeasure[];
  editable: boolean;
  disabled: boolean;
  showErrors: boolean;
  onChange: (measures: RiskMeasure[]) => void;
}) {
  const { t } = useTranslation();
  const change = (index: number, patch: Partial<RiskMeasure>) =>
    onChange(measures.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  return (
    <Card
      title={t('risks.measures.title')}
      aside={
        editable ? (
          <Button
            variant="secondary"
            disabled={disabled || measures.length >= RISK_MEASURES_MAX}
            onClick={() => onChange([...measures, { description: '', status: 'EXISTING' }])}
          >
            {t('risks.measures.add')}
          </Button>
        ) : undefined
      }
    >
      {measures.length === 0 ? (
        <p className="text-fg-muted">{t('risks.measures.none')}</p>
      ) : editable ? (
        <ol className="flex flex-col gap-4">
          {measures.map((measure, index) => (
            <li
              key={index}
              className="grid gap-3 border-b border-line pb-4 last:border-b-0 sm:grid-cols-[1fr_12rem_auto] sm:items-end"
            >
              <TextField
                label={t('risks.measures.description', { rank: index + 1 })}
                value={measure.description}
                maxLength={RISK_MEASURE_MAX_LENGTH}
                disabled={disabled}
                error={
                  showErrors && !isMeasureComplete(measure) ? t('risks.fields.required') : undefined
                }
                onChange={(event) => change(index, { description: event.target.value })}
              />
              <SelectField
                label={t('risks.measures.status')}
                value={measure.status}
                disabled={disabled}
                onChange={(event) =>
                  change(index, { status: event.target.value as RiskMeasureStatus })
                }
              >
                {RISK_MEASURE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(`risks.measures.statuses.${status}`)}
                  </option>
                ))}
              </SelectField>
              <Button
                variant="secondary"
                disabled={disabled}
                aria-label={t('risks.measures.removeOne', { rank: index + 1 })}
                onClick={() => onChange(measures.filter((_, i) => i !== index))}
              >
                {t('risks.measures.remove')}
              </Button>
            </li>
          ))}
        </ol>
      ) : (
        <ul className="flex flex-col gap-2">
          {measures.map((measure, index) => (
            <li key={index} className="flex flex-wrap items-baseline gap-2">
              <span className="break-words text-fg">{measure.description}</span>
              <span className="text-sm text-fg-muted">
                ({t(`risks.measures.statuses.${measure.status}`)})
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ValidateDialog({
  assessment,
  onDone,
  onClose,
}: {
  assessment: RiskAssessmentView;
  onDone: (result: RiskAssessmentView) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const keys = useRef(new IdempotencyKeys()).current;
  const validate = useMutation({
    mutationFn: () => {
      const body = { action: 'validate' as const, version: assessment.version };
      return applyAssessmentTransition(
        assessment.riskId,
        assessment.id,
        body,
        keys.keyFor(['validate', body]),
      );
    },
    onSuccess: (result) => {
      onDone(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      role="alertdialog"
      title={t('risks.assessment.validate.title', { number: assessment.number })}
      description={t('risks.assessment.validate.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={validate.isPending}>
            {t('risks.cancel')}
          </Button>
          <Button loading={validate.isPending} onClick={() => validate.mutate()}>
            {t('risks.assessment.validate.confirm')}
          </Button>
        </>
      }
    >
      <div role="alert">
        {validate.error ? (
          <Notice tone="danger">{describeRiskError(validate.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}
