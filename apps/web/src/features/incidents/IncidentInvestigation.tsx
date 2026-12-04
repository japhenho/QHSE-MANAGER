import type { IncidentView } from '@qhse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Card, Dialog, Notice } from '../../components/ui';
import { investigationPath } from '../../app/navigation';
import { IdempotencyKeys, newClientId } from '../../lib/api';
import { investigationKeys, openInvestigation } from '../investigations/api';
import { describeInvestigationError } from '../investigations/errors';
import { InvestigationStatusBadge } from '../investigations/InvestigationStatusBadge';
import { TeamFields, type TeamValues } from '../investigations/TeamFields';
import { incidentKeys } from './api';

/**
 * The investigation of an incident (lot P2-05): a link to it, or the means to open it
 * while the incident is under investigation. Closure waits for its approval.
 */
export function IncidentInvestigation({ incident }: { incident: IncidentView }) {
  const { t } = useTranslation();
  const [opening, setOpening] = useState(false);
  const { investigation } = incident;
  if (!investigation && !incident.canOpenInvestigation && incident.status !== 'INVESTIGATING') {
    return null;
  }
  return (
    <Card title={t('investigations.incidentBlock.title')} className="mt-6">
      {investigation ? (
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to={investigationPath(investigation.id)}
            className="inline-flex min-h-touch items-center font-semibold text-primary underline underline-offset-4"
          >
            {t('investigations.incidentBlock.link', { number: investigation.number })}
          </Link>
          <InvestigationStatusBadge status={investigation.status} />
        </div>
      ) : (
        <p className="text-fg-muted">{t('investigations.incidentBlock.none')}</p>
      )}
      {incident.status === 'INVESTIGATING' && investigation?.status !== 'APPROVED' ? (
        <p className="mt-3 text-sm text-fg-muted">{t('investigations.incidentBlock.waiting')}</p>
      ) : null}
      {incident.canOpenInvestigation ? (
        <Button className="mt-4" onClick={() => setOpening(true)}>
          {t('investigations.incidentBlock.open')}
        </Button>
      ) : null}
      {opening ? <OpenDialog incident={incident} onClose={() => setOpening(false)} /> : null}
    </Card>
  );
}

function OpenDialog({ incident, onClose }: { incident: IncidentView; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const keys = useRef(new IdempotencyKeys()).current;
  const clientId = useRef(newClientId()).current;
  const [team, setTeam] = useState<TeamValues>({ leadId: '', memberIds: [] });
  const [showMissing, setShowMissing] = useState(false);
  const open = useMutation({
    mutationFn: () => {
      const body = { id: clientId, incidentId: incident.id, ...team };
      return openInvestigation(body, keys.keyFor(['open', body]));
    },
    onSuccess: (created) => {
      queryClient.setQueryData(investigationKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: incidentKeys.detail(incident.id) });
      void navigate(investigationPath(created.id));
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!team.leadId) {
      setShowMissing(true);
      return;
    }
    open.mutate();
  }

  return (
    <Dialog
      open
      title={t('investigations.incidentBlock.openTitle', { number: incident.number })}
      description={t('investigations.incidentBlock.openDescription')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={open.isPending}>
            {t('investigations.cancel')}
          </Button>
          <Button type="submit" form="open-investigation" loading={open.isPending}>
            {t('investigations.incidentBlock.confirm')}
          </Button>
        </>
      }
    >
      <form id="open-investigation" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <TeamFields
          incidentId={incident.id}
          value={team}
          onChange={setTeam}
          disabled={open.isPending}
          leadMissing={showMissing}
        />
        <div role="alert">
          {open.error ? (
            <Notice tone="danger">{describeInvestigationError(open.error, t)}</Notice>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
