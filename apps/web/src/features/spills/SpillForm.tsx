import {
  PERMISSIONS,
  SPILL_LONG_TEXT_MAX_LENGTH,
  SPILL_MEDIA,
  SPILL_TEXT_MAX_LENGTH,
  SPILL_UNITS,
  type SpillMedium,
  type SpillUnit,
  type SpillView,
  spillQuantitySchema,
  spillRecoveredQuantitySchema,
  utcToZonedLocal,
  zonedLocalToUtc,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Checkbox,
  Dialog,
  Notice,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { listIncidents } from '../incidents/api';
import { getSpillOptions, reportSpill, type SpillFields, spillKeys, updateSpill } from './api';
import { describeSpillError } from './errors';

interface FormValues {
  siteId: string;
  occurredAtLocal: string;
  product: string;
  estimatedQuantity: string;
  unit: SpillUnit | '';
  media: SpillMedium[];
  location: string;
  description: string;
  containmentMeasures: string;
  cleanupMeasures: string;
  recoveredQuantity: string;
  incidentId: string;
}

const TEXTS = [
  'occurredAtLocal',
  'product',
  'estimatedQuantity',
  'unit',
  'location',
  'description',
  'containmentMeasures',
  'cleanupMeasures',
  'recoveredQuantity',
  'incidentId',
] as const;

const valuesOf = (spill?: SpillView): FormValues => ({
  siteId: spill?.site.id ?? '',
  occurredAtLocal: spill?.occurredAtLocal ?? '',
  product: spill?.product ?? '',
  estimatedQuantity: spill?.estimatedQuantity ?? '',
  unit: spill?.unit ?? '',
  media: spill ? [...spill.media] : [],
  location: spill?.location ?? '',
  description: spill?.description ?? '',
  containmentMeasures: spill?.containmentMeasures ?? '',
  cleanupMeasures: spill?.cleanupMeasures ?? '',
  recoveredQuantity: spill?.recoveredQuantity ?? '',
  incidentId: spill?.incident?.id ?? '',
});

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());
const sameMedia = (a: readonly string[], b: readonly string[]) =>
  [...a].sort().join(',') === [...b].sort().join(',');

/**
 * Reports a spill on a site of the caller, or completes one not closed: an edit sends
 * only the fields changed, with the version read. The time is read on the site's clocks.
 */
export function SpillFormDialog({
  spill,
  onClose,
  onSaved,
}: {
  spill?: SpillView;
  onClose: () => void;
  onSaved: (saved: SpillView) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const can = usePermissions();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const initial = useRef(valuesOf(spill)).current;
  const [values, setValues] = useState<FormValues>(initial);
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: spillKeys.options,
    queryFn: ({ signal }) => getSpillOptions(signal),
    enabled: spill === undefined,
  });
  const site = spill?.site ?? options.data?.sites.find((entry) => entry.id === values.siteId);
  const readsIncidents = can(PERMISSIONS.INCIDENT_READ, { anywhere: true });
  const incidents = useQuery({
    queryKey: spillKeys.incidents(site?.id ?? ''),
    queryFn: ({ signal }) =>
      listIncidents(
        { page: 1, search: '', status: '', mine: false, siteId: site?.id ?? '' },
        signal,
      ),
    enabled: readsIncidents && site !== undefined && !spill?.incidentHidden,
  });
  const linkable = (incidents.data?.items ?? []).filter((entry) => entry.status !== 'DRAFT');

  const save = useMutation({
    mutationFn: () => {
      const fields: SpillFields = {
        occurredAtLocal: values.occurredAtLocal,
        product: values.product.trim(),
        estimatedQuantity: values.estimatedQuantity.trim(),
        unit: values.unit as SpillUnit,
        media: values.media,
        location: orNull(values.location),
        description: orNull(values.description),
        containmentMeasures: orNull(values.containmentMeasures),
        cleanupMeasures: orNull(values.cleanupMeasures),
        recoveredQuantity: orNull(values.recoveredQuantity),
        incidentId: orNull(values.incidentId),
      };
      if (!spill) {
        const body = { id: clientId, siteId: values.siteId, ...fields };
        return reportSpill(body, keys.keyFor(['report', body]));
      }
      const changed: Partial<SpillFields> = {};
      for (const key of TEXTS) {
        if (initial[key].trim() !== values[key].trim()) {
          Object.assign(changed, { [key]: fields[key] });
        }
      }
      if (!sameMedia(initial.media, values.media)) changed.media = values.media;
      const body = { version: spill.version, ...changed };
      return updateSpill(spill.id, body, keys.keyFor(['update', spill.id, body]));
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(spillKeys.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: spillKeys.history(saved.id) });
      void queryClient.invalidateQueries({ queryKey: [...spillKeys.all, 'list'] });
      onSaved(saved);
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => {
      if (spill) void queryClient.invalidateQueries({ queryKey: spillKeys.detail(spill.id) });
    },
  });

  const dirty =
    TEXTS.some((field) => values[field].trim() !== initial[field].trim()) ||
    !sameMedia(initial.media, values.media) ||
    values.siteId !== initial.siteId;
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('spills.fields.required') : undefined;
  const quantityValid = spillQuantitySchema.safeParse(values.estimatedQuantity).success;
  const recoveredValid =
    values.recoveredQuantity.trim() === '' ||
    spillRecoveredQuantitySchema.safeParse(values.recoveredQuantity).success;
  const limit = spill ? new Date(spill.createdAt) : new Date();
  const instant =
    site && values.occurredAtLocal ? zonedLocalToUtc(values.occurredAtLocal, site.timeZone) : null;
  const timeProblem =
    values.occurredAtLocal === '' || !site
      ? undefined
      : !instant
        ? 'nonexistent_local_time'
        : instant.getTime() > limit.getTime()
          ? 'future_date'
          : undefined;
  const set = (field: keyof FormValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));
  const toggleMedium = (medium: SpillMedium, on: boolean) =>
    setValues((before) => ({
      ...before,
      media: on
        ? SPILL_MEDIA.filter((entry) => entry === medium || before.media.includes(entry))
        : before.media.filter((entry) => entry !== medium),
    }));
  const busy = save.isPending;

  return (
    <Dialog
      open
      title={spill ? t('spills.edit.title', { number: spill.number }) : t('spills.report.title')}
      description={spill ? t('spills.edit.description') : t('spills.report.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('spills.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={spill !== undefined && !dirty}
            onClick={() => {
              const required = [
                values.siteId,
                values.occurredAtLocal,
                values.product,
                values.estimatedQuantity,
                values.unit,
              ];
              if (
                required.some((value) => value.trim() === '') ||
                values.media.length === 0 ||
                !quantityValid ||
                !recoveredValid ||
                timeProblem
              ) {
                setShowErrors(true);
                return;
              }
              save.mutate();
            }}
          >
            {spill ? t('spills.edit.save') : t('spills.report.open')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {spill ? null : (
          <SelectField
            label={t('spills.fields.site')}
            value={values.siteId}
            required
            disabled={busy}
            error={missing(values.siteId)}
            onChange={(event) =>
              setValues((before) => ({ ...before, siteId: event.target.value, incidentId: '' }))
            }
          >
            <option value="">—</option>
            {options.data?.sites.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {t('incidents.siteOption', { company: entry.companyName, site: entry.name })}
              </option>
            ))}
          </SelectField>
        )}
        <TextField
          type="datetime-local"
          label={t('spills.fields.occurredAt')}
          hint={site ? t('spills.fields.occurredAtHint', { zone: site.timeZone }) : undefined}
          value={values.occurredAtLocal}
          max={site ? utcToZonedLocal(limit, site.timeZone) : undefined}
          required
          disabled={busy || !site}
          error={
            missing(values.occurredAtLocal) ??
            (showErrors && timeProblem ? t(`spills.errors.${timeProblem}`) : undefined)
          }
          onChange={(event) => set('occurredAtLocal', event.target.value)}
        />
        <TextField
          label={t('spills.fields.product')}
          value={values.product}
          maxLength={SPILL_TEXT_MAX_LENGTH}
          required
          disabled={busy}
          error={missing(values.product)}
          onChange={(event) => set('product', event.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t('spills.fields.estimatedQuantity')}
            hint={t('spills.fields.quantityHint')}
            inputMode="decimal"
            value={values.estimatedQuantity}
            required
            disabled={busy}
            error={
              missing(values.estimatedQuantity) ??
              (showErrors && !quantityValid ? t('spills.fields.quantityInvalid') : undefined)
            }
            onChange={(event) => set('estimatedQuantity', event.target.value.replace(',', '.'))}
          />
          <SelectField
            label={t('spills.fields.unit')}
            value={values.unit}
            required
            disabled={busy}
            error={missing(values.unit)}
            onChange={(event) => set('unit', event.target.value)}
          >
            <option value="">—</option>
            {SPILL_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {t(`spills.units.${unit}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="font-semibold text-fg">{t('spills.fields.media')}</legend>
          <div className="flex flex-wrap gap-2">
            {SPILL_MEDIA.map((medium) => (
              <Checkbox
                key={medium}
                label={t(`spills.media.${medium}`)}
                checked={values.media.includes(medium)}
                disabled={busy}
                onChange={(event) => toggleMedium(medium, event.target.checked)}
              />
            ))}
          </div>
          {showErrors && values.media.length === 0 ? (
            <p className="text-sm font-medium text-danger-fg">{t('spills.fields.mediaMissing')}</p>
          ) : null}
        </fieldset>
        <TextField
          label={t('spills.fields.location')}
          value={values.location}
          maxLength={SPILL_TEXT_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => set('location', event.target.value)}
        />
        <TextAreaField
          label={t('spills.fields.description')}
          value={values.description}
          rows={3}
          maxLength={SPILL_LONG_TEXT_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => set('description', event.target.value)}
        />
        <TextAreaField
          label={t('spills.fields.containmentMeasures')}
          value={values.containmentMeasures}
          rows={3}
          maxLength={SPILL_LONG_TEXT_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => set('containmentMeasures', event.target.value)}
        />
        <TextAreaField
          label={t('spills.fields.cleanupMeasures')}
          value={values.cleanupMeasures}
          rows={3}
          maxLength={SPILL_LONG_TEXT_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => set('cleanupMeasures', event.target.value)}
        />
        <TextField
          label={t('spills.fields.recoveredQuantity')}
          hint={t('spills.fields.recoveredHint')}
          inputMode="decimal"
          value={values.recoveredQuantity}
          disabled={busy}
          error={showErrors && !recoveredValid ? t('spills.fields.quantityInvalid') : undefined}
          onChange={(event) => set('recoveredQuantity', event.target.value.replace(',', '.'))}
        />
        {readsIncidents && site && !spill?.incidentHidden ? (
          <SelectField
            label={t('spills.fields.incident')}
            hint={t('spills.fields.incidentHint')}
            value={values.incidentId}
            disabled={busy}
            onChange={(event) => set('incidentId', event.target.value)}
          >
            <option value="">{t('spills.fields.noIncident')}</option>
            {spill?.incident && !linkable.some((entry) => entry.id === spill.incident?.id) ? (
              <option value={spill.incident.id}>{spill.incident.number}</option>
            ) : null}
            {linkable.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {`${entry.number} — ${entry.title ?? ''}`}
              </option>
            ))}
          </SelectField>
        ) : null}
        <div role="alert">
          {save.error ? <Notice tone="danger">{describeSpillError(save.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}
