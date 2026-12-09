import { type ContractorHoursView, CONTRACTOR_REASON_MAX_LENGTH, formatNumber } from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  DataTable,
  type DataTableColumn,
  Notice,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { monthLabel } from '../../lib/period';
import { ListStates } from '../access/ListStates';
import { parseHours } from '../worked-hours/parse-hours';
import { workedHoursKeys } from '../worked-hours/api';
import { describeWorkedHoursError } from '../worked-hours/errors';
import { contractorKeys, getContractorHours, recordContractorHours } from './api';

type Row = ContractorHoursView['rows'][number];

/**
 * The "contractors" hours of a site, by contractor (D-11). Once a month has a detail, its
 * contractors hours are the sum of the detail; a month never entered stays empty.
 */
export function ContractorHoursCard({ siteId, year }: { siteId: string; year: number }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const hours = useQuery({
    queryKey: contractorKeys.hours(siteId, year),
    queryFn: ({ signal }) => getContractorHours(siteId, year, signal),
  });
  const data = hours.data;
  const shown = (value: number | null) => (value === null ? '—' : formatNumber(value, locale));
  const months = data?.aggregate.map((cell) => cell.period) ?? [];
  const columns: DataTableColumn<Row>[] = [
    {
      key: 'contractor',
      header: t('workedHours.contractors.columns.contractor'),
      cell: (row) => `${row.contractor.number} — ${row.contractor.name}`,
    },
    ...months.map((period): DataTableColumn<Row> => ({
      key: period,
      header: monthLabel(period, locale),
      className: 'text-right tabular-nums',
      cell: (row) => shown(row.periods.find((cell) => cell.period === period)?.hours ?? null),
    })),
    {
      key: 'total',
      header: t('workedHours.contractors.columns.total'),
      className: 'text-right font-semibold tabular-nums',
      cell: (row) => shown(row.total),
    },
  ];
  return (
    <Card title={t('workedHours.contractors.title')}>
      <p className="mb-4 text-sm text-fg-muted">{t('workedHours.contractors.description')}</p>
      <ListStates
        isPending={hours.isPending}
        error={hours.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void hours.refetch()}
      >
        {data ? (
          <div className="flex flex-col gap-6">
            {data.rows.length === 0 ? (
              <p className="text-fg-muted">{t('workedHours.contractors.empty')}</p>
            ) : (
              <DataTable
                caption={t('workedHours.contractors.title')}
                columns={columns}
                rows={data.rows}
                rowKey={(row) => row.contractor.id}
                minWidth="72rem"
              />
            )}
            {data.canManage ? <EntryForm key={JSON.stringify(data.rows)} view={data} /> : null}
          </div>
        ) : null}
      </ListStates>
    </Card>
  );
}

function EntryForm({ view }: { view: ContractorHoursView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const months = view.aggregate
    .map((cell) => cell.period)
    .filter((period) => !view.futurePeriods.includes(period));
  const [contractorId, setContractorId] = useState('');
  const [period, setPeriod] = useState(months.at(-1) ?? '');
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string>();
  const [saved, setSaved] = useState(false);
  const choices = [
    ...view.rows
      .map((row) => row.contractor)
      .filter((entry) => !view.available.some((option) => option.id === entry.id)),
    ...view.available,
  ];
  const cell = view.rows
    .find((row) => row.contractor.id === contractorId)
    ?.periods.find((item) => item.period === period);
  const validated = view.validatedPeriods.includes(period);
  const save = useMutation({
    mutationFn: (value: number) => {
      const body = {
        siteId: view.siteId,
        period,
        contractorId,
        hours: value,
        version: cell?.version ?? null,
        ...(validated ? { reason: reason.trim() } : {}),
      };
      return recordContractorHours(body, keys.keyFor(['contractor-hours', body]));
    },
    onSuccess: (result) => {
      keys.reset();
      setSaved(true);
      queryClient.setQueryData(contractorKeys.hours(result.siteId, result.year), result);
      void queryClient.invalidateQueries({ queryKey: workedHoursKeys.year(result.year) });
    },
    onError: () =>
      void queryClient.invalidateQueries({
        queryKey: contractorKeys.hours(view.siteId, view.year),
      }),
  });
  return (
    <form
      className="flex flex-col gap-4 border-t border-line pt-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        const value = parseHours(text);
        if (contractorId === '' || period === '') {
          setProblem(t('workedHours.contractors.choose'));
          return;
        }
        if (value === undefined || value === null) {
          setProblem(t('workedHours.contractors.invalidHours'));
          return;
        }
        if (validated && !reason.trim()) {
          setProblem(t('workedHours.errors.reason_required'));
          return;
        }
        setProblem(undefined);
        save.mutate(value);
      }}
    >
      <p className="font-semibold">{t('workedHours.contractors.entryTitle')}</p>
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label={t('workedHours.contractors.contractor')}
          value={contractorId}
          disabled={save.isPending}
          onChange={(event) => setContractorId(event.target.value)}
        >
          <option value="">{t('workedHours.contractors.chooseOption')}</option>
          {choices.map((option) => (
            <option key={option.id} value={option.id}>
              {`${option.number} — ${option.name}`}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('workedHours.contractors.month')}
          value={period}
          disabled={save.isPending}
          onChange={(event) => setPeriod(event.target.value)}
        >
          {months.map((option) => (
            <option key={option} value={option}>
              {monthLabel(option, locale)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('workedHours.contractors.hours')}
          hint={
            cell?.hours === null || cell === undefined
              ? t('workedHours.contractors.notEntered')
              : t('workedHours.contractors.current', { hours: formatNumber(cell.hours, locale) })
          }
          inputMode="numeric"
          value={text}
          disabled={save.isPending}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {validated ? (
        <TextAreaField
          label={t('workedHours.contractors.reason')}
          hint={t('workedHours.contractors.validatedHint')}
          value={reason}
          rows={3}
          maxLength={CONTRACTOR_REASON_MAX_LENGTH}
          disabled={save.isPending}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
      <div role="alert">
        {problem ? <Notice tone="danger">{problem}</Notice> : null}
        {save.error ? (
          <Notice tone="danger">{describeWorkedHoursError(save.error, t)}</Notice>
        ) : null}
      </div>
      <div role="status">
        {saved ? <Notice tone="success">{t('workedHours.contractors.saved')}</Notice> : null}
      </div>
      <div>
        <Button type="submit" loading={save.isPending}>
          {t('workedHours.contractors.save')}
        </Button>
      </div>
    </form>
  );
}
