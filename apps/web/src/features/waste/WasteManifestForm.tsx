import {
  classificationLabel,
  type UpdateWasteManifestRequest,
  WASTE_NOTES_MAX_LENGTH,
  WASTE_TEXT_MAX_LENGTH,
  type WasteManifestView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Notice, SelectField, TextAreaField, TextField } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import {
  createWasteManifest,
  getWasteManifestOptions,
  updateWasteManifest,
  wasteManifestKeys,
} from './api';
import { describeWasteError } from './errors';

interface FormValues {
  siteId: string;
  typeId: string;
  collectorId: string;
  carrier: string;
  destination: string;
  plannedRouteCode: string;
  notes: string;
}

const valuesOf = (manifest?: WasteManifestView): FormValues => ({
  siteId: manifest?.site.id ?? '',
  typeId: manifest?.type.id ?? '',
  collectorId: manifest?.collector.id ?? '',
  carrier: manifest?.carrier ?? '',
  destination: manifest?.destination ?? '',
  plannedRouteCode: manifest?.plannedRoute.code ?? '',
  notes: manifest?.notes ?? '',
});

const EDITABLE = ['collectorId', 'carrier', 'destination', 'plannedRouteCode', 'notes'] as const;

/**
 * Creates a draft manifest on a site the caller manages, or changes a draft: site and type
 * never change afterwards; a change sends only the fields changed, with the version read.
 */
export function WasteManifestFormDialog({
  manifest,
  onClose,
  onSaved,
}: {
  manifest?: WasteManifestView;
  onClose: () => void;
  onSaved: (saved: WasteManifestView) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const initial = useRef(valuesOf(manifest)).current;
  const [values, setValues] = useState<FormValues>(initial);
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: wasteManifestKeys.options,
    queryFn: ({ signal }) => getWasteManifestOptions(signal),
  });
  const type = options.data?.types.find((entry) => entry.id === values.typeId);
  // The collector named stays offered while editing, even if no longer listed.
  const collectors = [
    ...(options.data?.collectors ?? []),
    ...(manifest && !options.data?.collectors.some((entry) => entry.id === manifest.collector.id)
      ? [manifest.collector]
      : []),
  ];

  const save = useMutation({
    mutationFn: () => {
      const trimmed = {
        collectorId: values.collectorId,
        carrier: values.carrier.trim(),
        destination: values.destination.trim(),
        plannedRouteCode: values.plannedRouteCode,
        notes: values.notes.trim() === '' ? null : values.notes.trim(),
      };
      if (!manifest) {
        const body = {
          id: clientId,
          siteId: values.siteId,
          typeId: values.typeId,
          ...trimmed,
        };
        return createWasteManifest(body, keys.keyFor(['create', body]));
      }
      const body: UpdateWasteManifestRequest = { version: manifest.version };
      for (const key of EDITABLE) {
        if (initial[key].trim() !== values[key].trim())
          Object.assign(body, { [key]: trimmed[key] });
      }
      return updateWasteManifest(manifest.id, body, keys.keyFor(['update', manifest.id, body]));
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(wasteManifestKeys.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: wasteManifestKeys.history(saved.id) });
      void queryClient.invalidateQueries({ queryKey: [...wasteManifestKeys.all, 'list'] });
      onSaved(saved);
    },
    onError: () => {
      if (manifest) {
        void queryClient.invalidateQueries({ queryKey: wasteManifestKeys.detail(manifest.id) });
      }
    },
  });

  const required = ['siteId', 'typeId', ...EDITABLE.filter((key) => key !== 'notes')] as const;
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('waste.fields.required') : undefined;
  const dirty = EDITABLE.some((key) => values[key].trim() !== initial[key].trim());
  const set = (field: keyof FormValues, value: string) =>
    setValues((before) => ({ ...before, [field]: value }));
  const busy = save.isPending;
  const submitLabel = manifest ? t('wasteManifests.form.save') : t('wasteManifests.create.open');

  return (
    <Dialog
      open
      title={
        manifest
          ? t('wasteManifests.form.editTitle', { number: manifest.number })
          : t('wasteManifests.create.title')
      }
      description={
        manifest ? t('wasteManifests.form.editDescription') : t('wasteManifests.create.description')
      }
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('waste.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={manifest !== undefined && !dirty}
            onClick={() => {
              if (required.some((key) => values[key].trim() === '')) {
                setShowErrors(true);
                return;
              }
              save.mutate();
            }}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label={t('waste.fields.site')}
          required
          value={values.siteId}
          disabled={busy || manifest !== undefined || !options.data}
          error={missing(values.siteId)}
          onChange={(event) => set('siteId', event.target.value)}
        >
          {manifest ? (
            <option value={manifest.site.id}>{manifest.site.name}</option>
          ) : (
            <>
              <option value="">{t('wasteManifests.form.choose')}</option>
              {options.data?.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {t('incidents.siteOption', { company: site.companyName, site: site.name })}
                </option>
              ))}
            </>
          )}
        </SelectField>
        <SelectField
          label={t('waste.fields.type')}
          required
          hint={manifest ? undefined : t('wasteManifests.form.typeHint')}
          value={values.typeId}
          disabled={busy || manifest !== undefined || !options.data}
          error={missing(values.typeId)}
          onChange={(event) =>
            setValues((before) => ({ ...before, typeId: event.target.value, plannedRouteCode: '' }))
          }
        >
          {manifest ? (
            <option value={manifest.type.id}>{classificationLabel(manifest.type, locale)}</option>
          ) : (
            <>
              <option value="">{t('wasteManifests.form.choose')}</option>
              {options.data?.types.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {`${entry.code} — ${classificationLabel(entry, locale)}`}
                </option>
              ))}
            </>
          )}
        </SelectField>
        <SelectField
          label={t('wasteManifests.fields.collector')}
          required
          hint={t('wasteManifests.form.collectorHint')}
          value={values.collectorId}
          disabled={busy || !options.data}
          error={missing(values.collectorId)}
          onChange={(event) => set('collectorId', event.target.value)}
        >
          <option value="">{t('wasteManifests.form.choose')}</option>
          {collectors.map((collector) => (
            <option key={collector.id} value={collector.id}>
              {`${collector.number} — ${collector.name}`}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('wasteManifests.fields.carrier')}
          required
          value={values.carrier}
          maxLength={WASTE_TEXT_MAX_LENGTH}
          disabled={busy}
          error={missing(values.carrier)}
          onChange={(event) => set('carrier', event.target.value)}
        />
        <TextField
          label={t('wasteManifests.fields.destination')}
          required
          value={values.destination}
          maxLength={WASTE_TEXT_MAX_LENGTH}
          disabled={busy}
          error={missing(values.destination)}
          onChange={(event) => set('destination', event.target.value)}
        />
        <SelectField
          label={t('wasteManifests.fields.plannedRoute')}
          required
          hint={t('wasteManifests.form.routeHint')}
          value={values.plannedRouteCode}
          disabled={busy || (!type && !manifest)}
          error={missing(values.plannedRouteCode)}
          onChange={(event) => set('plannedRouteCode', event.target.value)}
        >
          <option value="">{t('wasteManifests.form.choose')}</option>
          {(type?.routes ?? []).map((route) => (
            <option key={route.code} value={route.code}>
              {`${route.code} — ${classificationLabel(route, locale)}`}
            </option>
          ))}
          {manifest && !type?.routes.some((route) => route.code === manifest.plannedRoute.code) ? (
            <option value={manifest.plannedRoute.code}>{manifest.plannedRoute.code}</option>
          ) : null}
        </SelectField>
        <TextAreaField
          label={t('waste.fields.notes')}
          value={values.notes}
          rows={3}
          maxLength={WASTE_NOTES_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => set('notes', event.target.value)}
        />
        <div role="alert">
          {save.error ? <Notice tone="danger">{describeWasteError(save.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}
