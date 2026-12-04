import {
  formatDateTime,
  RISK_LEVEL_COLORS,
  RISK_LEVELS_MAX,
  RISK_LEVELS_MIN,
  RISK_MATRIX_ACTIONS_REQUIRING_REASON,
  RISK_SCALE_MAX,
  RISK_SCALE_MIN,
  type DraftLabels,
  type RiskLevel,
  type RiskLevelColor,
  type RiskMatrixAction,
  type RiskMatrixDefinition,
  type RiskMatrixGap,
  type RiskMatrixVersionView,
  type RiskScaleStep,
  SUPPORTED_LOCALES,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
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
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { riskMatrixPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { applyVersionTransition, getVersion, riskMatrixKeys, updateDraft } from './api';
import { describeRiskMatrixError } from './errors';
import { LevelLegend, labelIn, MatrixGrid } from './MatrixGrid';
import { placeName } from './RiskMatricesPage';
import { VersionStatusBadge, zoneOf } from './RiskMatrixPage';

const CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,31}$/;
const REASON_MAX_LENGTH = 2000;
const GAPS_SHOWN = 12;

/** `/risk-matrices/:id/versions/:versionId`: a version, edited while it is a draft. */
export default function RiskMatrixVersionPage() {
  const { t } = useTranslation();
  const { id = '', versionId = '' } = useParams();
  const version = useQuery({
    queryKey: riskMatrixKeys.version(id, versionId),
    queryFn: ({ signal }) => getVersion(id, versionId, signal),
    // The editor is filled once from this data: never refresh it under the user.
    staleTime: Infinity,
  });
  const data = version.data;
  const title = data
    ? t('riskMatrices.versionTitle', { place: placeName(data.site, t), number: data.number })
    : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={riskMatrixPath(id)} className={buttonClasses({ variant: 'secondary' })}>
            {t('riskMatrices.backToMatrix')}
          </Link>
        }
      />
      <ListStates
        isPending={version.isPending}
        error={version.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void version.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            <SummaryCard version={data} />
            <GapsNotice version={data} />
            <ActionsCard version={data} />
            {data.canEdit ? (
              <DraftEditor key={String(data.version)} version={data} />
            ) : (
              <ReadOnly definition={data.definition} />
            )}
          </div>
        ) : null}
      </ListStates>
    </>
  );
}

/** Keeps every view of the matrix in step with what the server answered. */
function useVersionUpdated() {
  const queryClient = useQueryClient();
  return (updated: RiskMatrixVersionView) => {
    queryClient.setQueryData(riskMatrixKeys.version(updated.matrixId, updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: riskMatrixKeys.detail(updated.matrixId) });
    void queryClient.invalidateQueries({ queryKey: riskMatrixKeys.history(updated.matrixId) });
    void queryClient.invalidateQueries({ queryKey: [...riskMatrixKeys.all, 'list'] });
    // Publishing retired the version published before: its page must not show it in force.
    void queryClient.invalidateQueries({
      queryKey: [...riskMatrixKeys.all, 'version', updated.matrixId],
      predicate: (query) => query.queryKey[3] !== updated.id,
    });
  };
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="mt-1 text-fg">{children}</dd>
    </div>
  );
}

function SummaryCard({ version }: { version: RiskMatrixVersionView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: zoneOf(version) });
  const { definition } = version;
  return (
    <Card>
      <div className="mb-4">
        <VersionStatusBadge status={version.status} />
      </div>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Item label={t('riskMatrices.fields.dimensions')}>
          {t('riskMatrices.fields.dimensionsValue', {
            likelihood: definition.likelihood.length,
            severity: definition.severity.length,
            levels: definition.levels.length,
          })}
        </Item>
        <Item label={t('riskMatrices.fields.createdBy')}>
          {t('riskMatrices.fields.byOn', {
            email: version.createdBy ?? '—',
            date: date(version.createdAt),
          })}
        </Item>
        {version.publishedAt ? (
          <Item label={t('riskMatrices.fields.publishedAt')}>{date(version.publishedAt)}</Item>
        ) : null}
        {version.retiredAt ? (
          <Item label={t('riskMatrices.fields.retiredAt')}>{date(version.retiredAt)}</Item>
        ) : null}
      </dl>
    </Card>
  );
}

/** What publication still needs, in words. */
function GapsNotice({ version }: { version: RiskMatrixVersionView }) {
  const { t } = useTranslation();
  if (version.status !== 'DRAFT' || version.gaps.length === 0) return null;
  const describe = (gap: RiskMatrixGap) =>
    gap.kind === 'cell'
      ? t('riskMatrices.gaps.cell', { likelihood: gap.likelihood, severity: gap.severity })
      : t(`riskMatrices.gaps.${gap.part}`, {
          rank: gap.rank,
          language: t(`riskMatrices.languages.${gap.locale}`),
        });
  const shown = version.gaps.slice(0, GAPS_SHOWN);
  return (
    <Card title={t('riskMatrices.gaps.title')}>
      <p className="mb-2">{t('riskMatrices.gaps.intro', { count: version.gaps.length })}</p>
      <ul className="list-disc pl-5">
        {shown.map((gap) => (
          <li key={JSON.stringify(gap)}>{describe(gap)}</li>
        ))}
      </ul>
      {version.gaps.length > shown.length ? (
        <p className="mt-2">
          {t('riskMatrices.gaps.more', { count: version.gaps.length - shown.length })}
        </p>
      ) : null}
    </Card>
  );
}

function ActionsCard({ version }: { version: RiskMatrixVersionView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<RiskMatrixAction | null>(null);
  if (version.availableActions.length === 0) return null;
  return (
    <Card title={t('riskMatrices.actions.title')}>
      <div className="flex flex-wrap gap-3">
        {version.availableActions.map((item) => (
          <Button
            key={item}
            variant={item === 'retire' ? 'secondary' : 'primary'}
            onClick={() => setTransition(item)}
          >
            {t(`riskMatrices.actions.${item}.label`)}
          </Button>
        ))}
      </div>
      {transition ? (
        <TransitionDialog
          version={version}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
    </Card>
  );
}

function TransitionDialog({
  version,
  transition,
  onClose,
}: {
  version: RiskMatrixVersionView;
  transition: RiskMatrixAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const updated = useVersionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const needsReason = RISK_MATRIX_ACTIONS_REQUIRING_REASON.includes(transition);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: version.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return applyVersionTransition(
        version.matrixId,
        version.id,
        body,
        keys.keyFor(['transition', version.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
      onClose();
    },
  });
  return (
    <Dialog
      open
      title={t(`riskMatrices.actions.${transition}.title`, { number: version.number })}
      description={t(`riskMatrices.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('riskMatrices.cancel')}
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
            {t(`riskMatrices.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      {needsReason ? (
        <TextAreaField
          label={t('riskMatrices.actions.retire.reason')}
          value={reason}
          rows={4}
          maxLength={REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('riskMatrices.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {apply.error ? (
          <Notice tone="danger">{describeRiskMatrixError(apply.error, t)}</Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ reading

function ScaleList({ title, steps }: { title: string; steps: readonly RiskScaleStep[] }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  return (
    <div>
      <h3 className="mb-2 font-semibold">{title}</h3>
      <ol className="flex flex-col gap-1">
        {steps.map((step, index) => (
          <li key={index}>
            <span className="font-mono text-fg-muted">{index + 1}</span>{' '}
            {labelIn(step.labels, locale, t('riskMatrices.grid.untitledStep', { rank: index + 1 }))}
          </li>
        ))}
      </ol>
    </div>
  );
}

function ReadOnly({ definition }: { definition: RiskMatrixDefinition }) {
  const { t } = useTranslation();
  return (
    <>
      <Card title={t('riskMatrices.editor.scales')}>
        <div className="grid gap-6 sm:grid-cols-2">
          <ScaleList title={t('riskMatrices.grid.likelihood')} steps={definition.likelihood} />
          <ScaleList title={t('riskMatrices.grid.severity')} steps={definition.severity} />
        </div>
      </Card>
      <Card title={t('riskMatrices.editor.levels')}>
        <LevelLegend levels={definition.levels} />
      </Card>
      <Card title={t('riskMatrices.editor.grid')}>
        <MatrixGrid definition={definition} />
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ editing

type ScalePart = 'likelihood' | 'severity';

const blankLabels = (): DraftLabels =>
  Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, ''])) as DraftLabels;

/** Resizes a scale, and the grid with it: new cells open, removed ones dropped. */
function resize(definition: RiskMatrixDefinition, part: ScalePart, size: number) {
  const steps = definition[part].slice(0, size);
  while (steps.length < size) steps.push({ labels: blankLabels() });
  const severitySize = part === 'severity' ? size : definition.severity.length;
  const likelihoodSize = part === 'likelihood' ? size : definition.likelihood.length;
  const grid = Array.from({ length: likelihoodSize }, (_, l) =>
    Array.from({ length: severitySize }, (_, s) => definition.grid[l]?.[s] ?? null),
  );
  return { ...definition, [part]: steps, grid };
}

/** Problems of the levels the server would refuse, by index. */
function codeErrors(levels: readonly RiskLevel[]): Map<number, 'pattern' | 'duplicate'> {
  const errors = new Map<number, 'pattern' | 'duplicate'>();
  levels.forEach((level, index) => {
    if (!CODE_PATTERN.test(level.code)) errors.set(index, 'pattern');
    else if (levels.findIndex((other) => other.code === level.code) !== index) {
      errors.set(index, 'duplicate');
    }
  });
  return errors;
}

function DraftEditor({ version }: { version: RiskMatrixVersionView }) {
  const { t } = useTranslation();
  const updated = useVersionUpdated();
  const keys = useRef(new IdempotencyKeys()).current;
  const initial = version.definition;
  const [definition, setDefinition] = useState(initial);
  const dirty = JSON.stringify(definition) !== JSON.stringify(initial);
  const { blocker } = useUnsavedChangesWarning(dirty);
  const errors = codeErrors(definition.levels);
  const save = useMutation({
    mutationFn: () => {
      const body = { version: version.version, definition };
      return updateDraft(version.matrixId, version.id, body, keys.keyFor(['save', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      updated(result);
    },
  });

  const setLabel = (part: ScalePart, index: number, locale: string, value: string) =>
    setDefinition((before) => ({
      ...before,
      [part]: before[part].map((step, i) =>
        i === index ? { labels: { ...step.labels, [locale]: value } } : step,
      ),
    }));
  const setLevel = (index: number, change: Partial<RiskLevel>) =>
    setDefinition((before) => {
      const previous = before.levels[index];
      const levels = before.levels.map((level, i) =>
        i === index ? { ...level, ...change } : level,
      );
      // Renaming a level keeps the cells that used it.
      const grid =
        change.code !== undefined && previous
          ? before.grid.map((row) =>
              row.map((cell) => (cell === previous.code ? (change.code ?? null) : cell)),
            )
          : before.grid;
      return { ...before, levels, grid };
    });
  const removeLevel = (index: number) =>
    setDefinition((before) => {
      const removed = before.levels[index]?.code;
      return {
        ...before,
        levels: before.levels.filter((_, i) => i !== index),
        grid: before.grid.map((row) => row.map((cell) => (cell === removed ? null : cell))),
      };
    });
  const addLevel = () =>
    setDefinition((before) => {
      let n = before.levels.length + 1;
      while (before.levels.some((level) => level.code === `LEVEL_${String(n)}`)) n += 1;
      const level: RiskLevel = {
        code: `LEVEL_${String(n)}`,
        labels: blankLabels(),
        color: 'purple',
        requiresMeasures: true,
      };
      return { ...before, levels: [...before.levels, level] };
    });
  const setCell = (likelihood: number, severity: number, code: string | null) =>
    setDefinition((before) => ({
      ...before,
      grid: before.grid.map((row, l) =>
        l === likelihood - 1 ? row.map((cell, s) => (s === severity - 1 ? code : cell)) : row,
      ),
    }));

  const sizes = (min: number, max: number) =>
    Array.from({ length: max - min + 1 }, (_, index) => index + min);
  const scale = (part: ScalePart) => (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 font-semibold">{t(`riskMatrices.grid.${part}`)}</legend>
      <SelectField
        label={t('riskMatrices.editor.steps')}
        value={String(definition[part].length)}
        disabled={save.isPending}
        onChange={(event) =>
          setDefinition((before) => resize(before, part, Number(event.target.value)))
        }
      >
        {sizes(RISK_SCALE_MIN, RISK_SCALE_MAX).map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </SelectField>
      {definition[part].map((step, index) => (
        <div key={index} className="grid gap-3 sm:grid-cols-2">
          {SUPPORTED_LOCALES.map((locale) => (
            <TextField
              key={locale}
              label={t('riskMatrices.editor.stepLabel', {
                rank: index + 1,
                language: t(`riskMatrices.languages.${locale}`),
              })}
              value={step.labels[locale]}
              maxLength={120}
              disabled={save.isPending}
              onChange={(event) => setLabel(part, index, locale, event.target.value)}
            />
          ))}
        </div>
      ))}
    </fieldset>
  );

  return (
    <>
      <UnsavedChangesDialog blocker={blocker} />
      <Card title={t('riskMatrices.editor.scales')}>
        <p className="mb-4 text-fg-muted">{t('riskMatrices.editor.scalesHint')}</p>
        <div className="grid gap-8 lg:grid-cols-2">
          {scale('likelihood')}
          {scale('severity')}
        </div>
      </Card>
      <Card title={t('riskMatrices.editor.levels')}>
        <p className="mb-4 text-fg-muted">{t('riskMatrices.editor.levelsHint')}</p>
        <ol className="flex flex-col gap-6">
          {definition.levels.map((level, index) => {
            const error = errors.get(index);
            return (
              <li key={index} className="flex flex-col gap-3 border-b border-line pb-6">
                <p className="font-semibold">
                  {t('riskMatrices.editor.levelNumber', { rank: index + 1 })}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextField
                    label={t('riskMatrices.editor.code')}
                    value={level.code}
                    maxLength={32}
                    disabled={save.isPending}
                    error={error ? t(`riskMatrices.editor.codeErrors.${error}`) : undefined}
                    onChange={(event) =>
                      setLevel(index, { code: event.target.value.toUpperCase() })
                    }
                  />
                  <SelectField
                    label={t('riskMatrices.editor.color')}
                    value={level.color}
                    disabled={save.isPending}
                    onChange={(event) =>
                      setLevel(index, { color: event.target.value as RiskLevelColor })
                    }
                  >
                    {RISK_LEVEL_COLORS.map((color) => (
                      <option key={color} value={color}>
                        {t(`riskMatrices.colors.${color}`)}
                      </option>
                    ))}
                  </SelectField>
                  {SUPPORTED_LOCALES.map((locale) => (
                    <TextField
                      key={locale}
                      label={t('riskMatrices.editor.levelLabel', {
                        language: t(`riskMatrices.languages.${locale}`),
                      })}
                      value={level.labels[locale]}
                      maxLength={120}
                      disabled={save.isPending}
                      onChange={(event) =>
                        setLevel(index, {
                          labels: { ...level.labels, [locale]: event.target.value },
                        })
                      }
                    />
                  ))}
                </div>
                <Checkbox
                  label={t('riskMatrices.editor.requiresMeasures')}
                  description={t('riskMatrices.editor.requiresMeasuresHint')}
                  checked={level.requiresMeasures}
                  disabled={save.isPending}
                  onChange={(event) => setLevel(index, { requiresMeasures: event.target.checked })}
                />
                <div>
                  <Button
                    variant="secondary"
                    disabled={save.isPending || definition.levels.length <= RISK_LEVELS_MIN}
                    onClick={() => removeLevel(index)}
                  >
                    {t('riskMatrices.editor.removeLevel', { rank: index + 1 })}
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
        <div className="mt-4">
          <Button
            variant="secondary"
            disabled={save.isPending || definition.levels.length >= RISK_LEVELS_MAX}
            onClick={addLevel}
          >
            {t('riskMatrices.editor.addLevel')}
          </Button>
        </div>
      </Card>
      <Card title={t('riskMatrices.editor.grid')}>
        <p className="mb-4 text-fg-muted">{t('riskMatrices.editor.gridHint')}</p>
        <MatrixGrid definition={definition} onCellChange={setCell} disabled={save.isPending} />
      </Card>
      <div className="flex flex-col gap-3">
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeRiskMatrixError(save.error, t)}</Notice>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            loading={save.isPending}
            disabled={!dirty || errors.size > 0}
            onClick={() => save.mutate()}
          >
            {t('riskMatrices.editor.save')}
          </Button>
          <p className="text-sm text-fg-muted" aria-live="polite">
            {dirty ? t('riskMatrices.editor.unsaved') : t('riskMatrices.editor.saved')}
          </p>
        </div>
      </div>
    </>
  );
}
