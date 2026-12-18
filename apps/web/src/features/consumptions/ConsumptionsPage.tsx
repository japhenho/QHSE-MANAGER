import {
  classificationLabel,
  CONSUMPTION_IMPORT_MAX_LENGTH,
  type ConsumptionEntryRequest,
  type ConsumptionImportLineError,
  type ConsumptionImportResult,
  type ConsumptionItemView,
  type ConsumptionPeriodView,
  type ConsumptionSiteView,
  formatDateTime,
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
import { monthLabel } from '../../lib/period';
import { ListStates } from '../access/ListStates';
import { formatWasteQuantity } from '../waste/format';
import {
  consumptionKeys,
  getConsumptions,
  importConsumptions,
  recordConsumption,
  validateConsumptions,
} from './api';
import {
  consumptionErrorReason,
  describeConsumptionError,
  IMPORT_ERROR_LABELS,
  importErrorsOf,
} from './errors';
import { parseQuantity } from './quantity';

/** How many years back the year selector offers. */
const YEARS_SHOWN = 5;

type MonthStatus = 'future' | 'validated' | 'complete' | 'partial' | 'empty';

const STATUS = {
  future: { label: 'consumptions.status.future', tone: 'neutral' },
  validated: { label: 'consumptions.status.validated', tone: 'success' },
  complete: { label: 'consumptions.status.complete', tone: 'info' },
  partial: { label: 'consumptions.status.partial', tone: 'warning' },
  empty: { label: 'consumptions.status.empty', tone: 'neutral' },
} as const satisfies Record<MonthStatus, { label: string; tone: StatusTone }>;

/** Every active item entered (zero counts): the month can be validated. */
function isComplete(month: ConsumptionPeriodView, items: readonly ConsumptionItemView[]): boolean {
  return items
    .filter((item) => item.archivedAt === null)
    .every((item) => month.entries.some((entry) => entry.itemId === item.id));
}

function statusOf(
  month: ConsumptionPeriodView,
  items: readonly ConsumptionItemView[],
): MonthStatus {
  if (month.future) return 'future';
  if (month.validated) return 'validated';
  if (month.entries.length === 0) return 'empty';
  return isComplete(month, items) ? 'complete' : 'partial';
}

/**
 * `/consumptions`: the water, energy and fuel used each month by the sites of the caller's
 * scope (lot P4-09). A missing cell is "not entered", never zero.
 */
export default function ConsumptionsPage() {
  const { t } = useTranslation();
  usePageTitle(t('consumptions.title'));
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [siteId, setSiteId] = useState('');
  const query = useQuery({
    queryKey: consumptionKeys.year(year),
    queryFn: ({ signal }) => getConsumptions(year, signal),
  });
  const sites = query.data?.sites ?? [];
  const items = query.data?.items ?? [];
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
      <PageHeader title={t('consumptions.title')} description={t('consumptions.description')} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:max-w-3xl">
        <SelectField
          label={t('consumptions.year')}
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
            label={t('consumptions.site')}
            value={site?.siteId ?? ''}
            onChange={(event) => setSiteId(event.target.value)}
          >
            {sites.map((option) => (
              <option key={option.siteId} value={option.siteId}>
                {t('consumptions.siteOption', {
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
        isEmpty={sites.length === 0 || items.length === 0}
        emptyTitle={t(sites.length === 0 ? 'consumptions.noSites' : 'consumptions.noItems')}
        onRetry={() => void query.refetch()}
      >
        {site ? (
          <div className="flex flex-col gap-6">
            <SiteYear site={site} items={items} markDirty={markDirty} />
            {sites.some((candidate) => candidate.canManage) ? <ImportCard /> : null}
          </div>
        ) : null}
      </ListStates>
      <UnsavedChangesDialog blocker={blocker} />
    </>
  );
}

interface Done {
  period: string;
  kind: 'saved' | 'validated';
}

function SiteYear({
  site,
  items,
  markDirty,
}: {
  site: ConsumptionSiteView;
  items: readonly ConsumptionItemView[];
  markDirty: (key: string, dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  // Kept above the rows: a row is remounted with the state the server answers.
  const [done, setDone] = useState<Done>();
  return (
    <Card title={`${site.siteCode} — ${site.siteName}`} aside={<span>{site.companyName}</span>}>
      <p className="mb-4 text-sm text-fg-muted">{t('consumptions.notEnteredHint')}</p>
      <ul className="flex flex-col divide-y divide-line">
        {site.periods.map((month) => (
          <li key={month.period} className="py-3 first:pt-0 last:pb-0">
            <MonthRow
              // Remounted on every new state from the server: the fields start from it.
              key={[
                month.period,
                month.validated?.at ?? '',
                ...month.entries.map((entry) => `${entry.itemId}:${String(entry.version)}`),
              ].join('|')}
              site={site}
              items={items}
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

function MonthRow({
  site,
  items,
  month,
  markDirty,
  done,
  onDone,
}: {
  site: ConsumptionSiteView;
  items: readonly ConsumptionItemView[];
  month: ConsumptionPeriodView;
  markDirty: (key: string, dirty: boolean) => void;
  done: Done['kind'] | undefined;
  onDone: (kind: Done['kind'] | undefined) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const entryOf = (itemId: string) => month.entries.find((entry) => entry.itemId === itemId);
  // An archived item shows only where it holds a cell.
  const shown = items.filter((item) => item.archivedAt === null || entryOf(item.id));
  const initial = Object.fromEntries(
    shown.map((item) => [item.id, entryOf(item.id)?.quantity ?? '']),
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');

  const status = statusOf(month, items);
  const editable =
    site.canManage && !month.future && (month.validated === null || site.canValidate);
  const parsed = Object.fromEntries(
    shown.map((item) => [item.id, parseQuantity(values[item.id] ?? '')]),
  );
  const fieldError = (itemId: string) => {
    const value = parsed[itemId];
    if (value === null) return t('consumptions.invalidQuantity');
    // An entry cannot be taken back to "not entered": only corrected.
    if (value === undefined && entryOf(itemId)) return t('consumptions.cannotClear');
    return undefined;
  };
  const changes = shown.filter((item) => {
    const value = parsed[item.id];
    if (typeof value !== 'string') return false;
    const entry = entryOf(item.id);
    // An archived item takes no new cell: only its existing ones are corrected.
    if (!entry && item.archivedAt !== null) return false;
    return value !== entry?.quantity;
  });
  const valid = shown.every((item) => fieldError(item.id) === undefined);
  const dirtyKey = `${site.siteId}|${month.period}`;
  const isDirty = shown.some((item) => (values[item.id] ?? '') !== initial[item.id]);
  useEffect(() => {
    markDirty(dirtyKey, isDirty);
  }, [dirtyKey, isDirty, markDirty]);
  useEffect(() => () => markDirty(dirtyKey, false), [dirtyKey, markDirty]);

  const save = useMutation({
    mutationFn: async (correctionReason: string | undefined) => {
      for (const item of changes) {
        const body: ConsumptionEntryRequest = {
          siteId: site.siteId,
          period: month.period,
          itemId: item.id,
          quantity: parsed[item.id] as string,
          version: entryOf(item.id)?.version ?? null,
          ...(correctionReason ? { reason: correctionReason } : {}),
        };
        await recordConsumption(body, keys.keyFor(['record', body]));
        keys.reset();
      }
    },
    onSuccess: async () => {
      setAsking(false);
      onDone('saved');
      markDirty(dirtyKey, false);
      await queryClient.invalidateQueries({ queryKey: consumptionKeys.all });
    },
    onError: async (error) => {
      if (consumptionErrorReason(error) === 'stale_version') {
        await queryClient.invalidateQueries({ queryKey: consumptionKeys.all });
      }
    },
  });
  const validate = useMutation({
    mutationFn: () => {
      const body = { siteId: site.siteId, period: month.period };
      return validateConsumptions(body, keys.keyFor(['validate', body]));
    },
    onSuccess: async () => {
      keys.reset();
      onDone('validated');
      await queryClient.invalidateQueries({ queryKey: consumptionKeys.all });
    },
  });
  const error = save.error ?? validate.error;
  const label = monthLabel(month.period, locale);
  const canValidateNow =
    site.canValidate &&
    !month.future &&
    month.validated === null &&
    isComplete(month, items) &&
    !isDirty;

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="grid gap-3 lg:grid-cols-[12rem_1fr_17rem] lg:items-end">
        <div className="flex flex-wrap items-center gap-2 lg:flex-col lg:items-start lg:self-center">
          <span aria-hidden="true" className="font-semibold text-fg first-letter:uppercase">
            {label}
          </span>
          <Badge tone={STATUS[status].tone}>{t(STATUS[status].label)}</Badge>
        </div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((item) => {
            const name = t('consumptions.itemLabel', {
              item: classificationLabel(item, locale),
              unit: item.unit,
            });
            const entry = entryOf(item.id);
            return editable && (entry || item.archivedAt === null) ? (
              <TextField
                key={item.id}
                size="md"
                label={name}
                inputMode="decimal"
                autoComplete="off"
                placeholder={t('consumptions.notEntered')}
                value={values[item.id] ?? ''}
                error={fieldError(item.id)}
                onChange={(event) => {
                  onDone(undefined);
                  setValues((current) => ({ ...current, [item.id]: event.target.value }));
                }}
              />
            ) : (
              <div key={item.id} className="flex min-w-0 flex-col gap-1.5">
                <span className="font-semibold text-fg">{name}</span>
                <span className="min-h-touch content-center text-fg">
                  {entry ? (
                    formatWasteQuantity(entry.quantity, locale)
                  ) : (
                    <span className="text-fg-muted">{t('consumptions.notEntered')}</span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
        {editable || canValidateNow ? (
          <div className="flex flex-wrap gap-2">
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
                {t('consumptions.save')}
              </Button>
            ) : null}
            {canValidateNow ? (
              <Button loading={validate.isPending} onClick={() => validate.mutate()}>
                {t('consumptions.validate')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {month.validated ? (
        <p className="mt-2 text-sm text-fg-muted">
          {month.validated.byEmail
            ? t('consumptions.validatedBy', {
                date: formatDateTime(month.validated.at, { locale, timeZone: site.timeZone }),
                email: month.validated.byEmail,
              })
            : t('consumptions.validatedOn', {
                date: formatDateTime(month.validated.at, { locale, timeZone: site.timeZone }),
              })}
          {site.canManage && !site.canValidate ? ` ${t('consumptions.lockedHint')}` : ''}
        </p>
      ) : null}
      <div aria-live="polite">
        {error && !asking ? (
          <Notice tone="danger" className="mt-2">
            {describeConsumptionError(error, t)}
          </Notice>
        ) : null}
        {done ? (
          <p className="mt-2 text-sm font-medium text-success-fg">
            {t(done === 'saved' ? 'consumptions.saved' : 'consumptions.validated')}
          </p>
        ) : null}
      </div>
      <Dialog
        open={asking}
        title={t('consumptions.correction.title', { month: label })}
        description={t('consumptions.correction.body')}
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setAsking(false)}>
              {t('consumptions.correction.cancel')}
            </Button>
            <Button
              disabled={reason.trim() === ''}
              loading={save.isPending}
              onClick={() => save.mutate(reason.trim())}
            >
              {t('consumptions.correction.confirm')}
            </Button>
          </>
        }
      >
        <TextAreaField
          label={t('consumptions.correction.reason')}
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        {save.error ? (
          <Notice tone="danger" className="mt-3">
            {describeConsumptionError(save.error, t)}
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
    mutationFn: (content: string) => importConsumptions(content, keys.keyFor(['import', content])),
    onSuccess: async () => {
      keys.reset();
      await queryClient.invalidateQueries({ queryKey: consumptionKeys.all });
    },
  });
  const lineErrors: ConsumptionImportLineError[] = run.error ? importErrorsOf(run.error) : [];
  const result: ConsumptionImportResult | undefined = run.data;

  return (
    <Card title={t('consumptions.import.title')}>
      <p className="mb-2 text-fg">{t('consumptions.import.hint')}</p>
      <p className="mb-4 font-mono text-sm text-fg-muted">{t('consumptions.import.example')}</p>
      <FileChooser
        label={t('consumptions.import.choose')}
        accept=".csv,text/csv,text/plain"
        disabled={run.isPending}
        onChoose={(file) => {
          if (!file) return;
          setFileName(file.name);
          run.reset();
          void file.text().then((content) => {
            const fits = content.length > 0 && content.length <= CONSUMPTION_IMPORT_MAX_LENGTH;
            setTooLong(!fits);
            if (fits) run.mutate(content);
          });
        }}
      />
      <div aria-live="polite" className="mt-3 flex flex-col gap-3">
        {run.isPending ? (
          <p className="text-fg-muted">{t('consumptions.import.busy', { name: fileName })}</p>
        ) : null}
        {tooLong ? <Notice tone="danger">{t('consumptions.import.tooLong')}</Notice> : null}
        {result ? (
          <Notice tone="success">
            {t('consumptions.import.done', {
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
              ? t('consumptions.import.rejected', { name: fileName })
              : describeConsumptionError(run.error, t)}
          </Notice>
        ) : null}
        {lineErrors.length > 0 ? (
          <ul aria-label={t('consumptions.import.errorList')} className="list-disc pl-6 text-fg">
            {lineErrors.map((lineError) => (
              <li key={`${String(lineError.line)}-${lineError.reason}`}>
                {t('consumptions.import.line', {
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
