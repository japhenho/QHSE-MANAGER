import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { Button, buttonClasses, Card, Notice, PageHeader, SelectField } from '../../components/ui';
import { UnsavedChangesDialog } from '../../components/UnsavedChangesDialog';
import { riskPath, ROUTES } from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { useUnsavedChangesWarning } from '../../lib/hooks/useUnsavedChangesWarning';
import { createRisk, getCreationSites, riskKeys } from './api';
import { describeRiskError } from './errors';
import { isRiskTextComplete, RiskFields, type RiskText } from './RiskFields';

/** `/risks/new`: records a risk on a site of the caller's scope. */
export default function RiskNewPage() {
  const { t } = useTranslation();
  usePageTitle(t('risks.create.title'));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [siteId, setSiteId] = useState('');
  const [text, setText] = useState<RiskText>({ activity: '', hazard: '', consequences: '' });
  const [showErrors, setShowErrors] = useState(false);
  const sites = useQuery({
    queryKey: riskKeys.sites,
    queryFn: ({ signal }) => getCreationSites(signal),
  });
  const create = useMutation({
    mutationFn: () => {
      const body = {
        id: clientId,
        siteId,
        activity: text.activity.trim(),
        hazard: text.hazard.trim(),
        consequences: text.consequences.trim(),
      };
      return createRisk(body, keys.keyFor(['create', body]));
    },
    onSuccess: (risk) => {
      allowNextNavigation();
      queryClient.setQueryData(riskKeys.detail(risk.id), risk);
      void queryClient.invalidateQueries({ queryKey: [...riskKeys.all, 'list'] });
      void navigate(riskPath(risk.id));
    },
  });
  const dirty = siteId !== '' || Object.values(text).some((value) => value !== '');
  const { blocker, allowNextNavigation } = useUnsavedChangesWarning(dirty || create.isPending);
  const busy = create.isPending;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (siteId === '' || !isRiskTextComplete(text)) {
      setShowErrors(true);
      return;
    }
    create.mutate();
  }

  return (
    <>
      <PageHeader
        title={t('risks.create.title')}
        actions={
          <Link to={ROUTES.risks} className={buttonClasses({ variant: 'secondary' })}>
            {t('risks.back')}
          </Link>
        }
      />
      {sites.isSuccess && sites.data.length === 0 ? (
        <Notice tone="info">{t('risks.create.noSite')}</Notice>
      ) : (
        <Card>
          <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
            <UnsavedChangesDialog blocker={blocker} />
            <SelectField
              label={t('risks.fields.site')}
              value={siteId}
              disabled={busy || !sites.isSuccess}
              error={showErrors && siteId === '' ? t('risks.fields.required') : undefined}
              onChange={(event) => setSiteId(event.target.value)}
            >
              <option value="">{t('risks.choose')}</option>
              {sites.data?.map((site) => (
                <option key={site.id} value={site.id}>
                  {t('incidents.siteOption', { company: site.companyName, site: site.name })}
                </option>
              ))}
            </SelectField>
            <RiskFields
              values={text}
              onChange={(change) => setText((before) => ({ ...before, ...change }))}
              disabled={busy}
              showErrors={showErrors}
            />
            <div role="alert">
              {create.error ? (
                <Notice tone="danger">{describeRiskError(create.error, t)}</Notice>
              ) : null}
            </div>
            <div>
              <Button type="submit" loading={busy}>
                {t('risks.create.confirm')}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}
