import {
  CAPA_DESCRIPTION_MAX_LENGTH,
  CAPA_PRIORITIES,
  CAPA_TITLE_MAX_LENGTH,
  CAPA_TYPES,
  type CapaPriority,
  type CapaSourceType,
  type CapaType,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  Notice,
  PageHeader,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { capaPath, incidentPath, riskPath, ROUTES } from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { getIncident, incidentKeys } from '../incidents/api';
import { getRisk, riskKeys } from '../risks/api';
import { capaKeys, createAction, type CreateActionBody, getCreationSites } from './api';
import { describeCapaError } from './errors';
import { OwnerField } from './OwnerField';

/** The record an action comes from: the action takes its site. */
interface Origin {
  type: CapaSourceType;
  id: string;
  number: string;
  siteId: string;
  siteTimeZone: string;
}

/**
 * `/capa/new`: a standalone action on a site, or — with `?incidentId=` or `?riskId=` — an
 * action from that record, placed on its site (the server decides it again).
 */
export default function CapaNewPage() {
  const { t } = useTranslation();
  usePageTitle(t('capa.newTitle'));
  const [search] = useSearchParams();
  const incidentId = search.get('incidentId');
  const riskId = incidentId === null ? search.get('riskId') : null;
  const incident = useQuery({
    queryKey: incidentKeys.detail(incidentId ?? ''),
    queryFn: ({ signal }) => getIncident(incidentId ?? '', signal),
    enabled: incidentId !== null,
  });
  const risk = useQuery({
    queryKey: riskKeys.detail(riskId ?? ''),
    queryFn: ({ signal }) => getRisk(riskId ?? '', signal),
    enabled: riskId !== null,
  });
  const record = incidentId !== null ? incident : risk;
  const origin: Origin | undefined = record.data
    ? {
        type: incidentId !== null ? 'INCIDENT' : 'RISK',
        id: record.data.id,
        number: record.data.number,
        siteId: record.data.siteId,
        siteTimeZone: record.data.siteTimeZone,
      }
    : undefined;
  const back = incidentId
    ? { to: incidentPath(incidentId), label: t('incidents.back') }
    : riskId
      ? { to: riskPath(riskId), label: t('risks.backToRisk') }
      : { to: ROUTES.capa, label: t('capa.back') };

  return (
    <>
      <PageHeader
        title={t('capa.newTitle')}
        actions={
          <Link to={back.to} className={buttonClasses({ variant: 'secondary' })}>
            {back.label}
          </Link>
        }
      />
      {incidentId !== null || riskId !== null ? (
        <ListStates
          isPending={record.isPending}
          error={record.error}
          isEmpty={false}
          emptyTitle=""
          onRetry={() => void record.refetch()}
        >
          {origin ? <NewActionForm origin={origin} /> : null}
        </ListStates>
      ) : (
        <NewActionForm />
      )}
    </>
  );
}

interface Values {
  type: CapaType | '';
  priority: CapaPriority | '';
  title: string;
  description: string;
  siteId: string;
  ownerId: string;
  dueDate: string;
}

const EMPTY: Values = {
  type: '',
  priority: '',
  title: '',
  description: '',
  siteId: '',
  ownerId: '',
  dueDate: '',
};

function NewActionForm({ origin }: { origin?: Origin }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [values, setValues] = useState<Values>({ ...EMPTY, siteId: origin?.siteId ?? '' });
  const [showErrors, setShowErrors] = useState(false);
  const sites = useQuery({
    queryKey: capaKeys.sites,
    queryFn: ({ signal }) => getCreationSites(signal),
    enabled: origin === undefined,
  });
  const zone =
    origin?.siteTimeZone ?? sites.data?.find((site) => site.id === values.siteId)?.timeZone;

  const create = useMutation({
    mutationFn: () => {
      const description = values.description.trim();
      const body: CreateActionBody = {
        id: clientId,
        type: values.type as CapaType,
        priority: values.priority as CapaPriority,
        title: values.title.trim(),
        ...(description ? { description } : {}),
        ...(origin ? { source: { type: origin.type, id: origin.id } } : { siteId: values.siteId }),
        ownerId: values.ownerId,
        dueDate: values.dueDate,
      };
      return createAction(body, keys.keyFor(['create', body]));
    },
    onSuccess: (created) => {
      allowNextNavigation();
      queryClient.setQueryData(capaKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: capaKeys.all });
      void navigate(capaPath(created.id));
    },
  });
  const dirty = JSON.stringify(values) !== JSON.stringify({ ...EMPTY, siteId: values.siteId });
  const { blocker, allowNextNavigation } = useUnsavedChangesWarning(dirty || create.isPending);
  const busy = create.isPending;
  const missing = (value: string) =>
    showErrors && value.trim() === '' ? t('capa.fields.required') : undefined;

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    setValues((before) => ({ ...before, [key]: value }));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const required = [values.type, values.priority, values.title.trim(), values.siteId];
    if ([...required, values.ownerId, values.dueDate].some((value) => value === '')) {
      setShowErrors(true);
      return;
    }
    create.mutate();
  }

  if (!origin && sites.isSuccess && sites.data.length === 0) {
    return <Notice tone="info">{t('capa.create.noSite')}</Notice>;
  }

  return (
    <Card>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <UnsavedChangesDialog blocker={blocker} />
        {origin ? (
          <Notice tone="info">
            {origin.type === 'INCIDENT'
              ? t('capa.create.fromIncident', { number: origin.number })
              : t('capa.create.fromRisk', { number: origin.number })}
          </Notice>
        ) : (
          <SelectField
            label={t('capa.fields.site')}
            value={values.siteId}
            disabled={busy || !sites.isSuccess}
            error={missing(values.siteId)}
            onChange={(event) =>
              setValues((before) => ({ ...before, siteId: event.target.value, ownerId: '' }))
            }
          >
            <option value="">{t('capa.choose')}</option>
            {sites.data?.map((site) => (
              <option key={site.id} value={site.id}>
                {t('incidents.siteOption', { company: site.companyName, site: site.name })}
              </option>
            ))}
          </SelectField>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label={t('capa.fields.type')}
            value={values.type}
            disabled={busy}
            error={missing(values.type)}
            onChange={(event) => set('type', event.target.value as Values['type'])}
          >
            <option value="">{t('capa.choose')}</option>
            {CAPA_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`capa.types.${type}`)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t('capa.fields.priority')}
            value={values.priority}
            disabled={busy}
            error={missing(values.priority)}
            onChange={(event) => set('priority', event.target.value as Values['priority'])}
          >
            <option value="">{t('capa.choose')}</option>
            {CAPA_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {t(`capa.priorities.${priority}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField
          label={t('capa.fields.title')}
          value={values.title}
          maxLength={CAPA_TITLE_MAX_LENGTH}
          disabled={busy}
          error={missing(values.title)}
          onChange={(event) => set('title', event.target.value)}
        />
        <TextAreaField
          label={t('capa.fields.description')}
          hint={t('capa.fields.descriptionHint')}
          value={values.description}
          rows={4}
          maxLength={CAPA_DESCRIPTION_MAX_LENGTH}
          disabled={busy}
          onChange={(event) => set('description', event.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <OwnerField
            siteId={values.siteId}
            value={values.ownerId}
            disabled={busy}
            error={values.siteId ? missing(values.ownerId) : undefined}
            onChange={(ownerId) => set('ownerId', ownerId)}
          />
          <TextField
            type="date"
            label={t('capa.fields.dueDate')}
            hint={zone ? t('capa.fields.dueDateHint', { zone }) : undefined}
            value={values.dueDate}
            disabled={busy}
            error={missing(values.dueDate)}
            onChange={(event) => set('dueDate', event.target.value)}
          />
        </div>
        <div role="alert">
          {create.error ? (
            <Notice tone="danger">{describeCapaError(create.error, t)}</Notice>
          ) : null}
        </div>
        <Button type="submit" className="self-start" loading={busy}>
          {t('capa.create.submit')}
        </Button>
      </form>
    </Card>
  );
}
