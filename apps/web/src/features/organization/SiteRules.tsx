import { PERMISSIONS, type SiteView } from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Checkbox, Notice } from '../../components/ui';
import { IdempotencyKeys } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { organizationKeys, updateEntity } from './api';
import { describeOrganizationError } from './errors';

type Rule =
  | 'incidentSelfClosureAllowed'
  | 'investigationSelfApprovalAllowed'
  | 'capaClosureWithoutEvidenceAllowed'
  | 'capaClosureWithoutVerificationAllowed'
  | 'auditOwnSiteAllowed';

const RULES = [
  { rule: 'incidentSelfClosureAllowed', label: 'selfClosure' },
  { rule: 'investigationSelfApprovalAllowed', label: 'selfApproval' },
  { rule: 'capaClosureWithoutEvidenceAllowed', label: 'capaEvidence' },
  { rule: 'capaClosureWithoutVerificationAllowed', label: 'capaVerification' },
  { rule: 'auditOwnSiteAllowed', label: 'auditOwnSite' },
] as const satisfies readonly { rule: Rule; label: string }[];

/**
 * Workflow rules of a site (separation of duties, D-05; closure of critical actions, master
 * prompt 5.3; independence of auditors, P3-09). Strict by default; only a
 * manager of the whole tenant relaxes them, the server checks it too. Saved at once.
 */
export function SiteRules({ site }: { site: SiteView }) {
  const { t } = useTranslation();
  const can = usePermissions();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const editable = can(PERMISSIONS.ORGANIZATION_MANAGE) && site.archivedAt === null;

  const save = useMutation({
    mutationFn: ({ rule, allowed }: { rule: Rule; allowed: boolean }) => {
      const body = { version: site.version, [rule]: allowed };
      return updateEntity('sites', site.id, body, keys.keyFor(['rules', site.id, body]));
    },
    onSuccess: (updated) => {
      keys.reset();
      queryClient.setQueryData(organizationKeys.detail('sites', site.id), updated);
    },
  });

  return (
    <Card title={t('organization.sites.rules.title')} className="mt-6">
      <div className="flex flex-col gap-4">
        {RULES.map(({ rule, label }) => (
          <Checkbox
            key={rule}
            label={t(`organization.sites.rules.${label}`)}
            description={
              editable
                ? t(`organization.sites.rules.${label}Hint`)
                : t('organization.sites.rules.tenantWideOnly')
            }
            checked={site[rule]}
            disabled={!editable || save.isPending}
            onChange={(event) => save.mutate({ rule, allowed: event.target.checked })}
          />
        ))}
      </div>
      <div role="alert">
        {save.error ? (
          <Notice tone="danger" className="mt-3">
            {describeOrganizationError(save.error, t)}
          </Notice>
        ) : null}
      </div>
    </Card>
  );
}
