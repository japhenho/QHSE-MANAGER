import {
  calibrationDueOn,
  calibrationResult,
  EQUIPMENT_CALIBRATION_LABEL_MAX_LENGTH,
  EQUIPMENT_CALIBRATION_TEXT_MAX_LENGTH,
  EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS,
  EQUIPMENT_CHECK_PERFORMER_MAX_LENGTH,
  type EquipmentCalibrationsView,
  type EquipmentCalibrationView,
  type EquipmentView,
  formatCalendarDate,
  formatDateTime,
  formatFileSize,
  recordEquipmentCalibrationFieldsSchema,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  Dialog,
  FileChooser,
  Notice,
  ProgressBar,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { newClientId } from '../../lib/api';
import { browser } from '../../lib/browser';
import { ListStates } from '../access/ListStates';
import {
  equipmentKeys,
  getEquipmentCalibrations,
  recordEquipmentCalibration,
  requestCalibrationReportLink,
} from './api';
import { CalibrationResultBadge, CalibrationStateBadge } from './EquipmentBadges';
import { describeEquipmentError } from './errors';

const REPORT_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';
const DEFAULT_INTERVAL_MONTHS = 12;

/** "0.5 bar", or "0 – 10 bar" for a range. */
function withUnit(value: string, unit: string) {
  return `${value} ${unit}`;
}

/**
 * Calibrations of a measuring instrument (lot P4-03): its state today, its calibrations
 * latest first, with the readings to review after one found out of tolerance. Nothing is
 * shown for an equipment that is not a measuring instrument.
 */
export function EquipmentCalibrationsCard({ equipment }: { equipment: EquipmentView }) {
  const { t } = useTranslation();
  const calibrations = useQuery({
    queryKey: equipmentKeys.calibrations(equipment.id),
    queryFn: ({ signal }) => getEquipmentCalibrations(equipment.id, signal),
  });
  const [opened, setOpened] = useState<{ corrects?: EquipmentCalibrationView } | null>(null);
  const data = calibrations.data;
  return (
    <Card
      title={t('equipment.calibrations.title')}
      aside={data?.state ? <CalibrationStateBadge state={data.state} /> : undefined}
    >
      <ListStates
        isPending={calibrations.isPending}
        error={calibrations.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void calibrations.refetch()}
      >
        {data ? <Calibrations equipment={equipment} view={data} onOpen={setOpened} /> : null}
      </ListStates>
      {opened && data ? (
        <CalibrationDialog
          equipment={equipment}
          view={data}
          corrects={opened.corrects}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </Card>
  );
}

function Calibrations({
  equipment,
  view,
  onOpen,
}: {
  equipment: EquipmentView;
  view: EquipmentCalibrationsView;
  onOpen: (opened: { corrects?: EquipmentCalibrationView }) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const [error, setError] = useState<string | undefined>();
  const download = useMutation({
    mutationFn: (calibrationId: string) =>
      requestCalibrationReportLink(equipment.id, calibrationId),
    onSuccess: (link) => browser.open(link.url),
    onError: (failure) => setError(describeEquipmentError(failure, t)),
  });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-fg">
          {view.dueOn
            ? t('equipment.calibrations.dueOn', { day: formatCalendarDate(view.dueOn, locale) })
            : t('equipment.calibrations.neverCalibrated')}
        </p>
        {view.canRecord ? (
          <Button variant="secondary" onClick={() => onOpen({})}>
            {t('equipment.calibrations.record')}
          </Button>
        ) : null}
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {view.calibrations.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('equipment.calibrations.none')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {view.calibrations.map((calibration) => (
            <li
              key={calibration.id}
              className="flex min-w-0 flex-col gap-1 rounded-md border border-line p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-semibold">{calibration.reference}</span>
                <span className="min-w-0 break-words">
                  {calibration.rangeMin !== null && calibration.rangeMax !== null
                    ? t('equipment.calibrations.quantityRange', {
                        quantity: calibration.quantity,
                        min: calibration.rangeMin,
                        max: calibration.rangeMax,
                        unit: calibration.unit,
                      })
                    : t('equipment.calibrations.quantity', {
                        quantity: calibration.quantity,
                        unit: calibration.unit,
                      })}
                </span>
                <CalibrationResultBadge result={calibration.result} />
                {calibration.correctedBy ? (
                  <span className="text-sm text-fg-muted">
                    {t('equipment.calibrations.correctedBy', {
                      reference: calibration.correctedBy.reference,
                    })}
                  </span>
                ) : null}
              </div>
              <p className="text-sm text-fg">
                {t('equipment.calibrations.performed', {
                  day: formatCalendarDate(calibration.performedOn, locale),
                  by: calibration.performedBy,
                })}
              </p>
              <p className="text-sm text-fg">
                {t('equipment.calibrations.deviations', {
                  tolerance: withUnit(calibration.tolerance, calibration.unit),
                  found: withUnit(calibration.asFoundDeviation, calibration.unit),
                })}
                {calibration.asLeftDeviation !== null
                  ? ` ${t('equipment.calibrations.leftDeviation', {
                      left: withUnit(calibration.asLeftDeviation, calibration.unit),
                    })}`
                  : null}
              </p>
              <p className="text-sm text-fg-muted">
                {t('equipment.calibrations.validUntil', {
                  day: formatCalendarDate(calibration.dueOn, locale),
                  months: calibration.intervalMonths,
                })}
              </p>
              {calibration.reviewFrom !== undefined ? (
                <Notice tone="warning">
                  {calibration.reviewFrom === null
                    ? t('equipment.calibrations.reviewSinceStart', {
                        day: formatCalendarDate(calibration.performedOn, locale),
                      })
                    : t('equipment.calibrations.reviewBetween', {
                        from: formatCalendarDate(calibration.reviewFrom, locale),
                        to: formatCalendarDate(calibration.performedOn, locale),
                      })}
                </Notice>
              ) : null}
              {calibration.observations ? (
                <p className="break-words whitespace-pre-wrap text-fg">
                  {calibration.observations}
                </p>
              ) : null}
              {calibration.corrects ? (
                <p className="text-sm break-words whitespace-pre-wrap text-fg">
                  {t('equipment.calibrations.corrects', {
                    reference: calibration.corrects.reference,
                    reason: calibration.correctionReason ?? '',
                  })}
                </p>
              ) : null}
              <p className="text-sm text-fg-muted">
                {t('equipment.byOn', {
                  who: calibration.recordedBy.email,
                  when: formatDateTime(calibration.recordedAt, {
                    locale,
                    timeZone: equipment.site.timeZone,
                  }),
                })}
              </p>
              <div className="flex flex-wrap gap-2">
                {calibration.report ? (
                  <Button
                    variant="secondary"
                    loading={download.isPending && download.variables === calibration.id}
                    onClick={() => {
                      setError(undefined);
                      download.mutate(calibration.id);
                    }}
                  >
                    {t('equipment.calibrations.downloadReport', {
                      name: calibration.report.name,
                      size: formatFileSize(calibration.report.sizeBytes, locale),
                    })}
                  </Button>
                ) : null}
                {view.canRecord && !calibration.correctedBy ? (
                  <Button variant="ghost" onClick={() => onOpen({ corrects: calibration })}>
                    {t('equipment.calibrations.correct', { reference: calibration.reference })}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CalibrationDialog({
  equipment,
  view,
  corrects,
  onClose,
}: {
  equipment: EquipmentView;
  view: EquipmentCalibrationsView;
  /** The calibration this one corrects, if any. */
  corrects?: EquipmentCalibrationView;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  // The previous calibration proposes the quantity, the unit, the tolerance and interval.
  const model = corrects ?? view.calibrations.find((item) => item.correctedBy === null);
  // One identifier for this dialog: a retried upload records the calibration once.
  const [clientId] = useState(newClientId);
  const [performedOn, setPerformedOn] = useState(corrects?.performedOn ?? view.today);
  const [performedBy, setPerformedBy] = useState(model?.performedBy ?? '');
  const [quantity, setQuantity] = useState(model?.quantity ?? '');
  const [unit, setUnit] = useState(model?.unit ?? '');
  const [rangeMin, setRangeMin] = useState(model?.rangeMin ?? '');
  const [rangeMax, setRangeMax] = useState(model?.rangeMax ?? '');
  const [tolerance, setTolerance] = useState(model?.tolerance ?? '');
  const [asFound, setAsFound] = useState('');
  const [asLeft, setAsLeft] = useState('');
  const [interval, setIntervalText] = useState(
    String(model?.intervalMonths ?? DEFAULT_INTERVAL_MONTHS),
  );
  const [observations, setObservations] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [file, setFile] = useState<File | undefined>();
  const [progress, setProgress] = useState<number | undefined>();
  const [showErrors, setShowErrors] = useState(false);

  const parsed = recordEquipmentCalibrationFieldsSchema.safeParse({
    id: clientId,
    performedOn,
    performedBy,
    quantity,
    unit,
    rangeMin,
    rangeMax,
    tolerance,
    asFoundDeviation: asFound,
    asLeftDeviation: asLeft,
    intervalMonths: interval,
    observations,
    ...(corrects ? { correctsCalibrationId: corrects.id, correctionReason } : {}),
  });
  const invalid = new Set(
    parsed.success ? [] : parsed.error.issues.map((issue) => String(issue.path[0])),
  );
  const future = performedOn > view.today;
  type DialogError =
    'required' | 'numberInvalid' | 'rangeInvalid' | 'toleranceInvalid' | 'intervalInvalid';
  const errorOf = (field: string, key: DialogError): string | undefined =>
    showErrors && invalid.has(field) ? t(`equipment.calibrations.dialog.${key}`) : undefined;
  // The result the server will compute, shown before recording.
  const preview = parsed.success
    ? calibrationResult({
        tolerance: parsed.data.tolerance,
        asFoundDeviation: parsed.data.asFoundDeviation,
        asLeftDeviation: parsed.data.asLeftDeviation ?? null,
      })
    : null;

  const record = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error('invalid');
      return recordEquipmentCalibration(equipment.id, {
        ...parsed.data,
        id: clientId,
        ...(file ? { file } : {}),
        onProgress: setProgress,
      });
    },
    onSuccess: (next) => {
      setProgress(undefined);
      queryClient.setQueryData(equipmentKeys.calibrations(equipment.id), next);
      // Availability is shown with the checks; the history and the due lists change too.
      void queryClient.invalidateQueries({ queryKey: equipmentKeys.checks(equipment.id) });
      void queryClient.invalidateQueries({ queryKey: equipmentKeys.history(equipment.id) });
      void queryClient.invalidateQueries({ queryKey: equipmentKeys.allDue });
      void queryClient.invalidateQueries({ queryKey: ['equipment', 'calibrations-due'] });
      onClose();
    },
    onError: () => setProgress(undefined),
  });

  return (
    <Dialog
      open
      title={
        corrects
          ? t('equipment.calibrations.dialog.correctTitle', { reference: corrects.reference })
          : t('equipment.calibrations.dialog.title')
      }
      description={t('equipment.calibrations.dialog.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={record.isPending}>
            {t('equipment.cancel')}
          </Button>
          <Button
            loading={record.isPending}
            onClick={() => {
              if (!parsed.success || future) {
                setShowErrors(true);
                return;
              }
              record.mutate();
            }}
          >
            {t('equipment.calibrations.dialog.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          type="date"
          label={t('equipment.calibrations.dialog.performedOn')}
          value={performedOn}
          max={view.today}
          disabled={record.isPending}
          error={
            showErrors && (invalid.has('performedOn') || future)
              ? t('equipment.calibrations.dialog.dateInvalid')
              : undefined
          }
          onChange={(event) => setPerformedOn(event.target.value)}
        />
        <TextField
          label={t('equipment.calibrations.dialog.performedBy')}
          value={performedBy}
          maxLength={EQUIPMENT_CHECK_PERFORMER_MAX_LENGTH}
          disabled={record.isPending}
          error={errorOf('performedBy', 'required')}
          onChange={(event) => setPerformedBy(event.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('equipment.calibrations.dialog.quantity')}
            hint={t('equipment.calibrations.dialog.quantityHint')}
            value={quantity}
            maxLength={EQUIPMENT_CALIBRATION_LABEL_MAX_LENGTH}
            disabled={record.isPending}
            error={errorOf('quantity', 'required')}
            onChange={(event) => setQuantity(event.target.value)}
          />
          <TextField
            label={t('equipment.calibrations.dialog.unit')}
            value={unit}
            maxLength={EQUIPMENT_CALIBRATION_LABEL_MAX_LENGTH}
            disabled={record.isPending}
            error={errorOf('unit', 'required')}
            onChange={(event) => setUnit(event.target.value)}
          />
          <TextField
            label={t('equipment.calibrations.dialog.rangeMin')}
            inputMode="decimal"
            value={rangeMin}
            disabled={record.isPending}
            error={errorOf('rangeMin', 'numberInvalid')}
            onChange={(event) => setRangeMin(event.target.value)}
          />
          <TextField
            label={t('equipment.calibrations.dialog.rangeMax')}
            inputMode="decimal"
            value={rangeMax}
            disabled={record.isPending}
            error={errorOf('rangeMax', 'rangeInvalid')}
            onChange={(event) => setRangeMax(event.target.value)}
          />
          <TextField
            label={t('equipment.calibrations.dialog.tolerance')}
            hint={t('equipment.calibrations.dialog.toleranceHint')}
            inputMode="decimal"
            value={tolerance}
            disabled={record.isPending}
            error={errorOf('tolerance', 'toleranceInvalid')}
            onChange={(event) => setTolerance(event.target.value)}
          />
          <TextField
            label={t('equipment.calibrations.dialog.interval')}
            type="number"
            min={1}
            max={EQUIPMENT_CHECK_INTERVAL_MAX_MONTHS}
            value={interval}
            disabled={record.isPending}
            error={errorOf('intervalMonths', 'intervalInvalid')}
            onChange={(event) => setIntervalText(event.target.value)}
          />
          <TextField
            label={t('equipment.calibrations.dialog.asFound')}
            hint={t('equipment.calibrations.dialog.deviationHint')}
            inputMode="decimal"
            value={asFound}
            disabled={record.isPending}
            error={errorOf('asFoundDeviation', 'numberInvalid')}
            onChange={(event) => setAsFound(event.target.value)}
          />
          <TextField
            label={t('equipment.calibrations.dialog.asLeft')}
            hint={t('equipment.calibrations.dialog.asLeftHint')}
            inputMode="decimal"
            value={asLeft}
            disabled={record.isPending}
            error={errorOf('asLeftDeviation', 'numberInvalid')}
            onChange={(event) => setAsLeft(event.target.value)}
          />
        </div>
        {preview && parsed.success ? (
          <p className="flex flex-wrap items-center gap-2 text-sm text-fg" aria-live="polite">
            {t('equipment.calibrations.dialog.preview')}
            <CalibrationResultBadge result={preview} />
            {t('equipment.calibrations.dialog.previewDue', {
              day: formatCalendarDate(
                calibrationDueOn(parsed.data.performedOn, parsed.data.intervalMonths),
                locale,
              ),
            })}
          </p>
        ) : null}
        <TextAreaField
          label={t('equipment.calibrations.dialog.observations')}
          value={observations}
          rows={3}
          maxLength={EQUIPMENT_CALIBRATION_TEXT_MAX_LENGTH}
          disabled={record.isPending}
          onChange={(event) => setObservations(event.target.value)}
        />
        {corrects ? (
          <TextAreaField
            label={t('equipment.calibrations.dialog.correctionReason')}
            value={correctionReason}
            rows={3}
            maxLength={EQUIPMENT_CALIBRATION_TEXT_MAX_LENGTH}
            disabled={record.isPending}
            error={
              showErrors && !correctionReason.trim()
                ? t('equipment.actions.reasonMissing')
                : undefined
            }
            onChange={(event) => setCorrectionReason(event.target.value)}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <FileChooser
            label={
              file
                ? t('equipment.checks.recordDialog.replaceReport')
                : t('equipment.checks.recordDialog.addReport')
            }
            accept={REPORT_TYPES}
            disabled={record.isPending}
            onChoose={setFile}
          />
          <span className="min-w-0 text-sm break-words text-fg-muted">
            {file
              ? t('equipment.checks.recordDialog.reportChosen', {
                  name: file.name,
                  size: formatFileSize(file.size, locale),
                })
              : t('equipment.checks.recordDialog.noReport')}
          </span>
        </div>
        {progress !== undefined && record.isPending ? (
          <ProgressBar
            percent={Math.round(progress * 100)}
            label={t('equipment.checks.recordDialog.uploading')}
          />
        ) : null}
        <div role="alert">
          {record.error ? (
            <Notice tone="danger">{describeEquipmentError(record.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
