import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { kpiDefinitionPath, ROUTES } from '../../app/navigation';
import { Card, PageHeader } from '../../components/ui';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { periodOf } from '../../lib/period';
import { createKpiDefinition, kpiKeys } from './api';
import { DefinitionForm, type DefinitionFormValues } from './DefinitionForm';
import { describeKpiError } from './errors';

/** `/kpi/definitions/new`: a new indicator, its version 1. */
export default function KpiDefinitionNewPage() {
  const { t } = useTranslation();
  usePageTitle(t('kpi.definitions.new'));
  const navigate = useNavigate();
  const client = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const id = useRef(newClientId()).current;
  const [created, setCreated] = useState<string>();
  const create = useMutation({
    mutationFn: (values: DefinitionFormValues) => {
      const body = { id, ...values };
      return createKpiDefinition(body, keys.keyFor(body));
    },
    onSuccess: async (definition) => {
      keys.reset();
      await client.invalidateQueries({ queryKey: kpiKeys.all });
      setCreated(definition.id);
    },
  });
  // Navigate once the form no longer counts as unsaved.
  useEffect(() => {
    if (created) void navigate(kpiDefinitionPath(created));
  }, [created, navigate]);

  return (
    <>
      <PageHeader title={t('kpi.definitions.new')} description={t('kpi.form.newDescription')} />
      <Card>
        <DefinitionForm
          mode="create"
          effectiveFrom={`${periodOf(new Date()).slice(0, 4)}-01`}
          pending={create.isPending}
          error={create.error ? describeKpiError(create.error, t) : undefined}
          onSubmit={(values) => create.mutate(values)}
          onCancel={() => void navigate(ROUTES.kpiDefinitions)}
          saved={created !== undefined}
        />
      </Card>
    </>
  );
}
