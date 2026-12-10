import type { EquipmentCriticality, EquipmentStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  IN_SERVICE: 'success',
  OUT_OF_SERVICE: 'warning',
  DECOMMISSIONED: 'neutral',
} as const satisfies Record<EquipmentStatus, StatusTone>;

const CRITICALITY_TONES = {
  CRITICAL: 'danger',
  IMPORTANT: 'warning',
  STANDARD: 'neutral',
} as const satisfies Record<EquipmentCriticality, StatusTone>;

export function EquipmentStatusBadge({ status }: { status: EquipmentStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`equipment.statuses.${status}`)}</Badge>;
}

export function CriticalityBadge({ criticality }: { criticality: EquipmentCriticality }) {
  const { t } = useTranslation();
  return (
    <Badge tone={CRITICALITY_TONES[criticality]}>
      {t(`equipment.criticalities.${criticality}`)}
    </Badge>
  );
}
