import {
  RISK_ACTIVITY_MAX_LENGTH,
  RISK_CONSEQUENCES_MAX_LENGTH,
  RISK_HAZARD_MAX_LENGTH,
} from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { TextAreaField, TextField } from '../../components/ui';

export interface RiskText {
  activity: string;
  hazard: string;
  consequences: string;
}

/** What identifies a risk, as entered on creation and on change. */
export function RiskFields({
  values,
  onChange,
  disabled,
  showErrors,
}: {
  values: RiskText;
  onChange: (change: Partial<RiskText>) => void;
  disabled: boolean;
  showErrors: boolean;
}) {
  const { t } = useTranslation();
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('risks.fields.required') : undefined;
  return (
    <>
      <TextField
        label={t('risks.fields.activity')}
        hint={t('risks.fields.activityHint')}
        value={values.activity}
        maxLength={RISK_ACTIVITY_MAX_LENGTH}
        disabled={disabled}
        error={missing(values.activity)}
        onChange={(event) => onChange({ activity: event.target.value })}
      />
      <TextField
        label={t('risks.fields.hazard')}
        hint={t('risks.fields.hazardHint')}
        value={values.hazard}
        maxLength={RISK_HAZARD_MAX_LENGTH}
        disabled={disabled}
        error={missing(values.hazard)}
        onChange={(event) => onChange({ hazard: event.target.value })}
      />
      <TextAreaField
        label={t('risks.fields.consequences')}
        value={values.consequences}
        rows={4}
        maxLength={RISK_CONSEQUENCES_MAX_LENGTH}
        disabled={disabled}
        error={missing(values.consequences)}
        onChange={(event) => onChange({ consequences: event.target.value })}
      />
    </>
  );
}

export const isRiskTextComplete = (values: RiskText) =>
  [values.activity, values.hazard, values.consequences].every((value) => value.trim() !== '');
