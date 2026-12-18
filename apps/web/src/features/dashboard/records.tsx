import {
  type CapaStatus,
  type EmissionResult,
  formatCalendarDate,
  formatDateTime,
  type IncidentStatus,
  type InspectionStatus,
  type KpiRecordType,
  type SpillStatus,
  type WasteLotStatus,
} from '@qhse/shared';
import {
  capaPath,
  emissionReadingPath,
  incidentPath,
  inspectionPath,
  spillPath,
  wasteLotPath,
} from '../../app/navigation';
import { CapaStatusBadge } from '../capa/CapaBadges';
import { EmissionResultBadge } from '../emissions/EmissionBadges';
import { IncidentStatusBadge } from '../incidents/IncidentStatusBadge';
import { InspectionStatusBadge } from '../inspections/InspectionBadges';
import { SpillStatusBadge } from '../spills/SpillBadges';
import { WasteLotStatusBadge } from '../waste/WasteBadges';

/** A record listed by the dashboard or an indicator, opened on its own domain's page. */
export const RECORD_PATHS = {
  INCIDENT: incidentPath,
  CAPA: capaPath,
  INSPECTION: inspectionPath,
  WASTE_LOT: wasteLotPath,
  SPILL: spillPath,
  EMISSION_READING: emissionReadingPath,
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
    case 'WASTE_LOT':
      return <WasteLotStatusBadge status={status as WasteLotStatus} />;
    case 'SPILL':
      return <SpillStatusBadge status={status as SpillStatus} />;
    case 'EMISSION_READING':
      return <EmissionResultBadge result={status as EmissionResult} />;
  }
}

/** A day of the site's calendar (`AAAA-MM-JJ`) as is; an instant in the site's zone. */
export function formatRecordDate(date: string, timeZone: string, locale: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? formatCalendarDate(date, locale)
    : formatDateTime(date, { locale, timeZone });
}
