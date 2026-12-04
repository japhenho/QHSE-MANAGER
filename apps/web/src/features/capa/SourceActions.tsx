import { type CapaSourceType, formatCalendarDate, PERMISSIONS } from '@qhse/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { buttonClasses, Card } from '../../components/ui';
import { capaPath } from '../../app/navigation';
import { getCurrentLocale } from '../../i18n';
import { usePermissions } from '../../lib/auth';
import { ListStates } from '../access/ListStates';
import { capaKeys, listSourceActions } from './api';
import { CapaPriorityBadge, CapaStatusBadge, OverdueBadge } from './CapaBadges';

/**
 * The corrective and preventive actions coming from a record — an incident (P2-06) or a
 * risk (P2-09) — read from the CAPA module: the server lists those of the caller's scope.
 */
export function SourceActions({
  source,
  settled,
  createPath,
  labels,
}: {
  source: { type: CapaSourceType; id: string };
  /** A closed or archived source takes no new action. */
  settled: boolean;
  createPath: string;
  labels: { title: string; none: string; create: string };
}) {
  const can = usePermissions();
  const locale = getCurrentLocale();
  const reads = can(PERMISSIONS.CAPA_READ, { anywhere: true });
  const actions = useQuery({
    queryKey: capaKeys.bySource(source.id),
    queryFn: ({ signal }) => listSourceActions(source, signal),
    enabled: reads,
  });
  if (!reads) return null;
  return (
    <Card title={labels.title} className="mt-6">
      <ListStates
        isPending={actions.isPending}
        error={actions.error}
        isEmpty={actions.data?.items.length === 0}
        emptyTitle={labels.none}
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
        <Link to={createPath} className={buttonClasses({ className: 'mt-4' })}>
          {labels.create}
        </Link>
      ) : null}
    </Card>
  );
}
