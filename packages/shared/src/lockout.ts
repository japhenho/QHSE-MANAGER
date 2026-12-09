import { z } from 'zod';
import { clientIdSchema } from './organization';
import type { PermitStatus } from './work-permits';

/**
 * Lockout of a work permit (lot P3-07, decision D-05 provisional).
 *
 * The isolation points of a permit are listed while it is prepared (draft to approved or
 * suspended). Each one is applied, then verified by another person, before activation of a
 * permit whose type requires a lockout; it is removed once the work no longer needs it,
 * never while the permit is active before its planned end. A permit is closed only when
 * no point stays applied or verified. A planned point that is not needed is cancelled
 * with a reason; nothing is deleted.
 */
export const ISOLATION_ENERGIES = [
  'ELECTRICAL',
  'MECHANICAL',
  'HYDRAULIC',
  'PNEUMATIC',
  'THERMAL',
  'CHEMICAL',
  'GRAVITY',
  'OTHER',
] as const;
export type IsolationEnergy = (typeof ISOLATION_ENERGIES)[number];

export const ISOLATION_POINT_STATUSES = [
  'PLANNED',
  'APPLIED',
  'VERIFIED',
  'REMOVED',
  'CANCELLED',
] as const;
export type IsolationPointStatus = (typeof ISOLATION_POINT_STATUSES)[number];

export const ISOLATION_POINT_ACTIONS = ['apply', 'verify', 'remove', 'cancel'] as const;
export type IsolationPointAction = (typeof ISOLATION_POINT_ACTIONS)[number];
/** Actions that need a reason; compared with the transition table by a test. */
export const ISOLATION_POINT_ACTIONS_REQUIRING_REASON: readonly IsolationPointAction[] = ['cancel'];

export const ISOLATION_POINTS_MAX = 50;
export const ISOLATION_EQUIPMENT_MAX_LENGTH = 200;
export const ISOLATION_METHOD_MAX_LENGTH = 200;
export const ISOLATION_LOCK_NUMBER_MAX_LENGTH = 50;
export const ISOLATION_REASON_MAX_LENGTH = 2000;

/** Permit statuses (as derived at the instant) in which the list of points may change. */
export const PERMIT_STATUSES_EDITING_ISOLATION: readonly PermitStatus[] = [
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'SUSPENDED',
];
/** Permit statuses in which a point is applied or verified. */
export const PERMIT_STATUSES_APPLYING_ISOLATION: readonly PermitStatus[] = [
  'APPROVED',
  'SUSPENDED',
];
/** Permit statuses in which a point is removed: never active (before its end) nor closed. */
export const PERMIT_STATUSES_REMOVING_ISOLATION: readonly PermitStatus[] = [
  'APPROVED',
  'SUSPENDED',
  'COMPLETED',
  'EXPIRED',
];

/** Whether an action on a point (or `edit`, for adding and changing) fits the permit's status. */
export function isolationAllowedOnPermit(
  action: IsolationPointAction | 'edit',
  permitStatus: PermitStatus,
): boolean {
  switch (action) {
    case 'edit':
    case 'cancel':
      return PERMIT_STATUSES_EDITING_ISOLATION.includes(permitStatus);
    case 'apply':
    case 'verify':
      return PERMIT_STATUSES_APPLYING_ISOLATION.includes(permitStatus);
    case 'remove':
      return PERMIT_STATUSES_REMOVING_ISOLATION.includes(permitStatus);
  }
}

/** Points in force: applied or verified. */
const IN_PLACE: readonly IsolationPointStatus[] = ['APPLIED', 'VERIFIED'];

/**
 * The lockout holds: at least one point is still retained (neither cancelled nor removed)
 * and every retained point is verified. A point removed during a suspension is replaced by
 * a new one, applied and verified again.
 */
export function lockoutVerified(points: readonly { status: IsolationPointStatus }[]): boolean {
  const retained = points.filter(
    (point) => point.status !== 'CANCELLED' && point.status !== 'REMOVED',
  );
  return retained.length > 0 && retained.every((point) => point.status === 'VERIFIED');
}

/** No point stays applied or verified: the permit may be closed. */
export function lockoutCleared(points: readonly { status: IsolationPointStatus }[]): boolean {
  return points.every((point) => !IN_PLACE.includes(point.status));
}

const version = z.number().int().min(1);
const text = (max: number) => z.string().trim().min(1).max(max);
const pointFields = {
  equipment: text(ISOLATION_EQUIPMENT_MAX_LENGTH),
  energy: z.enum(ISOLATION_ENERGIES),
  method: text(ISOLATION_METHOD_MAX_LENGTH),
  lockNumber: z.string().trim().max(ISOLATION_LOCK_NUMBER_MAX_LENGTH).nullable(),
};

/** `POST /permits/:id/isolation-points`. An empty lock number is stored as none. */
export const createIsolationPointSchema = z.strictObject({
  id: clientIdSchema.optional(),
  ...pointFields,
  lockNumber: pointFields.lockNumber.optional(),
});
export type CreateIsolationPointRequest = z.infer<typeof createIsolationPointSchema>;

/** `PATCH /permits/:id/isolation-points/:pointId`: a planned point only. */
export const updateIsolationPointSchema = z.strictObject({ version, ...pointFields });
export type UpdateIsolationPointRequest = z.infer<typeof updateIsolationPointSchema>;

/** `POST /permits/:id/isolation-points/:pointId/transitions`. */
export const isolationPointTransitionSchema = z.strictObject({
  action: z.enum(ISOLATION_POINT_ACTIONS),
  version,
  reason: text(ISOLATION_REASON_MAX_LENGTH).optional(),
});
export type IsolationPointTransitionRequest = z.infer<typeof isolationPointTransitionSchema>;

export interface IsolationPointView {
  id: string;
  /** 1-based, in the order of creation. */
  position: number;
  equipment: string;
  energy: IsolationEnergy;
  method: string;
  lockNumber: string | null;
  status: IsolationPointStatus;
  appliedAt: string | null;
  appliedBy: { id: string; email: string } | null;
  verifiedAt: string | null;
  verifiedBy: { id: string; email: string } | null;
  removedAt: string | null;
  removedBy: { id: string; email: string } | null;
  cancelledAt: string | null;
  version: number;
  availableActions: IsolationPointAction[];
  canEdit: boolean;
}
