import {
  KPI_CODE_PATTERN,
  KPI_FACTOR_MAX,
  KPI_FORMULAS,
  KPI_KINDS,
  KPI_POPULATIONS,
  type KpiDefinitionContent,
  kpiDefinitionContentSchema,
  kpiDefinitionGaps,
  type KpiFormula,
  type KpiKind,
  type KpiMeasure,
  type KpiPopulation,
  PERIOD_PATTERN,
  qualificationTypeCodeSchema,
  SPILL_MEDIA,
  SPILL_UNITS,
  type SpillMedium,
  type SpillUnit,
} from '@qhse/shared';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { Button, Checkbox, Notice, SelectField, TextField } from '../../components/ui';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import {
  FORMULA_LABELS,
  GAP_LABELS,
  KIND_LABELS,
  POPULATION_LABELS,
  SOURCE_LABELS,
} from './labels';

/** What a numerator or a percentage's denominator can measure: worked hours are a rate's only. */
const COUNT_SOURCES = [
  'INCIDENTS',
  'ACTIONS_DUE',
  'INSPECTIONS_PLANNED',
  'WASTE_PRODUCED',
  'SPILLS',
  'SPILLED_QUANTITY',
  'EMISSION_READINGS',
  'CONSUMPTION',
] as const;
type CountSource = (typeof COUNT_SOURCES)[number];

interface MeasureDraft {
  source: CountSource;
  eventTypes: string;
  severities: string;
  /** `completedOnTime` of actions, `completed` of inspections, `exceededOnly` of readings. */
  done: boolean;
  /** Waste type or consumption item code. */
  code: string;
  media: SpillMedium[];
  unit: SpillUnit;
  parameters: string;
}

interface Draft {
  code: string;
  effectiveFrom: string;
  nameFr: string;
  nameEn: string;
  unitFr: string;
  unitEn: string;
  kind: KpiKind;
  formula: KpiFormula;
  numerator: MeasureDraft;
  denominator: MeasureDraft;
  population: KpiPopulation;
  factor: string;
  decimals: string;
}

const EMPTY_MEASURE: MeasureDraft = {
  source: 'INCIDENTS',
  eventTypes: '',
  severities: '',
  done: false,
  code: '',
  media: [],
  unit: 'L',
  parameters: '',
};

function measureDraft(measure: KpiMeasure | null | undefined): MeasureDraft {
  switch (measure?.source) {
    case 'INCIDENTS':
      return {
        ...EMPTY_MEASURE,
        eventTypes: measure.eventTypes.join(', '),
        severities: measure.severities.join(', '),
      };
    case 'ACTIONS_DUE':
      return { ...EMPTY_MEASURE, source: 'ACTIONS_DUE', done: measure.completedOnTime };
    case 'INSPECTIONS_PLANNED':
      return { ...EMPTY_MEASURE, source: 'INSPECTIONS_PLANNED', done: measure.completed };
    case 'WASTE_PRODUCED':
      return { ...EMPTY_MEASURE, source: 'WASTE_PRODUCED', code: measure.wasteType };
    case 'SPILLS':
      return { ...EMPTY_MEASURE, source: 'SPILLS', media: [...measure.media] };
    case 'SPILLED_QUANTITY':
      return {
        ...EMPTY_MEASURE,
        source: 'SPILLED_QUANTITY',
        unit: measure.unit,
        media: [...measure.media],
      };
    case 'EMISSION_READINGS':
      return {
        ...EMPTY_MEASURE,
        source: 'EMISSION_READINGS',
        parameters: measure.parameters.join(', '),
        done: measure.exceededOnly,
      };
    case 'CONSUMPTION':
      return { ...EMPTY_MEASURE, source: 'CONSUMPTION', code: measure.item };
    default:
      return EMPTY_MEASURE;
  }
}

function draftOf(content: KpiDefinitionContent | undefined, effectiveFrom: string): Draft {
  return {
    code: '',
    effectiveFrom,
    nameFr: content?.name.fr ?? '',
    nameEn: content?.name.en ?? '',
    unitFr: content?.unit.fr ?? '',
    unitEn: content?.unit.en ?? '',
    kind: content?.kind ?? 'LAGGING',
    formula: content?.formula ?? 'RATE',
    numerator: measureDraft(content?.numerator),
    denominator: measureDraft(content?.formula === 'PERCENTAGE' ? content.denominator : null),
    population:
      content?.denominator?.source === 'WORKED_HOURS' ? content.denominator.population : 'ALL',
    // No default factor: the organisation chooses it.
    factor: content?.factor ? String(content.factor) : '',
    decimals: String(content?.decimals ?? 2),
  };
}

/** Classification codes typed by a person: commas or spaces between them, any case. */
export function parseCodes(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((code) => code.trim().toUpperCase())
        .filter((code) => code !== ''),
    ),
  ];
}

function measureOf(draft: MeasureDraft): KpiMeasure {
  switch (draft.source) {
    case 'INCIDENTS':
      return {
        source: 'INCIDENTS',
        eventTypes: parseCodes(draft.eventTypes),
        severities: parseCodes(draft.severities),
      };
    case 'ACTIONS_DUE':
      return { source: 'ACTIONS_DUE', completedOnTime: draft.done };
    case 'INSPECTIONS_PLANNED':
      return { source: 'INSPECTIONS_PLANNED', completed: draft.done };
    case 'WASTE_PRODUCED':
      return { source: 'WASTE_PRODUCED', wasteType: draft.code.trim().toUpperCase() };
    case 'SPILLS':
      return { source: 'SPILLS', media: orderedMedia(draft.media) };
    case 'SPILLED_QUANTITY':
      return { source: 'SPILLED_QUANTITY', unit: draft.unit, media: orderedMedia(draft.media) };
    case 'EMISSION_READINGS':
      return {
        source: 'EMISSION_READINGS',
        parameters: parseCodes(draft.parameters),
        exceededOnly: draft.done,
      };
    case 'CONSUMPTION':
      return { source: 'CONSUMPTION', item: draft.code.trim().toUpperCase() };
  }
}

function orderedMedia(media: SpillMedium[]): SpillMedium[] {
  return SPILL_MEDIA.filter((medium) => media.includes(medium));
}

/** The code a waste or consumption measure names, if it is not a valid one. */
function codeMissing(draft: MeasureDraft): boolean {
  return (
    (draft.source === 'WASTE_PRODUCED' || draft.source === 'CONSUMPTION') &&
    !qualificationTypeCodeSchema.safeParse(draft.code.trim().toUpperCase()).success
  );
}

/** Whole number typed with optional spaces between thousands; `null` if not one. */
function parseWhole(text: string): number | null {
  const compact = text.replace(/[\s\u00a0\u202f]/g, '');
  return /^\d+$/.test(compact) ? Number(compact) : null;
}

/** The content the draft describes; the factor and denominator follow the formula. */
export function contentOf(draft: Draft): KpiDefinitionContent {
  return {
    name: { fr: draft.nameFr.trim(), en: draft.nameEn.trim() },
    unit: { fr: draft.unitFr.trim(), en: draft.unitEn.trim() },
    kind: draft.kind,
    formula: draft.formula,
    numerator: measureOf(draft.numerator),
    denominator:
      draft.formula === 'RATE'
        ? { source: 'WORKED_HOURS', population: draft.population }
        : draft.formula === 'PERCENTAGE'
          ? measureOf(draft.denominator)
          : null,
    factor: draft.formula === 'RATE' ? parseWhole(draft.factor) : null,
    decimals: parseWhole(draft.decimals) ?? 0,
  };
}

export interface DefinitionFormValues {
  code: string;
  effectiveFrom: string;
  content: KpiDefinitionContent;
}

interface DefinitionFormProps {
  /** `create` asks for the code; `version` keeps it. */
  mode: 'create' | 'version';
  initial?: KpiDefinitionContent;
  effectiveFrom: string;
  /** A version applies no earlier than the previous one. */
  minEffectiveFrom?: string;
  pending: boolean;
  error?: string;
  onSubmit: (values: DefinitionFormValues) => void;
  onCancel?: () => void;
  /** Set once saved: the input is no longer unsaved. */
  saved?: boolean;
}

/** The fields of a definition, for a new indicator or a new version of one. */
export function DefinitionForm({
  mode,
  initial,
  effectiveFrom,
  minEffectiveFrom,
  pending,
  error,
  onSubmit,
  onCancel,
  saved = false,
}: DefinitionFormProps) {
  const { t } = useTranslation();
  const [baseline] = useState(() => draftOf(initial, effectiveFrom));
  const [draft, setDraft] = useState(baseline);
  const [shown, setShown] = useState(false);
  const dirty = !saved && JSON.stringify(draft) !== JSON.stringify(baseline);
  const { blocker } = useUnsavedChangesWarning(dirty);
  const set = (patch: Partial<Draft>) => setDraft((before) => ({ ...before, ...patch }));

  const content = contentOf(draft);
  const code = draft.code.trim().toUpperCase();
  const factor = parseWhole(draft.factor);
  const decimals = parseWhole(draft.decimals);
  const errors = {
    code: mode === 'create' && !KPI_CODE_PATTERN.test(code) ? t('kpi.form.codeInvalid') : undefined,
    effectiveFrom: !PERIOD_PATTERN.test(draft.effectiveFrom)
      ? t('kpi.form.effectiveFromInvalid')
      : minEffectiveFrom && draft.effectiveFrom < minEffectiveFrom
        ? t('kpi.form.effectiveFromBefore')
        : undefined,
    nameFr: content.name.fr ? undefined : t('kpi.form.required'),
    nameEn: content.name.en ? undefined : t('kpi.form.required'),
    unitFr: content.unit.fr ? undefined : t('kpi.form.required'),
    unitEn: content.unit.en ? undefined : t('kpi.form.required'),
    factor:
      draft.formula === 'RATE' && (factor === null || factor < 1 || factor > KPI_FACTOR_MAX)
        ? t('kpi.form.factorInvalid')
        : undefined,
    decimals: decimals === null || decimals > 4 ? t('kpi.form.decimalsInvalid') : undefined,
    numeratorCode: codeMissing(draft.numerator) ? t('kpi.form.codeRequired') : undefined,
    denominatorCode:
      draft.formula === 'PERCENTAGE' && codeMissing(draft.denominator)
        ? t('kpi.form.codeRequired')
        : undefined,
  };
  const gaps = kpiDefinitionGaps(content).filter((gap) => gap !== 'rate_needs_factor');
  const invalid =
    Object.values(errors).some((message) => message !== undefined) ||
    gaps.length > 0 ||
    !kpiDefinitionContentSchema.safeParse(content).success;
  const shownError = (message: string | undefined) => (shown ? message : undefined);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setShown(true);
    if (invalid) return;
    onSubmit({ code, effectiveFrom: draft.effectiveFrom, content });
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <UnsavedChangesDialog blocker={blocker} />
      <div className="grid gap-4 sm:grid-cols-2">
        {mode === 'create' ? (
          <TextField
            label={t('kpi.form.code')}
            hint={t('kpi.form.codeHint')}
            value={draft.code}
            maxLength={32}
            autoCapitalize="characters"
            required
            onChange={(event) => set({ code: event.target.value })}
            error={shownError(errors.code)}
          />
        ) : null}
        <TextField
          type="month"
          label={t('kpi.form.effectiveFrom')}
          hint={t('kpi.form.effectiveFromHint')}
          value={draft.effectiveFrom}
          min={minEffectiveFrom}
          required
          onChange={(event) => set({ effectiveFrom: event.target.value })}
          error={shownError(errors.effectiveFrom)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('kpi.form.nameFr')}
          value={draft.nameFr}
          maxLength={120}
          required
          onChange={(event) => set({ nameFr: event.target.value })}
          error={shownError(errors.nameFr)}
        />
        <TextField
          label={t('kpi.form.nameEn')}
          value={draft.nameEn}
          maxLength={120}
          required
          onChange={(event) => set({ nameEn: event.target.value })}
          error={shownError(errors.nameEn)}
        />
        <TextField
          label={t('kpi.form.unitFr')}
          value={draft.unitFr}
          maxLength={120}
          required
          onChange={(event) => set({ unitFr: event.target.value })}
          error={shownError(errors.unitFr)}
        />
        <TextField
          label={t('kpi.form.unitEn')}
          value={draft.unitEn}
          maxLength={120}
          required
          onChange={(event) => set({ unitEn: event.target.value })}
          error={shownError(errors.unitEn)}
        />
        <SelectField
          label={t('kpi.form.kind')}
          value={draft.kind}
          onChange={(event) => set({ kind: event.target.value as KpiKind })}
        >
          {KPI_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(KIND_LABELS[kind])}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('kpi.form.formula')}
          hint={t(`kpi.formulaHint.${draft.formula}`)}
          value={draft.formula}
          onChange={(event) => set({ formula: event.target.value as KpiFormula })}
        >
          {KPI_FORMULAS.map((formula) => (
            <option key={formula} value={formula}>
              {t(FORMULA_LABELS[formula])}
            </option>
          ))}
        </SelectField>
      </div>
      <MeasureFields
        legend={t('kpi.numerator')}
        draft={draft.numerator}
        codeError={shownError(errors.numeratorCode)}
        onChange={(numerator) => set({ numerator })}
      />
      {draft.formula === 'PERCENTAGE' ? (
        <MeasureFields
          legend={t('kpi.denominator')}
          draft={draft.denominator}
          codeError={shownError(errors.denominatorCode)}
          onChange={(denominator) => set({ denominator })}
        />
      ) : null}
      {draft.formula === 'RATE' ? (
        <fieldset className="grid gap-4 rounded-card border border-line p-4 sm:grid-cols-2">
          <legend className="px-1 font-semibold text-fg">{t('kpi.denominator')}</legend>
          <SelectField
            label={t('kpi.form.population')}
            value={draft.population}
            onChange={(event) => set({ population: event.target.value as KpiPopulation })}
          >
            {KPI_POPULATIONS.map((population) => (
              <option key={population} value={population}>
                {t(POPULATION_LABELS[population])}
              </option>
            ))}
          </SelectField>
          <TextField
            label={t('kpi.form.factor')}
            hint={t('kpi.form.factorHint')}
            inputMode="numeric"
            value={draft.factor}
            required
            onChange={(event) => set({ factor: event.target.value })}
            error={shownError(errors.factor)}
          />
        </fieldset>
      ) : null}
      <TextField
        label={t('kpi.form.decimals')}
        inputMode="numeric"
        value={draft.decimals}
        fieldClassName="sm:max-w-48"
        onChange={(event) => set({ decimals: event.target.value })}
        error={shownError(errors.decimals)}
      />
      {shown && gaps.length > 0 ? (
        <Notice tone="danger">{gaps.map((gap) => t(GAP_LABELS[gap])).join(' ')}</Notice>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>
          {mode === 'create' ? t('kpi.form.create') : t('kpi.form.saveVersion')}
        </Button>
        {onCancel ? (
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t('kpi.form.cancel')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function MeasureFields({
  legend,
  draft,
  codeError,
  onChange,
}: {
  legend: string;
  draft: MeasureDraft;
  codeError: string | undefined;
  onChange: (draft: MeasureDraft) => void;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<MeasureDraft>) => onChange({ ...draft, ...patch });
  const mediaFields = (
    <fieldset className="flex flex-col gap-2 sm:col-span-2">
      <legend className="mb-1 text-sm font-medium text-fg">{t('kpi.form.media')}</legend>
      {SPILL_MEDIA.map((medium) => (
        <Checkbox
          key={medium}
          label={t(`spills.media.${medium}`)}
          checked={draft.media.includes(medium)}
          onChange={(event) =>
            set({
              media: event.target.checked
                ? [...draft.media, medium]
                : draft.media.filter((other) => other !== medium),
            })
          }
        />
      ))}
    </fieldset>
  );
  return (
    <fieldset className="grid gap-4 rounded-card border border-line p-4 sm:grid-cols-2">
      <legend className="px-1 font-semibold text-fg">{legend}</legend>
      <SelectField
        label={t('kpi.form.source')}
        value={draft.source}
        onChange={(event) => set({ source: event.target.value as CountSource })}
      >
        {COUNT_SOURCES.map((source) => (
          <option key={source} value={source}>
            {t(SOURCE_LABELS[source])}
          </option>
        ))}
      </SelectField>
      {draft.source === 'INCIDENTS' ? (
        <>
          <TextField
            label={t('kpi.form.eventTypes')}
            hint={t('kpi.form.codesHint')}
            value={draft.eventTypes}
            onChange={(event) => set({ eventTypes: event.target.value })}
          />
          <TextField
            label={t('kpi.form.severities')}
            hint={t('kpi.form.codesHint')}
            value={draft.severities}
            onChange={(event) => set({ severities: event.target.value })}
          />
        </>
      ) : null}
      {draft.source === 'ACTIONS_DUE' || draft.source === 'INSPECTIONS_PLANNED' ? (
        <Checkbox
          label={
            draft.source === 'ACTIONS_DUE' ? t('kpi.form.completedOnTime') : t('kpi.form.completed')
          }
          checked={draft.done}
          onChange={(event) => set({ done: event.target.checked })}
        />
      ) : null}
      {draft.source === 'WASTE_PRODUCED' || draft.source === 'CONSUMPTION' ? (
        <TextField
          label={draft.source === 'WASTE_PRODUCED' ? t('kpi.form.wasteType') : t('kpi.form.item')}
          hint={
            draft.source === 'WASTE_PRODUCED' ? t('kpi.form.wasteTypeHint') : t('kpi.form.itemHint')
          }
          value={draft.code}
          maxLength={32}
          autoCapitalize="characters"
          required
          onChange={(event) => set({ code: event.target.value })}
          error={codeError}
        />
      ) : null}
      {draft.source === 'SPILLED_QUANTITY' ? (
        <SelectField
          label={t('kpi.form.unit')}
          hint={t('kpi.form.unitHint')}
          value={draft.unit}
          onChange={(event) => set({ unit: event.target.value as SpillUnit })}
        >
          {SPILL_UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {t(`spills.units.${unit}`)}
            </option>
          ))}
        </SelectField>
      ) : null}
      {draft.source === 'SPILLS' || draft.source === 'SPILLED_QUANTITY' ? mediaFields : null}
      {draft.source === 'EMISSION_READINGS' ? (
        <>
          <TextField
            label={t('kpi.form.parameters')}
            hint={t('kpi.form.parametersHint')}
            value={draft.parameters}
            onChange={(event) => set({ parameters: event.target.value })}
          />
          <Checkbox
            label={t('kpi.form.exceededOnly')}
            checked={draft.done}
            onChange={(event) => set({ done: event.target.checked })}
          />
        </>
      ) : null}
    </fieldset>
  );
}
