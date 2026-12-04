import type {
  DraftLabels,
  Locale,
  RiskLevel,
  RiskLevelColor,
  RiskMatrixDefinition,
} from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { getCurrentLocale } from '../../i18n';

/** Each colour of the closed palette, as design tokens (src/styles/index.css). */
export const LEVEL_CLASSES: Record<RiskLevelColor, string> = {
  green: 'border-risk-green bg-risk-green-surface text-risk-green-fg',
  yellow: 'border-risk-yellow bg-risk-yellow-surface text-risk-yellow-fg',
  orange: 'border-risk-orange bg-risk-orange-surface text-risk-orange-fg',
  red: 'border-risk-red bg-risk-red-surface text-risk-red-fg',
  purple: 'border-risk-purple bg-risk-purple-surface text-risk-purple-fg',
};

/** A label in the reading language, else in another one, else a placeholder. */
export function labelIn(labels: DraftLabels, locale: Locale, fallback: string): string {
  const own = labels[locale].trim();
  if (own) return own;
  const other = Object.values(labels).find((value) => value.trim() !== '');
  return other?.trim() ?? fallback;
}

interface MatrixGridProps {
  definition: RiskMatrixDefinition;
  /** Given: each cell is a choice of level (draft editor). */
  onCellChange?: (likelihood: number, severity: number, code: string | null) => void;
  disabled?: boolean;
}

/**
 * The grid: likelihood in rows, the highest at the top; severity in columns. Every cell
 * shows its level's label: colour is never the only signal.
 */
export function MatrixGrid({ definition, onCellChange, disabled }: MatrixGridProps) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const levels = new Map(definition.levels.map((level) => [level.code, level]));
  const step = (labels: DraftLabels, rank: number) =>
    labelIn(labels, locale, t('riskMatrices.grid.untitledStep', { rank }));
  const rows = definition.likelihood.map((_, index) => index).reverse();
  return (
    // `relative`: the screen-reader labels of the cells (absolutely positioned) stay inside
    // the scrolling box instead of widening the page on a phone.
    <div className="relative overflow-x-auto">
      <table className="border-separate border-spacing-1 text-sm">
        <caption className="mb-2 text-left text-fg-muted">{t('riskMatrices.grid.caption')}</caption>
        <thead>
          <tr>
            <th scope="col" className="p-2 text-left align-bottom text-fg-muted">
              <span className="block">{t('riskMatrices.grid.likelihood')}</span>
              <span className="block">↓ {t('riskMatrices.grid.severity')} →</span>
            </th>
            {definition.severity.map((item, s) => (
              <th key={s} scope="col" className="min-w-28 p-2 text-left align-bottom font-medium">
                <span className="block font-mono text-fg-muted">{s + 1}</span>
                {step(item.labels, s + 1)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => {
            const likelihood = definition.likelihood[l];
            if (!likelihood) return null;
            const rowLabel = step(likelihood.labels, l + 1);
            return (
              <tr key={l}>
                <th scope="row" className="min-w-28 p-2 text-left font-medium">
                  <span className="block font-mono text-fg-muted">{l + 1}</span>
                  {rowLabel}
                </th>
                {definition.severity.map((severity, s) => {
                  const code = definition.grid[l]?.[s] ?? null;
                  const level = code === null ? undefined : levels.get(code);
                  const colour = level
                    ? LEVEL_CLASSES[level.color]
                    : 'border-line bg-surface-sunken';
                  const name = t('riskMatrices.grid.cell', {
                    likelihood: l + 1,
                    severity: s + 1,
                  });
                  return (
                    <td key={s} className={`rounded-control border-2 p-1 ${colour}`}>
                      {onCellChange ? (
                        <select
                          aria-label={name}
                          value={code ?? ''}
                          disabled={disabled}
                          onChange={(event) =>
                            onCellChange(l + 1, s + 1, event.target.value || null)
                          }
                          className="min-h-touch w-full rounded-control bg-transparent px-1 font-semibold"
                        >
                          <option value="">{t('riskMatrices.grid.open')}</option>
                          {definition.levels.map((option) => (
                            <option key={option.code} value={option.code}>
                              {levelName(option, locale)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="flex min-h-touch items-center px-2 font-semibold">
                          <span className="sr-only">{name} : </span>
                          {level ? levelName(level, locale) : t('riskMatrices.grid.open')}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function levelName(level: RiskLevel, locale: Locale): string {
  return labelIn(level.labels, locale, level.code);
}

/** The levels, lowest first, with their colour and whether they demand measures. */
export function LevelLegend({ levels }: { levels: readonly RiskLevel[] }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  return (
    <ul className="flex flex-col gap-2">
      {levels.map((level) => (
        <li key={level.code} className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex min-h-touch items-center rounded-control border-2 px-3 font-semibold ${LEVEL_CLASSES[level.color]}`}
          >
            {levelName(level, locale)}
          </span>
          <span className="font-mono text-sm text-fg-muted">{level.code}</span>
          <span className="text-sm">
            {level.requiresMeasures
              ? t('riskMatrices.levels.requiresMeasures')
              : t('riskMatrices.levels.noMeasures')}
          </span>
        </li>
      ))}
    </ul>
  );
}
