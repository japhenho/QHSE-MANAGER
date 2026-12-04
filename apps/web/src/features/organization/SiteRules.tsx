import { PERMISSIONS, type SiteView } from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Checkbox, Notice } from '../../components/ui';
import { IdempotencyKeys } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { organizationKeys, updateEntity } from './api';
import { describeOrganizationError } from './errors';

/**
 * Workflow rules of a site (separation of duties, D-05). Strict by default; only a
 * manager of the whole tenant relaxes them, the server checks it too. Saved at once.
 */
export function SiteRules({ site }: { site: SiteView }) {
  const { t } = useTranslation();
  const can = usePermissions();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const editable = can(PERMISSIONS.ORGANIZATION_MANAGE) && site.archivedAt === null;

  const save = useMutation({
    mutationFn: (allowed: boolean) => {
      const body = { version: site.version, incidentSelfClosureAllowed: allowed };
      return updateEntity('sites', site.id, body, keys.keyFor(['rules', site.id, body]));
    },
    onSuccess: (updated) => {
      keys.reset();
      queryClient.setQueryData(organizationKeys.detail('sites', site.id), updated);
    },
  });

  return (
    <Card title={t('organization.sites.rules.title')} className="mt-6">
      <Checkbox
        label={t('organization.sites.rules.selfClosure')}
        description={
          editable
            ? t('organization.sites.rules.selfClosureHint')
            : t('organization.sites.rules.tenantWideOnly')
        }
        checked={site.incidentSelfClosureAllowed}
        disabled={!editable || save.isPending}
        onChange={(event) => save.mutate(event.target.checked)}
      />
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
