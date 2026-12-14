import {
  createEmissionLimitSchema,
  EMISSION_TEXT_MAX_LENGTH,
  type EmissionPointView,
  formatCalendarDate,
  formatDateTime,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { emissionReadingPath, emissionReadingsOfPointPath, ROUTES } from '../../app/navigation';
import {
  Button,
  buttonClasses,
  Card,
  DataTable,
  type DataTableColumn,
  Notice,
  PageHeader,
  SelectField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  addEmissionLimit,
  emissionKeys,
  getEmissionPoint,
  getEmissionPointHistory,
  listEmissionParameters,
  setEmissionPointArchived,
} from './api';
import {
  EmissionBoundsText,
  EmissionResultBadge,
  EmissionValue,
  InstrumentFlag,
  parameterName,
} from './EmissionBadges';
import { EmissionPointFormDialog } from './EmissionPointForm';
import { describeEmissionError } from './errors';
import { ReadingDialog } from './ReadingDialog';

type PointReading = EmissionPointView['readings'][number];
type PointLimit = EmissionPointView['limits'][number];

/** `/emission-points/:id`: a measuring point, its dated limits, readings and history. */
export default function EmissionPointPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const point = useQuery({
    queryKey: emissionKeys.point(id),
    queryFn: ({ signal }) => getEmissionPoint(id, signal),
  });
  const data = point.data;
  const title = data ? t('emissions.point.title', { code: data.code, name: data.name }) : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.emissionPoints} className={buttonClasses({ variant: 'secondary' })}>
            {t('emissions.points.back')}
          </Link>
        }
      />
      <ListStates
        isPending={point.isPending}
        error={point.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void point.refetch()}
      >
        {data ? <PointBody point={data} /> : null}
      </ListStates>
    </>
  );
}

function PointBody({ point }: { point: EmissionPointView }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [editing, setEditing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const archive = useMutation({
    mutationFn: (archived: boolean) =>
      setEmissionPointArchived(
        point.id,
        archived,
        keys.keyFor([archived ? 'archive' : 'restore', point.id, point.version]),
      ),
    onSuccess: async (next) => {
      setNotice(undefined);
      queryClient.setQueryData(emissionKeys.point(next.id), next);
      await queryClient.invalidateQueries({ queryKey: emissionKeys.all });
    },
    onError: (error) => setNotice(describeEmissionError(error, t)),
  });
  const archived = point.archivedAt !== null;
  return (
    <div className="flex flex-col gap-6">
      {archived ? <Notice tone="info">{t('emissions.point.archived')}</Notice> : null}
      {notice ? <Notice tone="danger">{notice}</Notice> : null}
      <Summary point={point} />
      {point.canManage || point.canRecord ? (
        <Card title={t('emissions.point.actions')}>
          <div className="flex flex-wrap gap-3">
            {point.canRecord && !archived ? (
              <Button onClick={() => setRecording(true)}>{t('emissions.readings.record')}</Button>
            ) : null}
            {point.canManage && !archived ? (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {t('emissions.point.edit')}
              </Button>
            ) : null}
            {point.canManage ? (
              <Button
                variant="ghost"
                loading={archive.isPending}
                onClick={() => archive.mutate(!archived)}
              >
                {archived ? t('emissions.point.restore') : t('emissions.point.archive')}
              </Button>
            ) : null}
          </div>
        </Card>
      ) : null}
      <LimitsCard point={point} />
      <ReadingsCard point={point} />
      <HistoryCard point={point} />
      {editing ? (
        <EmissionPointFormDialog
          point={point}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}
      {recording ? (
        <ReadingDialog
          pointId={point.id}
          onClose={() => setRecording(false)}
          onSaved={(saved) => {
            setRecording(false);
            void navigate(emissionReadingPath(saved.id));
          }}
        />
      ) : null}
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

function Summary({ point }: { point: EmissionPointView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  return (
    <Card>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Item label={t('emissions.points.fields.code')}>
          <span className="font-mono">{point.code}</span>
        </Item>
        <Item label={t('emissions.points.fields.kind')}>{t(`emissions.kinds.${point.kind}`)}</Item>
        <Item label={t('emissions.points.fields.site')}>
          {t('incidents.siteOption', { company: point.site.companyName, site: point.site.name })}
        </Item>
        {point.description ? (
          <Item label={t('emissions.points.fields.description')}>{point.description}</Item>
        ) : null}
        <Item label={t('emissions.point.createdAt')}>
          {formatDateTime(point.createdAt, { locale, timeZone: point.site.timeZone })}
        </Item>
      </dl>
    </Card>
  );
}

function LimitsCard({ point }: { point: EmissionPointView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const columns: DataTableColumn<PointLimit>[] = [
    {
      key: 'parameter',
      header: t('emissions.limits.columns.parameter'),
      cell: (limit) => parameterName(limit.parameter, locale),
    },
    {
      key: 'bounds',
      header: t('emissions.limits.columns.bounds'),
      cell: (limit) => <EmissionBoundsText bounds={limit} unit={limit.parameter.unit} />,
    },
    {
      key: 'effectiveFrom',
      header: t('emissions.limits.columns.effectiveFrom'),
      cell: (limit) => (
        <span className="flex flex-wrap items-center gap-2">
          {formatCalendarDate(limit.effectiveFrom, locale)}
          {limit.inForce ? (
            <span className="text-sm font-semibold text-fg">{t('emissions.limits.inForce')}</span>
          ) : null}
        </span>
      ),
    },
    { key: 'origin', header: t('emissions.limits.columns.origin'), cell: (limit) => limit.origin },
  ];
  return (
    <Card title={t('emissions.limits.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('emissions.limits.explanation')}</p>
        {point.limits.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('emissions.limits.none')}</p>
        ) : (
          <DataTable
            caption={t('emissions.limits.title')}
            columns={columns}
            rows={point.limits}
            rowKey={(limit) => limit.id}
            minWidth="40rem"
          />
        )}
        {point.canManage && point.archivedAt === null ? <LimitForm point={point} /> : null}
      </div>
    </Card>
  );
}

interface LimitValues {
  parameterId: string;
  effectiveFrom: string;
  minValue: string;
  maxValue: string;
  origin: string;
}

function LimitForm({ point }: { point: EmissionPointView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const empty: LimitValues = {
    parameterId: '',
    effectiveFrom: point.today,
    minValue: '',
    maxValue: '',
    origin: '',
  };
  const [values, setValues] = useState<LimitValues>(empty);
  const [clientId, setClientId] = useState(newClientId);
  const [showErrors, setShowErrors] = useState(false);
  const [done, setDone] = useState<string | undefined>();
  const dirty = JSON.stringify(values) !== JSON.stringify(empty);
  const { blocker } = useUnsavedChangesWarning(dirty);
  const parameters = useQuery({
    queryKey: emissionKeys.parameters('active'),
    queryFn: ({ signal }) => listEmissionParameters('active', signal),
  });
  const body = {
    id: clientId,
    parameterId: values.parameterId,
    effectiveFrom: values.effectiveFrom,
    minValue: values.minValue.trim() === '' ? null : values.minValue.trim(),
    maxValue: values.maxValue.trim() === '' ? null : values.maxValue.trim(),
    origin: values.origin,
  };
  const parsed = createEmissionLimitSchema.safeParse(body);
  const invalid = new Set(
    parsed.success ? [] : parsed.error.issues.map((issue) => String(issue.path[0])),
  );
  const errorOf = (field: string, key: 'required' | 'boundsInvalid' | 'valueInvalid') =>
    showErrors && invalid.has(field) ? t(`emissions.limits.form.${key}`) : undefined;
  const add = useMutation({
    mutationFn: () => addEmissionLimit(point.id, body, keys.keyFor(['limit', body])),
    onSuccess: async (next) => {
      queryClient.setQueryData(emissionKeys.point(next.id), next);
      void queryClient.invalidateQueries({ queryKey: emissionKeys.history(next.id) });
      await queryClient.invalidateQueries({ queryKey: emissionKeys.readingOptions(next.id) });
      setDone(t('emissions.limits.form.added'));
      setValues(empty);
      setClientId(newClientId());
      setShowErrors(false);
    },
  });
  const set = <K extends keyof LimitValues>(field: K, value: LimitValues[K]) => {
    setDone(undefined);
    setValues((before) => ({ ...before, [field]: value }));
  };
  return (
    <form
      noValidate
      className="grid gap-4 border-t border-line pt-4 md:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!parsed.success) {
          setShowErrors(true);
          return;
        }
        add.mutate();
      }}
    >
      <UnsavedChangesDialog blocker={blocker} />
      <h3 className="font-semibold text-fg md:col-span-2">{t('emissions.limits.form.title')}</h3>
      <p className="text-sm text-fg-muted md:col-span-2">{t('emissions.limits.form.hint')}</p>
      <SelectField
        label={t('emissions.limits.form.parameter')}
        value={values.parameterId}
        disabled={add.isPending || !parameters.isSuccess}
        error={errorOf('parameterId', 'required')}
        onChange={(event) => set('parameterId', event.target.value)}
      >
        <option value="">—</option>
        {parameters.data?.items.map((parameter) => (
          <option key={parameter.id} value={parameter.id}>
            {parameterName(parameter, locale)}
          </option>
        ))}
      </SelectField>
      <TextField
        type="date"
        label={t('emissions.limits.form.effectiveFrom')}
        value={values.effectiveFrom}
        disabled={add.isPending}
        error={errorOf('effectiveFrom', 'required')}
        onChange={(event) => set('effectiveFrom', event.target.value)}
      />
      <TextField
        label={t('emissions.limits.form.minValue')}
        inputMode="decimal"
        value={values.minValue}
        disabled={add.isPending}
        error={errorOf('minValue', 'valueInvalid')}
        onChange={(event) => set('minValue', event.target.value)}
      />
      <TextField
        label={t('emissions.limits.form.maxValue')}
        inputMode="decimal"
        value={values.maxValue}
        disabled={add.isPending}
        error={errorOf('maxValue', 'boundsInvalid')}
        onChange={(event) => set('maxValue', event.target.value)}
      />
      <div className="md:col-span-2">
        <TextField
          label={t('emissions.limits.form.origin')}
          hint={t('emissions.limits.form.originHint')}
          value={values.origin}
          maxLength={EMISSION_TEXT_MAX_LENGTH}
          disabled={add.isPending}
          error={errorOf('origin', 'required')}
          onChange={(event) => set('origin', event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-3 md:col-span-2" role="status">
        {add.error ? <Notice tone="danger">{describeEmissionError(add.error, t)}</Notice> : null}
        {done ? <Notice tone="success">{done}</Notice> : null}
      </div>
      <div className="md:col-span-2">
        <Button type="submit" loading={add.isPending} disabled={!dirty}>
          {t('emissions.limits.form.submit')}
        </Button>
      </div>
    </form>
  );
}

function ReadingsCard({ point }: { point: EmissionPointView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const columns: DataTableColumn<PointReading>[] = [
    {
      key: 'number',
      header: t('emissions.readings.columns.number'),
      className: 'font-mono whitespace-nowrap',
      cell: (reading) => (
        <Link
          to={emissionReadingPath(reading.id)}
          className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
        >
          {reading.number}
        </Link>
      ),
    },
    {
      key: 'sampledOn',
      header: t('emissions.readings.columns.sampledOn'),
      cell: (reading) => formatCalendarDate(reading.sampledOn, locale),
    },
    {
      key: 'parameter',
      header: t('emissions.readings.columns.parameter'),
      cell: (reading) => parameterName(reading.parameter, locale),
    },
    {
      key: 'value',
      header: t('emissions.readings.columns.value'),
      cell: (reading) => <EmissionValue value={reading.value} unit={reading.parameter.unit} />,
    },
    {
      key: 'result',
      header: t('emissions.readings.columns.result'),
      cell: (reading) => (
        <span className="flex flex-wrap items-center gap-2">
          <EmissionResultBadge result={reading.result} />
          {reading.instrumentFlagged ? <InstrumentFlag /> : null}
          {reading.correctedBy ? (
            <span className="text-sm text-fg-muted">
              {t('emissions.readings.correctedBy', { number: reading.correctedBy.number })}
            </span>
          ) : null}
        </span>
      ),
    },
  ];
  return (
    <Card
      title={t('emissions.point.readings')}
      aside={
        <Link
          to={emissionReadingsOfPointPath(point.id)}
          className="text-sm font-semibold text-primary underline underline-offset-4"
        >
          {t('emissions.point.allReadings')}
        </Link>
      }
    >
      {point.readings.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('emissions.point.noReadings')}</p>
      ) : (
        <DataTable
          caption={t('emissions.point.readings')}
          columns={columns}
          rows={point.readings}
          rowKey={(reading) => reading.id}
          minWidth="44rem"
        />
      )}
    </Card>
  );
}

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'archived',
  'restored',
  'limit_added',
  'reading_recorded',
  'report_link_issued',
]);
const FIELD_NAMES = new Set(['name', 'kind', 'description']);

function HistoryCard({ point }: { point: EmissionPointView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: emissionKeys.history(point.id),
    queryFn: ({ signal }) => getEmissionPointHistory(point.id, signal),
  });
  return (
    <Card title={t('emissions.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('emissions.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^emission_point\./, '');
            const fields = entry.changes
              .filter((field) => FIELD_NAMES.has(field))
              .map((field) => t(`emissions.history.fieldNames.${field as 'name'}`));
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`emissions.history.${event as 'created'}`, {
                        reference: entry.reference ?? '',
                      })
                    : entry.action}
                </p>
                {fields.length > 0 ? (
                  <p className="text-sm text-fg">
                    {t('emissions.history.changes', { fields: fields.join(', ') })}
                  </p>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('emissions.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: point.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('emissions.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
