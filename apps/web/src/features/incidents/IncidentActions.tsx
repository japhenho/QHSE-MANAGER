import { formatCalendarDate, type IncidentView, PERMISSIONS } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { buttonClasses, Card } from '../../components/ui';
import { capaFromIncidentPath, capaPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { ListStates } from '../access/ListStates';
import { capaKeys, listIncidentActions } from '../capa/api';
import { CapaPriorityBadge, CapaStatusBadge, OverdueBadge } from '../capa/CapaBadges';

/**
 * The corrective and preventive actions coming from an incident (lot P2-06), read from
 * the CAPA module: the server lists those of the caller's scope.
 */
export function IncidentActions({ incident }: { incident: IncidentView }) {
  const { t } = useTranslation();
  const can = usePermissions();
  const locale = getCurrentLocale();
  const reads = can(PERMISSIONS.CAPA_READ, { anywhere: true });
  const actions = useQuery({
    queryKey: capaKeys.bySource(incident.id),
    queryFn: ({ signal }) => listIncidentActions(incident.id, signal),
    enabled: reads,
  });
  if (!reads) return null;
  const settled = incident.status === 'CLOSED' || incident.status === 'REJECTED';
  return (
    <Card title={t('capa.incidentBlock.title')} className="mt-6">
      <ListStates
        isPending={actions.isPending}
        error={actions.error}
        isEmpty={actions.data?.items.length === 0}
        emptyTitle={t('capa.incidentBlock.none')}
        onRetry={() => void actions.refetch()}
      >
        <ul className="flex flex-col gap-3">
          {actions.data?.items.map((action) => (
            <li key={action.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link
                to={capaPath(action.id)}
                className="inline-flex min-h-touch items-center font-mono font-semibold text-primary underline underline-offset-4"
              >
                {action.number}
              </Link>
              <span className="text-fg">{action.title}</span>
              <CapaStatusBadge status={action.status} />
              <CapaPriorityBadge priority={action.priority} />
              <span className="text-sm text-fg-muted">
                {action.owner.email} · {formatCalendarDate(action.dueDate, locale)}
              </span>
              <OverdueBadge overdue={action.overdue} />
            </li>
          ))}
        </ul>
      </ListStates>
      {!settled && can(PERMISSIONS.CAPA_MANAGE, { anywhere: true }) ? (
        <Link
          to={capaFromIncidentPath(incident.id)}
          className={buttonClasses({ className: 'mt-4' })}
        >
          {t('capa.incidentBlock.create')}
        </Link>
      ) : null}
    </Card>
  );
}
