import {
  classificationLabel,
  type EmissionBounds,
  type EmissionParameterSummary,
  type EmissionResult,
} from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type StatusTone } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { formatWasteQuantity } from '../waste/format';

const RESULT_TONES = {
  WITHIN: 'success',
  EXCEEDED: 'danger',
  NO_LIMIT: 'neutral',
} as const satisfies Record<EmissionResult, StatusTone>;

/** Compared with the limit in force on its day: the label is always written. */
export function EmissionResultBadge({ result }: { result: EmissionResult }) {
  const { t } = useTranslation();
  return <Badge tone={RESULT_TONES[result]}>{t(`emissions.results.${result}`)}</Badge>;
}

/** A reading taken with an instrument that was not calibrated on its day. */
export function InstrumentFlag() {
  const { t } = useTranslation();
  return <Badge tone="warning">{t('emissions.readings.instrumentFlagged')}</Badge>;
}

/**
 * A decimal written as exact text (`'-0.25'`), shown in the reader's language without
 * rounding nor going through a floating-point number.
 */
export function formatEmissionValue(value: string, locale: string): string {
  const negative = value.startsWith('-');
  const digits = negative ? value.slice(1) : value;
  return `${negative ? '-' : ''}${formatWasteQuantity(digits, locale)}`;
}

/** A value with the unit of its parameter. */
export function EmissionValue({ value, unit }: { value: string; unit: string }) {
  const { t } = useTranslation();
  return (
    <span className="whitespace-nowrap tabular-nums">
      {t('emissions.value', { value: formatEmissionValue(value, getCurrentLocale()), unit })}
    </span>
  );
}

/** "≤ 10 mg/L", "≥ 6", "6 – 9": the bounds of a limit, written out. */
export function EmissionBoundsText({ bounds, unit }: { bounds: EmissionBounds; unit: string }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const min = bounds.minValue === null ? null : formatEmissionValue(bounds.minValue, locale);
  const max = bounds.maxValue === null ? null : formatEmissionValue(bounds.maxValue, locale);
  return (
    <span className="whitespace-nowrap tabular-nums">
      {min !== null && max !== null
        ? t('emissions.bounds.range', { min, max, unit })
        : min !== null
          ? t('emissions.bounds.min', { min, unit })
          : t('emissions.bounds.max', { max: max ?? '', unit })}
    </span>
  );
}

/** The label of a parameter in the reader's language, with its code. */
export function parameterName(parameter: EmissionParameterSummary, locale: string): string {
  return `${classificationLabel(parameter, locale)} (${parameter.code})`;
}
