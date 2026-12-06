import { formatDateTime, type KpiDefinitionView, type KpiVersionView } from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ROUTES } from '../../app/navigation';
import {
  Badge,
  Button,
  buttonClasses,
  Card,
  ConfirmDialog,
  DataStates,
  Notice,
  PageHeader,
} from '../../components/ui';
import { deviceTimeZone, getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { monthLabel, periodOf } from '../../lib/period';
import { addKpiVersion, getKpiDefinition, kpiKeys, setKpiArchived } from './api';
import { DefinitionForm, type DefinitionFormValues } from './DefinitionForm';
import { describeKpiError } from './errors';
import { describeFormula, describeMeasure, KIND_LABELS, localized } from './labels';

/** `/kpi/definitions/:id`: an indicator, every version of its definition, and its changes. */
export default function KpiDefinitionPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const query = useQuery({
    queryKey: kpiKeys.definition(id),
    queryFn: ({ signal }) => getKpiDefinition(id, signal),
  });
  const definition = query.data;
  const locale = getCurrentLocale();
  usePageTitle(definition ? definition.code : t('kpi.definitions.title'));

  return (
    <DataStates
      isPending={query.isPending}
      error={query.error}
      isEmpty={false}
      emptyTitle=""
      onRetry={() => void query.refetch()}
      describeError={describeKpiError}
    >
      {definition ? (
        <>
          <PageHeader
            title={`${definition.code} — ${localized(definition.latest.content.name, locale)}`}
            description={t(KIND_LABELS[definition.latest.content.kind])}
            actions={
              <Link to={ROUTES.kpiDefinitions} className={buttonClasses({ variant: 'secondary' })}>
                {t('kpi.definitions.backToList')}
              </Link>
            }
          />
          {definition.archived ? (
            <Notice tone="info" className="mb-4">
              {t('kpi.definitions.archivedNotice')}
            </Notice>
          ) : null}
          <Manage key={definition.version} definition={definition} />
          <Card title={t('kpi.definitions.versions')} className="mt-6">
            <ol className="flex flex-col gap-4">
              {definition.versions.map((version) => (
                <li key={version.id}>
                  <VersionItem version={version} current={version.id === definition.latest.id} />
                </li>
              ))}
            </ol>
          </Card>
        </>
      ) : null}
    </DataStates>
  );
}

function VersionItem({ version, current }: { version: KpiVersionView; current: boolean }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const { content } = version;
  return (
    <article className="rounded-card border border-line p-4">
      <h3 className="flex flex-wrap items-center gap-2 font-semibold text-fg">
        {t('kpi.definitions.versionSince', {
          number: version.number,
          month: monthLabel(version.effectiveFrom, locale),
        })}
        {current ? <Badge tone="info">{t('kpi.definitions.latest')}</Badge> : null}
      </h3>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-fg-muted">{t('kpi.definitions.name')}</dt>
        <dd>{`${content.name.fr} / ${content.name.en}`}</dd>
        <dt className="text-fg-muted">{t('kpi.definitions.unit')}</dt>
        <dd>{`${content.unit.fr} / ${content.unit.en}`}</dd>
        <dt className="text-fg-muted">{t('kpi.formula')}</dt>
        <dd>{describeFormula(content, t, locale)}</dd>
        <dt className="text-fg-muted">{t('kpi.numerator')}</dt>
        <dd>{describeMeasure(content.numerator, t)}</dd>
        {content.denominator ? (
          <>
            <dt className="text-fg-muted">{t('kpi.denominator')}</dt>
            <dd>{describeMeasure(content.denominator, t)}</dd>
          </>
        ) : null}
        <dt className="text-fg-muted">{t('kpi.definitions.decimals')}</dt>
        <dd>{content.decimals}</dd>
        <dt className="text-fg-muted">{t('kpi.definitions.recorded')}</dt>
        <dd>
          {t('kpi.definitions.recordedBy', {
            date: formatDateTime(version.createdAt, { locale, timeZone: deviceTimeZone() }),
            email: version.createdByEmail ?? '—',
          })}
        </dd>
      </dl>
    </article>
  );
}

/** A new version, archive and restore: shown to who may change the definition. */
function Manage({ definition }: { definition: KpiDefinitionView }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const refresh = async (view: KpiDefinitionView) => {
    keys.reset();
    client.setQueryData(kpiKeys.definition(view.id), view);
    // The results and the list follow the definitions.
    await client.invalidateQueries({ queryKey: kpiKeys.all });
  };
  const addVersion = useMutation({
    mutationFn: (values: DefinitionFormValues) => {
      const body = {
        version: definition.version,
        effectiveFrom: values.effectiveFrom,
        content: values.content,
      };
      return addKpiVersion(definition.id, body, keys.keyFor(body));
    },
    onSuccess: async (view) => {
      setSaved(true);
      await refresh(view);
    },
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) => {
      const request = { id: definition.id, archived, version: definition.version };
      return setKpiArchived(definition.id, archived, definition.version, keys.keyFor(request));
    },
    onSuccess: refresh,
  });
  if (!definition.canManage) return null;
  const current = periodOf(new Date());
  const previous = definition.latest.effectiveFrom;

  return (
    <>
      {editing && !definition.archived ? (
        <Card title={t('kpi.definitions.newVersion')}>
          <p className="mb-4 text-sm text-fg-muted">{t('kpi.form.versionDescription')}</p>
          <DefinitionForm
            mode="version"
            initial={definition.latest.content}
            effectiveFrom={current > previous ? current : previous}
            minEffectiveFrom={previous}
            pending={addVersion.isPending}
            error={addVersion.error ? describeKpiError(addVersion.error, t) : undefined}
            onSubmit={(values) => addVersion.mutate(values)}
            onCancel={() => setEditing(false)}
            saved={saved}
          />
        </Card>
      ) : (
        <div className="flex flex-wrap gap-2">
          {definition.archived ? (
            <Button
              variant="secondary"
              loading={archive.isPending}
              onClick={() => archive.mutate(false)}
            >
              {t('kpi.definitions.restore')}
            </Button>
          ) : (
            <>
              <Button onClick={() => setEditing(true)}>{t('kpi.definitions.newVersion')}</Button>
              <Button variant="secondary" onClick={() => setConfirming(true)}>
                {t('kpi.definitions.archive')}
              </Button>
            </>
          )}
        </div>
      )}
      {archive.error ? (
        <Notice tone="danger" className="mt-4">
          {describeKpiError(archive.error, t)}
        </Notice>
      ) : null}
      <ConfirmDialog
        open={confirming}
        title={t('kpi.definitions.archiveTitle')}
        description={t('kpi.definitions.archiveBody')}
        confirmLabel={t('kpi.definitions.archive')}
        cancelLabel={t('kpi.form.cancel')}
        onConfirm={() => {
          setConfirming(false);
          archive.mutate(true);
        }}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
