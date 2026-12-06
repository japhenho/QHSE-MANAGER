import {
  formatDateTime,
  formatNumber,
  WORKED_HOURS_CATEGORIES,
  WORKED_HOURS_IMPORT_MAX_LENGTH,
  WORKED_HOURS_MAX,
  type WorkedHoursCategory,
  type WorkedHoursEntryRequest,
  type WorkedHoursImportLineError,
  type WorkedHoursImportResult,
  type WorkedHoursPeriodView,
  type WorkedHoursSiteView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import {
  Badge,
  Button,
  Card,
  Dialog,
  FileChooser,
  Notice,
  PageHeader,
  SelectField,
  type StatusTone,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import {
  getWorkedHours,
  importWorkedHours,
  recordWorkedHours,
  validateWorkedHours,
  workedHoursKeys,
} from './api';
import {
  describeWorkedHoursError,
  IMPORT_ERROR_LABELS,
  importErrorsOf,
  workedHoursErrorReason,
} from './errors';

/** How many years back the year selector offers. */
const YEARS_SHOWN = 5;

const CATEGORY_LABELS = {
  OWN_STAFF: 'workedHours.categories.OWN_STAFF',
  CONTRACTORS: 'workedHours.categories.CONTRACTORS',
} as const satisfies Record<WorkedHoursCategory, string>;

type MonthStatus = 'future' | 'validated' | 'complete' | 'partial' | 'empty';

const STATUS = {
  future: { label: 'workedHours.status.future', tone: 'neutral' },
  validated: { label: 'workedHours.status.validated', tone: 'success' },
  complete: { label: 'workedHours.status.complete', tone: 'info' },
  partial: { label: 'workedHours.status.partial', tone: 'warning' },
  empty: { label: 'workedHours.status.empty', tone: 'neutral' },
} as const satisfies Record<MonthStatus, { label: string; tone: StatusTone }>;

function statusOf(month: WorkedHoursPeriodView): MonthStatus {
  if (month.future) return 'future';
  if (month.validated) return 'validated';
  if (month.entries.length === WORKED_HOURS_CATEGORIES.length) return 'complete';
  return month.entries.length > 0 ? 'partial' : 'empty';
}

/** "janvier 2026" / "January 2026". */
export function monthLabel(period: string, locale: string): string {
  const [year, month] = period.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year ?? 2000, (month ?? 1) - 1, 1)));
}

/**
 * Whole hours typed by a person: spaces between thousands accepted, nothing else.
 * `undefined` for a blank field, `null` for a value that is not a whole number in range.
 */
export function parseHours(text: string): number | null | undefined {
  const compact = text.replace(/[\s\u00a0\u202f]/g, '');
  if (compact === '') return undefined;
  if (!/^\d+$/.test(compact)) return null;
  const value = Number(compact);
  return Number.isSafeInteger(value) && value <= WORKED_HOURS_MAX ? value : null;
}

/** `/worked-hours`: the monthly hours of the sites of the caller's scope, the denominator of rates. */
export default function WorkedHoursPage() {
  const { t } = useTranslation();
  usePageTitle(t('workedHours.title'));
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [siteId, setSiteId] = useState('');
  const query = useQuery({
    queryKey: workedHoursKeys.year(year),
    queryFn: ({ signal }) => getWorkedHours(year, signal),
  });
  const sites = query.data?.sites ?? [];
  const site = sites.find((candidate) => candidate.siteId === siteId) ?? sites[0];

  // Unsaved input of any month: one warning for the whole page (one blocker per page).
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const markDirty = useCallback((key: string, value: boolean) => {
    setDirty((current) => {
      if (current.has(key) === value) return current;
      const next = new Set(current);
      if (value) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const { blocker } = useUnsavedChangesWarning(dirty.size > 0);

  return (
    <>
      <PageHeader title={t('workedHours.title')} description={t('workedHours.description')} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:max-w-3xl">
        <SelectField
          label={t('workedHours.year')}
          value={String(year)}
          onChange={(event) => setYear(Number(event.target.value))}
        >
          {Array.from({ length: YEARS_SHOWN }, (_, index) => thisYear - index).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </SelectField>
        {sites.length > 1 ? (
          <SelectField
            label={t('workedHours.site')}
            value={site?.siteId ?? ''}
            onChange={(event) => setSiteId(event.target.value)}
          >
            {sites.map((option) => (
              <option key={option.siteId} value={option.siteId}>
                {t('workedHours.siteOption', {
                  site: `${option.siteCode} — ${option.siteName}`,
                  company: option.companyName,
                })}
              </option>
            ))}
          </SelectField>
        ) : null}
      </div>
      <ListStates
        isPending={query.isPending}
        error={query.error}
        isEmpty={sites.length === 0}
        emptyTitle={t('workedHours.noSites')}
        onRetry={() => void query.refetch()}
      >
        {site ? (
          <div className="flex flex-col gap-6">
            <SiteYear site={site} markDirty={markDirty} />
            {sites.some((candidate) => candidate.canManage) ? <ImportCard /> : null}
          </div>
        ) : null}
      </ListStates>
      <UnsavedChangesDialog blocker={blocker} />
    </>
  );
}

function SiteYear({
  site,
  markDirty,
}: {
  site: WorkedHoursSiteView;
  markDirty: (key: string, dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  // Kept above the rows: a row is remounted with the state the server answers.
  const [done, setDone] = useState<Done>();
  return (
    <Card title={`${site.siteCode} — ${site.siteName}`} aside={<span>{site.companyName}</span>}>
      <p className="mb-4 text-sm text-fg-muted">{t('workedHours.notEnteredHint')}</p>
      <ul className="flex flex-col divide-y divide-line">
        {site.periods.map((month) => (
          <li key={month.period} className="py-3 first:pt-0 last:pb-0">
            <MonthRow
              // Remounted on every new state from the server: the fields start from it.
              key={[
                month.period,
                month.validated?.at ?? '',
                ...month.entries.map((entry) => `${entry.category}:${String(entry.version)}`),
              ].join('|')}
              site={site}
              month={month}
              markDirty={markDirty}
              done={done?.period === month.period ? done.kind : undefined}
              onDone={(kind) => setDone(kind ? { period: month.period, kind } : undefined)}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface Done {
  period: string;
  kind: 'saved' | 'validated';
}

function MonthRow({
  site,
  month,
  markDirty,
  done,
  onDone,
}: {
  site: WorkedHoursSiteView;
  month: WorkedHoursPeriodView;
  markDirty: (key: string, dirty: boolean) => void;
  done: Done['kind'] | undefined;
  onDone: (kind: Done['kind'] | undefined) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const entryOf = (category: WorkedHoursCategory) =>
    month.entries.find((entry) => entry.category === category);
  const initial = Object.fromEntries(
    WORKED_HOURS_CATEGORIES.map((category) => {
      const entry = entryOf(category);
      return [category, entry ? String(entry.hours) : ''];
    }),
  ) as Record<WorkedHoursCategory, string>;
  const [values, setValues] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');

  const status = statusOf(month);
  const editable =
    site.canManage && !month.future && (month.validated === null || site.canValidate);
  const parsed = Object.fromEntries(
    WORKED_HOURS_CATEGORIES.map((category) => [category, parseHours(values[category])]),
  ) as Record<WorkedHoursCategory, number | null | undefined>;
  const fieldError = (category: WorkedHoursCategory) => {
    const value = parsed[category];
    if (value === null) return t('workedHours.invalidHours');
    // An entry cannot be taken back to "not entered": only corrected.
    if (value === undefined && entryOf(category)) return t('workedHours.cannotClear');
    return undefined;
  };
  const changes = WORKED_HOURS_CATEGORIES.filter((category) => {
    const value = parsed[category];
    return typeof value === 'number' && value !== entryOf(category)?.hours;
  });
  const valid = WORKED_HOURS_CATEGORIES.every((category) => fieldError(category) === undefined);
  const dirtyKey = `${site.siteId}|${month.period}`;
  const isDirty = WORKED_HOURS_CATEGORIES.some(
    (category) => values[category] !== initial[category],
  );
  useEffect(() => {
    markDirty(dirtyKey, isDirty);
  }, [dirtyKey, isDirty, markDirty]);
  useEffect(() => () => markDirty(dirtyKey, false), [dirtyKey, markDirty]);

  const save = useMutation({
    mutationFn: async (correctionReason: string | undefined) => {
      for (const category of changes) {
        const body: WorkedHoursEntryRequest = {
          siteId: site.siteId,
          period: month.period,
          category,
          hours: parsed[category] as number,
          version: entryOf(category)?.version ?? null,
          ...(correctionReason ? { reason: correctionReason } : {}),
        };
        await recordWorkedHours(body, keys.keyFor(['record', body]));
        keys.reset();
      }
    },
    onSuccess: async () => {
      setAsking(false);
      onDone('saved');
      markDirty(dirtyKey, false);
      await queryClient.invalidateQueries({ queryKey: workedHoursKeys.all });
    },
    onError: async (error) => {
      if (workedHoursErrorReason(error) === 'stale_version') {
        await queryClient.invalidateQueries({ queryKey: workedHoursKeys.all });
      }
    },
  });
  const validate = useMutation({
    mutationFn: () => {
      const body = { siteId: site.siteId, period: month.period };
      return validateWorkedHours(body, keys.keyFor(['validate', body]));
    },
    onSuccess: async () => {
      keys.reset();
      onDone('validated');
      await queryClient.invalidateQueries({ queryKey: workedHoursKeys.all });
    },
  });
  const error = save.error ?? validate.error;
  const label = monthLabel(month.period, locale);
  const canValidateNow =
    site.canValidate &&
    !month.future &&
    month.validated === null &&
    month.entries.length === WORKED_HOURS_CATEGORIES.length &&
    !isDirty;

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="grid gap-3 sm:grid-cols-[minmax(9rem,1fr)_minmax(9rem,1fr)_minmax(9rem,1fr)] lg:grid-cols-[12rem_1fr_1fr_17rem] lg:items-end">
        <div className="flex flex-wrap items-center gap-2 sm:col-span-3 lg:col-span-1 lg:flex-col lg:items-start lg:self-center">
          <span aria-hidden="true" className="font-semibold text-fg first-letter:uppercase">
            {label}
          </span>
          <Badge tone={STATUS[status].tone}>{t(STATUS[status].label)}</Badge>
        </div>
        {WORKED_HOURS_CATEGORIES.map((category) =>
          editable ? (
            <TextField
              key={category}
              size="md"
              label={t(CATEGORY_LABELS[category])}
              inputMode="numeric"
              autoComplete="off"
              placeholder={t('workedHours.notEntered')}
              value={values[category]}
              error={fieldError(category)}
              onChange={(event) => {
                onDone(undefined);
                setValues((current) => ({ ...current, [category]: event.target.value }));
              }}
            />
          ) : (
            <div key={category} className="flex flex-col gap-1.5">
              <span className="font-semibold text-fg">{t(CATEGORY_LABELS[category])}</span>
              <span className="min-h-touch content-center text-fg">
                {entryOf(category) ? (
                  t('workedHours.hours', {
                    value: formatNumber(entryOf(category)?.hours ?? 0, locale),
                  })
                ) : (
                  <span className="text-fg-muted">{t('workedHours.notEntered')}</span>
                )}
              </span>
            </div>
          ),
        )}
        {editable || canValidateNow ? (
          <div className="flex flex-wrap gap-2 sm:col-span-3 lg:col-span-1">
            {editable ? (
              <Button
                variant="secondary"
                disabled={changes.length === 0 || !valid}
                loading={save.isPending}
                onClick={() => {
                  onDone(undefined);
                  if (month.validated) {
                    setReason('');
                    setAsking(true);
                  } else save.mutate(undefined);
                }}
              >
                {t('workedHours.save')}
              </Button>
            ) : null}
            {canValidateNow ? (
              <Button loading={validate.isPending} onClick={() => validate.mutate()}>
                {t('workedHours.validate')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {month.validated ? (
        <p className="mt-2 text-sm text-fg-muted">
          {month.validated.byEmail
            ? t('workedHours.validatedBy', {
                date: formatDateTime(month.validated.at, { locale, timeZone: site.timeZone }),
                email: month.validated.byEmail,
              })
            : t('workedHours.validatedOn', {
                date: formatDateTime(month.validated.at, { locale, timeZone: site.timeZone }),
              })}
          {site.canManage && !site.canValidate ? ` ${t('workedHours.lockedHint')}` : ''}
        </p>
      ) : null}
      <div aria-live="polite">
        {error && !asking ? (
          <Notice tone="danger" className="mt-2">
            {describeWorkedHoursError(error, t)}
          </Notice>
        ) : null}
        {done ? (
          <p className="mt-2 text-sm font-medium text-success-fg">
            {t(done === 'saved' ? 'workedHours.saved' : 'workedHours.validated')}
          </p>
        ) : null}
      </div>
      <Dialog
        open={asking}
        title={t('workedHours.correction.title', { month: label })}
        description={t('workedHours.correction.body')}
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setAsking(false)}>
              {t('workedHours.correction.cancel')}
            </Button>
            <Button
              disabled={reason.trim() === ''}
              loading={save.isPending}
              onClick={() => save.mutate(reason.trim())}
            >
              {t('workedHours.correction.confirm')}
            </Button>
          </>
        }
      >
        <TextAreaField
          label={t('workedHours.correction.reason')}
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        {save.error ? (
          <Notice tone="danger" className="mt-3">
            {describeWorkedHoursError(save.error, t)}
          </Notice>
        ) : null}
      </Dialog>
    </fieldset>
  );
}

function ImportCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [fileName, setFileName] = useState<string>();
  const [tooLong, setTooLong] = useState(false);
  const run = useMutation({
    mutationFn: (content: string) => importWorkedHours(content, keys.keyFor(['import', content])),
    onSuccess: async () => {
      keys.reset();
      await queryClient.invalidateQueries({ queryKey: workedHoursKeys.all });
    },
  });
  const lineErrors: WorkedHoursImportLineError[] = run.error ? importErrorsOf(run.error) : [];
  const result: WorkedHoursImportResult | undefined = run.data;

  return (
    <Card title={t('workedHours.import.title')}>
      <p className="mb-2 text-fg">{t('workedHours.import.hint')}</p>
      <p className="mb-4 font-mono text-sm text-fg-muted">{t('workedHours.import.example')}</p>
      <FileChooser
        label={t('workedHours.import.choose')}
        accept=".csv,text/csv,text/plain"
        disabled={run.isPending}
        onChoose={(file) => {
          if (!file) return;
          setFileName(file.name);
          run.reset();
          void file.text().then((content) => {
            const fits = content.length > 0 && content.length <= WORKED_HOURS_IMPORT_MAX_LENGTH;
            setTooLong(!fits);
            if (fits) run.mutate(content);
          });
        }}
      />
      <div aria-live="polite" className="mt-3 flex flex-col gap-3">
        {run.isPending ? (
          <p className="text-fg-muted">{t('workedHours.import.busy', { name: fileName })}</p>
        ) : null}
        {tooLong ? <Notice tone="danger">{t('workedHours.import.tooLong')}</Notice> : null}
        {result ? (
          <Notice tone="success">
            {t('workedHours.import.done', {
              name: fileName,
              lines: result.lines,
              changed: result.changed,
              unchanged: result.unchanged,
            })}
          </Notice>
        ) : null}
        {run.error ? (
          <Notice tone="danger">
            {lineErrors.length > 0
              ? t('workedHours.import.rejected', { name: fileName })
              : describeWorkedHoursError(run.error, t)}
          </Notice>
        ) : null}
        {lineErrors.length > 0 ? (
          <ul aria-label={t('workedHours.import.errorList')} className="list-disc pl-6 text-fg">
            {lineErrors.map((lineError) => (
              <li key={`${String(lineError.line)}-${lineError.reason}`}>
                {t('workedHours.import.line', {
                  line: lineError.line,
                  reason: t(IMPORT_ERROR_LABELS[lineError.reason]),
                })}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Card>
  );
}
