import {
  EMISSION_NOTES_MAX_LENGTH,
  EMISSION_TEXT_MAX_LENGTH,
  emissionLimitInForce,
  emissionLimitResult,
  type EmissionReadingFormOptions,
  type EmissionReadingSummary,
  type EmissionReadingView,
  formatFileSize,
  recordEmissionReadingFieldsSchema,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Dialog,
  FileChooser,
  Notice,
  ProgressBar,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { newClientId } from '../../lib/api';
import { ListStates } from '../access/ListStates';
import { emissionKeys, getEmissionReadingOptions, recordEmissionReading } from './api';
import { EmissionBoundsText, EmissionResultBadge, parameterName } from './EmissionBadges';
import { describeEmissionError } from './errors';

const REPORT_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';

/**
 * Records a reading of a point, with its laboratory report if any; or a correction of a
 * reading, which is a new reading of the same parameter with a reason. The result shown
 * before recording is the one the server computes against the limit in force that day.
 */
export function ReadingDialog({
  pointId,
  corrects,
  onClose,
  onSaved,
}: {
  pointId: string;
  /** The reading this one corrects, if any. */
  corrects?: EmissionReadingSummary;
  onClose: () => void;
  onSaved: (saved: EmissionReadingView) => void;
}) {
  const { t } = useTranslation();
  const options = useQuery({
    queryKey: emissionKeys.readingOptions(pointId),
    queryFn: ({ signal }) => getEmissionReadingOptions(pointId, signal),
  });
  return (
    <Dialog
      open
      title={
        corrects
          ? t('emissions.readings.dialog.correctTitle', { number: corrects.number })
          : t('emissions.readings.dialog.title')
      }
      description={t('emissions.readings.dialog.description')}
      onClose={onClose}
    >
      <ListStates
        isPending={options.isPending}
        error={options.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void options.refetch()}
      >
        {options.data ? (
          <ReadingForm
            options={options.data}
            corrects={corrects}
            onClose={onClose}
            onSaved={onSaved}
          />
        ) : null}
      </ListStates>
    </Dialog>
  );
}

function ReadingForm({
  options,
  corrects,
  onClose,
  onSaved,
}: {
  options: EmissionReadingFormOptions;
  corrects?: EmissionReadingSummary;
  onClose: () => void;
  onSaved: (saved: EmissionReadingView) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  // One identifier for this dialog: a retried upload records the reading once.
  const [clientId] = useState(newClientId);
  const [parameterId, setParameterId] = useState(corrects?.parameter.id ?? '');
  const [sampledOn, setSampledOn] = useState(corrects?.sampledOn ?? options.today);
  const [value, setValue] = useState('');
  const [method, setMethod] = useState('');
  const [laboratory, setLaboratory] = useState('');
  const [equipmentId, setEquipmentId] = useState('');
  const [notes, setNotes] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [file, setFile] = useState<File | undefined>();
  const [progress, setProgress] = useState<number | undefined>();
  const [showErrors, setShowErrors] = useState(false);

  const parsed = recordEmissionReadingFieldsSchema.safeParse({
    id: clientId,
    pointId: options.point.id,
    parameterId,
    sampledOn,
    value,
    method,
    laboratory,
    equipmentId,
    notes,
    ...(corrects ? { correctsReadingId: corrects.id, correctionReason } : {}),
  });
  const invalid = new Set(
    parsed.success ? [] : parsed.error.issues.map((issue) => String(issue.path[0])),
  );
  const future = sampledOn > options.today;
  const errorOf = (field: string, key: 'required' | 'valueInvalid'): string | undefined =>
    showErrors && invalid.has(field) ? t(`emissions.readings.dialog.${key}`) : undefined;
  const parameter = options.parameters.find((item) => item.id === parameterId);
  const limit = parameterId
    ? emissionLimitInForce(
        options.limits.filter((item) => item.parameter.id === parameterId),
        sampledOn,
      )
    : null;
  const preview = parsed.success ? emissionLimitResult(parsed.data.value, limit ?? null) : null;

  const record = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error('invalid');
      return recordEmissionReading({
        ...parsed.data,
        id: clientId,
        ...(file ? { file } : {}),
        onProgress: setProgress,
      });
    },
    onSuccess: async (saved) => {
      setProgress(undefined);
      queryClient.setQueryData(emissionKeys.reading(saved.id), saved);
      await queryClient.invalidateQueries({ queryKey: emissionKeys.all });
      onSaved(saved);
    },
    onError: () => setProgress(undefined),
  });

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fg">
        {t('emissions.readings.dialog.point', {
          code: options.point.code,
          name: options.point.name,
        })}
      </p>
      <SelectField
        label={t('emissions.readings.fields.parameter')}
        value={parameterId}
        disabled={record.isPending || corrects !== undefined}
        error={errorOf('parameterId', 'required')}
        onChange={(event) => setParameterId(event.target.value)}
      >
        <option value="">—</option>
        {options.parameters.map((item) => (
          <option key={item.id} value={item.id}>
            {parameterName(item, locale)}
          </option>
        ))}
      </SelectField>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          type="date"
          label={t('emissions.readings.fields.sampledOn')}
          value={sampledOn}
          max={options.today}
          disabled={record.isPending}
          error={
            showErrors && (invalid.has('sampledOn') || future)
              ? t('emissions.readings.dialog.dateInvalid')
              : undefined
          }
          onChange={(event) => setSampledOn(event.target.value)}
        />
        <TextField
          label={
            parameter
              ? t('emissions.readings.fields.valueIn', { unit: parameter.unit })
              : t('emissions.readings.fields.value')
          }
          hint={t('emissions.readings.dialog.valueHint')}
          inputMode="decimal"
          value={value}
          disabled={record.isPending}
          error={errorOf('value', 'valueInvalid')}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      {parameter ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-fg" aria-live="polite">
          {limit ? (
            <>
              {t('emissions.readings.dialog.limitInForce')}
              <EmissionBoundsText bounds={limit} unit={parameter.unit} />
              <span className="text-fg-muted">{limit.origin}</span>
            </>
          ) : (
            t('emissions.readings.dialog.noLimit')
          )}
          {preview ? (
            <>
              {t('emissions.readings.dialog.preview')}
              <EmissionResultBadge result={preview} />
            </>
          ) : null}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t('emissions.readings.fields.method')}
          value={method}
          maxLength={EMISSION_TEXT_MAX_LENGTH}
          disabled={record.isPending}
          onChange={(event) => setMethod(event.target.value)}
        />
        <TextField
          label={t('emissions.readings.fields.laboratory')}
          value={laboratory}
          maxLength={EMISSION_TEXT_MAX_LENGTH}
          disabled={record.isPending}
          onChange={(event) => setLaboratory(event.target.value)}
        />
      </div>
      <SelectField
        label={t('emissions.readings.fields.instrument')}
        hint={t('emissions.readings.dialog.instrumentHint')}
        value={equipmentId}
        disabled={record.isPending}
        onChange={(event) => setEquipmentId(event.target.value)}
      >
        <option value="">{t('emissions.readings.dialog.noInstrument')}</option>
        {options.instruments.map((instrument) => (
          <option key={instrument.id} value={instrument.id}>
            {t('emissions.readings.instrumentOption', {
              number: instrument.number,
              name: instrument.name,
            })}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label={t('emissions.readings.fields.notes')}
        value={notes}
        rows={3}
        maxLength={EMISSION_NOTES_MAX_LENGTH}
        disabled={record.isPending}
        onChange={(event) => setNotes(event.target.value)}
      />
      {corrects ? (
        <TextAreaField
          label={t('emissions.readings.fields.correctionReason')}
          value={correctionReason}
          rows={3}
          maxLength={EMISSION_NOTES_MAX_LENGTH}
          disabled={record.isPending}
          error={
            showErrors && !correctionReason.trim()
              ? t('emissions.readings.dialog.reasonMissing')
              : undefined
          }
          onChange={(event) => setCorrectionReason(event.target.value)}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <FileChooser
          label={
            file
              ? t('emissions.readings.dialog.replaceReport')
              : t('emissions.readings.dialog.addReport')
          }
          accept={REPORT_TYPES}
          disabled={record.isPending}
          onChoose={setFile}
        />
        <span className="min-w-0 text-sm break-words text-fg-muted">
          {file
            ? t('emissions.readings.dialog.reportChosen', {
                name: file.name,
                size: formatFileSize(file.size, locale),
              })
            : t('emissions.readings.dialog.noReport')}
        </span>
      </div>
      {progress !== undefined && record.isPending ? (
        <ProgressBar
          percent={Math.round(progress * 100)}
          label={t('emissions.readings.dialog.uploading')}
        />
      ) : null}
      <div role="alert">
        {record.error ? (
          <Notice tone="danger">{describeEmissionError(record.error, t)}</Notice>
        ) : null}
      </div>
      <div className="flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={onClose} disabled={record.isPending}>
          {t('emissions.cancel')}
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
          {t('emissions.readings.dialog.confirm')}
        </Button>
      </div>
    </div>
  );
}
