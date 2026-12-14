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
import {
  auditPath,
  capaPath,
  emissionReadingPath,
  equipmentPath,
  incidentPath,
  inspectionPath,
  riskPath,
  ROUTES,
  spillPath,
} from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { auditKeys, getAudit } from '../audits/api';
import { equipmentKeys, getEquipment, getEquipmentChecks } from '../equipment/api';
import { getIncident, incidentKeys } from '../incidents/api';
import { getInspection, inspectionKeys } from '../inspections/api';
import { getRisk, riskKeys } from '../risks/api';
import { emissionKeys, getEmissionReading } from '../emissions/api';
import { getSpill, spillKeys } from '../spills/api';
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
 * `/capa/new`: a standalone action on a site, or — with `?incidentId=`, `?riskId=` or
 * `?inspectionId=&findingId=`, `?auditId=&auditFindingId=` or
 * `?equipmentId=&equipmentCheckId=`, `?spillId=` or `?emissionReadingId=` — an action from that record, placed on its site (the
 * server decides it again).
 */
export default function CapaNewPage() {
  const { t } = useTranslation();
  usePageTitle(t('capa.newTitle'));
  const [search] = useSearchParams();
  const incidentId = search.get('incidentId');
  const riskId = incidentId === null ? search.get('riskId') : null;
  const findingId = incidentId === null && riskId === null ? search.get('findingId') : null;
  const inspectionId = findingId === null ? null : search.get('inspectionId');
  const auditFindingId =
    incidentId === null && riskId === null && findingId === null
      ? search.get('auditFindingId')
      : null;
  const auditId = auditFindingId === null ? null : search.get('auditId');
  const equipmentCheckId =
    incidentId === null && riskId === null && findingId === null && auditFindingId === null
      ? search.get('equipmentCheckId')
      : null;
  const equipmentId = equipmentCheckId === null ? null : search.get('equipmentId');
  const spillId =
    incidentId === null &&
    riskId === null &&
    findingId === null &&
    auditFindingId === null &&
    equipmentCheckId === null
      ? search.get('spillId')
      : null;
  const emissionReadingId =
    incidentId === null &&
    riskId === null &&
    findingId === null &&
    auditFindingId === null &&
    equipmentCheckId === null &&
    spillId === null
      ? search.get('emissionReadingId')
      : null;
  const emissionReading = useQuery({
    queryKey: emissionKeys.reading(emissionReadingId ?? ''),
    queryFn: ({ signal }) => getEmissionReading(emissionReadingId ?? '', signal),
    enabled: emissionReadingId !== null,
  });
  const spill = useQuery({
    queryKey: spillKeys.detail(spillId ?? ''),
    queryFn: ({ signal }) => getSpill(spillId ?? '', signal),
    enabled: spillId !== null,
  });
  const equipment = useQuery({
    queryKey: equipmentKeys.detail(equipmentId ?? ''),
    queryFn: ({ signal }) => getEquipment(equipmentId ?? '', signal),
    enabled: equipmentId !== null,
  });
  const equipmentChecks = useQuery({
    queryKey: equipmentKeys.checks(equipmentId ?? ''),
    queryFn: ({ signal }) => getEquipmentChecks(equipmentId ?? '', signal),
    enabled: equipmentId !== null,
  });
  const equipmentCheck = equipmentChecks.data?.checks.find(
    (item) => item.id === equipmentCheckId && item.actionable,
  );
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
  const inspection = useQuery({
    queryKey: inspectionKeys.detail(inspectionId ?? ''),
    queryFn: ({ signal }) => getInspection(inspectionId ?? '', signal),
    enabled: inspectionId !== null,
  });
  const audit = useQuery({
    queryKey: auditKeys.detail(auditId ?? ''),
    queryFn: ({ signal }) => getAudit(auditId ?? '', signal),
    enabled: auditId !== null,
  });
  const finding = inspection.data?.findingList.find((item) => item.id === findingId);
  const auditFinding = audit.data?.findingList.find(
    (item) => item.id === auditFindingId && item.actionable,
  );
  const record =
    incidentId !== null
      ? incident
      : riskId !== null
        ? risk
        : auditId !== null
          ? audit
          : equipmentId !== null
            ? equipmentChecks
            : spillId !== null
              ? spill
              : emissionReadingId !== null
                ? emissionReading
                : inspection;
  const origin: Origin | undefined =
    incidentId !== null || riskId !== null
      ? (() => {
          const data = incidentId !== null ? incident.data : risk.data;
          return data
            ? {
                type: incidentId !== null ? ('INCIDENT' as const) : ('RISK' as const),
                id: data.id,
                number: data.number,
                siteId: data.siteId,
                siteTimeZone: data.siteTimeZone,
              }
            : undefined;
        })()
      : inspection.data && finding
        ? {
            type: 'INSPECTION_FINDING',
            id: finding.id,
            number: finding.reference,
            siteId: inspection.data.site.id,
            siteTimeZone: inspection.data.site.timeZone,
          }
        : audit.data && auditFinding
          ? {
              type: 'AUDIT_FINDING',
              id: auditFinding.id,
              number: auditFinding.reference,
              siteId: audit.data.site.id,
              siteTimeZone: audit.data.site.timeZone,
            }
          : equipment.data && equipmentCheck
            ? {
                type: 'EQUIPMENT_CHECK',
                id: equipmentCheck.id,
                number: equipmentCheck.reference,
                siteId: equipment.data.site.id,
                siteTimeZone: equipment.data.site.timeZone,
              }
            : spill.data?.actionable
              ? {
                  type: 'SPILL',
                  id: spill.data.id,
                  number: spill.data.number,
                  siteId: spill.data.site.id,
                  siteTimeZone: spill.data.site.timeZone,
                }
              : emissionReading.data?.actionable
                ? {
                    type: 'EMISSION_READING',
                    id: emissionReading.data.id,
                    number: emissionReading.data.number,
                    siteId: emissionReading.data.site.id,
                    siteTimeZone: emissionReading.data.site.timeZone,
                  }
                : undefined;
  const back = incidentId
    ? { to: incidentPath(incidentId), label: t('incidents.back') }
    : riskId
      ? { to: riskPath(riskId), label: t('risks.backToRisk') }
      : inspectionId
        ? { to: inspectionPath(inspectionId), label: t('inspections.backToInspection') }
        : auditId
          ? { to: auditPath(auditId), label: t('audits.backToAudit') }
          : equipmentId
            ? { to: equipmentPath(equipmentId), label: t('equipment.backToEquipment') }
            : spillId
              ? { to: spillPath(spillId), label: t('spills.back') }
              : emissionReadingId
                ? {
                    to: emissionReadingPath(emissionReadingId),
                    label: t('emissions.reading.backToReading'),
                  }
                : { to: ROUTES.capa, label: t('capa.back') };
  const fromRecord =
    incidentId !== null ||
    riskId !== null ||
    inspectionId !== null ||
    auditId !== null ||
    equipmentId !== null ||
    spillId !== null ||
    emissionReadingId !== null;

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
      {fromRecord ? (
        <ListStates
          isPending={record.isPending}
          error={record.error}
          isEmpty={record.isSuccess && origin === undefined}
          emptyTitle={t('capa.create.sourceMissing')}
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
            {t(
              origin.type === 'INCIDENT'
                ? 'capa.create.fromIncident'
                : origin.type === 'RISK'
                  ? 'capa.create.fromRisk'
                  : origin.type === 'AUDIT_FINDING'
                    ? 'capa.create.fromAuditFinding'
                    : origin.type === 'EQUIPMENT_CHECK'
                      ? 'capa.create.fromEquipmentCheck'
                      : origin.type === 'SPILL'
                        ? 'capa.create.fromSpill'
                        : origin.type === 'EMISSION_READING'
                          ? 'capa.create.fromEmissionReading'
                          : 'capa.create.fromFinding',
              { number: origin.number },
            )}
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
