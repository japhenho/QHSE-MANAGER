import {
  classificationLabel,
  todayIn,
  WASTE_NOTES_MAX_LENGTH,
  WASTE_REASON_MAX_LENGTH,
  WASTE_TEXT_MAX_LENGTH,
  type WasteLotView,
  wasteQuantitySchema,
  type WasteTypeSummary,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Notice, SelectField, TextAreaField, TextField } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import {
  correctWasteLot,
  getWasteLotOptions,
  recordWasteLot,
  type WasteLotFields,
  wasteKeys,
} from './api';
import { describeWasteError } from './errors';

interface FormValues {
  siteId: string;
  typeId: string;
  quantity: string;
  producedOn: string;
  storageLocation: string;
  notes: string;
}

const valuesOf = (lot?: WasteLotView): FormValues => ({
  siteId: lot?.site.id ?? '',
  typeId: lot?.type.id ?? '',
  quantity: lot?.quantity ?? '',
  producedOn: lot?.producedOn ?? '',
  storageLocation: lot?.storageLocation ?? '',
  notes: lot?.notes ?? '',
});

/**
 * Records a lot on a site the caller manages, or corrects one in stock: a correction sends
 * only the fields changed, with the version read and a reason.
 */
export function WasteLotFormDialog({
  lot,
  onClose,
  onSaved,
}: {
  lot?: WasteLotView;
  onClose: () => void;
  onSaved: (saved: WasteLotView) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const initial = useRef(valuesOf(lot)).current;
  const [values, setValues] = useState<FormValues>(initial);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: wasteKeys.options,
    queryFn: ({ signal }) => getWasteLotOptions(signal),
  });
  // The current type stays offered while correcting, even archived since.
  const types: WasteTypeSummary[] = [
    ...(options.data?.types ?? []),
    ...(lot && !options.data?.types.some((type) => type.id === lot.type.id) ? [lot.type] : []),
  ];
  const type = types.find((entry) => entry.id === values.typeId);
  const site = lot?.site ?? options.data?.sites.find((entry) => entry.id === values.siteId);
  // A correction never moves the day after the day of recording; a new lot, after today.
  const lastDay = site
    ? todayIn(site.timeZone, lot ? new Date(lot.createdAt) : new Date())
    : undefined;

  const save = useMutation({
    mutationFn: () => {
      const fields: WasteLotFields = {
        typeId: values.typeId,
        quantity: values.quantity.trim(),
        producedOn: values.producedOn,
        storageLocation: values.storageLocation.trim(),
        notes: values.notes.trim() === '' ? null : values.notes.trim(),
      };
      if (!lot) {
        const body = { id: clientId, siteId: values.siteId, ...fields };
        return recordWasteLot(body, keys.keyFor(['record', body]));
      }
      const changed: Partial<WasteLotFields> = {};
      for (const key of Object.keys(fields) as (keyof WasteLotFields)[]) {
        if (initial[key].trim() !== values[key].trim()) {
          Object.assign(changed, { [key]: fields[key] });
        }
      }
      const body = { version: lot.version, reason: reason.trim(), ...changed };
      return correctWasteLot(lot.id, body, keys.keyFor(['correct', lot.id, body]));
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(wasteKeys.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: wasteKeys.history(saved.id) });
      void queryClient.invalidateQueries({ queryKey: [...wasteKeys.all, 'list'] });
      void queryClient.invalidateQueries({ queryKey: [...wasteKeys.all, 'stock'] });
      onSaved(saved);
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => {
      if (lot) void queryClient.invalidateQueries({ queryKey: wasteKeys.detail(lot.id) });
    },
  });

  const fields = [
    'siteId',
    'typeId',
    'quantity',
    'producedOn',
    'storageLocation',
    'notes',
  ] as const;
  const dirty = fields.some((field) => values[field].trim() !== initial[field].trim());
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('waste.fields.required') : undefined;
  const quantityValid = wasteQuantitySchema.safeParse(values.quantity).success;
  const future = lastDay !== undefined && values.producedOn !== '' && values.producedOn > lastDay;
  const set = (field: keyof FormValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));
  const busy = save.isPending;

  return (
    <Dialog
      open
      title={lot ? t('waste.correct.title', { number: lot.number }) : t('waste.record.title')}
      description={lot ? t('waste.correct.description') : t('waste.record.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('waste.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={lot !== undefined && !dirty}
            onClick={() => {
              const required = [
                values.siteId,
                values.typeId,
                values.quantity,
                values.producedOn,
                values.storageLocation,
                ...(lot ? [reason] : []),
              ];
              if (required.some((value) => value.trim() === '') || !quantityValid || future) {
                setShowErrors(true);
                return;
              }
              save.mutate();
            }}
          >
            {lot ? t('waste.correct.open') : t('waste.record.open')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {lot ? null : (
          <SelectField
            label={t('waste.fields.site')}
            value={values.siteId}
            required
            disabled={busy}
            error={missing(values.siteId)}
            onChange={(event) => set('siteId', event.target.value)}
          >
            <option value="">—</option>
            {options.data?.sites.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {t('incidents.siteOption', { company: entry.companyName, site: entry.name })}
              </option>
            ))}
          </SelectField>
        )}
        <SelectField
          label={t('waste.fields.type')}
          value={values.typeId}
          required
          disabled={busy}
          error={missing(values.typeId)}
          onChange={(event) => set('typeId', event.target.value)}
        >
          <option value="">—</option>
          {types.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {`${entry.code} — ${classificationLabel(entry, locale)}`}
            </option>
          ))}
        </SelectField>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={
              type
                ? `${t('waste.fields.quantity')} (${t(`waste.units.${type.unit}`)})`
                : t('waste.fields.quantity')
            }
            hint={t('waste.fields.quantityHint')}
            inputMode="decimal"
            value={values.quantity}
            required
            disabled={busy}
            error={
              missing(values.quantity) ??
              (showErrors && !quantityValid ? t('waste.fields.quantityInvalid') : undefined)
            }
            onChange={(event) => set('quantity', event.target.value.replace(',', '.'))}
          />
          <TextField
            type="date"
            label={t('waste.fields.producedOn')}
            hint={t('waste.fields.producedOnHint')}
            value={values.producedOn}
            max={lastDay}
            required
            disabled={busy}
            error={
              missing(values.producedOn) ??
              (showErrors && future ? t('waste.errors.future_date') : undefined)
            }
            onChange={(event) => set('producedOn', event.target.value)}
          />
        </div>
        <TextField
          label={t('waste.fields.storageLocation')}
          value={values.storageLocation}
          maxLength={WASTE_TEXT_MAX_LENGTH}
          required
          disabled={busy}
          error={missing(values.storageLocation)}
          onChange={(event) => set('storageLocation', event.target.value)}
        />
        <TextAreaField
          label={t('waste.fields.notes')}
          value={values.notes}
          rows={3}
          maxLength={WASTE_NOTES_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => set('notes', event.target.value)}
        />
        {lot ? (
          <TextAreaField
            label={t('waste.correct.reason')}
            value={reason}
            rows={3}
            maxLength={WASTE_REASON_MAX_LENGTH}
            required
            disabled={busy}
            error={showErrors && !reason.trim() ? t('waste.correct.reasonMissing') : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {save.error ? <Notice tone="danger">{describeWasteError(save.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}
