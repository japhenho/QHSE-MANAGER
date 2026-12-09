import { z } from 'zod';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { qualificationTypeCodeSchema } from './qualifications';
import type { PermitStatus } from './work-permits';

/**
 * Simultaneous operations (lot P3-08, decision D-15 provisional).
 *
 * A site lists its work zones (data of the tenant). A permit is placed in one of the
 * active zones of its site; once a site has one, a permit is submitted only with a zone.
 * Two permits overlap when they are in the same zone and their planned periods cross,
 * while the other one is submitted, approved, active or suspended and not past its end.
 * Each overlap needs a reasoned decision, accepted or refused, taken with `permit:simops`;
 * it holds for the pair, the latest one counts. A permit is activated (or resumed) only
 * when every overlap it has at that instant is accepted.
 */
export const PERMIT_ZONE_NAME_MAX_LENGTH = 120;
/** Zones listed at most; a site keeps a short list. */
export const PERMIT_ZONES_LIMIT = 500;
export const SIMOPS_REASON_MAX_LENGTH = 2000;

export const SIMOPS_DECISIONS = ['ACCEPTED', 'REFUSED'] as const;
export type SimopsDecision = (typeof SIMOPS_DECISIONS)[number];

/** Statuses in which another permit of the zone is a concurrent operation. */
export const SIMOPS_CONCURRENT_STATUSES: readonly PermitStatus[] = [
  'SUBMITTED',
  'APPROVED',
  'ACTIVE',
  'SUSPENDED',
];

/** Statuses of the permit on which a decision about its overlaps is taken. */
export const SIMOPS_DECIDING_STATUSES: readonly PermitStatus[] = SIMOPS_CONCURRENT_STATUSES;

const version = z.number().int().min(1);
const zoneName = z.string().trim().min(1).max(PERMIT_ZONE_NAME_MAX_LENGTH);

/** `POST /permit-zones`: a zone of a site; its code never changes. */
export const createPermitZoneSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  code: qualificationTypeCodeSchema,
  name: zoneName,
});
export type CreatePermitZoneRequest = z.infer<typeof createPermitZoneSchema>;

/** `PATCH /permit-zones/:id`: only the name changes. */
export const updatePermitZoneSchema = z.strictObject({ version, name: zoneName });
export type UpdatePermitZoneRequest = z.infer<typeof updatePermitZoneSchema>;

/** `GET /permit-zones`. */
export const permitZoneListQuerySchema = z.strictObject({
  siteId: z.uuid().optional(),
  status: z.enum(ARCHIVE_FILTERS).default('active'),
});
export type PermitZoneListQuery = z.infer<typeof permitZoneListQuerySchema>;

/** `POST /permits/:id/simops-decisions`: about the overlap with another permit. */
export const simopsDecisionSchema = z.strictObject({
  otherPermitId: z.uuid(),
  decision: z.enum(SIMOPS_DECISIONS),
  reason: z.string().trim().min(1).max(SIMOPS_REASON_MAX_LENGTH),
});
export type SimopsDecisionRequest = z.infer<typeof simopsDecisionSchema>;

// ------------------------------------------------------------------ rules

/** A permit as the overlap rule reads it. */
export interface SimopsPermitFacts {
  id: string;
  zoneId: string | null;
  status: PermitStatus;
  startsAt: Date | string | null;
  endsAt: Date | string | null;
}

/**
 * Whether `other` is a concurrent operation of `permit` at `now`: another permit of the
 * same zone, submitted, approved, active or suspended, not past its end, whose planned
 * period crosses that of `permit`.
 */
export function permitsOverlap(
  permit: SimopsPermitFacts,
  other: SimopsPermitFacts,
  now: Date,
): boolean {
  if (permit.id === other.id || permit.zoneId === null || permit.zoneId !== other.zoneId) {
    return false;
  }
  if (!SIMOPS_CONCURRENT_STATUSES.includes(other.status)) return false;
  if (!permit.startsAt || !permit.endsAt || !other.startsAt || !other.endsAt) return false;
  const start = new Date(permit.startsAt).getTime();
  const end = new Date(permit.endsAt).getTime();
  const otherStart = new Date(other.startsAt).getTime();
  const otherEnd = new Date(other.endsAt).getTime();
  return otherEnd > now.getTime() && otherStart < end && start < otherEnd;
}

/** Every overlap has an accepted latest decision (none: nothing to accept). */
export function simopsAccepted(overlaps: readonly { decision: SimopsDecision | null }[]): boolean {
  return overlaps.every((overlap) => overlap.decision === 'ACCEPTED');
}

// ------------------------------------------------------------------ views

export interface PermitZoneView {
  id: string;
  site: { id: string; name: string };
  code: string;
  name: string;
  version: number;
  createdAt: string;
  archivedAt: string | null;
}

/** A zone a draft may be placed in. */
export interface PermitZoneOption {
  id: string;
  code: string;
  name: string;
}

export interface SimopsDecisionView {
  decision: SimopsDecision;
  reason: string;
  decidedBy: { id: string; email: string };
  decidedAt: string;
}

/** Another permit of the zone whose period crosses this one, with the latest decision. */
export interface SimopsOverlapView {
  permit: {
    id: string;
    number: string;
    status: PermitStatus;
    location: string;
    startsAt: string;
    endsAt: string;
  };
  decision: SimopsDecisionView | null;
}
