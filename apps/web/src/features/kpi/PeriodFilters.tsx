import { KPI_PERIOD_MAX_MONTHS, monthsBetween, PERIOD_PATTERN } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { SelectField, TextField } from '../../components/ui';
import { periodOf, shiftPeriod } from '../../lib/period';
import type { KpiResultsFilters } from './api';

/** The default period: from January to the last month ended. */
export function defaultPeriod(today: Date): { from: string; to: string } {
  const to = shiftPeriod(periodOf(today), 1);
  return { from: `${to.slice(0, 4)}-01`, to };
}

/** Why the period typed cannot be asked, or `undefined`. */
export function periodProblem(
  from: string,
  to: string,
): 'invalid' | 'order' | 'length' | undefined {
  if (!PERIOD_PATTERN.test(from) || !PERIOD_PATTERN.test(to)) return 'invalid';
  if (from > to) return 'order';
  return monthsBetween(from, to).length > KPI_PERIOD_MAX_MONTHS ? 'length' : undefined;
}

/** The period (from, to) and the site an indicator page or the dashboard is read on. */
export function PeriodFilters({
  filters,
  sites,
  problem,
  onChange,
}: {
  filters: KpiResultsFilters;
  /** The sites the caller may choose; "all" is the default. */
  sites: { id: string; code: string; name: string }[];
  problem: ReturnType<typeof periodProblem>;
  onChange: (patch: Partial<KpiResultsFilters>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="mb-6 grid gap-4 sm:grid-cols-3 lg:max-w-4xl">
      <TextField
        type="month"
        label={t('kpi.from')}
        value={filters.from}
        max={filters.to}
        onChange={(event) => onChange({ from: event.target.value })}
        error={
          problem === 'invalid' || problem === 'order' ? t(`kpi.period.${problem}`) : undefined
        }
      />
      <TextField
        type="month"
        label={t('kpi.to')}
        value={filters.to}
        min={filters.from}
        onChange={(event) => onChange({ to: event.target.value })}
        error={
          problem === 'length'
            ? t('kpi.period.length', { count: KPI_PERIOD_MAX_MONTHS })
            : undefined
        }
      />
      <SelectField
        label={t('kpi.site')}
        value={filters.siteId}
        onChange={(event) => onChange({ siteId: event.target.value })}
      >
        <option value="">{t('kpi.allSites', { count: sites.length })}</option>
        {sites.map((site) => (
          <option key={site.id} value={site.id}>
            {`${site.code} — ${site.name}`}
          </option>
        ))}
      </SelectField>
    </div>
  );
}
