import type { InvestigationPerson } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Checkbox, SelectField } from '../../components/ui';
import { ListStates } from '../access/ListStates';
import { getTeamCandidates, investigationKeys } from './api';

export interface TeamValues {
  leadId: string;
  memberIds: string[];
}

/**
 * The lead and the members of an investigation, chosen among the active accounts of the
 * organisation, whatever their scope: an expert of another site may investigate.
 */
export function TeamFields({
  incidentId,
  value,
  onChange,
  disabled,
  leadMissing,
}: {
  incidentId: string;
  value: TeamValues;
  onChange: (value: TeamValues) => void;
  disabled?: boolean;
  leadMissing?: boolean;
}) {
  const { t } = useTranslation();
  const candidates = useQuery({
    queryKey: investigationKeys.candidates(incidentId),
    queryFn: ({ signal }) => getTeamCandidates(incidentId, signal),
  });
  const people: InvestigationPerson[] = candidates.data ?? [];
  const others = people.filter((person) => person.id !== value.leadId);

  return (
    <ListStates
      isPending={candidates.isPending}
      error={candidates.error}
      isEmpty={false}
      emptyTitle=""
      onRetry={() => void candidates.refetch()}
    >
      <div className="flex flex-col gap-4">
        <SelectField
          label={t('investigations.team.lead')}
          hint={t('investigations.team.leadHint')}
          value={value.leadId}
          disabled={disabled}
          error={leadMissing && !value.leadId ? t('investigations.team.leadMissing') : undefined}
          onChange={(event) =>
            onChange({
              leadId: event.target.value,
              memberIds: value.memberIds.filter((id) => id !== event.target.value),
            })
          }
        >
          <option value="">{t('investigations.team.choose')}</option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.email}
            </option>
          ))}
        </SelectField>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-semibold text-fg">{t('investigations.team.members')}</legend>
          <p className="text-sm text-fg-muted">{t('investigations.team.membersHint')}</p>
          <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
            {others.map((person) => (
              <Checkbox
                key={person.id}
                label={person.email}
                checked={value.memberIds.includes(person.id)}
                disabled={disabled}
                onChange={(event) =>
                  onChange({
                    ...value,
                    memberIds: event.target.checked
                      ? [...value.memberIds, person.id]
                      : value.memberIds.filter((id) => id !== person.id),
                  })
                }
              />
            ))}
          </div>
        </fieldset>
      </div>
    </ListStates>
  );
}
