import {
  classificationLabel,
  formatDateTime,
  INCIDENT_REQUIRED_FIELDS,
  type IncidentRequiredField,
  type IncidentView,
  utcToZonedLocal,
  zonedLocalToUtc,
} from '@qhse/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button, Notice, SelectField, TextAreaField, TextField } from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { incidentPath } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import {
  applyTransition,
  createIncident,
  getReportingClassification,
  incidentKeys,
  listReportingSites,
  updateIncident,
} from './api';
import { describeIncidentError } from './errors';
import { IncidentAttachments } from './IncidentAttachments';

/** Pause after the last keystroke before the draft is saved. */
export const AUTOSAVE_DELAY_MS = 1500;

const TEXT_FIELDS = ['title', 'description', 'locationDetail'] as const;
const FIELDS = ['siteId', 'occurredAtLocal', 'eventTypeId', 'severityId', ...TEXT_FIELDS] as const;
type Field = (typeof FIELDS)[number];
type FormValues = Record<Field, string>;

const EMPTY: FormValues = {
  siteId: '',
  occurredAtLocal: '',
  eventTypeId: '',
  severityId: '',
  title: '',
  description: '',
  locationDetail: '',
};

function valuesOf(incident: IncidentView): FormValues {
  return {
    siteId: incident.siteId,
    occurredAtLocal: incident.occurredAtLocal ?? '',
    eventTypeId: incident.eventType?.id ?? '',
    severityId: incident.severity?.id ?? '',
    title: incident.title ?? '',
    description: incident.description ?? '',
    locationDetail: incident.locationDetail ?? '',
  };
}

/** What the server will store: trimmed text. Compared with the last saved values. */
function normalized(values: FormValues): FormValues {
  const copy = { ...values };
  for (const field of TEXT_FIELDS) copy[field] = copy[field].trim();
  return copy;
}

type DateProblem = 'future' | 'nonexistent';

function dateProblem(local: string, timeZone: string | undefined): DateProblem | undefined {
  if (!local || !timeZone) return undefined;
  const instant = zonedLocalToUtc(local, timeZone);
  if (!instant) return 'nonexistent';
  return instant.getTime() > Date.now() ? 'future' : undefined;
}

/**
 * Declaration of an incident: a draft saved automatically once a site is chosen, then
 * submitted. Each save sends only what changed, with the version last read.
 */
export function IncidentForm({ incident: initial }: { incident?: IncidentView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [incident, setIncident] = useState(initial);
  const [values, setValues] = useState<FormValues>(initial ? valuesOf(initial) : EMPTY);
  const [saved, setSaved] = useState<FormValues>(initial ? valuesOf(initial) : EMPTY);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [savedAt, setSavedAt] = useState<Date | undefined>();
  const [showMissing, setShowMissing] = useState(false);

  // Chosen once: a creation retried after a lost answer finds the same draft.
  const [clientId] = useState(newClientId);
  const keys = useRef(new IdempotencyKeys()).current;
  const latest = useRef({ values, saved, incident });
  latest.current = { values, saved, incident };
  const inFlight = useRef<Promise<IncidentView | undefined> | null>(null);

  const sites = useQuery({
    queryKey: incidentKeys.sites,
    queryFn: ({ signal }) => listReportingSites(signal),
  });
  const site = sites.data?.find((item) => item.id === values.siteId);
  const timeZone = site?.timeZone ?? incident?.siteTimeZone;
  const options = useQuery({
    queryKey: incidentKeys.classification(values.siteId),
    queryFn: ({ signal }) => getReportingClassification(values.siteId, signal),
    enabled: values.siteId !== '',
  });

  // A single site: it is chosen for the user.
  const only = sites.data?.length === 1 ? sites.data[0] : undefined;
  useEffect(() => {
    if (only && !initial)
      setValues((current) => (current.siteId ? current : { ...current, siteId: only.id }));
  }, [only, initial]);

  // Another site may not offer the chosen type or severity: they are cleared.
  useEffect(() => {
    if (!options.data) return;
    const offered = new Set(options.data.map((item) => item.id));
    setValues((current) => {
      const next = { ...current };
      if (next.eventTypeId && !offered.has(next.eventTypeId)) next.eventTypeId = '';
      if (next.severityId && !offered.has(next.severityId)) next.severityId = '';
      return next.eventTypeId === current.eventTypeId && next.severityId === current.severityId
        ? current
        : next;
    });
  }, [options.data]);

  const problem = dateProblem(values.occurredAtLocal, timeZone);
  const current = normalized(values);
  const changed = FIELDS.filter((field) => current[field] !== saved[field]);
  const dirty = changed.length > 0;
  // A site alone (chosen for the user when there is only one) is not a declaration yet:
  // no draft, and no number drawn, before something is typed.
  const started =
    incident !== undefined || FIELDS.some((field) => field !== 'siteId' && current[field] !== '');

  const { blocker, allowNextNavigation } = useUnsavedChangesWarning((dirty && started) || saving);

  /** Saves what changed and is valid; resolves with the saved draft (undefined on failure). */
  async function save(): Promise<IncidentView | undefined> {
    if (inFlight.current) await inFlight.current;
    const state = latest.current;
    const now = normalized(state.values);
    if (!now.siteId) return state.incident;
    const zone =
      sites.data?.find((item) => item.id === now.siteId)?.timeZone ?? state.incident?.siteTimeZone;
    const body: Record<string, string | null> = {};
    for (const field of FIELDS) {
      if (now[field] === state.saved[field]) continue;
      if (field === 'siteId' && !state.incident) continue;
      if (field === 'occurredAtLocal' && dateProblem(now[field], zone)) continue;
      body[field] = field === 'siteId' ? now[field] : now[field] || null;
    }
    if (state.incident && Object.keys(body).length === 0) return state.incident;

    const run = (async () => {
      setSaving(true);
      try {
        const result = state.incident
          ? await updateIncident(
              state.incident.id,
              { ...body, version: state.incident.version },
              keys.keyFor(['update', state.incident.id, state.incident.version, body]),
            )
          : await createIncident(
              { id: clientId, siteId: now.siteId, ...body },
              keys.keyFor(['create', body]),
            );
        keys.reset();
        latest.current.incident = result;
        latest.current.saved = valuesOf(result);
        setIncident(result);
        setSaved(valuesOf(result));
        setSavedAt(new Date());
        setError(null);
        queryClient.setQueryData(incidentKeys.detail(result.id), result);
        void queryClient.invalidateQueries({ queryKey: [...incidentKeys.all, 'list'] });
        return result;
      } catch (failure) {
        setError(failure);
        return undefined;
      } finally {
        setSaving(false);
      }
    })();
    inFlight.current = run;
    try {
      return await run;
    } finally {
      inFlight.current = null;
    }
  }

  // Autosave: a pause in typing saves the draft.
  useEffect(() => {
    if (!dirty || !started || !values.siteId) return;
    const timer = setTimeout(() => void save(), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // `save` reads the latest state through a ref: it need not be a dependency.
  }, [values, saved]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setShowMissing(true);
    if (!values.siteId || problem) return;
    setSubmitting(true);
    try {
      const draft = await save();
      if (!draft || draft.missingFields.length > 0) return;
      const result = await applyTransition(
        draft.id,
        { action: 'submit', version: draft.version },
        keys.keyFor(['submit', draft.id, draft.version]),
      );
      keys.reset();
      queryClient.setQueryData(incidentKeys.detail(result.id), result);
      void queryClient.invalidateQueries({ queryKey: [...incidentKeys.all, 'list'] });
      allowNextNavigation();
      void navigate(incidentPath(result.id), { replace: true });
    } catch (failure) {
      setError(failure);
    } finally {
      setSubmitting(false);
    }
  }

  function set(field: Field, value: string) {
    setValues((before) => ({ ...before, [field]: value }));
  }

  const missing = new Set<IncidentRequiredField>(
    showMissing ? INCIDENT_REQUIRED_FIELDS.filter((field) => !current[field]) : [],
  );
  const missingError = (field: IncidentRequiredField) =>
    missing.has(field) ? t(`incidents.fieldErrors.${field}`) : undefined;
  const busy = submitting;
  const eventTypes = options.data?.filter((item) => item.kind === 'EVENT_TYPE') ?? [];
  const severities = options.data?.filter((item) => item.kind === 'SEVERITY') ?? [];

  let status: string | undefined;
  if (saving) status = t('incidents.autosave.saving');
  else if (!values.siteId) status = t('incidents.autosave.chooseSite');
  else if (savedAt && !dirty)
    status = t('incidents.autosave.savedAt', {
      time: formatDateTime(savedAt, { locale, timeZone: deviceTimeZone(), showZone: false }),
    });
  else if (incident && !dirty) status = t('incidents.autosave.upToDate');

  return (
    <>
      <UnsavedChangesDialog blocker={blocker} />
      <form
        noValidate
        onSubmit={(event) => void onSubmit(event)}
        className="flex flex-col gap-5 rounded-card border border-line bg-surface p-4 sm:p-6"
      >
        <Notice tone="info">
          {incident
            ? t('incidents.draftNotice', { number: incident.number })
            : t('incidents.newNotice')}
        </Notice>

        <div role="alert">
          {error ? (
            <Notice tone="danger">{describeIncidentError(error, t)}</Notice>
          ) : missing.size > 0 || (showMissing && (!values.siteId || problem)) ? (
            <Notice tone="danger">{t('incidents.incompleteNotice')}</Notice>
          ) : null}
        </div>
        <p role="status" className="min-h-6 text-sm text-fg-muted">
          {status}
        </p>

        <div className="grid gap-5 sm:grid-cols-2">
          <SelectField
            label={t('incidents.fields.site')}
            value={values.siteId}
            disabled={busy}
            error={showMissing && !values.siteId ? t('incidents.fieldErrors.siteId') : undefined}
            hint={sites.data?.length === 0 ? t('incidents.noReportingSite') : undefined}
            onChange={(event) => set('siteId', event.target.value)}
          >
            <option value="">{t('incidents.fields.choose')}</option>
            {sites.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {t('incidents.siteOption', { company: item.companyName, site: item.name })}
              </option>
            ))}
            {incident && !site ? (
              <option value={incident.siteId}>{incident.siteName}</option>
            ) : null}
          </SelectField>

          <TextField
            type="datetime-local"
            label={t('incidents.fields.occurredAt')}
            hint={timeZone ? t('incidents.fields.occurredAtHint', { zone: timeZone }) : undefined}
            value={values.occurredAtLocal}
            max={timeZone ? utcToZonedLocal(new Date(), timeZone) : undefined}
            disabled={busy || !values.siteId}
            error={
              problem
                ? t(`incidents.fieldErrors.occurredAt_${problem}`)
                : missingError('occurredAtLocal')
            }
            onChange={(event) => set('occurredAtLocal', event.target.value)}
          />

          <SelectField
            label={t('incidents.fields.eventType')}
            value={values.eventTypeId}
            disabled={busy || !values.siteId}
            error={missingError('eventTypeId')}
            onChange={(event) => set('eventTypeId', event.target.value)}
          >
            <option value="">{t('incidents.fields.choose')}</option>
            {eventTypes.map((item) => (
              <option key={item.id} value={item.id}>
                {classificationLabel(item, locale)}
              </option>
            ))}
          </SelectField>

          <SelectField
            label={t('incidents.fields.severity')}
            value={values.severityId}
            disabled={busy || !values.siteId}
            error={missingError('severityId')}
            onChange={(event) => set('severityId', event.target.value)}
          >
            <option value="">{t('incidents.fields.choose')}</option>
            {severities.map((item) => (
              <option key={item.id} value={item.id}>
                {classificationLabel(item, locale)}
              </option>
            ))}
          </SelectField>

          <TextField
            fieldClassName="sm:col-span-2"
            label={t('incidents.fields.title')}
            value={values.title}
            maxLength={200}
            disabled={busy}
            error={missingError('title')}
            onChange={(event) => set('title', event.target.value)}
          />

          <TextAreaField
            fieldClassName="sm:col-span-2"
            label={t('incidents.fields.description')}
            hint={t('incidents.fields.descriptionHint')}
            value={values.description}
            rows={5}
            maxLength={4000}
            disabled={busy}
            error={missingError('description')}
            onChange={(event) => set('description', event.target.value)}
          />

          <TextField
            fieldClassName="sm:col-span-2"
            label={t('incidents.fields.locationDetail')}
            hint={t('incidents.fields.locationDetailHint')}
            value={values.locationDetail}
            maxLength={200}
            disabled={busy}
            onChange={(event) => set('locationDetail', event.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button type="submit" loading={submitting}>
            {submitting ? t('incidents.submitting') : t('incidents.submit')}
          </Button>
          <p className="text-sm text-fg-muted">{t('incidents.submitHint')}</p>
        </div>
      </form>
      {incident ? <IncidentAttachments incident={incident} /> : null}
    </>
  );
}
