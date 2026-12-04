import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SelectField } from '../../components/ui';
import { capaKeys, getOwnerCandidates } from './api';

/**
 * The owner of an action of a site, among the active accounts that read the actions of
 * that site (the server lists them and checks the choice again).
 */
export function OwnerField({
  siteId,
  value,
  onChange,
  disabled,
  error,
}: {
  siteId: string;
  value: string;
  onChange: (ownerId: string) => void;
  disabled?: boolean;
  error?: string;
}) {
  const { t } = useTranslation();
  const candidates = useQuery({
    queryKey: capaKeys.candidates(siteId),
    queryFn: ({ signal }) => getOwnerCandidates(siteId, signal),
    enabled: siteId !== '',
  });
  const people = candidates.data ?? [];
  const none = candidates.isSuccess && people.length === 0;
  return (
    <SelectField
      label={t('capa.fields.owner')}
      hint={none ? t('capa.fields.noOwner') : t('capa.fields.ownerHint')}
      value={value}
      disabled={disabled || siteId === '' || !candidates.isSuccess}
      error={error}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{t('capa.choose')}</option>
      {people.map((person) => (
        <option key={person.id} value={person.id}>
          {person.email}
        </option>
      ))}
    </SelectField>
  );
}
