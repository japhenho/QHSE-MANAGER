import type { IncidentView } from '@qhse/shared';
import { useTranslation } from 'react-i18next';
import { capaFromIncidentPath } from '../../app/navigation';
import { SourceActions } from '../capa/SourceActions';

/** The corrective and preventive actions coming from an incident (lot P2-06). */
export function IncidentActions({ incident }: { incident: IncidentView }) {
  const { t } = useTranslation();
  return (
    <SourceActions
      source={{ type: 'INCIDENT', id: incident.id }}
      settled={incident.status === 'CLOSED' || incident.status === 'REJECTED'}
      createPath={capaFromIncidentPath(incident.id)}
      labels={{
        title: t('capa.incidentBlock.title'),
        none: t('capa.incidentBlock.none'),
        create: t('capa.incidentBlock.create'),
      }}
    />
  );
}
