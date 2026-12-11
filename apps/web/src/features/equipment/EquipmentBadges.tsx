import type {
  EquipmentAvailability,
  EquipmentCalibrationDueState,
  EquipmentCalibrationResult,
  EquipmentCalibrationState,
  EquipmentCheckDueState,
  EquipmentCheckResult,
  EquipmentCriticality,
  EquipmentStatus,
} from '@qhse/shared';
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

const DUE_TONES = {
  UP_TO_DATE: 'success',
  DUE_SOON: 'warning',
  OVERDUE: 'danger',
} as const satisfies Record<EquipmentCheckDueState, StatusTone>;

const RESULT_TONES = {
  CONFORMING: 'success',
  RESERVATIONS: 'warning',
  NONCONFORMING: 'danger',
} as const satisfies Record<EquipmentCheckResult, StatusTone>;

export function DueStateBadge({ state }: { state: EquipmentCheckDueState }) {
  const { t } = useTranslation();
  return <Badge tone={DUE_TONES[state]}>{t(`equipment.dueStates.${state}`)}</Badge>;
}

export function CheckResultBadge({ result }: { result: EquipmentCheckResult }) {
  const { t } = useTranslation();
  return <Badge tone={RESULT_TONES[result]}>{t(`equipment.checkResults.${result}`)}</Badge>;
}

const CALIBRATION_RESULT_TONES = {
  WITHIN_TOLERANCE: 'success',
  ADJUSTED: 'warning',
  OUT_OF_TOLERANCE: 'danger',
} as const satisfies Record<EquipmentCalibrationResult, StatusTone>;

const CALIBRATION_STATE_TONES = {
  CALIBRATED: 'success',
  UNDER_REVIEW: 'warning',
  NEVER_CALIBRATED: 'danger',
  OVERDUE: 'danger',
  OUT_OF_TOLERANCE: 'danger',
} as const satisfies Record<EquipmentCalibrationState, StatusTone>;

const CALIBRATION_DUE_TONES = {
  ...DUE_TONES,
  NEVER_CALIBRATED: 'danger',
  OUT_OF_TOLERANCE: 'danger',
} as const satisfies Record<EquipmentCalibrationDueState, StatusTone>;

export function CalibrationResultBadge({ result }: { result: EquipmentCalibrationResult }) {
  const { t } = useTranslation();
  return (
    <Badge tone={CALIBRATION_RESULT_TONES[result]}>
      {t(`equipment.calibrationResults.${result}`)}
    </Badge>
  );
}

export function CalibrationStateBadge({ state }: { state: EquipmentCalibrationState }) {
  const { t } = useTranslation();
  return (
    <Badge tone={CALIBRATION_STATE_TONES[state]}>{t(`equipment.calibrationStates.${state}`)}</Badge>
  );
}

export function CalibrationDueBadge({ state }: { state: EquipmentCalibrationDueState }) {
  const { t } = useTranslation();
  return (
    <Badge tone={CALIBRATION_DUE_TONES[state]}>
      {t(`equipment.calibrationDueStates.${state}`)}
    </Badge>
  );
}

/** Whether the equipment may be used today, with each reason when it may not. */
export function AvailabilityBadge({ availability }: { availability: EquipmentAvailability }) {
  const { t } = useTranslation();
  if (availability.available) {
    return <Badge tone="success">{t('equipment.availability.available')}</Badge>;
  }
  return (
    <Badge tone="danger">
      {t('equipment.availability.unavailable', {
        reasons: availability.reasons
          .map((reason) => t(`equipment.availability.reasons.${reason}`))
          .join(', '),
      })}
    </Badge>
  );
}
