import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataStates,
  DataTable,
  type DataTableColumn,
  FileChooser,
  Notice,
  PageHeader,
  Pagination,
  ProgressBar,
  SearchBar,
  SelectField,
  type SortOrder,
  Spinner,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ApiRequestError } from '../../lib/api';

/** Fictitious sample rows: codes and names only, no real data. */
interface SampleSite {
  id: string;
  code: string;
  name: string;
  countryCode: string;
  archived: boolean;
}

const SAMPLE_SITES: readonly SampleSite[] = Array.from({ length: 12 }, (_, index) => ({
  id: `site-${index + 1}`,
  code: `S${String(index + 1).padStart(2, '0')}`,
  name: `Site ${String.fromCharCode(65 + index)}`,
  countryCode: ['CG', 'GA', 'CM', 'TD'][index % 4] ?? 'CG',
  archived: index % 5 === 4,
}));

const PAGE_SIZE = 5;

type SampleState = 'loading' | 'error' | 'empty' | 'data';
const SAMPLE_STATES: readonly SampleState[] = ['loading', 'error', 'empty', 'data'];

/**
 * Catalogue of the shared components, in their states, for development and review.
 * Served in development builds only (see `routes.tsx`).
 */
export default function DesignSystemPage() {
  const { t } = useTranslation();
  usePageTitle(t('designSystem.title'));

  return (
    <>
      <PageHeader title={t('designSystem.title')} description={t('designSystem.description')} />
      <div className="flex flex-col gap-6">
        <ButtonsSection />
        <FieldsSection />
        <StatusesSection />
        <DialogSection />
        <TableSection />
        <DataStatesSection />
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <Card title={title}>{children}</Card>;
}

function ButtonsSection() {
  const { t } = useTranslation();
  return (
    <Section title={t('designSystem.sections.buttons')}>
      <div className="flex flex-wrap gap-3">
        <Button>{t('designSystem.buttons.primary')}</Button>
        <Button variant="secondary">{t('designSystem.buttons.secondary')}</Button>
        <Button variant="ghost">{t('designSystem.buttons.ghost')}</Button>
        <Button size="lg">{t('designSystem.buttons.large')}</Button>
        <Button loading>{t('designSystem.buttons.loading')}</Button>
        <Button disabled>{t('designSystem.buttons.disabled')}</Button>
      </div>
    </Section>
  );
}

function FieldsSection() {
  const { t } = useTranslation();
  const [title, setTitle] = useState('A');
  return (
    <Section title={t('designSystem.sections.fields')}>
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label={t('designSystem.fields.title')}
          required
          requiredLabel={t('common.required')}
          hint={t('designSystem.fields.titleHint')}
          error={title.trim().length < 2 ? t('designSystem.fields.titleError') : undefined}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <SelectField label={t('designSystem.fields.site')} defaultValue="">
          <option value="">{t('designSystem.fields.choose')}</option>
          {SAMPLE_SITES.slice(0, 4).map((site) => (
            <option key={site.id} value={site.id}>
              {site.name}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          fieldClassName="sm:col-span-2"
          label={t('designSystem.fields.note')}
          hint={t('designSystem.fields.noteHint')}
          maxLength={500}
        />
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Checkbox
            label={t('designSystem.fields.archived')}
            description={t('designSystem.fields.archivedHint')}
          />
          <Checkbox label={t('designSystem.fields.notify')} defaultChecked />
          <Checkbox label={t('designSystem.fields.locked')} disabled />
        </div>
        <FileSample />
      </div>
    </Section>
  );
}

function FileSample() {
  const { t } = useTranslation();
  const [name, setName] = useState<string | undefined>();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <FileChooser
        label={t('designSystem.fields.chooseFile')}
        onChoose={(file) => setName(file?.name)}
      />
      <p className="text-sm text-fg-muted">{name ?? t('designSystem.fields.noFile')}</p>
    </div>
  );
}

function StatusesSection() {
  const { t } = useTranslation();
  return (
    <Section title={t('designSystem.sections.statuses')}>
      <div className="flex flex-col gap-3">
        <Notice tone="success">{t('designSystem.statuses.success')}</Notice>
        <Notice tone="info">{t('designSystem.statuses.info')}</Notice>
        <Notice tone="warning">{t('designSystem.statuses.warning')}</Notice>
        <Notice tone="danger">{t('designSystem.statuses.danger')}</Notice>
        <div className="flex flex-wrap gap-2">
          <Badge tone="success">{t('designSystem.statuses.badgeSuccess')}</Badge>
          <Badge tone="warning">{t('designSystem.statuses.badgeWarning')}</Badge>
          <Badge tone="danger">{t('designSystem.statuses.badgeDanger')}</Badge>
          <Badge tone="info">{t('designSystem.statuses.badgeInfo')}</Badge>
          <Badge tone="neutral">{t('designSystem.statuses.badgeNeutral')}</Badge>
        </div>
        <p className="flex items-center gap-2 text-fg-muted">
          <Spinner className="text-primary" />
          {t('designSystem.statuses.spinner')}
        </p>
        <ProgressBar label={t('designSystem.statuses.progress')} percent={40} />
      </div>
    </Section>
  );
}

function DialogSection() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<'confirmed' | 'cancelled' | null>(null);
  return (
    <Section title={t('designSystem.sections.dialogs')}>
      <div className="flex flex-col items-start gap-3">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t('designSystem.dialogs.open')}
        </Button>
        <div role="status">
          {outcome ? <Notice tone="info">{t(`designSystem.dialogs.${outcome}`)}</Notice> : null}
        </div>
      </div>
      <ConfirmDialog
        open={open}
        title={t('designSystem.dialogs.title')}
        description={t('designSystem.dialogs.body')}
        confirmLabel={t('designSystem.dialogs.confirm')}
        cancelLabel={t('designSystem.dialogs.cancel')}
        onConfirm={() => {
          setOutcome('confirmed');
          setOpen(false);
        }}
        onCancel={() => {
          setOutcome('cancelled');
          setOpen(false);
        }}
      />
    </Section>
  );
}

type SiteColumn = 'code' | 'name' | 'country' | 'status';

function TableSection() {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: SiteColumn; order: SortOrder }>({
    key: 'name',
    order: 'asc',
  });
  const regionNames = new Intl.DisplayNames([i18n.language], { type: 'region' });

  const matching = SAMPLE_SITES.filter((site) =>
    `${site.code} ${site.name}`.toLowerCase().includes(search.toLowerCase()),
  ).sort((a, b) => {
    const key = sort.key === 'code' ? 'code' : 'name';
    return a[key].localeCompare(b[key]) * (sort.order === 'asc' ? 1 : -1);
  });
  const rows = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const columns: DataTableColumn<SampleSite, SiteColumn>[] = [
    {
      key: 'code',
      header: t('designSystem.table.code'),
      cell: (site) => site.code,
      sortable: true,
      className: 'font-mono',
    },
    {
      key: 'name',
      header: t('designSystem.table.name'),
      cell: (site) => site.name,
      sortable: true,
    },
    {
      key: 'country',
      header: t('designSystem.table.country'),
      cell: (site) => regionNames.of(site.countryCode) ?? site.countryCode,
    },
    {
      key: 'status',
      header: t('designSystem.table.status'),
      cell: (site) =>
        site.archived ? (
          <Badge tone="neutral">{t('designSystem.statuses.badgeNeutral')}</Badge>
        ) : (
          <Badge tone="success">{t('designSystem.statuses.badgeSuccess')}</Badge>
        ),
    },
  ];

  return (
    <Section title={t('designSystem.sections.table')}>
      <SearchBar
        label={t('designSystem.table.search')}
        submitLabel={t('designSystem.table.submit')}
        onSearch={(text) => {
          setSearch(text);
          setPage(1);
        }}
      />
      <DataStates
        isPending={false}
        error={null}
        isEmpty={rows.length === 0}
        emptyTitle={t('designSystem.table.emptyTitle')}
        emptyDescription={t('designSystem.table.emptyBody')}
        onRetry={() => undefined}
      >
        <DataTable
          caption={t('designSystem.table.caption')}
          columns={columns}
          rows={rows}
          rowKey={(site) => site.id}
          sort={sort}
          onSortChange={(key) =>
            setSort({ key, order: sort.key === key && sort.order === 'asc' ? 'desc' : 'asc' })
          }
          sortLabel={(header) => t('common.sortBy', { column: header })}
        />
        <Pagination page={page} pageSize={PAGE_SIZE} total={matching.length} onChange={setPage} />
      </DataStates>
    </Section>
  );
}

const OFFLINE = new ApiRequestError({ kind: 'offline', message: 'offline (sample)' });

function DataStatesSection() {
  const { t } = useTranslation();
  const [state, setState] = useState<SampleState>('empty');
  return (
    <Section title={t('designSystem.sections.dataStates')}>
      <div
        role="group"
        aria-label={t('designSystem.dataStates.show')}
        className="mb-4 flex flex-wrap gap-2"
      >
        {SAMPLE_STATES.map((value) => (
          <Button
            key={value}
            variant={state === value ? 'primary' : 'secondary'}
            aria-pressed={state === value}
            onClick={() => setState(value)}
          >
            {t(`designSystem.dataStates.${value}`)}
          </Button>
        ))}
      </div>
      <DataStates
        isPending={state === 'loading'}
        error={state === 'error' ? OFFLINE : null}
        isEmpty={state === 'empty'}
        emptyTitle={t('designSystem.dataStates.emptyTitle')}
        emptyDescription={t('designSystem.dataStates.emptyBody')}
        onRetry={() => setState('data')}
      >
        <p className="text-fg">{t('designSystem.dataStates.content')}</p>
      </DataStates>
    </Section>
  );
}
