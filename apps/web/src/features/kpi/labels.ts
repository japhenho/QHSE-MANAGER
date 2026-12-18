import {
  formatNumber,
  type KpiDefinitionContent,
  type KpiDefinitionGap,
  type KpiFormula,
  type KpiKind,
  type KpiMeasure,
  type KpiNotComputableReason,
  type KpiPopulation,
  type KpiSource,
  type Locale,
  type SpillMedium,
  type WorkedHoursCategory,
} from '@qhse/shared';
import type { TFunction } from 'i18next';

export const KIND_LABELS = {
  LEADING: 'kpi.kinds.LEADING',
  LAGGING: 'kpi.kinds.LAGGING',
} as const satisfies Record<KpiKind, string>;

export const FORMULA_LABELS = {
  COUNT: 'kpi.formulas.COUNT',
  RATE: 'kpi.formulas.RATE',
  PERCENTAGE: 'kpi.formulas.PERCENTAGE',
} as const satisfies Record<KpiFormula, string>;

export const SOURCE_LABELS = {
  INCIDENTS: 'kpi.sources.INCIDENTS',
  ACTIONS_DUE: 'kpi.sources.ACTIONS_DUE',
  INSPECTIONS_PLANNED: 'kpi.sources.INSPECTIONS_PLANNED',
  WORKED_HOURS: 'kpi.sources.WORKED_HOURS',
  WASTE_PRODUCED: 'kpi.sources.WASTE_PRODUCED',
  SPILLS: 'kpi.sources.SPILLS',
  SPILLED_QUANTITY: 'kpi.sources.SPILLED_QUANTITY',
  EMISSION_READINGS: 'kpi.sources.EMISSION_READINGS',
  CONSUMPTION: 'kpi.sources.CONSUMPTION',
} as const satisfies Record<KpiSource, string>;

export const POPULATION_LABELS = {
  ALL: 'kpi.populations.ALL',
  OWN_STAFF: 'kpi.populations.OWN_STAFF',
  CONTRACTORS: 'kpi.populations.CONTRACTORS',
} as const satisfies Record<KpiPopulation, string>;

export const CATEGORY_LABELS = {
  OWN_STAFF: 'kpi.populations.OWN_STAFF',
  CONTRACTORS: 'kpi.populations.CONTRACTORS',
} as const satisfies Record<WorkedHoursCategory, string>;

export const NOT_COMPUTABLE_LABELS = {
  no_version: 'kpi.notComputable.no_version',
  no_site: 'kpi.notComputable.no_site',
  future_period: 'kpi.notComputable.future_period',
  hours_missing: 'kpi.notComputable.hours_missing',
  denominator_zero: 'kpi.notComputable.denominator_zero',
  consumption_missing: 'kpi.notComputable.consumption_missing',
} as const satisfies Record<KpiNotComputableReason, string>;

export const GAP_LABELS = {
  count_with_denominator: 'kpi.gaps.count_with_denominator',
  count_with_factor: 'kpi.gaps.count_with_factor',
  hours_as_numerator: 'kpi.gaps.hours_as_numerator',
  rate_needs_hours: 'kpi.gaps.rate_needs_hours',
  rate_needs_factor: 'kpi.gaps.rate_needs_factor',
  percentage_needs_count: 'kpi.gaps.percentage_needs_count',
  percentage_with_factor: 'kpi.gaps.percentage_with_factor',
} as const satisfies Record<KpiDefinitionGap, string>;

/** A label in the reader's language, or in the other one when it is empty. */
export function localized(labels: Record<Locale, string>, locale: Locale): string {
  const own = labels[locale].trim();
  if (own) return own;
  return Object.values(labels).find((value) => value.trim() !== '') ?? '';
}

/** "12,00" with the decimals of the definition. */
export function formatKpiValue(
  value: number,
  content: Pick<KpiDefinitionContent, 'decimals'>,
  locale: string,
): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: content.decimals,
    maximumFractionDigits: content.decimals,
  }).format(value);
}

function mediaOf(media: readonly SpillMedium[], t: TFunction): string {
  return media.length > 0
    ? media.map((medium) => t(`spills.media.${medium}`)).join(', ')
    : t('kpi.measure.allMedia');
}

/** What a measure counts, in words: "Incidents — types : ACCIDENT ; gravités : toutes". */
export function describeMeasure(measure: KpiMeasure, t: TFunction): string {
  const source = t(SOURCE_LABELS[measure.source]);
  switch (measure.source) {
    case 'INCIDENTS': {
      const codes = (list: string[]) => (list.length > 0 ? list.join(', ') : t('kpi.measure.all'));
      return t('kpi.measure.incidents', {
        source,
        eventTypes: codes(measure.eventTypes),
        severities: codes(measure.severities),
      });
    }
    case 'ACTIONS_DUE':
      return measure.completedOnTime ? t('kpi.measure.actionsOnTime', { source }) : source;
    case 'INSPECTIONS_PLANNED':
      return measure.completed ? t('kpi.measure.inspectionsCompleted', { source }) : source;
    case 'WORKED_HOURS':
      return t('kpi.measure.hours', {
        source,
        population: t(POPULATION_LABELS[measure.population]),
      });
    case 'WASTE_PRODUCED':
      return t('kpi.measure.waste', { source, code: measure.wasteType });
    case 'SPILLS':
      return t('kpi.measure.spills', { source, media: mediaOf(measure.media, t) });
    case 'SPILLED_QUANTITY':
      return t('kpi.measure.spilledQuantity', {
        source,
        unit: t(`spills.units.${measure.unit}`),
        media: mediaOf(measure.media, t),
      });
    case 'EMISSION_READINGS':
      return t(measure.exceededOnly ? 'kpi.measure.readingsExceeded' : 'kpi.measure.readings', {
        source,
        parameters:
          measure.parameters.length > 0 ? measure.parameters.join(', ') : t('kpi.measure.all'),
      });
    case 'CONSUMPTION':
      return t('kpi.measure.consumption', { source, code: measure.item });
  }
}

/** How the value is obtained: "Nombre × 1 000 000 ÷ heures travaillées". */
export function describeFormula(content: KpiDefinitionContent, t: TFunction, locale: string) {
  switch (content.formula) {
    case 'COUNT':
      return t('kpi.formulaText.COUNT');
    case 'RATE':
      return t('kpi.formulaText.RATE', { factor: formatNumber(content.factor ?? 0, locale) });
    case 'PERCENTAGE':
      return t('kpi.formulaText.PERCENTAGE');
  }
}
