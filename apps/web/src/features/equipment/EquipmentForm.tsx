import {
  classificationLabel,
  EQUIPMENT_CRITICALITIES,
  EQUIPMENT_TEXT_MAX_LENGTH,
  type EquipmentCriticality,
  type EquipmentView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Notice, SelectField, TextField } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import {
  type EquipmentFields,
  equipmentKeys,
  getEquipmentOptions,
  registerEquipment,
  updateEquipment,
} from './api';
import { describeEquipmentError } from './errors';

interface FormValues {
  siteId: string;
  categoryId: string;
  name: string;
  criticality: EquipmentCriticality | '';
  manufacturer: string;
  model: string;
  serialNumber: string;
  location: string;
}

const OPTIONAL = ['manufacturer', 'model', 'serialNumber', 'location'] as const;

const valuesOf = (equipment?: EquipmentView): FormValues => ({
  siteId: equipment?.site.id ?? '',
  categoryId: equipment?.category.id ?? '',
  name: equipment?.name ?? '',
  criticality: equipment?.criticality ?? '',
  manufacturer: equipment?.manufacturer ?? '',
  model: equipment?.model ?? '',
  serialNumber: equipment?.serialNumber ?? '',
  location: equipment?.location ?? '',
});

/**
 * Registers equipment on a site the caller manages, or changes one: only the fields that
 * changed are sent, with the version read.
 */
export function EquipmentFormDialog({
  equipment,
  onClose,
  onSaved,
}: {
  equipment?: EquipmentView;
  onClose: () => void;
  onSaved: (saved: EquipmentView) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const initial = useRef(valuesOf(equipment)).current;
  const [values, setValues] = useState<FormValues>(initial);
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: equipmentKeys.options,
    queryFn: ({ signal }) => getEquipmentOptions(signal),
  });
  // The current category stays offered while editing, even archived since.
  const categories = [
    ...(options.data?.categories ?? []),
    ...(equipment &&
    !options.data?.categories.some((category) => category.id === equipment.category.id)
      ? [equipment.category]
      : []),
  ];

  const save = useMutation({
    mutationFn: () => {
      const text = (value: string) => (value.trim() === '' ? null : value.trim());
      const fields: EquipmentFields = {
        siteId: values.siteId,
        categoryId: values.categoryId,
        name: values.name.trim(),
        criticality: values.criticality as EquipmentCriticality,
        manufacturer: text(values.manufacturer),
        model: text(values.model),
        serialNumber: text(values.serialNumber),
        location: text(values.location),
      };
      if (!equipment) {
        const body = { id: clientId, ...fields };
        return registerEquipment(body, keys.keyFor(['register', body]));
      }
      const changed: Partial<EquipmentFields> = {};
      for (const key of Object.keys(fields) as (keyof EquipmentFields)[]) {
        if (initial[key].trim() !== values[key].trim()) {
          Object.assign(changed, { [key]: fields[key] });
        }
      }
      const body = { version: equipment.version, ...changed };
      return updateEquipment(equipment.id, body, keys.keyFor(['update', equipment.id, body]));
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(equipmentKeys.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: equipmentKeys.history(saved.id) });
      void queryClient.invalidateQueries({ queryKey: [...equipmentKeys.all, 'list'] });
      onSaved(saved);
    },
  });

  const dirty = (Object.keys(initial) as (keyof FormValues)[]).some(
    (field) => values[field].trim() !== initial[field].trim(),
  );
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('equipment.fields.required') : undefined;
  const set = (field: keyof FormValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));
  const busy = save.isPending;

  return (
    <Dialog
      open
      title={
        equipment
          ? t('equipment.edit.title', { number: equipment.number })
          : t('equipment.register.title')
      }
      description={
        equipment ? t('equipment.edit.description') : t('equipment.register.description')
      }
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('equipment.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={equipment !== undefined && !dirty}
            onClick={() => {
              const required = [values.siteId, values.categoryId, values.name, values.criticality];
              if (required.some((value) => value.trim() === '')) {
                setShowErrors(true);
                return;
              }
              save.mutate();
            }}
          >
            {equipment ? t('equipment.edit.confirm') : t('equipment.register.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {options.isSuccess && options.data.sites.length === 0 ? (
          <Notice tone="info">{t('equipment.register.noSite')}</Notice>
        ) : null}
        {options.isSuccess && categories.length === 0 ? (
          <Notice tone="info">{t('equipment.register.noCategory')}</Notice>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label={t('equipment.fields.site')}
            hint={equipment ? t('equipment.edit.siteHint') : undefined}
            value={values.siteId}
            disabled={busy || !options.isSuccess}
            error={missing(values.siteId)}
            onChange={(event) => set('siteId', event.target.value)}
          >
            <option value="">{t('equipment.choose')}</option>
            {options.data?.sites.map((site) => (
              <option key={site.id} value={site.id}>
                {t('incidents.siteOption', { company: site.companyName, site: site.name })}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t('equipment.fields.category')}
            value={values.categoryId}
            disabled={busy || !options.isSuccess}
            error={missing(values.categoryId)}
            onChange={(event) => set('categoryId', event.target.value)}
          >
            <option value="">{t('equipment.choose')}</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {classificationLabel(category, locale)}
              </option>
            ))}
          </SelectField>
          <TextField
            label={t('equipment.fields.name')}
            value={values.name}
            maxLength={EQUIPMENT_TEXT_MAX_LENGTH}
            required
            disabled={busy}
            error={missing(values.name)}
            onChange={(event) => set('name', event.target.value)}
          />
          <SelectField
            label={t('equipment.fields.criticality')}
            hint={t('equipment.fields.criticalityHint')}
            value={values.criticality}
            disabled={busy}
            error={missing(values.criticality)}
            onChange={(event) => set('criticality', event.target.value)}
          >
            <option value="">{t('equipment.choose')}</option>
            {EQUIPMENT_CRITICALITIES.map((criticality) => (
              <option key={criticality} value={criticality}>
                {t(`equipment.criticalities.${criticality}`)}
              </option>
            ))}
          </SelectField>
          {OPTIONAL.map((field) => (
            <TextField
              key={field}
              label={t(`equipment.fields.${field}`)}
              value={values[field]}
              maxLength={EQUIPMENT_TEXT_MAX_LENGTH}
              disabled={busy}
              onChange={(event) => set(field, event.target.value)}
            />
          ))}
        </div>
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeEquipmentError(save.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
