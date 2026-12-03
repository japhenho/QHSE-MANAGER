import { createDocumentSchema, DOCUMENT_TYPES, type DocumentType } from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import {
  Button,
  buttonClasses,
  Notice,
  PageHeader,
  SelectField,
  TextField,
} from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { documentPath, ROUTES } from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { createDocument, documentKeys, listPlaces } from './api';
import { describeDocumentError } from './errors';

type Field = 'type' | 'title' | 'place';

export default function DocumentNewPage() {
  const { t } = useTranslation();
  usePageTitle(t('documents.newTitle'));
  const navigate = useNavigate();
  const queryClient = useQueryClient();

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
      <UnsavedChangesDialog blocker={blocker} />

      <form
        noValidate
        onSubmit={onSubmit}
        className="flex flex-col gap-5 rounded-card border border-line bg-surface p-4 sm:p-6"
      >
        <Notice tone="info">{t('documents.fields.numberHint')}</Notice>

        <div role="alert">
          {save.error || invalid.size > 0 ? (
            <Notice tone="danger">
              {save.error ? describeDocumentError(save.error, t) : t('documents.invalid')}
            </Notice>
          ) : null}
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <SelectField
            label={t('documents.fields.type')}
            disabled={busy}
            value={type}
            error={invalid.has('type') ? t('documents.fieldErrors.type') : undefined}
            onChange={(event) => setType(event.target.value as DocumentType | '')}
          >
            <option value="">{t('documents.fields.choose')}</option>
            {DOCUMENT_TYPES.map((value) => (
              <option key={value} value={value}>
                {t(`documents.types.${value}`)}
              </option>
            ))}
          </SelectField>

          <SelectField
            label={t('documents.fields.place')}
            disabled={busy}
            value={place}
            hint={t('documents.fields.placeHint')}
            error={invalid.has('place') ? t('documents.fieldErrors.place') : undefined}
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
          </SelectField>

          <TextField
            fieldClassName="sm:col-span-2"
            label={t('documents.fields.title')}
            disabled={busy}
            value={title}
            maxLength={200}
            error={invalid.has('title') ? t('documents.fieldErrors.title') : undefined}
            onChange={(event) => setTitle(event.target.value)}
          />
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
