import type { AuditCandidate, AuditPerson } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { Checkbox, SelectField } from '../../components/ui';

export interface Team {
  leadAuditorId: string;
  memberIds: string[];
}

/**
 * The lead auditor and the members of an audit, chosen among the auditors of the site.
 * Someone the server says is not independent of the audited site is shown but cannot be
 * chosen (the server refuses it again). People already on the team stay offered.
 */
export function TeamFields({
  candidates,
  current,
  team,
  onChange,
  disabled,
  leadError,
}: {
  candidates: AuditCandidate[];
  /** The team in place, kept even if no longer offered. */
  current?: AuditPerson[];
  team: Team;
  onChange: (team: Team) => void;
  disabled: boolean;
  leadError?: string | undefined;
}) {
  const { t } = useTranslation();
  const known = new Set(candidates.map((person) => person.id));
  const offered: AuditCandidate[] = [
    ...(current ?? [])
      .filter((person) => !known.has(person.id))
      .map((person) => ({ ...person, independent: true })),
    ...candidates,
  ];
  const label = (person: AuditCandidate) =>
    person.independent ? person.email : t('audits.team.notIndependent', { email: person.email });
  return (
    <>
      <SelectField
        label={t('audits.fields.lead')}
        hint={t('audits.team.leadHint')}
        value={team.leadAuditorId}
        disabled={disabled}
        error={leadError}
        onChange={(event) => {
          const lead = event.target.value;
          onChange({ leadAuditorId: lead, memberIds: team.memberIds.filter((id) => id !== lead) });
        }}
      >
        <option value="">{t('audits.choose')}</option>
        {offered.map((person) => (
          <option key={person.id} value={person.id} disabled={!person.independent}>
            {label(person)}
          </option>
        ))}
      </SelectField>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-semibold text-fg">{t('audits.fields.members')}</legend>
        <p className="mb-1 text-sm text-fg-muted">{t('audits.team.membersHint')}</p>
        {offered.filter((person) => person.id !== team.leadAuditorId).length === 0 ? (
          <p className="text-fg-muted">{t('audits.team.noMember')}</p>
        ) : null}
        {offered
          .filter((person) => person.id !== team.leadAuditorId)
          .map((person) => {
            const checked = team.memberIds.includes(person.id);
            return (
              <Checkbox
                key={person.id}
                label={label(person)}
                checked={checked}
                disabled={disabled || (!person.independent && !checked)}
                onChange={(event) =>
                  onChange({
                    ...team,
                    memberIds: event.target.checked
                      ? [...team.memberIds, person.id]
                      : team.memberIds.filter((id) => id !== person.id),
                  })
                }
              />
            );
          })}
      </fieldset>
    </>
  );
}
