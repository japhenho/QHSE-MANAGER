import type { SpillMedium, SpillStatus, SpillUnit } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { formatWasteQuantity } from '../waste/format';

const STATUS_TONES = {
  DECLARED: 'danger',
  CONTAINED: 'warning',
  CLEANED: 'info',
  CLOSED: 'success',
} as const satisfies Record<SpillStatus, StatusTone>;

export function SpillStatusBadge({ status }: { status: SpillStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`spills.statuses.${status}`)}</Badge>;
}

/** Media reached, written out. */
export function SpillMedia({ media }: { media: readonly SpillMedium[] }) {
  const { t } = useTranslation();
  return <>{media.map((medium) => t(`spills.media.${medium}`)).join(', ')}</>;
}

/** A quantity, exact as entered, with its unit. */
export function SpillQuantity({ quantity, unit }: { quantity: string; unit: SpillUnit }) {
  const { t } = useTranslation();
  return (
    <span className="whitespace-nowrap tabular-nums">
      {t('spills.quantity', {
        quantity: formatWasteQuantity(quantity, getCurrentLocale()),
        unit: t(`spills.units.${unit}`),
      })}
    </span>
  );
}
