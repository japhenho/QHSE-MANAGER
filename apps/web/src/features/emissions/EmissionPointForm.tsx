import {
  createEmissionPointSchema,
  EMISSION_NOTES_MAX_LENGTH,
  EMISSION_POINT_KINDS,
  EMISSION_TEXT_MAX_LENGTH,
  type EmissionPointKind,
  type EmissionPointView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Notice, SelectField, TextAreaField, TextField } from '../../components/ui';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import {
  createEmissionPoint,
  emissionKeys,
  getEmissionPointOptions,
  updateEmissionPoint,
} from './api';
import { describeEmissionError } from './errors';

/**
 * Creates a measuring point on a site where the caller manages emissions, or changes the
 * name, kind and description of one (its site and code never change).
 */
export function EmissionPointFormDialog({
  point,
  onClose,
  onSaved,
}: {
  point?: EmissionPointView;
  onClose: () => void;
  onSaved: (saved: EmissionPointView) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [clientId] = useState(newClientId);
  const [siteId, setSiteId] = useState(point?.site.id ?? '');
  const [code, setCode] = useState(point?.code ?? '');
  const [name, setName] = useState(point?.name ?? '');
  const [kind, setKind] = useState<EmissionPointKind | ''>(point?.kind ?? '');
  const [description, setDescription] = useState(point?.description ?? '');
  const [showErrors, setShowErrors] = useState(false);
  const options = useQuery({
    queryKey: emissionKeys.pointOptions,
    queryFn: ({ signal }) => getEmissionPointOptions(signal),
    enabled: point === undefined,
  });

  const parsed = createEmissionPointSchema.safeParse({
    siteId: point ? point.site.id : siteId,
    code: point ? point.code : code,
    name,
    kind,
    description: description.trim() === '' ? undefined : description,
  });
  const invalid = new Set(
    parsed.success ? [] : parsed.error.issues.map((issue) => String(issue.path[0])),
  );
  const errorOf = (field: string) =>
    showErrors && invalid.has(field) ? t('emissions.points.form.invalidField') : undefined;

  const save = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error('invalid');
      const fields = { name: parsed.data.name, kind: parsed.data.kind };
      if (point) {
        // A description cleared is sent as null.
        const body = {
          version: point.version,
          ...fields,
          description: parsed.data.description ?? null,
        };
        return updateEmissionPoint(point.id, body, keys.keyFor(['update', point.id, body]));
      }
      const body = {
        id: clientId,
        siteId: parsed.data.siteId,
        code: parsed.data.code,
        ...fields,
        ...(parsed.data.description ? { description: parsed.data.description } : {}),
      };
      return createEmissionPoint(body, keys.keyFor(['create', body]));
    },
    onSuccess: async (saved) => {
      queryClient.setQueryData(emissionKeys.point(saved.id), saved);
      await queryClient.invalidateQueries({ queryKey: emissionKeys.all });
      onSaved(saved);
    },
  });

  return (
    <Dialog
      open
      title={
        point
          ? t('emissions.points.form.editTitle', { code: point.code })
          : t('emissions.points.form.createTitle')
      }
      description={t('emissions.points.form.description')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('emissions.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              if (!parsed.success) {
                setShowErrors(true);
                return;
              }
              save.mutate();
            }}
          >
            {point ? t('emissions.points.form.save') : t('emissions.points.form.create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {point ? null : (
          <>
            <SelectField
              label={t('emissions.points.fields.site')}
              value={siteId}
              disabled={save.isPending || !options.isSuccess}
              error={errorOf('siteId')}
              onChange={(event) => setSiteId(event.target.value)}
            >
              <option value="">—</option>
              {options.data?.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {t('incidents.siteOption', { company: site.companyName, site: site.name })}
                </option>
              ))}
            </SelectField>
            <TextField
              label={t('emissions.points.fields.code')}
              hint={t('emissions.points.fields.codeHint')}
              value={code}
              disabled={save.isPending}
              error={errorOf('code')}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </>
        )}
        <TextField
          label={t('emissions.points.fields.name')}
          value={name}
          maxLength={EMISSION_TEXT_MAX_LENGTH}
          disabled={save.isPending}
          error={errorOf('name')}
          onChange={(event) => setName(event.target.value)}
        />
        <SelectField
          label={t('emissions.points.fields.kind')}
          value={kind}
          disabled={save.isPending}
          error={errorOf('kind')}
          onChange={(event) => setKind(event.target.value as EmissionPointKind | '')}
        >
          <option value="">—</option>
          {EMISSION_POINT_KINDS.map((value) => (
            <option key={value} value={value}>
              {t(`emissions.kinds.${value}`)}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label={t('emissions.points.fields.description')}
          value={description}
          rows={3}
          maxLength={EMISSION_NOTES_MAX_LENGTH}
          disabled={save.isPending}
          onChange={(event) => setDescription(event.target.value)}
        />
        <div role="alert">
          {save.error ? (
            <Notice tone="danger">{describeEmissionError(save.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
