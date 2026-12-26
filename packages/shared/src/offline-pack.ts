import type { EquipmentSummary } from './equipment';
import type { EquipmentAvailability, EquipmentCheckPlanView } from './equipment-checks';
import type { ResolvedClassificationValue } from './incident-classification';
import type { InspectionView } from './inspection';
import type { PermitView } from './work-permits';

/**
 * Offline pack of a site (lot P5-03, ADR 0012 § 3): what a field device needs to work on
 * a site without network, and only what its user may see there. A full snapshot, never a
 * delta: whatever the user may no longer see is simply absent from the next pack. Its
 * fingerprint (`ETag`) is the sync cursor: an unchanged pack answers `304`.
 *
 * A section is `null` when its permission is not held on the site. No section at all, and
 * the site does not exist for the caller (`404`).
 */
export const OFFLINE_PACK_FORMAT = 1;

/** Server caps of each list: beyond, `413` (`offline_pack_too_large`), never a cut. */
export const OFFLINE_PACK_LIMITS = {
  equipment: 500,
  inspections: 50,
  permits: 100,
} as const;
export type OfflinePackList = keyof typeof OFFLINE_PACK_LIMITS;

export const OFFLINE_PACK_ERROR_REASONS = ['offline_pack_too_large'] as const;
export type OfflinePackErrorReason = (typeof OFFLINE_PACK_ERROR_REASONS)[number];

export interface OfflinePackSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
  /** Day of the site's calendar when the pack was built, `YYYY-MM-DD`. */
  today: string;
}

/** A piece of equipment as a device shows it after scanning its QR label. */
export interface OfflineEquipment extends Omit<EquipmentSummary, 'site'> {
  /** Random label of its QR code: what a scan reads. */
  label: string;
  /** On the day of the pack (`site.today`): the device shows that date with it. */
  availability: EquipmentAvailability;
  /** Plans in force, soonest due first. */
  plans: EquipmentCheckPlanView[];
}

export interface OfflineEquipmentSection {
  items: OfflineEquipment[];
  /** Whether the user records checks on this site (`equipment:check`). */
  canRecordChecks: boolean;
}

/** A permit in progress, to read on the work site: no action is offered offline. */
export type OfflinePermit = Omit<
  PermitView,
  'availableActions' | 'canEdit' | 'canAddIsolationPoint' | 'canDecideSimops'
>;

/**
 * `GET /offline/sites` (lot P5-06): the active sites whose pack the caller can take, i.e.
 * where at least one section's permission is held. Sorted by company, then site name.
 */
export interface OfflineSiteSummary {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

export interface OfflineSiteList {
  items: OfflineSiteSummary[];
}

export interface OfflinePack {
  format: typeof OFFLINE_PACK_FORMAT;
  site: OfflinePackSite;
  /** `incident:report` on the site: values offered to declare an incident. */
  classification: ResolvedClassificationValue[] | null;
  /** `equipment:read` or `equipment:manage` on the site; decommissioned ones left out. */
  equipment: OfflineEquipmentSection | null;
  /** `inspection:perform` on the site: planned or in progress, assigned to the user. */
  inspections: InspectionView[] | null;
  /** `permit:read` on the site: approved, active or suspended at the server's clock. */
  permits: OfflinePermit[] | null;
}
