import {
  formatDateTime,
  type RiskMatrixDefinition,
  type RiskRating,
  TASK_ANALYSIS_ACTIONS_REQUIRING_REASON,
  TASK_ANALYSIS_HAZARDS_MAX,
  TASK_ANALYSIS_JUSTIFICATION_MAX_LENGTH,
  TASK_ANALYSIS_MEASURES_MAX,
  TASK_ANALYSIS_REASON_MAX_LENGTH,
  TASK_ANALYSIS_STEPS_MAX,
  TASK_ANALYSIS_TEAM_MAX_LENGTH,
  TASK_ANALYSIS_TEXT_MAX_LENGTH,
  TASK_ANALYSIS_TITLE_MAX_LENGTH,
  type TaskAnalysisAction,
  type TaskAnalysisContent,
  type TaskAnalysisHazard,
  type TaskAnalysisStep,
  type TaskAnalysisView,
  taskAnalysisBlockers,
  taskAnalysisHazardLevels,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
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
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { ROUTES, taskAnalysisPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { labelIn, LevelLegend, MatrixGrid } from '../risk-matrices/MatrixGrid';
import { RiskLevelBadge } from '../risks/RiskLevelBadge';
import {
  getTaskAnalysis,
  getTaskAnalysisHistory,
  taskAnalysisKeys,
  transitionTaskAnalysis,
  updateTaskAnalysis,
} from './api';
import { describeBlocker, describeTaskAnalysisError } from './errors';
import { TaskAnalysisStatusBadge } from './TaskAnalysisBadges';

/**
 * `/task-analyses/:id`: an analysis, its steps, hazards and measures rated on the matrix
 * of the site; edited while a draft, then submitted, returned or validated, and retired.
 */
export default function TaskAnalysisPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const analysis = useQuery({
    queryKey: taskAnalysisKeys.detail(id),
    queryFn: ({ signal }) => getTaskAnalysis(id, signal),
  });
  const data = analysis.data;
  const title = data
    ? t('taskAnalyses.pageTitle', { number: data.number, title: data.title })
    : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.taskAnalyses} className={buttonClasses({ variant: 'secondary' })}>
            {t('taskAnalyses.back')}
          </Link>
        }
      />
      <ListStates
        isPending={analysis.isPending}
        error={analysis.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void analysis.refetch()}
      >
        {data ? <AnalysisBody analysis={data} /> : null}
      </ListStates>
    </>
  );
}

/** Keeps the screen in step with what the server answered. */
function useAnalysisUpdated() {
  const queryClient = useQueryClient();
  return (updated: TaskAnalysisView) => {
    queryClient.setQueryData(taskAnalysisKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: taskAnalysisKeys.history(updated.id) });
    void queryClient.invalidateQueries({ queryKey: [...taskAnalysisKeys.all, 'list'] });
    void queryClient.invalidateQueries({ queryKey: taskAnalysisKeys.options });
  };
}

function AnalysisBody({ analysis }: { analysis: TaskAnalysisView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<TaskAnalysisAction | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <Summary analysis={analysis} />
      {analysis.matrix ? null : <Notice tone="warning">{t('taskAnalyses.matrix.none')}</Notice>}
      {analysis.canEdit ? (
        <Editor
          key={analysis.version}
          analysis={analysis}
          onSubmit={() => setTransition('submit')}
        />
      ) : (
        <ReadContent analysis={analysis} />
      )}
      <ActionsCard analysis={analysis} onChoose={setTransition} />
      {analysis.matrix ? (
        <Card title={t('taskAnalyses.matrix.title')}>
          <div className="flex flex-col gap-4">
            <MatrixGrid definition={analysis.matrix.definition} />
            <LevelLegend levels={analysis.matrix.definition.levels} />
          </div>
        </Card>
      ) : null}
      <HistoryCard analysis={analysis} />
      {transition ? (
        <TransitionDialog
          analysis={analysis}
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

// ------------------------------------------------------------------ summary

function Summary({ analysis }: { analysis: TaskAnalysisView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: analysis.site.timeZone });
  const matrix = analysis.matrix;
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <TaskAnalysisStatusBadge status={analysis.status} />
        {matrix ? (
          <span className="text-sm text-fg-muted">
            {t(`taskAnalyses.matrix.${matrix.origin}`, { number: matrix.number })}
          </span>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('taskAnalyses.fields.site')}>
          {t('incidents.siteOption', {
            company: analysis.site.companyName,
            site: analysis.site.name,
          })}
        </Item>
        <Item label={t('taskAnalyses.fields.team')}>
          {analysis.team || t('taskAnalyses.fields.noTeam')}
        </Item>
        <Item label={t('taskAnalyses.fields.createdBy')}>
          {t('taskAnalyses.fields.byOn', {
            email: analysis.createdBy.email,
            date: date(analysis.createdAt),
          })}
        </Item>
        {analysis.submittedAt ? (
          <Item label={t('taskAnalyses.fields.submittedBy')}>
            {t('taskAnalyses.fields.byOn', {
              email: analysis.submittedBy?.email ?? '—',
              date: date(analysis.submittedAt),
            })}
          </Item>
        ) : null}
        {analysis.validatedAt ? (
          <Item label={t('taskAnalyses.fields.validatedBy')}>
            {t('taskAnalyses.fields.byOn', {
              email: analysis.validatedBy?.email ?? '—',
              date: date(analysis.validatedAt),
            })}
          </Item>
        ) : null}
        {analysis.retiredAt ? (
          <Item label={t('taskAnalyses.fields.retiredAt')}>{date(analysis.retiredAt)}</Item>
        ) : null}
        {analysis.copiedFrom ? (
          <Item label={t('taskAnalyses.fields.copiedFrom')}>
            <Link
              to={taskAnalysisPath(analysis.copiedFrom.id)}
              className="font-semibold text-primary underline underline-offset-4"
            >
              {analysis.copiedFrom.number}
            </Link>
          </Item>
        ) : null}
      </dl>
      {analysis.status === 'DRAFT' && matrix ? (
        <p className="mt-4 text-sm text-fg-muted">{t('taskAnalyses.matrix.follows')}</p>
      ) : null}
    </Card>
  );
}

// ------------------------------------------------------------------ editor

interface Draft {
  title: string;
  team: string;
  content: TaskAnalysisContent;
}

const draftOf = (analysis: TaskAnalysisView): Draft => ({
  title: analysis.title,
  team: analysis.team,
  content: analysis.content,
});

/** The content as the server keeps it: text trimmed, an empty justification is none. */
function normalized(content: TaskAnalysisContent): TaskAnalysisContent {
  return {
    steps: content.steps.map((step) => ({
      ...step,
      description: step.description.trim(),
      hazards: step.hazards.map((hazard) => ({
        ...hazard,
        description: hazard.description.trim(),
        measures: hazard.measures.map((measure) => ({ description: measure.description.trim() })),
        justification: hazard.justification?.trim() ? hazard.justification.trim() : null,
      })),
    })),
  };
}

const emptyRating: RiskRating = { likelihood: null, severity: null };
const newHazard = (): TaskAnalysisHazard => ({
  id: newClientId(),
  description: '',
  initial: emptyRating,
  measures: [{ description: '' }],
  residual: emptyRating,
  justification: null,
});
const newStep = (): TaskAnalysisStep => ({ id: newClientId(), description: '', hazards: [] });

function Editor({ analysis, onSubmit }: { analysis: TaskAnalysisView; onSubmit: () => void }) {
  const { t } = useTranslation();
  const updated = useAnalysisUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const [values, setValues] = useState<Draft>(() => draftOf(analysis));
  const [showErrors, setShowErrors] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(draftOf(analysis));
  const { blocker } = useUnsavedChangesWarning(dirty);
  const definition = analysis.matrix?.definition ?? null;
  const blockers = taskAnalysisBlockers(definition, normalized(values.content));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        version: analysis.version,
        title: values.title.trim(),
        team: values.team.trim(),
        content: normalized(values.content),
      };
      return updateTaskAnalysis(analysis.id, body, keys.keyFor(['save', body]));
    },
    // The editor is drawn again from the new version: its input is then saved.
    onSuccess: updated,
  });
  const steps = values.content.steps;
  const setSteps = (next: TaskAnalysisStep[]) =>
    setValues((before) => ({ ...before, content: { steps: next } }));
  const changeStep = (index: number, step: TaskAnalysisStep) =>
    setSteps(steps.map((item, i) => (i === index ? step : item)));
  const moveStep = (index: number, by: -1 | 1) => {
    const next = [...steps];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(index + by, 0, moved);
    setSteps(next);
  };

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (values.title.trim() === '') {
      setShowErrors(true);
      return;
    }
    if (dirty) save.mutate();
  }

  return (
    <form noValidate onSubmit={submitForm} className="flex flex-col gap-6">
      <UnsavedChangesDialog blocker={blocker} />
      <Card title={t('taskAnalyses.editor.title')}>
        <div className="flex flex-col gap-4">
          <TextField
            label={t('taskAnalyses.fields.title')}
            value={values.title}
            maxLength={TASK_ANALYSIS_TITLE_MAX_LENGTH}
            disabled={save.isPending}
            error={
              showErrors && values.title.trim() === ''
                ? t('taskAnalyses.fields.required')
                : undefined
            }
            onChange={(event) => setValues((before) => ({ ...before, title: event.target.value }))}
          />
          <TextAreaField
            label={t('taskAnalyses.fields.team')}
            hint={t('taskAnalyses.fields.teamHint')}
            value={values.team}
            rows={2}
            maxLength={TASK_ANALYSIS_TEAM_MAX_LENGTH}
            disabled={save.isPending}
            onChange={(event) => setValues((before) => ({ ...before, team: event.target.value }))}
          />
        </div>
      </Card>
      {steps.length === 0 ? (
        <p className="text-fg-muted">{t('taskAnalyses.editor.noStep')}</p>
      ) : null}
      <ol className="flex flex-col gap-6">
        {steps.map((step, index) => (
          <li key={step.id}>
            <StepEditor
              step={step}
              rank={index + 1}
              count={steps.length}
              definition={definition}
              disabled={save.isPending}
              onChange={(next) => changeStep(index, next)}
              onMove={(by) => moveStep(index, by)}
              onRemove={() => setSteps(steps.filter((_, i) => i !== index))}
            />
          </li>
        ))}
      </ol>
      <Button
        variant="secondary"
        className="self-start"
        disabled={save.isPending || steps.length >= TASK_ANALYSIS_STEPS_MAX}
        onClick={() => setSteps([...steps, newStep()])}
      >
        {t('taskAnalyses.editor.addStep')}
      </Button>
      <Card>
        <div className="flex flex-col gap-4">
          {blockers.length > 0 ? (
            <Notice tone="info">
              <p>{t('taskAnalyses.editor.missing')}</p>
              <ul className="mt-1 list-disc ps-6">
                {blockers.map((item, index) => (
                  <li key={index}>{describeBlocker(item, t)}</li>
                ))}
              </ul>
            </Notice>
          ) : (
            <Notice tone="success">{t('taskAnalyses.editor.ready')}</Notice>
          )}
          <div role="alert">
            {save.error ? (
              <Notice tone="danger">{describeTaskAnalysisError(save.error, t)}</Notice>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={save.isPending} disabled={!dirty}>
              {t('taskAnalyses.editor.save')}
            </Button>
            {analysis.availableActions.includes('submit') ? (
              <Button variant="secondary" disabled={dirty || save.isPending} onClick={onSubmit}>
                {t('taskAnalyses.editor.submit')}
              </Button>
            ) : null}
          </div>
          {dirty && analysis.availableActions.includes('submit') ? (
            <p className="text-sm text-fg-muted">{t('taskAnalyses.editor.saveFirst')}</p>
          ) : null}
        </div>
      </Card>
    </form>
  );
}

function StepEditor({
  step,
  rank,
  count,
  definition,
  disabled,
  onChange,
  onMove,
  onRemove,
}: {
  step: TaskAnalysisStep;
  rank: number;
  count: number;
  definition: RiskMatrixDefinition | null;
  disabled: boolean;
  onChange: (step: TaskAnalysisStep) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const changeHazard = (index: number, hazard: TaskAnalysisHazard) =>
    onChange({ ...step, hazards: step.hazards.map((item, i) => (i === index ? hazard : item)) });
  return (
    <Card
      title={t('taskAnalyses.editor.step', { rank })}
      aside={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={disabled || rank === 1}
            aria-label={t('taskAnalyses.editor.moveUp', { rank })}
            onClick={() => onMove(-1)}
          >
            ↑
          </Button>
          <Button
            variant="secondary"
            disabled={disabled || rank === count}
            aria-label={t('taskAnalyses.editor.moveDown', { rank })}
            onClick={() => onMove(1)}
          >
            ↓
          </Button>
          <Button
            variant="secondary"
            disabled={disabled}
            aria-label={t('taskAnalyses.editor.removeStep', { rank })}
            onClick={onRemove}
          >
            ×
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label={t('taskAnalyses.editor.stepDescription', { rank })}
          value={step.description}
          maxLength={TASK_ANALYSIS_TEXT_MAX_LENGTH}
          disabled={disabled}
          onChange={(event) => onChange({ ...step, description: event.target.value })}
        />
        {step.hazards.length === 0 ? (
          <p className="text-fg-muted">{t('taskAnalyses.editor.noHazard')}</p>
        ) : null}
        {step.hazards.map((hazard, index) => (
          <HazardEditor
            key={hazard.id}
            hazard={hazard}
            step={rank}
            rank={index + 1}
            definition={definition}
            disabled={disabled}
            onChange={(next) => changeHazard(index, next)}
            onRemove={() =>
              onChange({ ...step, hazards: step.hazards.filter((_, i) => i !== index) })
            }
          />
        ))}
        <Button
          variant="secondary"
          className="self-start"
          disabled={disabled || step.hazards.length >= TASK_ANALYSIS_HAZARDS_MAX}
          onClick={() => onChange({ ...step, hazards: [...step.hazards, newHazard()] })}
        >
          {t('taskAnalyses.editor.addHazard')}
        </Button>
      </div>
    </Card>
  );
}

function HazardEditor({
  hazard,
  step,
  rank,
  definition,
  disabled,
  onChange,
  onRemove,
}: {
  hazard: TaskAnalysisHazard;
  step: number;
  rank: number;
  definition: RiskMatrixDefinition | null;
  disabled: boolean;
  onChange: (hazard: TaskAnalysisHazard) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const levels = taskAnalysisHazardLevels(definition, hazard);
  const needsJustification =
    levels.residual?.requiresMeasures === true || (hazard.justification ?? '') !== '';
  const measures = hazard.measures;
  const setMeasures = (next: TaskAnalysisHazard['measures']) =>
    onChange({ ...hazard, measures: next });
  return (
    <fieldset className="flex flex-col gap-4 rounded-control border border-line p-4">
      <legend className="px-1 font-semibold text-fg">
        {t('taskAnalyses.editor.hazard', { step, rank })}
      </legend>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <TextField
          label={t('taskAnalyses.editor.hazardDescription', { step, rank })}
          value={hazard.description}
          maxLength={TASK_ANALYSIS_TEXT_MAX_LENGTH}
          disabled={disabled}
          onChange={(event) => onChange({ ...hazard, description: event.target.value })}
        />
        <Button
          variant="secondary"
          disabled={disabled}
          aria-label={t('taskAnalyses.editor.removeHazard', { step, rank })}
          onClick={onRemove}
        >
          ×
        </Button>
      </div>
      <RatingFields
        kind="initial"
        definition={definition}
        rating={hazard.initial}
        level={levels.initial}
        disabled={disabled}
        onChange={(initial) => onChange({ ...hazard, initial })}
      />
      <div className="flex flex-col gap-3">
        <p className="font-semibold text-fg">{t('taskAnalyses.editor.measures')}</p>
        {measures.length === 0 ? (
          <p className="text-fg-muted">{t('taskAnalyses.editor.noMeasure')}</p>
        ) : null}
        {measures.map((measure, index) => (
          <div key={index} className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <TextField
              label={t('taskAnalyses.editor.measure', { rank: index + 1 })}
              value={measure.description}
              maxLength={TASK_ANALYSIS_TEXT_MAX_LENGTH}
              disabled={disabled}
              onChange={(event) =>
                setMeasures(
                  measures.map((item, i) =>
                    i === index ? { description: event.target.value } : item,
                  ),
                )
              }
            />
            <Button
              variant="secondary"
              disabled={disabled}
              aria-label={t('taskAnalyses.editor.removeMeasure', { rank: index + 1 })}
              onClick={() => setMeasures(measures.filter((_, i) => i !== index))}
            >
              ×
            </Button>
          </div>
        ))}
        <Button
          variant="secondary"
          className="self-start"
          disabled={disabled || measures.length >= TASK_ANALYSIS_MEASURES_MAX}
          onClick={() => setMeasures([...measures, { description: '' }])}
        >
          {t('taskAnalyses.editor.addMeasure')}
        </Button>
      </div>
      <RatingFields
        kind="residual"
        definition={definition}
        rating={hazard.residual}
        level={levels.residual}
        disabled={disabled}
        onChange={(residual) => onChange({ ...hazard, residual })}
      />
      {needsJustification ? (
        <TextAreaField
          label={t('taskAnalyses.editor.justification')}
          hint={t('taskAnalyses.editor.justificationHint')}
          value={hazard.justification ?? ''}
          rows={3}
          maxLength={TASK_ANALYSIS_JUSTIFICATION_MAX_LENGTH}
          disabled={disabled}
          onChange={(event) =>
            onChange({
              ...hazard,
              justification: event.target.value === '' ? null : event.target.value,
            })
          }
        />
      ) : null}
    </fieldset>
  );
}

function RatingFields({
  kind,
  definition,
  rating,
  level,
  disabled,
  onChange,
}: {
  kind: 'initial' | 'residual';
  definition: RiskMatrixDefinition | null;
  rating: RiskRating;
  level: ReturnType<typeof taskAnalysisHazardLevels>['initial'];
  disabled: boolean;
  onChange: (rating: RiskRating) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const kindLabel = t(`taskAnalyses.editor.${kind}`);
  const field = (axis: 'likelihood' | 'severity') => (
    <SelectField
      label={`${kindLabel} — ${t(`taskAnalyses.editor.${axis}`)}`}
      value={rating[axis] ?? ''}
      disabled={disabled || !definition}
      onChange={(event) =>
        onChange({
          ...rating,
          [axis]: event.target.value === '' ? null : Number(event.target.value),
        })
      }
    >
      <option value="">{t('taskAnalyses.choose')}</option>
      {(definition?.[axis] ?? []).map((step, index) => (
        <option key={index} value={index + 1}>
          {`${String(index + 1)} — ${labelIn(
            step.labels,
            locale,
            t('riskMatrices.grid.untitledStep', { rank: index + 1 }),
          )}`}
        </option>
      ))}
    </SelectField>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      {field('likelihood')}
      {field('severity')}
      <div className="min-w-0">
        <p className="text-sm text-fg-muted">{t('taskAnalyses.editor.level')}</p>
        <p className="mt-1" aria-live="polite">
          <RiskLevelBadge level={level} />
        </p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ read only

function ReadContent({ analysis }: { analysis: TaskAnalysisView }) {
  const { t } = useTranslation();
  const definition = analysis.matrix?.definition ?? null;
  const steps = analysis.content.steps;
  return (
    <Card title={t('taskAnalyses.editor.readTitle')}>
      {steps.length === 0 ? (
        <p className="text-fg-muted">{t('taskAnalyses.editor.noStep')}</p>
      ) : (
        <ol className="flex flex-col gap-6">
          {steps.map((step, s) => (
            <li key={step.id} className="flex flex-col gap-3">
              <h3 className="font-semibold text-fg">
                {t('taskAnalyses.editor.step', { rank: s + 1 })} — {step.description}
              </h3>
              {step.hazards.length === 0 ? (
                <p className="text-fg-muted">{t('taskAnalyses.editor.noHazard')}</p>
              ) : null}
              {step.hazards.map((hazard, h) => {
                const levels = taskAnalysisHazardLevels(definition, hazard);
                return (
                  <div
                    key={hazard.id}
                    className="flex flex-col gap-2 rounded-control border border-line p-4"
                  >
                    <p className="font-medium break-words text-fg">
                      {t('taskAnalyses.editor.hazard', { step: s + 1, rank: h + 1 })} —{' '}
                      {hazard.description}
                    </p>
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-fg-muted">
                        {t('taskAnalyses.editor.initial')}
                      </span>
                      <RiskLevelBadge level={levels.initial} />
                    </p>
                    <div>
                      <p className="text-sm text-fg-muted">{t('taskAnalyses.editor.measures')}</p>
                      <ul className="list-disc ps-6">
                        {hazard.measures.map((measure, m) => (
                          <li key={m} className="break-words">
                            {measure.description}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-fg-muted">
                        {t('taskAnalyses.editor.residual')}
                      </span>
                      <RiskLevelBadge level={levels.residual} />
                    </p>
                    {hazard.justification ? (
                      <p className="break-words whitespace-pre-wrap text-fg">
                        {t('taskAnalyses.editor.justificationValue', {
                          text: hazard.justification,
                        })}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ actions

function ActionsCard({
  analysis,
  onChoose,
}: {
  analysis: TaskAnalysisView;
  onChoose: (action: TaskAnalysisAction) => void;
}) {
  const { t } = useTranslation();
  // Submitting is offered by the editor, next to the save.
  const actions = analysis.availableActions.filter((action) => action !== 'submit');
  if (actions.length === 0) return null;
  return (
    <Card title={t('taskAnalyses.actions.title')}>
      <div className="flex flex-wrap gap-3">
        {actions.map((action) => (
          <Button
            key={action}
            variant={action === 'validate' ? 'primary' : 'secondary'}
            onClick={() => onChoose(action)}
          >
            {t(`taskAnalyses.actions.${action}.label`)}
          </Button>
        ))}
      </div>
    </Card>
  );
}

function TransitionDialog({
  analysis,
  transition,
  onClose,
}: {
  analysis: TaskAnalysisView;
  transition: TaskAnalysisAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useAnalysisUpdated();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = TASK_ANALYSIS_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: analysis.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return transitionTaskAnalysis(
        analysis.id,
        body,
        keys.keyFor(['transition', analysis.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: taskAnalysisKeys.detail(analysis.id) }),
  });
  return (
    <Dialog
      open
      title={t(`taskAnalyses.actions.${transition}.title`, { number: analysis.number })}
      description={t(`taskAnalyses.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('taskAnalyses.cancel')}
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
            {t(`taskAnalyses.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('taskAnalyses.actions.reason')}
          value={reason}
          rows={4}
          maxLength={TASK_ANALYSIS_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('taskAnalyses.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeTaskAnalysisError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ history

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'submitted',
  'returned',
  'validated',
  'retired',
]);

function HistoryCard({ analysis }: { analysis: TaskAnalysisView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: taskAnalysisKeys.history(analysis.id),
    queryFn: ({ signal }) => getTaskAnalysisHistory(analysis.id, signal),
  });
  return (
    <Card title={t('taskAnalyses.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('taskAnalyses.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^task_analysis\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`taskAnalyses.history.${event as 'created'}`)
                    : entry.action}
                </p>
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('taskAnalyses.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: analysis.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('taskAnalyses.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
