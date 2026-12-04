import type { RiskLevelView } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { getCurrentLocale } from '../../i18n';
import { LEVEL_CLASSES, levelName } from '../risk-matrices/MatrixGrid';

/** A level of risk: its colour and, always, its label. "Not assessed" when there is none. */
export function RiskLevelBadge({ level }: { level: RiskLevelView | null }) {
  const { t } = useTranslation();
  if (!level) return <span className="text-fg-muted">{t('risks.notAssessed')}</span>;
  return (
    <span
      className={`inline-flex items-center rounded-control border-2 px-2 py-0.5 text-sm font-semibold ${LEVEL_CLASSES[level.color]}`}
    >
      {levelName(level, getCurrentLocale())}
    </span>
  );
}
