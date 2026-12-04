import type { RiskAssessmentStatus, RiskStatus } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';

const RISK_TONES: Record<RiskStatus, StatusTone> = { ACTIVE: 'success', ARCHIVED: 'neutral' };
const ASSESSMENT_TONES: Record<RiskAssessmentStatus, StatusTone> = {
  DRAFT: 'info',
  VALIDATED: 'success',
  SUPERSEDED: 'neutral',
};

export function RiskStatusBadge({ status }: { status: RiskStatus }) {
  const { t } = useTranslation();
  return <Badge tone={RISK_TONES[status]}>{t(`risks.statuses.${status}`)}</Badge>;
}

export function AssessmentStatusBadge({ status }: { status: RiskAssessmentStatus }) {
  const { t } = useTranslation();
  return <Badge tone={ASSESSMENT_TONES[status]}>{t(`risks.assessmentStatuses.${status}`)}</Badge>;
}
