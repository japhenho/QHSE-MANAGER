import { z } from 'zod';
import { calendarDateSchema, todayIn } from './capa';
import type { ChecklistDefinition, ChecklistLabels, ChecklistPoint } from './checklist';
import type { FileMediaType, FileScanStatus } from './files';
import { incidentAttachmentFieldsSchema } from './incidents';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * Inspections (lot P2-11). An inspection is planned on a site from a published checklist
 * template, for an inspector and a day of the site's calendar. Starting it freezes the
 * template's published version: the answers, one per point of that version, are saved
 * one at a time by the inspector. Completing it needs every required point answered (and
 * photographed when the point asks for it); each "not compliant" answer then becomes a
 * finding, from which a corrective action may be created. Completed, it is read-only.
 */
export const INSPECTION_STATUSES = [
  'PLANNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'CANCELLED',
] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];

/** Statuses in which an inspection is still to be done: only those can be late. */
export const INSPECTION_PENDING_STATUSES: readonly InspectionStatus[] = ['PLANNED', 'IN_PROGRESS'];

export const INSPECTION_ACTIONS = ['start', 'complete', 'close', 'cancel'] as const;
export type InspectionAction = (typeof INSPECTION_ACTIONS)[number];
export const INSPECTION_ACTIONS_REQUIRING_REASON: readonly InspectionAction[] = ['cancel'];

export const INSPECTION_NUMBER_DEFAULTS = { prefix: 'INS', padding: 4 } as const;
export const INSPECTION_REASON_MAX_LENGTH = 2000;
export const INSPECTION_TEXT_ANSWER_MAX_LENGTH = 2000;
export const INSPECTION_COMMENT_MAX_LENGTH = 1000;
/** Active photos an inspection may carry at most. */
export const INSPECTION_PHOTO_LIMIT = 100;

/** An inspection is late when it is still to be done and its day is over, site time. */
export function isInspectionOverdue(
  inspection: { status: InspectionStatus; plannedDate: string },
  timeZone: string,
  now: Date,
): boolean {
  return (
    INSPECTION_PENDING_STATUSES.includes(inspection.status) &&
    inspection.plannedDate < todayIn(timeZone, now)
  );
}

// ------------------------------------------------------------------ answers

export const INSPECTION_CONFORMITY_VALUES = [
  'COMPLIANT',
  'NON_COMPLIANT',
  'NOT_APPLICABLE',
] as const;
export type InspectionConformity = (typeof INSPECTION_CONFORMITY_VALUES)[number];

/** The answer to one point, of the type the point asks for. */
export const inspectionAnswerValueSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('CONFORMITY'), value: z.enum(INSPECTION_CONFORMITY_VALUES) }),
  z.strictObject({ type: z.literal('NUMBER'), value: z.number().finite() }),
  z.strictObject({
    type: z.literal('TEXT'),
    value: z.string().trim().min(1).max(INSPECTION_TEXT_ANSWER_MAX_LENGTH),
  }),
]);
export type InspectionAnswerValue = z.infer<typeof inspectionAnswerValueSchema>;

/** Whether an answer is of the type its point asks for. */
export function answerFits(point: ChecklistPoint, answer: InspectionAnswerValue): boolean {
  return point.response.type === answer.type;
}

/** A number outside the point's bounds: shown, never refused (the bounds are a guide). */
export function isOutOfRange(point: ChecklistPoint, answer: InspectionAnswerValue): boolean {
  if (answer.type !== 'NUMBER' || point.response.type !== 'NUMBER') return false;
  const { min, max } = point.response;
  return (min !== null && answer.value < min) || (max !== null && answer.value > max);
}

/** Whether a point's answer needs a photo: asked by the point, unless not applicable. */
export function needsPhoto(point: ChecklistPoint, answer: InspectionAnswerValue | null): boolean {
  return (
    point.photoRequired &&
    answer !== null &&
    !(answer.type === 'CONFORMITY' && answer.value === 'NOT_APPLICABLE')
  );
}

/** What still prevents completing an inspection. Ranks are 1-based. */
export type InspectionBlocker =
  | { kind: 'answer'; section: number; point: number }
  | { kind: 'photo'; section: number; point: number };

/** Empty when the inspection can be completed. */
export function inspectionBlockers(
  definition: ChecklistDefinition,
  answers: ReadonlyMap<string, InspectionAnswerValue>,
  photographed: ReadonlySet<string>,
): InspectionBlocker[] {
  const blockers: InspectionBlocker[] = [];
  definition.sections.forEach((section, s) => {
    section.points.forEach((point, p) => {
      const answer = answers.get(point.id) ?? null;
      if (point.required && answer === null) {
        blockers.push({ kind: 'answer', section: s + 1, point: p + 1 });
      } else if (needsPhoto(point, answer) && !photographed.has(point.id)) {
        blockers.push({ kind: 'photo', section: s + 1, point: p + 1 });
      }
    });
  });
  return blockers;
}

/** The points answered "not compliant", in the order of the definition: the findings. */
export function nonCompliantPoints(
  definition: ChecklistDefinition,
  answers: ReadonlyMap<string, InspectionAnswerValue>,
): { point: ChecklistPoint; section: number; rank: number }[] {
  return definition.sections.flatMap((section, s) =>
    section.points.flatMap((point, p) => {
      const answer = answers.get(point.id);
      return answer?.type === 'CONFORMITY' && answer.value === 'NON_COMPLIANT'
        ? [{ point, section: s + 1, rank: p + 1 }]
        : [];
    }),
  );
}

// ------------------------------------------------------------------ requests

const version = z.number().int().min(1);
const reason = z.string().trim().min(1).max(INSPECTION_REASON_MAX_LENGTH);

/** `POST /inspections`: an inspection planned on a site from a published template. */
export const createInspectionSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  templateId: z.uuid(),
  inspectorId: z.uuid(),
  plannedDate: calendarDateSchema,
});
export type CreateInspectionRequest = z.infer<typeof createInspectionSchema>;

/** `PATCH /inspections/:id`: a planned inspection given to someone else or moved. */
export const updateInspectionSchema = z
  .strictObject({
    version,
    inspectorId: z.uuid().optional(),
    plannedDate: calendarDateSchema.optional(),
  })
  .refine((value) => value.inspectorId !== undefined || value.plannedDate !== undefined, {
    message: 'Change the inspector, the date, or both',
  });
export type UpdateInspectionRequest = z.infer<typeof updateInspectionSchema>;

export const inspectionTransitionSchema = z.strictObject({
  action: z.enum(INSPECTION_ACTIONS),
  version,
  reason: reason.optional(),
});
export type InspectionTransitionRequest = z.infer<typeof inspectionTransitionSchema>;

/** `PUT /inspections/:id/answers/:pointId`: one answer, saved on its own. */
export const saveInspectionAnswerSchema = z.strictObject({
  /** Version of the answer that was read; null when the point had no answer yet. */
  version: version.nullable(),
  answer: inspectionAnswerValueSchema,
  comment: z
    .string()
    .trim()
    .max(INSPECTION_COMMENT_MAX_LENGTH)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
});
export type SaveInspectionAnswerRequest = z.input<typeof saveInspectionAnswerSchema>;

/** Text fields sent with a photo (multipart): those of an attachment, and its point. */
export const inspectionPhotoFieldsSchema = incidentAttachmentFieldsSchema
  .omit({ caption: true })
  .extend({ pointId: z.uuid() });
export type InspectionPhotoFields = z.infer<typeof inspectionPhotoFieldsSchema>;

export const inspectionListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(INSPECTION_STATUSES).optional(),
  siteId: z.uuid().optional(),
  /** Only those still to be done whose day is over. */
  overdue: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /** Only those of which the caller is the inspector. */
  mine: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /** Only those still planned or in progress. */
  active: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  search: z.string().trim().max(100).optional(),
});
export type InspectionListQuery = z.infer<typeof inspectionListQuerySchema>;

export const inspectionPlanningQuerySchema = z.strictObject({ siteId: z.uuid() });

// ------------------------------------------------------------------ views

export interface InspectionPerson {
  id: string;
  email: string;
}

export interface InspectionSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

export interface InspectionTemplateRef {
  id: string;
  number: string;
  title: ChecklistLabels;
}

/** What may be chosen to plan an inspection on a site. */
export interface InspectionPlanningOptions {
  templates: (InspectionTemplateRef & { versionNumber: number; points: number })[];
  inspectors: InspectionPerson[];
}

export interface InspectionSummary {
  id: string;
  number: string;
  status: InspectionStatus;
  site: InspectionSite;
  template: InspectionTemplateRef;
  inspector: InspectionPerson;
  /** Day of the site's calendar, `YYYY-MM-DD`. */
  plannedDate: string;
  overdue: boolean;
  findings: number;
  updatedAt: string;
}

export interface InspectionAnswerView {
  pointId: string;
  answer: InspectionAnswerValue;
  comment: string | null;
  outOfRange: boolean;
  version: number;
  answeredAt: string;
  answeredBy: InspectionPerson;
}

export interface InspectionFindingView {
  id: string;
  /** `INS-0001-1`: the inspection's number and the finding's rank; never changes. */
  reference: string;
  pointId: string;
  /** Position of the point in the frozen version, 1-based. */
  section: number;
  point: number;
  labels: ChecklistLabels;
  comment: string | null;
}

export interface InspectionPhotoView {
  id: string;
  pointId: string;
  originalSizeBytes: number | null;
  file: {
    id: string;
    originalName: string;
    mediaType: FileMediaType;
    sizeBytes: number;
    sha256: string;
    scanStatus: FileScanStatus;
  };
  createdBy: InspectionPerson;
  createdAt: string;
  /** Removed photos stay listed (and downloadable): removal is logical. */
  archivedAt: string | null;
  canRemove: boolean;
}

export interface InspectionPhotoList {
  items: InspectionPhotoView[];
  canAdd: boolean;
  limit: number;
}

export interface InspectionView extends InspectionSummary {
  version: number;
  createdAt: string;
  createdBy: string;
  startedAt: string | null;
  completedAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  /** The frozen version once started; before, the version that would be used now. */
  checklist: { versionId: string; versionNumber: number; definition: ChecklistDefinition } | null;
  answers: InspectionAnswerView[];
  blockers: InspectionBlocker[];
  findingList: InspectionFindingView[];
  availableActions: InspectionAction[];
  /** Whether the caller may answer now: the inspector, while in progress. */
  canAnswer: boolean;
  /** Whether the caller may change the inspector or the date: planned, manager. */
  canEdit: boolean;
}

export interface InspectionHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  fromStatus: InspectionStatus | null;
  toStatus: InspectionStatus | null;
  reason: string | null;
}

/** Stable reasons in `details.reason` of the errors of the inspection routes. */
export const INSPECTION_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'site_archived',
  'date_in_past',
  'template_unavailable',
  'inspector_not_eligible',
  'not_editable',
  'not_answerable',
  'answer_mismatch',
  'inspection_incomplete',
  'too_many_photos',
  'already_removed',
  'not_inspector',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type InspectionErrorReason = (typeof INSPECTION_ERROR_REASONS)[number];
