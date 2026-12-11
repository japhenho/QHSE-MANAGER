import {
  classificationLabel,
  EQUIPMENT_REASON_MAX_LENGTH,
  EQUIPMENT_STATUSES,
  type EquipmentAction,
  type EquipmentStatus,
  type EquipmentView,
  formatDateTime,
} from '@qhse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ROUTES } from '../../app/navigation';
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
import { equipmentKeys, getEquipment, getEquipmentHistory, transitionEquipment } from './api';
import { CriticalityBadge, EquipmentStatusBadge } from './EquipmentBadges';
import { EquipmentCalibrationsCard } from './EquipmentCalibrations';
import { EquipmentChecksCard } from './EquipmentChecks';
import { EquipmentFormDialog } from './EquipmentForm';
import { EquipmentLabelCard } from './EquipmentLabel';
import { describeEquipmentError } from './errors';

/** `/equipment/:id`: a piece of equipment, its status and its history. */
export default function EquipmentPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const equipment = useQuery({
    queryKey: equipmentKeys.detail(id),
    queryFn: ({ signal }) => getEquipment(id, signal),
  });
  const data = equipment.data;
  const title = data ? t('equipment.page.title', { number: data.number, name: data.name }) : '…';
  usePageTitle(title);
  return (
    <>
      <PageHeader
        title={title}
        actions={
          <Link to={ROUTES.equipment} className={buttonClasses({ variant: 'secondary' })}>
            {t('equipment.back')}
          </Link>
        }
      />
      <ListStates
        isPending={equipment.isPending}
        error={equipment.error}
        isEmpty={false}
        emptyTitle=""
        onRetry={() => void equipment.refetch()}
      >
        {data ? <EquipmentBody equipment={data} /> : null}
      </ListStates>
    </>
  );
}

function EquipmentBody({ equipment }: { equipment: EquipmentView }) {
  const { t } = useTranslation();
  const [transition, setTransition] = useState<EquipmentAction | null>(null);
  const [editing, setEditing] = useState(false);
  const editable = equipment.canManage && equipment.status !== 'DECOMMISSIONED';
  return (
    <div className="flex flex-col gap-6">
      {equipment.status === 'DECOMMISSIONED' ? (
        <Notice tone="info">{t('equipment.page.frozen')}</Notice>
      ) : null}
      <Summary equipment={equipment} />
      {editable || equipment.availableActions.length > 0 ? (
        <Card title={t('equipment.actions.title')}>
          <div className="flex flex-wrap gap-3">
            {editable ? (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {t('equipment.edit.open')}
              </Button>
            ) : null}
            {equipment.availableActions.map((action) => (
              <Button
                key={action}
                variant={action === 'decommission' ? 'ghost' : 'primary'}
                onClick={() => setTransition(action)}
              >
                {t(`equipment.actions.${action}.label`)}
              </Button>
            ))}
          </div>
        </Card>
      ) : null}
      <EquipmentChecksCard equipment={equipment} />
      {equipment.category.measuringInstrument ? (
        <EquipmentCalibrationsCard equipment={equipment} />
      ) : null}
      <EquipmentLabelCard equipment={equipment} />
      <HistoryCard equipment={equipment} />
      {transition ? (
        <TransitionDialog
          equipment={equipment}
          transition={transition}
          onClose={() => setTransition(null)}
        />
      ) : null}
      {editing ? (
        <EquipmentFormDialog
          equipment={equipment}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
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

function Summary({ equipment }: { equipment: EquipmentView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const when = (value: string) =>
    formatDateTime(value, { locale, timeZone: equipment.site.timeZone });
  return (
    <Card>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Item label={t('equipment.fields.status')}>
          <EquipmentStatusBadge status={equipment.status} />
        </Item>
        <Item label={t('equipment.fields.criticality')}>
          <CriticalityBadge criticality={equipment.criticality} />
        </Item>
        <Item label={t('equipment.fields.category')}>
          {classificationLabel(equipment.category, locale)}
          {equipment.category.measuringInstrument
            ? ` · ${t('equipment.categories.measuring')}`
            : ''}
        </Item>
        <Item label={t('equipment.fields.site')}>
          {t('incidents.siteOption', {
            company: equipment.site.companyName,
            site: equipment.site.name,
          })}
        </Item>
        <Item label={t('equipment.fields.location')}>{equipment.location ?? '—'}</Item>
        <Item label={t('equipment.fields.manufacturer')}>{equipment.manufacturer ?? '—'}</Item>
        <Item label={t('equipment.fields.model')}>{equipment.model ?? '—'}</Item>
        <Item label={t('equipment.fields.serialNumber')}>{equipment.serialNumber ?? '—'}</Item>
        {equipment.statusChangedAt ? (
          <Item label={t('equipment.fields.statusChangedAt')}>
            {when(equipment.statusChangedAt)}
          </Item>
        ) : null}
        {equipment.statusReason ? (
          <Item label={t('equipment.fields.statusReason')}>{equipment.statusReason}</Item>
        ) : null}
        <Item label={t('equipment.fields.createdBy')}>
          {t('equipment.byOn', { who: equipment.createdBy.email, when: when(equipment.createdAt) })}
        </Item>
      </dl>
    </Card>
  );
}

function TransitionDialog({
  equipment,
  transition,
  onClose,
}: {
  equipment: EquipmentView;
  transition: EquipmentAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = { action: transition, version: equipment.version, reason: reason.trim() };
      return transitionEquipment(
        equipment.id,
        body,
        keys.keyFor(['transition', equipment.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      queryClient.setQueryData(equipmentKeys.detail(result.id), result);
      void queryClient.invalidateQueries({ queryKey: equipmentKeys.history(result.id) });
      void queryClient.invalidateQueries({ queryKey: [...equipmentKeys.all, 'list'] });
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () =>
      void queryClient.invalidateQueries({ queryKey: equipmentKeys.detail(equipment.id) }),
  });
  return (
    <Dialog
      open
      title={t(`equipment.actions.${transition}.title`, { number: equipment.number })}
      description={t(`equipment.actions.${transition}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('equipment.cancel')}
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
            {t(`equipment.actions.${transition}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextAreaField
          label={t('equipment.actions.reason')}
          value={reason}
          rows={4}
          maxLength={EQUIPMENT_REASON_MAX_LENGTH}
          disabled={apply.isPending}
          error={showErrors && !reason.trim() ? t('equipment.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <div role="alert">
          {apply.error ? (
            <Notice tone="danger">{describeEquipmentError(apply.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

const KNOWN_EVENTS = new Set([
  'created',
  'updated',
  'taken_out_of_service',
  'returned_to_service',
  'decommissioned',
  'check_plan_added',
  'check_plan_updated',
  'check_plan_ended',
  'check_recorded',
  'check_report_link_issued',
  'calibration_recorded',
  'calibration_report_link_issued',
  'label_regenerated',
  'label_printed',
]);
const isStatus = (value: string | null): value is EquipmentStatus =>
  value !== null && (EQUIPMENT_STATUSES as readonly string[]).includes(value);

function HistoryCard({ equipment }: { equipment: EquipmentView }) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const history = useQuery({
    queryKey: equipmentKeys.history(equipment.id),
    queryFn: ({ signal }) => getEquipmentHistory(equipment.id, signal),
  });
  return (
    <Card title={t('equipment.history.title')}>
      <ListStates
        isPending={history.isPending}
        error={history.error}
        isEmpty={history.data?.length === 0}
        emptyTitle={t('equipment.history.empty')}
        onRetry={() => void history.refetch()}
      >
        <ol className="flex flex-col gap-4 border-l-2 border-line pl-4">
          {history.data?.map((entry) => {
            const event = entry.action.replace(/^equipment\./, '');
            return (
              <li key={entry.id} className="flex flex-col gap-1">
                <p className="font-medium text-fg">
                  {KNOWN_EVENTS.has(event)
                    ? t(`equipment.history.${event as 'created'}`)
                    : entry.action}
                </p>
                {/* A reason without a change of status (a plan ended, a check corrected). */}
                {isStatus(entry.fromStatus) &&
                isStatus(entry.toStatus) &&
                entry.fromStatus !== entry.toStatus ? (
                  <p className="text-sm text-fg">
                    {t('equipment.history.change', {
                      from: t(`equipment.statuses.${entry.fromStatus}`),
                      to: t(`equipment.statuses.${entry.toStatus}`),
                    })}
                  </p>
                ) : null}
                {entry.reason ? (
                  <p className="break-words whitespace-pre-wrap text-fg">
                    {t('equipment.history.reason', { reason: entry.reason })}
                  </p>
                ) : null}
                <p className="text-sm text-fg-muted">
                  {formatDateTime(entry.occurredAt, { locale, timeZone: equipment.site.timeZone })}
                  {' · '}
                  {entry.actorEmail ?? t('equipment.history.system')}
                </p>
              </li>
            );
          })}
        </ol>
      </ListStates>
    </Card>
  );
}
