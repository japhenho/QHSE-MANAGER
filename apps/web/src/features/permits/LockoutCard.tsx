import {
  formatDateTime,
  ISOLATION_ENERGIES,
  ISOLATION_EQUIPMENT_MAX_LENGTH,
  ISOLATION_LOCK_NUMBER_MAX_LENGTH,
  ISOLATION_METHOD_MAX_LENGTH,
  ISOLATION_POINT_ACTIONS_REQUIRING_REASON,
  ISOLATION_REASON_MAX_LENGTH,
  type IsolationEnergy,
  type IsolationPointAction,
  type IsolationPointStatus,
  type IsolationPointView,
  type PermitView,
} from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Notice,
  SelectField,
  type StatusTone,
  TextAreaField,
  TextField,
} from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import {
  addIsolationPoint,
  type IsolationPointBody,
  permitKeys,
  transitionIsolationPoint,
  updateIsolationPoint,
} from './permit-api';
import { describePermitError } from './permit-errors';

const POINT_TONES = {
  PLANNED: 'info',
  APPLIED: 'warning',
  VERIFIED: 'success',
  REMOVED: 'neutral',
  CANCELLED: 'neutral',
} as const satisfies Record<IsolationPointStatus, StatusTone>;

/**
 * The lockout of a permit (lot P3-07): its isolation points, listed while the permit is
 * prepared, applied and then verified by another person before activation, removed once
 * the work no longer needs them. The server says which action each caller may take now.
 */
export function LockoutCard({
  permit,
  onUpdated,
}: {
  permit: PermitView;
  onUpdated: (permit: PermitView) => void;
}) {
  const { t } = useTranslation();
  const required = permit.definition?.lockoutRequired ?? false;
  const [editing, setEditing] = useState<IsolationPointView | 'new' | null>(null);
  const [moving, setMoving] = useState<{
    point: IsolationPointView;
    action: IsolationPointAction;
  } | null>(null);
  if (!required && permit.isolationPoints.length === 0 && !permit.canAddIsolationPoint) {
    return null;
  }
  return (
    <Card
      title={t('permits.lockout.title')}
      aside={
        permit.canAddIsolationPoint ? (
          <Button variant="secondary" onClick={() => setEditing('new')}>
            {t('permits.lockout.add')}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-fg-muted">
          {t(required ? 'permits.lockout.required' : 'permits.lockout.optional')}
        </p>
        {permit.isolationPoints.length === 0 ? (
          <p className="text-fg-muted">{t('permits.lockout.empty')}</p>
        ) : (
          <ol className="flex flex-col divide-y divide-line">
            {permit.isolationPoints.map((point) => (
              <PointLine
                key={point.id}
                permit={permit}
                point={point}
                onEdit={() => setEditing(point)}
                onMove={(action) => setMoving({ point, action })}
              />
            ))}
          </ol>
        )}
        <p className="text-sm text-fg-muted">
          {t('permits.lockout.separation')} {t('permits.lockout.removal')}
        </p>
      </div>
      {editing ? (
        <PointDialog
          permit={permit}
          point={editing === 'new' ? null : editing}
          onUpdated={onUpdated}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {moving ? (
        <PointActionDialog
          permit={permit}
          point={moving.point}
          action={moving.action}
          onUpdated={onUpdated}
          onClose={() => setMoving(null)}
        />
      ) : null}
    </Card>
  );
}

function PointLine({
  permit,
  point,
  onEdit,
  onMove,
}: {
  permit: PermitView;
  point: IsolationPointView;
  onEdit: () => void;
  onMove: (action: IsolationPointAction) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: permit.site.timeZone });
  const steps = [
    point.appliedBy && point.appliedAt
      ? t('permits.lockout.appliedBy', {
          email: point.appliedBy.email,
          date: date(point.appliedAt),
        })
      : null,
    point.verifiedBy && point.verifiedAt
      ? t('permits.lockout.verifiedBy', {
          email: point.verifiedBy.email,
          date: date(point.verifiedAt),
        })
      : null,
    point.removedBy && point.removedAt
      ? t('permits.lockout.removedBy', {
          email: point.removedBy.email,
          date: date(point.removedAt),
        })
      : null,
  ].filter((line): line is string => line !== null);
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-fg">
          {t('permits.lockout.point', { position: point.position })}
        </span>
        <Badge tone={POINT_TONES[point.status]}>
          {t(`permits.lockout.statuses.${point.status}`)}
        </Badge>
      </div>
      <p className="min-w-0 break-words text-fg">
        {point.equipment}
        {' · '}
        {t(`permits.lockout.energies.${point.energy}`)}
        {' · '}
        {point.method}
        {point.lockNumber ? ` · ${t('permits.lockout.lock', { number: point.lockNumber })}` : ''}
      </p>
      {steps.length > 0 ? (
        <ul className="text-sm text-fg-muted">
          {steps.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {point.canEdit || point.availableActions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {point.availableActions.map((action) => (
            <Button
              key={action}
              variant={action === 'cancel' ? 'secondary' : 'primary'}
              onClick={() => onMove(action)}
            >
              {t(`permits.lockout.actions.${action}.label`)}
            </Button>
          ))}
          {point.canEdit ? (
            <Button variant="secondary" onClick={onEdit}>
              {t('permits.lockout.edit')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function useAfterChange(permit: PermitView, onUpdated: (permit: PermitView) => void) {
  const queryClient = useQueryClient();
  return {
    onSuccess: onUpdated,
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: permitKeys.detail(permit.id) }),
  };
}

function PointDialog({
  permit,
  point,
  onUpdated,
  onClose,
}: {
  permit: PermitView;
  point: IsolationPointView | null;
  onUpdated: (permit: PermitView) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const after = useAfterChange(permit, onUpdated);
  const [equipment, setEquipment] = useState(point?.equipment ?? '');
  const [energy, setEnergy] = useState<IsolationEnergy | ''>(point?.energy ?? '');
  const [method, setMethod] = useState(point?.method ?? '');
  const [lockNumber, setLockNumber] = useState(point?.lockNumber ?? '');
  const [showErrors, setShowErrors] = useState(false);
  const save = useMutation({
    mutationFn: (body: IsolationPointBody) =>
      point
        ? updateIsolationPoint(
            permit.id,
            point.id,
            { ...body, version: point.version },
            keys.keyFor(['isolation-update', point.id, point.version, body]),
          )
        : addIsolationPoint(
            permit.id,
            { ...body, id: clientId },
            keys.keyFor(['isolation-add', clientId, body]),
          ),
    onSuccess: (result) => {
      keys.reset();
      after.onSuccess(result);
      onClose();
    },
    onError: after.onError,
  });
  const missing = {
    equipment: !equipment.trim(),
    energy: energy === '',
    method: !method.trim(),
  };
  const error = (field: keyof typeof missing) =>
    showErrors && missing[field] ? t('permits.fields.required') : undefined;
  return (
    <Dialog
      open
      title={
        point
          ? t('permits.lockout.form.editTitle', { position: point.position })
          : t('permits.lockout.form.addTitle')
      }
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('permits.cancel')}
          </Button>
          <Button
            loading={save.isPending}
            onClick={() => {
              if (energy === '' || missing.equipment || missing.method) {
                setShowErrors(true);
                return;
              }
              save.mutate({
                equipment: equipment.trim(),
                energy,
                method: method.trim(),
                lockNumber: lockNumber.trim() || null,
              });
            }}
          >
            {t('permits.lockout.form.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField
          label={t('permits.lockout.fields.equipment')}
          value={equipment}
          maxLength={ISOLATION_EQUIPMENT_MAX_LENGTH}
          disabled={save.isPending}
          error={error('equipment')}
          onChange={(event) => setEquipment(event.target.value)}
        />
        <SelectField
          label={t('permits.lockout.fields.energy')}
          value={energy}
          disabled={save.isPending}
          error={error('energy')}
          onChange={(event) => setEnergy(event.target.value as IsolationEnergy | '')}
        >
          <option value="">{t('permits.choose')}</option>
          {ISOLATION_ENERGIES.map((item) => (
            <option key={item} value={item}>
              {t(`permits.lockout.energies.${item}`)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('permits.lockout.fields.method')}
          value={method}
          maxLength={ISOLATION_METHOD_MAX_LENGTH}
          disabled={save.isPending}
          error={error('method')}
          onChange={(event) => setMethod(event.target.value)}
        />
        <TextField
          label={t('permits.lockout.fields.lockNumber')}
          hint={t('permits.lockout.fields.lockNumberHint')}
          value={lockNumber}
          maxLength={ISOLATION_LOCK_NUMBER_MAX_LENGTH}
          disabled={save.isPending}
          onChange={(event) => setLockNumber(event.target.value)}
        />
        <div role="alert">
          {save.error ? <Notice tone="danger">{describePermitError(save.error, t)}</Notice> : null}
        </div>
      </div>
    </Dialog>
  );
}

function PointActionDialog({
  permit,
  point,
  action,
  onUpdated,
  onClose,
}: {
  permit: PermitView;
  point: IsolationPointView;
  action: IsolationPointAction;
  onUpdated: (permit: PermitView) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const keys = useRef(new IdempotencyKeys()).current;
  const after = useAfterChange(permit, onUpdated);
  const needsReason = ISOLATION_POINT_ACTIONS_REQUIRING_REASON.includes(action);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const apply = useMutation({
    mutationFn: () => {
      const body = {
        action,
        version: point.version,
        ...(needsReason ? { reason: reason.trim() } : {}),
      };
      return transitionIsolationPoint(
        permit.id,
        point.id,
        body,
        keys.keyFor(['isolation-transition', point.id, body]),
      );
    },
    onSuccess: (result) => {
      keys.reset();
      after.onSuccess(result);
      onClose();
    },
    onError: after.onError,
  });
  const missingReason = needsReason && !reason.trim();
  return (
    <Dialog
      open
      title={t(`permits.lockout.actions.${action}.title`, { position: point.position })}
      description={t(`permits.lockout.actions.${action}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('permits.cancel')}
          </Button>
          <Button
            loading={apply.isPending}
            onClick={() => {
              if (missingReason) {
                setShowErrors(true);
                return;
              }
              apply.mutate();
            }}
          >
            {t(`permits.lockout.actions.${action}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="min-w-0 break-words text-fg">{point.equipment}</p>
        {needsReason ? (
          <TextAreaField
            label={t('permits.actions.reason')}
            value={reason}
            rows={4}
            maxLength={ISOLATION_REASON_MAX_LENGTH}
            disabled={apply.isPending}
            error={showErrors && missingReason ? t('permits.actions.reasonMissing') : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : null}
        <div role="alert">
          {apply.error ? (
            <Notice tone="danger">{describePermitError(apply.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
