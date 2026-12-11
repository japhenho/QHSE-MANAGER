import {
  classificationLabel,
  formatCalendarDate,
  formatDateTime,
  WASTE_LOT_STATUSES,
  WASTE_REASON_MAX_LENGTH,
  type WasteLotAction,
  type WasteLotStatus,
  type WasteLotView,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ROUTES, wasteManifestPath } from '../../app/navigation';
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
import { usePageTitle } from '../../lib/hooks/usePageTitle';
import { ListStates } from '../access/ListStates';
import { getWasteLot, getWasteLotHistory, transitionWasteLot, wasteKeys } from './api';
import { describeWasteError } from './errors';
import {
  HazardBadge,
  WasteLotStatusBadge,
  WasteManifestStatusBadge,
  WasteQuantity,
} from './WasteBadges';
import { WasteLotFormDialog } from './WasteLotForm';

/** `/waste/:id`: a lot of waste, its corrections and its history. */
export default function WasteLotPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const lot = useQuery({
    queryKey: wasteKeys.detail(id),
    queryFn: ({ signal }) => getWasteLot(id, signal),
  });
  const data = lot.data;
  const title = data ? t('waste.page.title', { number: data.number }) : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.waste} className={buttonClasses({ variant: 'secondary' })}>
            {t('waste.back')}
          </Link>
        }
      />
      <ListStates
        isPending={lot.isPending}
        error={lot.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void lot.refetch()}
      >
        {data ? <LotBody lot={data} /> : null}
      </ListStates>
    </>
  );
}

function LotBody({ lot }: { lot: WasteLotView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<WasteLotAction | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const correctable = lot.canManage && lot.status === 'IN_STOCK';
  return (
    <div className="flex flex-col gap-6">
      {lot.status === 'CANCELLED' ? <Notice tone="info">{t('waste.page.frozen')}</Notice> : null}
      {lot.manifest ? (
        <Notice tone="info">
          {lot.status === 'REMOVED'
            ? t('waste.page.removed', { number: lot.manifest.number })
            : t('waste.page.inManifest', { number: lot.manifest.number })}{' '}
          <Link
            to={wasteManifestPath(lot.manifest.id)}
            className="font-semibold text-primary underline underline-offset-4"
          >
            {t('waste.page.openManifest', { number: lot.manifest.number })}
          </Link>
        </Notice>
      ) : null}
      <Summary lot={lot} />
      {correctable || lot.availableActions.length > 0 ? (
        <Card title={t('waste.actions.title')}>
          <div className="flex flex-wrap gap-3">
            {correctable ? (
              <Button variant="secondary" onClick={() => setCorrecting(true)}>
                {t('waste.correct.open')}
              </Button>
            ) : null}
            {lot.availableActions.map((action) => (
              <Button key={action} variant="ghost" onClick={() => setTransition(action)}>
                {t(`waste.actions.${action}.label`)}
              </Button>
            ))}
          </div>
        </Card>
      ) : null}
      <HistoryCard lot={lot} />
      {transition ? (
        <TransitionDialog lot={lot} transition={transition} onClose={() => setTransition(null)} />
      ) : null}
      {correcting ? (
        <WasteLotFormDialog
          lot={lot}
          onClose={() => setCorrecting(false)}
          onSaved={() => setCorrecting(false)}
        />
      ) : null}
    </div>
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

function Summary({ lot }: { lot: WasteLotView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const when = (value: string) => formatDateTime(value, { locale, timeZone: lot.site.timeZone });
  return (
    <Card>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Item label={t('waste.fields.status')}>
          <WasteLotStatusBadge status={lot.status} />
        </Item>
        <Item label={t('waste.fields.type')}>
          <span className="flex flex-wrap items-center gap-2">
            <span>{`${lot.type.code} — ${classificationLabel(lot.type, locale)}`}</span>
            <HazardBadge hazardous={lot.type.hazardous} />
          </span>
        </Item>
        <Item label={t('waste.fields.quantity')}>
          <WasteQuantity quantity={lot.quantity} unit={lot.type.unit} />
        </Item>
        <Item label={t('waste.fields.producedOn')}>
          {formatCalendarDate(lot.producedOn, locale)}
        </Item>
        <Item label={t('waste.fields.site')}>
          {t('incidents.siteOption', { company: lot.site.companyName, site: lot.site.name })}
        </Item>
        <Item label={t('waste.fields.storageLocation')}>{lot.storageLocation}</Item>
        {lot.notes ? <Item label={t('waste.fields.notes')}>{lot.notes}</Item> : null}
        {lot.statusChangedAt ? (
          <Item
            label={
              lot.status === 'REMOVED'
                ? t('waste.fields.removedAt')
                : t('waste.fields.statusChangedAt')
            }
          >
            {when(lot.statusChangedAt)}
          </Item>
        ) : null}
        {lot.manifest ? (
          <Item label={t('waste.fields.manifest')}>
            <span className="flex flex-wrap items-center gap-2">
              <Link
                to={wasteManifestPath(lot.manifest.id)}
                className="font-mono font-semibold text-primary underline underline-offset-4"
              >
                {lot.manifest.number}
              </Link>
              <WasteManifestStatusBadge status={lot.manifest.status} />
            </span>
          </Item>
        ) : null}
        {lot.statusReason && lot.status === 'CANCELLED' ? (
          <Item label={t('waste.fields.statusReason')}>{lot.statusReason}</Item>
        ) : null}
        <Item label={t('waste.fields.createdBy')}>
          {t('waste.byOn', { who: lot.createdBy.email, when: when(lot.createdAt) })}
        </Item>
      </dl>
    </Card>
  );
}

function TransitionDialog({
  lot,
  transition,
  onClose,
}: {
  lot: WasteLotView;
  transition: WasteLotAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = { action: transition, version: lot.version, reason: reason.trim() };
      return transitionWasteLot(lot.id, body, keys.keyFor(['transition', lot.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      queryClient.setQueryData(wasteKeys.detail(result.id), result);
      void queryClient.invalidateQueries({ queryKey: wasteKeys.history(result.id) });
      void queryClient.invalidateQueries({ queryKey: [...wasteKeys.all, 'list'] });
      void queryClient.invalidateQueries({ queryKey: [...wasteKeys.all, 'stock'] });
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: wasteKeys.detail(lot.id) }),
  });
  return (
    <Dialog
      open
      title={t(`waste.actions.${transition}.title`, { number: lot.number })}
      description={t(`waste.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('waste.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (!reason.trim()) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t(`waste.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextAreaField
          label={t('waste.actions.reason')}
          value={reason}
          rows={4}
          maxLength={WASTE_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('waste.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <div role="alert">
          {apply.error ? <Notice tone="danger">{describeWasteError(apply.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}

const KNOWN_EVENTS = new Set(['created', 'corrected', 'cancelled', 'removed']);
const FIELD_NAMES = new Set(['typeId', 'quantity', 'producedOn', 'storageLocation', 'notes']);
const isStatus = (value: string | null): value is WasteLotStatus =>
  value !== null && (WASTE_LOT_STATUSES as readonly string[]).includes(value);

function HistoryCard({ lot }: { lot: WasteLotView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: wasteKeys.history(lot.id),
    queryFn: ({ signal }) => getWasteLotHistory(lot.id, signal),
  });
  return (
    <Card title={t('waste.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('waste.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^waste_lot\./, '');
            const fields = entry.changes
              .filter((field) => FIELD_NAMES.has(field))
              .map((field) => t(`waste.history.fieldNames.${field as 'quantity'}`));
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`waste.history.${event as 'created'}`)
                    : entry.action}
                </p>
                {/* A correction carries a reason without a change of status. */}
                {isStatus(entry.fromStatus) &&
                isStatus(entry.toStatus) &&
                entry.fromStatus !== entry.toStatus ? (
                  <p className="text-sm text-fg">
                    {t('waste.history.change', {
                      from: t(`waste.statuses.${entry.fromStatus}`),
                      to: t(`waste.statuses.${entry.toStatus}`),
                    })}
                  </p>
                ) : null}
                {fields.length > 0 ? (
                  <p className="text-sm text-fg">
                    {t('waste.history.changes', { fields: fields.join(', ') })}
                  </p>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('waste.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: lot.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('waste.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
