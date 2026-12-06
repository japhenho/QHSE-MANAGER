import {
  type CapaStatus,
  formatCalendarDate,
  formatDateTime,
  type IncidentStatus,
  type InspectionStatus,
  type KpiRecordType,
} from '@qhse/shared';
import { capaPath, incidentPath, inspectionPath } from '../../app/navigation';
import { CapaStatusBadge } from '../capa/CapaBadges';
import { IncidentStatusBadge } from '../incidents/IncidentStatusBadge';
import { InspectionStatusBadge } from '../inspections/InspectionBadges';

/** A record listed by the dashboard or an indicator: an incident, an action, an inspection. */
export const RECORD_PATHS = {
  INCIDENT: incidentPath,
  CAPA: capaPath,
  INSPECTION: inspectionPath,
} as const satisfies Record<KpiRecordType, (id: string) => string>;

/** Its status, worded and toned by its own domain. */
export function RecordStatusBadge({ type, status }: { type: KpiRecordType; status: string }) {
  switch (type) {
    case 'INCIDENT':
      return <IncidentStatusBadge status={status as IncidentStatus} />;
    case 'CAPA':
      return <CapaStatusBadge status={status as CapaStatus} />;
    case 'INSPECTION':
      return <InspectionStatusBadge status={status as InspectionStatus} />;
  }
}

/** A day of the site's calendar (`AAAA-MM-JJ`) as is; an instant in the site's zone. */
export function formatRecordDate(date: string, timeZone: string, locale: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? formatCalendarDate(date, locale)
    : formatDateTime(date, { locale, timeZone });
}
