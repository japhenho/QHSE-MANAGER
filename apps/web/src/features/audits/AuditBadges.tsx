import type { AuditFindingClass, AuditStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const STATUS_TONES = {
  PLANNED: 'info',
  IN_PROGRESS: 'warning',
  COMPLETED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
} as const satisfies Record<AuditStatus, StatusTone>;

const CLASS_TONES = {
  MAJOR_NONCONFORMITY: 'danger',
  MINOR_NONCONFORMITY: 'warning',
  OBSERVATION: 'info',
  STRENGTH: 'success',
} as const satisfies Record<AuditFindingClass, StatusTone>;

export function AuditStatusBadge({ status }: { status: AuditStatus }) {
  const { t } = useTranslation();
  return <Badge tone={STATUS_TONES[status]}>{t(`audits.statuses.${status}`)}</Badge>;
}

/** The class of a finding: the label is always written, the colour only repeats it. */
export function FindingClassBadge({ classification }: { classification: AuditFindingClass }) {
  const { t } = useTranslation();
  return <Badge tone={CLASS_TONES[classification]}>{t(`audits.classes.${classification}`)}</Badge>;
}
