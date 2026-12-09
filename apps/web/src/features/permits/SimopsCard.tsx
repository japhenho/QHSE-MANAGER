import {
  formatDateTime,
  type PermitView,
  SIMOPS_REASON_MAX_LENGTH,
  type SimopsDecision,
  type SimopsOverlapView,
} from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { permitPath } from '../../app/navigation';
import { Badge, Button, Card, Dialog, Notice, TextAreaField } from '../../components/ui';
import { getCurrentLocale } from '../../i18n';
import { IdempotencyKeys } from '../../lib/api';
import { decideSimops, permitKeys } from './permit-api';
import { describePermitError } from './permit-errors';

const DECISION_TONES = { ACCEPTED: 'success', REFUSED: 'danger' } as const;

/**
 * Simultaneous operations of a permit (lot P3-08): the other permits of its zone whose
 * period crosses its own, each with the latest decision about the pair. An overlap that
 * is not accepted keeps both permits from being activated. A holder of `permit:simops`
 * accepts or refuses it, always with a reason.
 */
export function SimopsCard({
  permit,
  onUpdated,
}: {
  permit: PermitView;
  onUpdated: (permit: PermitView) => void;
}) {
  const { t } = useTranslation();
  const [deciding, setDeciding] = useState<{
    overlap: SimopsOverlapView;
    decision: SimopsDecision;
  } | null>(null);
  if (!permit.zone && permit.overlaps.length === 0) return null;
  return (
    <Card title={t('permits.simops.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-fg-muted">
          {permit.zone
            ? t('permits.simops.zone', { code: permit.zone.code, name: permit.zone.name })
            : t('permits.simops.noZone')}
        </p>
        {permit.overlaps.length === 0 ? (
          <p className="text-fg-muted">{t('permits.simops.empty')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {permit.overlaps.map((overlap) => (
              <OverlapLine
                key={overlap.permit.id}
                permit={permit}
                overlap={overlap}
                onDecide={(decision) => setDeciding({ overlap, decision })}
              />
            ))}
          </ul>
        )}
        <p className="text-sm text-fg-muted">{t('permits.simops.rule')}</p>
      </div>
      {deciding ? (
        <DecisionDialog
          permit={permit}
          overlap={deciding.overlap}
          decision={deciding.decision}
          onUpdated={onUpdated}
          onClose={() => setDeciding(null)}
        />
      ) : null}
    </Card>
  );
}

function OverlapLine({
  permit,
  overlap,
  onDecide,
}: {
  permit: PermitView;
  overlap: SimopsOverlapView;
  onDecide: (decision: SimopsDecision) => void;
}) {
  const { t } = useTranslation();
  const locale = getCurrentLocale();
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone: permit.site.timeZone });
  const { decision } = overlap;
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Link
          to={permitPath(overlap.permit.id)}
          className="font-semibold text-primary underline underline-offset-4"
        >
          {overlap.permit.number}
        </Link>
        <Badge tone="neutral">{t(`permits.statuses.${overlap.permit.status}`)}</Badge>
        {decision ? (
          <Badge tone={DECISION_TONES[decision.decision]}>
            {t(`permits.simops.decisions.${decision.decision}`)}
          </Badge>
        ) : (
          <Badge tone="warning">{t('permits.simops.undecided')}</Badge>
        )}
      </div>
      <p className="min-w-0 break-words text-fg">
        {t('permits.simops.period', {
          location: overlap.permit.location || '—',
          start: date(overlap.permit.startsAt),
          end: date(overlap.permit.endsAt),
        })}
      </p>
      {decision ? (
        <p className="min-w-0 break-words whitespace-pre-wrap text-sm text-fg-muted">
          {t('permits.simops.decided', {
            email: decision.decidedBy.email,
            date: date(decision.decidedAt),
            reason: decision.reason,
          })}
        </p>
      ) : null}
      {permit.canDecideSimops ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => onDecide('ACCEPTED')}>
            {t('permits.simops.accept', { number: overlap.permit.number })}
          </Button>
          <Button variant="ghost" onClick={() => onDecide('REFUSED')}>
            {t('permits.simops.refuse', { number: overlap.permit.number })}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function DecisionDialog({
  permit,
  overlap,
  decision,
  onUpdated,
  onClose,
}: {
  permit: PermitView;
  overlap: SimopsOverlapView;
  decision: SimopsDecision;
  onUpdated: (permit: PermitView) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const decide = useMutation({
    mutationFn: () => {
      const body = { otherPermitId: overlap.permit.id, decision, reason: reason.trim() };
      return decideSimops(permit.id, body, keys.keyFor(['simops', permit.id, body]));
    },
    onSuccess: (result) => {
      keys.reset();
      onUpdated(result);
      // The decision holds for the pair: the other permit changes too.
      void queryClient.invalidateQueries({ queryKey: permitKeys.detail(overlap.permit.id) });
      void queryClient.invalidateQueries({ queryKey: permitKeys.history(overlap.permit.id) });
      onClose();
    },
    // What the server knows may differ from the screen (another device): read it again.
    onError: () => void queryClient.invalidateQueries({ queryKey: permitKeys.detail(permit.id) }),
  });
  const missingReason = !reason.trim();
  const key = decision === 'ACCEPTED' ? 'accept' : 'refuse';
  return (
    <Dialog
      open
      title={t(`permits.simops.dialog.${key}.title`, { number: overlap.permit.number })}
      description={t(`permits.simops.dialog.${key}.description`)}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={decide.isPending}>
            {t('permits.cancel')}
          </Button>
          <Button
            loading={decide.isPending}
            onClick={() => {
              if (missingReason) {
                setShowErrors(true);
                return;
              }
              decide.mutate();
            }}
          >
            {t(`permits.simops.dialog.${key}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextAreaField
          label={t('permits.actions.reason')}
          value={reason}
          rows={4}
          maxLength={SIMOPS_REASON_MAX_LENGTH}
          disabled={decide.isPending}
          error={showErrors && missingReason ? t('permits.actions.reasonMissing') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <div role="alert">
          {decide.error ? (
            <Notice tone="danger">{describePermitError(decide.error, t)}</Notice>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
