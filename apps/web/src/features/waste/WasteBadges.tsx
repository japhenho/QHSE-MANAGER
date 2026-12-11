import type { WasteLotStatus, WasteManifestStatus, WasteUnit } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { formatWasteQuantity } from './format';

const STATUS_TONES = {
  IN_STOCK: 'info',
  REMOVED: 'success',
  CANCELLED: 'neutral',
} as const satisfies Record<WasteLotStatus, StatusTone>;

const MANIFEST_TONES = {
  DRAFT: 'neutral',
  REMOVED: 'info',
  RECEIVED: 'warning',
  CLOSED: 'success',
  CANCELLED: 'neutral',
} as const satisfies Record<WasteManifestStatus, StatusTone>;

export function WasteLotStatusBadge({ status }: { status: WasteLotStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`waste.statuses.${status}`)}</Badge>;
}

export function WasteManifestStatusBadge({ status }: { status: WasteManifestStatus }) {
  const { t } = useTranslation();
  return <Badge tone={MANIFEST_TONES[status]}>{t(`wasteManifests.statuses.${status}`)}</Badge>;
}

/** Hazard of a type, always written out: the tone never carries it alone. */
export function HazardBadge({ hazardous }: { hazardous: boolean }) {
  const { t } = useTranslation();
  return hazardous ? (
    <Badge tone="danger">{t('waste.hazardous')}</Badge>
  ) : (
    <Badge tone="neutral">{t('waste.notHazardous')}</Badge>
  );
}

/** A quantity, exact as recorded, with the unit of its type. */
export function WasteQuantity({ quantity, unit }: { quantity: string; unit: WasteUnit }) {
  const { t } = useTranslation();
  return (
    <span className="whitespace-nowrap tabular-nums">
      {t('waste.quantity', {
        quantity: formatWasteQuantity(quantity, getCurrentLocale()),
        unit: t(`waste.units.${unit}`),
      })}
    </span>
  );
}
