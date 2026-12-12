import {
  formatDateTime,
  PERMISSIONS,
  SPILL_REASON_MAX_LENGTH,
  SPILL_STATUSES,
  type SpillAction,
  type SpillStatus,
  type SpillView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { capaFromSpillPath, incidentPath, ROUTES } from '../../app/navigation';
import { PdfButton } from '../../components/PdfButton';
import {
  Button,
  buttonClasses,
  Card,
  Dialog,
  Notice,
  PageHeader,
  TextAreaField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { usePermissions } from '../../lib/auth';
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { getSpill, getSpillHistory, spillKeys, transitionSpill } from './api';
import { describeSpillError } from './errors';
import { SpillMedia, SpillQuantity, SpillStatusBadge } from './SpillBadges';
import { SpillFormDialog } from './SpillForm';
import { SpillPhotos } from './SpillPhotos';

/** Steps of the response, in order. */
const STEPS: readonly SpillStatus[] = SPILL_STATUSES;

/** `/spills/:id`: a spill, its response steps, photos and history. */
export default function SpillPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const spill = useQuery({
    queryKey: spillKeys.detail(id),
    queryFn: ({ signal }) => getSpill(id, signal),
  });
  const data = spill.data;
  const title = data ? t('spills.page.title', { number: data.number }) : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <>
            {data ? (
              <PdfButton path={`/spills/${data.id}`} historyKey={spillKeys.history(data.id)} />
            ) : null}
            <Link to={ROUTES.spills} className={buttonClasses({ variant: 'secondary' })}>
              {t('spills.back')}
            </Link>
          </>
        }
      />
      <ListStates
        isPending={spill.isPending}
        error={spill.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void spill.refetch()}
      >
        {data ? <SpillBody spill={data} /> : null}
      </ListStates>
    </>
  );
}

function SpillBody({ spill }: { spill: SpillView }) {
  const { t } = useTranslation();
  const can = usePermissions();
  const [transition, setTransition] = useState<SpillAction | null>(null);
  const [editing, setEditing] = useState(false);
  const mayAct = spill.actionable && can(PERMISSIONS.CAPA_MANAGE, { anywhere: true });
  return (
    <div className="flex flex-col gap-6">
      {spill.status === 'CLOSED' ? <Notice tone="info">{t('spills.page.frozen')}</Notice> : null}
      <Steps status={spill.status} />
      <Summary spill={spill} />
      {spill.blockers.length > 0 && spill.canManage ? (
        <Card title={t('spills.blockers.title')}>
          <ul className="flex flex-col gap-2">
            {spill.blockers.map((blocker) => (
              <li key={blocker}>
                <Notice tone="warning">{t(`spills.errors.${blocker}`)}</Notice>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {spill.canManage || spill.availableActions.length > 0 || mayAct ? (
        <Card title={t('spills.actions.title')}>
          <div className="flex flex-wrap gap-3">
            {spill.availableActions.map((action) => (
              <Button
                key={action}
                variant={action === 'return' ? 'ghost' : 'primary'}
                onClick={() => setTransition(action)}
              >
                {t(`spills.actions.${action}.label`)}
              </Button>
            ))}
            {spill.canManage ? (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {t('spills.edit.open')}
              </Button>
            ) : null}
            {mayAct ? (
              <Link
                to={capaFromSpillPath(spill.id)}
                className={buttonClasses({ variant: 'secondary' })}
              >
                {t('spills.createAction')}
              </Link>
            ) : null}
          </div>
        </Card>
      ) : null}
      <SpillPhotos spill={spill} />
      <HistoryCard spill={spill} />
      {transition ? (
        <TransitionDialog
          spill={spill}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
      {editing ? (
        <SpillFormDialog
          spill={spill}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}

/** Where the response stands: each step written out, the current one marked. */
function Steps({ status }: { status: SpillStatus }) {
  const { t } = useTranslation();
  const reached = STEPS.indexOf(status);
  return (
    <ol className="flex flex-wrap gap-2" aria-label={t('spills.page.steps')}>
      {STEPS.map((step, index) => (
        <li
          key={step}
          aria-current={step === status ? 'step' : undefined}
          className={
            index <= reached
              ? 'rounded-control border border-primary px-3 py-1 font-semibold text-fg'
              : 'rounded-control border border-line px-3 py-1 text-fg-muted'
          }
        >
          {`${String(index + 1)}. ${t(`spills.statuses.${step}`)}`}
        </li>
      ))}
    </ol>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-sm font-semibold text-fg-muted">{label}</dt>
      <dd className="break-words whitespace-pre-wrap text-fg">{children}</dd>
    </div>
  );
}

function Summary({ spill }: { spill: SpillView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const when = (value: string) => formatDateTime(value, { locale, timeZone: spill.site.timeZone });
  const none = t('spills.page.notGiven');
  return (
    <Card>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Item label={t('spills.fields.status')}>
          <SpillStatusBadge status={spill.status} />
        </Item>
        <Item label={t('spills.fields.occurredAt')}>{when(spill.occurredAt)}</Item>
        <Item label={t('spills.fields.site')}>
          {t('incidents.siteOption', { company: spill.site.companyName, site: spill.site.name })}
        </Item>
        <Item label={t('spills.fields.product')}>{spill.product}</Item>
        <Item label={t('spills.fields.estimatedQuantity')}>
          <SpillQuantity quantity={spill.estimatedQuantity} unit={spill.unit} />
        </Item>
        <Item label={t('spills.fields.media')}>
          <SpillMedia media={spill.media} />
        </Item>
        {spill.location ? <Item label={t('spills.fields.location')}>{spill.location}</Item> : null}
        {spill.description ? (
          <Item label={t('spills.fields.description')}>{spill.description}</Item>
        ) : null}
        <Item label={t('spills.fields.containmentMeasures')}>
          {spill.containmentMeasures ?? none}
        </Item>
        <Item label={t('spills.fields.cleanupMeasures')}>{spill.cleanupMeasures ?? none}</Item>
        <Item label={t('spills.fields.recoveredQuantity')}>
          {spill.recoveredQuantity === null ? (
            none
          ) : (
            <SpillQuantity quantity={spill.recoveredQuantity} unit={spill.unit} />
          )}
        </Item>
        {spill.incident ? (
          <Item label={t('spills.fields.incident')}>
            <Link
              to={incidentPath(spill.incident.id)}
              className="font-mono font-semibold text-primary underline underline-offset-4"
            >
              {spill.incident.number}
            </Link>
          </Item>
        ) : spill.incidentHidden ? (
          <Item label={t('spills.fields.incident')}>{t('spills.page.incidentHidden')}</Item>
        ) : null}
        {spill.statusReason ? (
          <Item label={t('spills.fields.statusReason')}>{spill.statusReason}</Item>
        ) : null}
        <Item label={t('spills.fields.createdBy')}>
          {t('spills.byOn', { who: spill.createdBy.email, when: when(spill.createdAt) })}
        </Item>
      </dl>
    </Card>
  );
}

function TransitionDialog({
  spill,
  transition,
  onClose,
}: {
  spill: SpillView;
  transition: SpillAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const needsReason = transition === 'return';
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action: transition,
        version: spill.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return transitionSpill(spill.id, body, keys.keyFor(['transition', spill.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      queryClient.setQueryData(spillKeys.detail(result.id), result);
      void queryClient.invalidateQueries({ queryKey: spillKeys.history(result.id) });
      void queryClient.invalidateQueries({ queryKey: spillKeys.photos(result.id) });
      void queryClient.invalidateQueries({ queryKey: [...spillKeys.all, 'list'] });
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: spillKeys.detail(spill.id) }),
  });
  return (
    <Dialog
      open
      title={t(`spills.actions.${transition}.title`, { number: spill.number })}
      description={t(`spills.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('spills.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (needsReason && !reason.trim()) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t(`spills.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {needsReason ? (
          <TextAreaField
            label={t('spills.actions.reason')}
            value={reason}
            rows={4}
            maxLength={SPILL_REASON_MAX_LENGTH}
            disabled={apply.isPending}
            error={showErrors && !reason.trim() ? t('spills.actions.reasonMissing') : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {apply.error ? <Notice tone="danger">{describeSpillError(apply.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}

const KNOWN_EVENTS = new Set([
  'declared',
  'updated',
  'contained',
  'cleaned',
  'closed',
  'returned',
  'photo_added',
  'photo_removed',
  'photo_download_link_issued',
  'pdf_generated',
]);
const FIELD_NAMES = new Set([
  'occurredAt',
  'product',
  'estimatedQuantity',
  'unit',
  'media',
  'location',
  'description',
  'containmentMeasures',
  'cleanupMeasures',
  'recoveredQuantity',
  'incidentId',
]);
const isStatus = (value: string | null): value is SpillStatus =>
  value !== null && (SPILL_STATUSES as readonly string[]).includes(value);

function HistoryCard({ spill }: { spill: SpillView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: spillKeys.history(spill.id),
    queryFn: ({ signal }) => getSpillHistory(spill.id, signal),
  });
  return (
    <Card title={t('spills.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('spills.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^spill\./, '');
            const fields = entry.changes
              .filter((field) => FIELD_NAMES.has(field))
              .map((field) => t(`spills.history.fieldNames.${field as 'product'}`));
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`spills.history.${event as 'declared'}`)
                    : entry.action}
                </p>
                {isStatus(entry.fromStatus) &&
                isStatus(entry.toStatus) &&
                entry.fromStatus !== entry.toStatus ? (
                  <p className="text-sm text-fg">
                    {t('spills.history.change', {
                      from: t(`spills.statuses.${entry.fromStatus}`),
                      to: t(`spills.statuses.${entry.toStatus}`),
                    })}
                  </p>
                ) : null}
                {fields.length > 0 ? (
                  <p className="text-sm text-fg">
                    {t('spills.history.changes', { fields: fields.join(', ') })}
                  </p>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('spills.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: spill.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('spills.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
