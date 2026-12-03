import { createDocumentSchema, DOCUMENT_TYPES, type DocumentType } from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { Button, buttonClasses, PageHeader } from '../../components/ui';
import { documentPath, ROUTES } from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { createDocument, documentKeys, listPlaces } from './api';
import { describeDocumentError } from './errors';

const INPUT_CLASSES =
  'min-h-touch-lg w-full rounded-control border-2 border-line-strong bg-surface-sunken px-3 text-base text-fg ' +
  'disabled:opacity-70 aria-invalid:border-danger';

type Field = 'type' | 'title' | 'place';

export default function DocumentNewPage() {
  const { t } = useTranslation();
  usePageTitle(t('documents.newTitle'));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const formId = useId();

  const [type, setType] = useState<DocumentType | ''>('');
  const [title, setTitle] = useState('');
  const [place, setPlace] = useState('');
  const [invalid, setInvalid] = useState<ReadonlySet<Field>>(new Set());
  const dirty = type !== '' || title !== '' || place !== '';

  const places = useQuery({
    queryKey: documentKeys.places,
    queryFn: ({ signal }) => listPlaces(signal),
  });
  const { blocker, allowNextNavigation } = useUnsavedChangesWarning(dirty);

  // Chosen once: submitting again after a lost answer cannot create a second document,
  // nor consume a second number.
  const [clientId] = useState(newClientId);
  const keys = useRef(new IdempotencyKeys()).current;

  const save = useMutation({
    mutationFn: (body: object) => createDocument(body, keys.keyFor(['create', body])),
    onSuccess: async (created) => {
      keys.reset();
      await queryClient.invalidateQueries({ queryKey: documentKeys.all });
      queryClient.setQueryData(documentKeys.detail(created.id), created);
      allowNextNavigation();
      void navigate(documentPath(created.id), { replace: true });
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const chosen = places.data?.find((option) => option.value === place);
    const parsed = createDocumentSchema.safeParse({
      id: clientId,
      type: type || undefined,
      title,
      companyId: chosen?.companyId,
      siteId: chosen?.siteId,
    });
    if (!parsed.success) {
      setInvalid(
        new Set(
          parsed.error.issues.map((issue) => {
            const field = issue.path[0];
            return field === 'companyId' || field === 'siteId' ? 'place' : (field as Field);
          }),
        ),
      );
      return;
    }
    setInvalid(new Set());
    save.mutate(parsed.data);
  }

  const busy = save.isPending;
  const describedBy = (field: Field, hint = false) =>
    invalid.has(field) || hint ? `${formId}-${field}-help` : undefined;

  return (
    <>
      <PageHeader
        title={t('documents.newTitle')}
        actions={
          <Link to={ROUTES.documents} className={buttonClasses({ variant: 'secondary' })}>
            {t('documents.back')}
          </Link>
        }
      />

      {blocker.state === 'blocked' ? (
        <div
          role="alertdialog"
          aria-labelledby={`${formId}-unsaved-title`}
          aria-describedby={`${formId}-unsaved-body`}
          className="mb-4 rounded-card border-2 border-warning bg-warning-surface p-4 text-warning-fg"
        >
          <p id={`${formId}-unsaved-title`} className="text-lg font-semibold">
            {t('organization.unsaved.title')}
          </p>
          <p id={`${formId}-unsaved-body`}>{t('organization.unsaved.body')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button autoFocus onClick={() => blocker.reset()}>
              {t('organization.unsaved.stay')}
            </Button>
            <Button variant="secondary" onClick={() => blocker.proceed()}>
              {t('organization.unsaved.leave')}
            </Button>
          </div>
        </div>
      ) : null}

      <form
        noValidate
        onSubmit={onSubmit}
        className="flex flex-col gap-5 rounded-card border border-line bg-surface p-4 sm:p-6"
      >
        <p className="rounded-control border-2 border-info bg-info-surface px-3 py-2 text-info-fg">
          {t('documents.fields.numberHint')}
        </p>

        <div role="alert">
          {save.error || invalid.size > 0 ? (
            <p className="rounded-control border-2 border-danger bg-danger-surface px-3 py-2 font-medium text-danger-fg">
              {save.error ? describeDocumentError(save.error, t) : t('documents.invalid')}
            </p>
          ) : null}
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${formId}-type`} className="font-semibold text-fg">
              {t('documents.fields.type')}
            </label>
            <select
              id={`${formId}-type`}
              className={INPUT_CLASSES}
              disabled={busy}
              value={type}
              aria-invalid={invalid.has('type') || undefined}
              aria-describedby={describedBy('type')}
              onChange={(event) => setType(event.target.value as DocumentType | '')}
            >
              <option value="">{t('documents.fields.choose')}</option>
              {DOCUMENT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {t(`documents.types.${value}`)}
                </option>
              ))}
            </select>
            {invalid.has('type') ? (
              <p id={`${formId}-type-help`} className="text-sm text-danger-fg">
                {t('documents.fieldErrors.type')}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${formId}-place`} className="font-semibold text-fg">
              {t('documents.fields.place')}
            </label>
            <select
              id={`${formId}-place`}
              className={INPUT_CLASSES}
              disabled={busy}
              value={place}
              aria-invalid={invalid.has('place') || undefined}
              aria-describedby={describedBy('place', true)}
              onChange={(event) => setPlace(event.target.value)}
            >
              <option value="">{t('documents.fields.choose')}</option>
              {places.data?.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.siteName
                    ? t('documents.place.site', {
                        company: option.companyName,
                        site: option.siteName,
                      })
                    : t('documents.place.companyWide', { company: option.companyName })}
                </option>
              ))}
            </select>
            <p
              id={`${formId}-place-help`}
              className={invalid.has('place') ? 'text-sm text-danger-fg' : 'text-sm text-fg-muted'}
            >
              {invalid.has('place')
                ? t('documents.fieldErrors.place')
                : t('documents.fields.placeHint')}
            </p>
          </div>

          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor={`${formId}-title`} className="font-semibold text-fg">
              {t('documents.fields.title')}
            </label>
            <input
              id={`${formId}-title`}
              className={INPUT_CLASSES}
              disabled={busy}
              value={title}
              maxLength={200}
              aria-invalid={invalid.has('title') || undefined}
              aria-describedby={describedBy('title')}
              onChange={(event) => setTitle(event.target.value)}
            />
            {invalid.has('title') ? (
              <p id={`${formId}-title-help`} className="text-sm text-danger-fg">
                {t('documents.fieldErrors.title')}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button type="submit" loading={busy}>
            {busy ? t('documents.saving') : t('documents.save')}
          </Button>
        </div>
      </form>
    </>
  );
}
