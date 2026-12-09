import { createPersonSchema, formatDateTime, PERMISSIONS, type PersonView } from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Card,
  ConfirmDialog,
  Notice,
  PageHeader,
  SelectField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { personPath, ROUTES } from '../../app/navigation';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { ListStates } from '../access/ListStates';
import { PersonFitnessSection } from '../qualifications/PersonFitnessSection';
import { PersonQualificationsSection } from '../qualifications/PersonQualificationsSection';
import {
  createPerson,
  getPerson,
  getPersonOptions,
  peopleKeys,
  type PersonFields,
  searchAccounts,
  setPersonArchived,
  updatePerson,
} from './api';
import { describePeopleError, peopleErrorReason } from './errors';

interface FormValues {
  siteId: string;
  employerId: string;
  contractorId: string;
  lastName: string;
  firstName: string;
  employeeNumber: string;
  userId: string;
}
type FieldName = keyof FormValues;

const EMPTY: FormValues = {
  siteId: '',
  employerId: '',
  contractorId: '',
  lastName: '',
  firstName: '',
  employeeNumber: '',
  userId: '',
};

const valuesOf = (person: PersonView): FormValues => ({
  siteId: person.site.id,
  employerId: person.employer.id,
  contractorId: person.contractor?.id ?? '',
  lastName: person.lastName,
  firstName: person.firstName,
  employeeNumber: person.employeeNumber ?? '',
  userId: person.account?.id ?? '',
});

/** `/people/new` registers a person; `/people/:id` shows one and lets a manager edit it. */
export default function PersonPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  // Bumped by an explicit reload only: the form is rebuilt from the fresh record.
  const [generation, setGeneration] = useState(0);
  const person = useQuery({
    queryKey: peopleKeys.detail(id ?? ''),
    queryFn: ({ signal }) => getPerson(id ?? '', signal),
    enabled: id !== undefined,
    // The form is filled once from this data: never refresh it under the user's hands.
    staleTime: Infinity,
    gcTime: 0,
  });
  usePageTitle(
    id === undefined
      ? t('people.create.title')
      : person.data
        ? t('people.fullName', { lastName: person.data.lastName, firstName: person.data.firstName })
        : t('people.title'),
  );

  if (id === undefined) return <PersonForm key="new" />;
  return (
    <ListStates
      isPending={person.isPending}
      error={person.error}
      isEmpty={false}
      emptyTitle=""
      onRetry={() => void person.refetch()}
    >
      {person.data ? (
        <PersonForm
          key={`${person.data.id}:${String(generation)}`}
          person={person.data}
          onReloaded={() => setGeneration((value) => value + 1)}
        />
      ) : null}
    </ListStates>
  );
}

function PersonForm({ person, onReloaded }: { person?: PersonView; onReloaded?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const locale = getCurrentLocale();
  const keys = useRef(new IdempotencyKeys()).current;
  const [clientId] = useState(newClientId);

  const initial = person ? valuesOf(person) : EMPTY;
  const [values, setValues] = useState<FormValues>(initial);
  const [baseline, setBaseline] = useState<FormValues>(initial);
  const [invalid, setInvalid] = useState<ReadonlySet<FieldName>>(new Set());
  const [saved, setSaved] = useState(false);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');

  const archived = person?.archivedAt != null;
  // The server says whether this very person is within the caller's scope.
  const canManage = person === undefined || person.canManage;
  const editable = canManage && !archived;
  const fields = Object.keys(EMPTY) as FieldName[];
  const dirty = fields.some((field) => values[field] !== baseline[field]);

  const options = useQuery({
    queryKey: peopleKeys.options,
    queryFn: ({ signal }) => getPersonOptions(signal),
    enabled: editable,
  });
  const canLinkAccount = options.data?.canLinkAccount === true;
  const accounts = useQuery({
    queryKey: peopleKeys.accounts(accountSearch),
    queryFn: ({ signal }) => searchAccounts(accountSearch, signal),
    enabled: editable && canLinkAccount,
  });

  const can = usePermissions();
  // React Router allows one blocker per page: the sections report their input here.
  const [sectionsDirty, setSectionsDirty] = useState({ qualifications: false, fitness: false });
  const qualificationsDirty = useCallback(
    (value: boolean) => setSectionsDirty((before) => ({ ...before, qualifications: value })),
    [],
  );
  const fitnessDirty = useCallback(
    (value: boolean) => setSectionsDirty((before) => ({ ...before, fitness: value })),
    [],
  );
  const { blocker, allowNextNavigation } = useUnsavedChangesWarning(
    (dirty && editable) || sectionsDirty.qualifications || sectionsDirty.fitness,
  );

  const save = useMutation({
    mutationFn: (fieldsToSend: PersonFields) => {
      if (!person) {
        const body = { ...fieldsToSend, id: clientId };
        return createPerson(body, keys.keyFor(['create', body]));
      }
      // Only what changed, with the version that was read.
      const changes = Object.fromEntries(
        Object.entries(fieldsToSend).filter(
          ([field, value]) => (value ?? '') !== initial[field as FieldName],
        ),
      );
      const body = { ...changes, version: person.version };
      return updatePerson(person.id, body, keys.keyFor(['update', person.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      void queryClient.invalidateQueries({ queryKey: [...peopleKeys.all, 'list'] });
      queryClient.setQueryData(peopleKeys.detail(result.id), result);
      setSaved(true);
      setValues(valuesOf(result));
      setBaseline(valuesOf(result));
      if (!person) {
        // The input was just saved: going to the created person loses nothing.
        allowNextNavigation();
        void navigate(personPath(result.id), { replace: true });
      }
    },
  });

  const archive = useMutation({
    mutationFn: (toArchived: boolean) =>
      setPersonArchived(
        person?.id ?? '',
        toArchived,
        keys.keyFor([toArchived ? 'archive' : 'restore', person?.id, person?.version]),
      ),
    onSuccess: (result) => {
      keys.reset();
      setConfirmingArchive(false);
      void queryClient.invalidateQueries({ queryKey: [...peopleKeys.all, 'list'] });
      queryClient.setQueryData(peopleKeys.detail(result.id), result);
      onReloaded?.();
    },
  });

  async function reload() {
    if (!person) return;
    allowNextNavigation();
    await queryClient.refetchQueries({ queryKey: peopleKeys.detail(person.id) });
    onReloaded?.();
  }

  function set(field: FieldName, value: string) {
    setSaved(false);
    setValues((current) => ({ ...current, [field]: value }));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    const candidate = {
      siteId: values.siteId,
      employerId: values.employerId,
      contractorId: values.contractorId === '' ? null : values.contractorId,
      lastName: values.lastName,
      firstName: values.firstName,
      employeeNumber: values.employeeNumber.trim() === '' ? null : values.employeeNumber,
      ...(canLinkAccount ? { userId: values.userId === '' ? null : values.userId } : {}),
    };
    const parsed = createPersonSchema.safeParse(candidate);
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((issue) => issue.path[0] as FieldName)));
      return;
    }
    setInvalid(new Set());
    save.mutate({
      siteId: parsed.data.siteId,
      employerId: parsed.data.employerId,
      contractorId: parsed.data.contractorId ?? null,
      lastName: parsed.data.lastName,
      firstName: parsed.data.firstName,
      employeeNumber: parsed.data.employeeNumber ?? null,
      ...(canLinkAccount ? { userId: parsed.data.userId ?? null } : {}),
    });
  }

  const error = save.error ?? archive.error;
  const busy = save.isPending || archive.isPending;
  const fieldError = (field: FieldName) =>
    invalid.has(field) ? t(`people.fieldErrors.${field}`) : undefined;
  const common = (field: FieldName) => ({
    value: values[field],
    disabled: !editable || busy,
    error: fieldError(field),
  });

  // The current site or employer stays listed even when it is no longer offered.
  const siteChoices = [
    ...(person && !options.data?.sites.some((site) => site.id === person.site.id)
      ? [person.site]
      : []),
    ...(options.data?.sites ?? []),
  ];
  const employerChoices = [
    ...(person && !options.data?.employers.some((company) => company.id === person.employer.id)
      ? [person.employer]
      : []),
    ...(options.data?.employers ?? []),
  ];
  const contractorChoices = [
    ...(person?.contractor &&
    !options.data?.contractors.some((contractor) => contractor.id === person.contractor?.id)
      ? [person.contractor]
      : []),
    ...(options.data?.contractors ?? []),
  ];
  const accountChoices = [
    ...(person?.account && !accounts.data?.items.some((user) => user.id === person.account?.id)
      ? [person.account]
      : []),
    ...(accounts.data?.items ?? []),
  ];

  const title = person
    ? t('people.fullName', { lastName: person.lastName, firstName: person.firstName })
    : t('people.create.title');

  return (
    <>
      <PageHeader
        title={title}
        description={person ? person.number : undefined}
        actions={
          <Link to={ROUTES.people} className={buttonClasses({ variant: 'secondary' })}>
            {t('people.back')}
          </Link>
        }
      />
      <UnsavedChangesDialog blocker={blocker} />
      {!person && options.isSuccess && options.data.sites.length === 0 ? (
        <Notice tone="info">{t('people.create.noSite')}</Notice>
      ) : (
        <Card>
          <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
            {archived ? (
              <Notice tone="info">{t('people.archivedNotice')}</Notice>
            ) : !canManage ? (
              <Notice tone="info">{t('people.readOnly')}</Notice>
            ) : null}
            <Notice tone="info">{t('people.privacy')}</Notice>

            <div role="alert">
              {error || invalid.size > 0 ? (
                <Notice tone="danger">
                  {error ? describePeopleError(error, t) : t('people.invalid')}
                </Notice>
              ) : null}
              {person && peopleErrorReason(error) === 'stale_version' ? (
                <Button variant="secondary" className="mt-2" onClick={() => void reload()}>
                  {t('people.reload')}
                </Button>
              ) : null}
            </div>
            <div role="status">
              {saved && !error ? <Notice tone="success">{t('people.saved')}</Notice> : null}
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                label={t('people.fields.lastName')}
                maxLength={100}
                autoComplete="off"
                {...common('lastName')}
                onChange={(event) => set('lastName', event.target.value)}
              />
              <TextField
                label={t('people.fields.firstName')}
                maxLength={100}
                autoComplete="off"
                {...common('firstName')}
                onChange={(event) => set('firstName', event.target.value)}
              />
              <TextField
                label={t('people.fields.employeeNumber')}
                hint={t('people.fields.employeeNumberHint')}
                maxLength={30}
                autoCapitalize="characters"
                spellCheck={false}
                {...common('employeeNumber')}
                onChange={(event) => set('employeeNumber', event.target.value)}
              />
              {editable ? (
                <>
                  <SelectField
                    label={t('people.fields.site')}
                    {...common('siteId')}
                    disabled={!editable || busy || !options.isSuccess}
                    onChange={(event) => set('siteId', event.target.value)}
                  >
                    <option value="">{t('people.choose')}</option>
                    {siteChoices.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label={t('people.fields.employer')}
                    {...common('employerId')}
                    disabled={!editable || busy || !options.isSuccess}
                    onChange={(event) => set('employerId', event.target.value)}
                  >
                    <option value="">{t('people.choose')}</option>
                    {employerChoices.map((company) => (
                      <option key={company.id} value={company.id}>
                        {company.name}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label={t('people.fields.contractor')}
                    hint={t('people.fields.contractorHint')}
                    {...common('contractorId')}
                    disabled={!editable || busy || !options.isSuccess}
                    onChange={(event) => set('contractorId', event.target.value)}
                  >
                    <option value="">{t('people.noContractor')}</option>
                    {contractorChoices.map((contractor) => (
                      <option key={contractor.id} value={contractor.id}>
                        {`${contractor.number} — ${contractor.name}`}
                      </option>
                    ))}
                  </SelectField>
                </>
              ) : person ? (
                <>
                  <TextField label={t('people.fields.site')} value={person.site.name} readOnly />
                  <TextField
                    label={t('people.fields.employer')}
                    value={person.employer.name}
                    readOnly
                  />
                  <TextField
                    label={t('people.fields.contractor')}
                    value={
                      person.contractor
                        ? `${person.contractor.number} — ${person.contractor.name}`
                        : t('people.noContractor')
                    }
                    readOnly
                  />
                </>
              ) : null}
            </div>

            {editable && canLinkAccount ? (
              <fieldset className="flex flex-col gap-3 rounded-control border border-line p-4">
                <legend className="px-1 font-semibold">{t('people.fields.account')}</legend>
                <p className="text-sm text-fg-muted">{t('people.fields.accountHint')}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label={t('people.fields.accountSearch')}
                    type="search"
                    value={accountSearch}
                    disabled={busy}
                    onChange={(event) => setAccountSearch(event.target.value)}
                  />
                  <SelectField
                    label={t('people.fields.accountChoice')}
                    {...common('userId')}
                    onChange={(event) => set('userId', event.target.value)}
                  >
                    <option value="">{t('people.noAccount')}</option>
                    {accountChoices.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.email}
                      </option>
                    ))}
                  </SelectField>
                </div>
              </fieldset>
            ) : person ? (
              <p className="text-sm text-fg-muted">
                {person.account
                  ? t('people.accountLinked', { email: person.account.email })
                  : person.hasAccount
                    ? t('people.accountLinkedHidden')
                    : t('people.accountNone')}
              </p>
            ) : null}

            {person ? (
              <p className="text-sm text-fg-muted">
                {t('people.createdAt', {
                  date: formatDateTime(person.createdAt, { locale, timeZone: deviceTimeZone() }),
                })}
              </p>
            ) : null}

            {canManage ? (
              <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                {editable ? (
                  <Button type="submit" loading={save.isPending} disabled={person && !dirty}>
                    {person ? t('people.save') : t('people.create.confirm')}
                  </Button>
                ) : null}
                {person && archived ? (
                  <Button
                    variant="secondary"
                    loading={archive.isPending}
                    onClick={() => archive.mutate(false)}
                  >
                    {t('people.restore')}
                  </Button>
                ) : null}
                {person && !archived ? (
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmingArchive(true)}
                  >
                    {t('people.archive')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </form>
        </Card>
      )}
      {person && can(PERMISSIONS.QUALIFICATION_READ, { anywhere: true }) ? (
        <PersonQualificationsSection personId={person.id} onDirtyChange={qualificationsDirty} />
      ) : null}
      {person && can(PERMISSIONS.FITNESS_READ, { anywhere: true }) ? (
        <PersonFitnessSection personId={person.id} onDirtyChange={fitnessDirty} />
      ) : null}
      {person ? (
        <ConfirmDialog
          open={confirmingArchive}
          title={t('people.archiveTitle')}
          description={t('people.archiveConfirm', {
            name: t('people.fullName', { lastName: person.lastName, firstName: person.firstName }),
          })}
          confirmLabel={t('people.archive')}
          cancelLabel={t('people.cancel')}
          loading={archive.isPending}
          onConfirm={() => archive.mutate(true)}
          onCancel={() => setConfirmingArchive(false)}
        />
      ) : null}
    </>
  );
}
