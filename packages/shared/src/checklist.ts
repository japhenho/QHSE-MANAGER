import { z } from 'zod';
import { localizedLabelsSchema } from './incident-classification';
import { type Locale, SUPPORTED_LOCALES } from './locales';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * Checklist templates (lot P2-10). A template belongs to the whole tenant or to one site
 * and evolves by versions: a draft, then published, then retired. A published version
 * never changes, so an inspection (P2-11) keeps the meaning of the version it was run
 * with. Each control point keeps a stable identifier from version to version.
 *
 * Nothing here is a standard: every label is written by the tenant, in its languages.
 */
export const CHECKLIST_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

export const CHECKLIST_ACTIONS = ['archive', 'restore'] as const;
export type ChecklistAction = (typeof CHECKLIST_ACTIONS)[number];
export const CHECKLIST_ACTIONS_REQUIRING_REASON: readonly ChecklistAction[] = ['archive'];

export const CHECKLIST_VERSION_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type ChecklistVersionStatus = (typeof CHECKLIST_VERSION_STATUSES)[number];

export const CHECKLIST_VERSION_ACTIONS = ['publish', 'retire'] as const;
export type ChecklistVersionAction = (typeof CHECKLIST_VERSION_ACTIONS)[number];
export const CHECKLIST_VERSION_ACTIONS_REQUIRING_REASON: readonly ChecklistVersionAction[] = [
  'retire',
];

export const CHECKLIST_NUMBER_DEFAULTS = { prefix: 'CHK', padding: 4 } as const;
export const CHECKLIST_SECTIONS_MAX = 30;
export const CHECKLIST_POINTS_PER_SECTION_MAX = 100;
export const CHECKLIST_POINTS_MAX = 300;
export const CHECKLIST_SECTION_LABEL_MAX_LENGTH = 120;
export const CHECKLIST_POINT_LABEL_MAX_LENGTH = 300;
export const CHECKLIST_UNIT_MAX_LENGTH = 20;
export const CHECKLIST_REASON_MAX_LENGTH = 2000;

/** Answers a point accepts in an inspection (P2-11). */
export const CHECKLIST_RESPONSE_TYPES = ['CONFORMITY', 'NUMBER', 'TEXT'] as const;
export type ChecklistResponseType = (typeof CHECKLIST_RESPONSE_TYPES)[number];

/** Labels of a draft: every language present, possibly still empty until publication. */
function draftLabels(max: number) {
  const text = z.string().trim().max(max);
  return z.strictObject(
    Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, text])) as Record<
      Locale,
      typeof text
    >,
  );
}
export type ChecklistLabels = Record<Locale, string>;

const bound = z.number().finite().nullable();

/** How a point is answered: conformity (compliant, not compliant, not applicable), a number, a text. */
export const checklistResponseSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('CONFORMITY') }),
  z.strictObject({
    type: z.literal('NUMBER'),
    /** Free unit, not translated (e.g. "bar", "°C"); empty when none. */
    unit: z.string().trim().max(CHECKLIST_UNIT_MAX_LENGTH),
    min: bound,
    max: bound,
  }),
  z.strictObject({ type: z.literal('TEXT') }),
]);
export type ChecklistResponse = z.infer<typeof checklistResponseSchema>;

export const checklistPointSchema = z.strictObject({
  /** Stable across versions: an inspection's answers refer to it. */
  id: z.uuid(),
  labels: draftLabels(CHECKLIST_POINT_LABEL_MAX_LENGTH),
  response: checklistResponseSchema,
  /** An inspection cannot be completed without an answer to it. */
  required: z.boolean(),
  /** An answer needs a photo. */
  photoRequired: z.boolean(),
});
export type ChecklistPoint = z.infer<typeof checklistPointSchema>;

export const checklistSectionSchema = z.strictObject({
  id: z.uuid(),
  labels: draftLabels(CHECKLIST_SECTION_LABEL_MAX_LENGTH),
  /** In display order. */
  points: z.array(checklistPointSchema).max(CHECKLIST_POINTS_PER_SECTION_MAX),
});
export type ChecklistSection = z.infer<typeof checklistSectionSchema>;

/**
 * The content of a version, in display order: reordering is sending the content again in
 * the new order. Identifiers are unique within a version.
 */
export const checklistDefinitionSchema = z
  .strictObject({
    sections: z.array(checklistSectionSchema).max(CHECKLIST_SECTIONS_MAX),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    let points = 0;
    value.sections.forEach((section, s) => {
      if (seen.has(section.id)) {
        context.addIssue({ code: 'custom', path: ['sections', s, 'id'], message: 'duplicate' });
      }
      seen.add(section.id);
      section.points.forEach((point, p) => {
        points += 1;
        if (seen.has(point.id)) {
          context.addIssue({
            code: 'custom',
            path: ['sections', s, 'points', p, 'id'],
            message: 'duplicate',
          });
        }
        seen.add(point.id);
      });
    });
    if (points > CHECKLIST_POINTS_MAX) {
      context.addIssue({ code: 'custom', path: ['sections'], message: 'too many points' });
    }
  });
export type ChecklistDefinition = z.infer<typeof checklistDefinitionSchema>;

/** What a draft still lacks before it can be published. Ranks are 1-based. */
export type ChecklistGap =
  | { kind: 'no_points' }
  | { kind: 'empty_section'; section: number }
  | { kind: 'label'; section: number; point: number | null; locale: Locale }
  | { kind: 'bounds'; section: number; point: number };

/** Empty when the definition can be published. */
export function checklistGaps(definition: ChecklistDefinition): ChecklistGap[] {
  const gaps: ChecklistGap[] = [];
  if (definition.sections.every((section) => section.points.length === 0)) {
    gaps.push({ kind: 'no_points' });
  }
  definition.sections.forEach((section, s) => {
    const rank = s + 1;
    for (const locale of SUPPORTED_LOCALES) {
      if (section.labels[locale].trim() === '') {
        gaps.push({ kind: 'label', section: rank, point: null, locale });
      }
    }
    if (section.points.length === 0) gaps.push({ kind: 'empty_section', section: rank });
    section.points.forEach((point, p) => {
      for (const locale of SUPPORTED_LOCALES) {
        if (point.labels[locale].trim() === '') {
          gaps.push({ kind: 'label', section: rank, point: p + 1, locale });
        }
      }
      const response = point.response;
      if (
        response.type === 'NUMBER' &&
        response.min !== null &&
        response.max !== null &&
        response.min > response.max
      ) {
        gaps.push({ kind: 'bounds', section: rank, point: p + 1 });
      }
    });
  });
  return gaps;
}

/** Number of control points of a definition. */
export function checklistPointCount(definition: ChecklistDefinition): number {
  return definition.sections.reduce((total, section) => total + section.points.length, 0);
}

const version = z.number().int().min(1);
const reason = z.string().trim().min(1).max(CHECKLIST_REASON_MAX_LENGTH);

/** `POST /checklists`: a template of a place, with its first draft. */
export const createChecklistSchema = z.strictObject({
  id: clientIdSchema.optional(),
  /** Without it, a template of the whole tenant. */
  siteId: z.uuid().optional(),
  title: localizedLabelsSchema,
  definition: checklistDefinitionSchema,
});
export type CreateChecklistRequest = z.infer<typeof createChecklistSchema>;

/** `PATCH /checklists/:id`: the title, with the version that was read. */
export const updateChecklistSchema = z.strictObject({
  version,
  title: localizedLabelsSchema,
});
export type UpdateChecklistRequest = z.infer<typeof updateChecklistSchema>;

/** `POST /checklists/:id/transitions`. */
export const checklistTransitionSchema = z.strictObject({
  action: z.enum(CHECKLIST_ACTIONS),
  version,
  reason: reason.optional(),
});
export type ChecklistTransitionRequest = z.infer<typeof checklistTransitionSchema>;

/** `POST /checklists/:id/versions`: a new draft, copied from the latest version. */
export const createChecklistDraftSchema = z.strictObject({ id: clientIdSchema.optional() });
export type CreateChecklistDraftRequest = z.infer<typeof createChecklistDraftSchema>;

/** `PATCH /checklists/:id/versions/:versionId`: the whole content of a draft. */
export const updateChecklistDraftSchema = z.strictObject({
  version,
  definition: checklistDefinitionSchema,
});
export type UpdateChecklistDraftRequest = z.infer<typeof updateChecklistDraftSchema>;

/** `POST /checklists/:id/versions/:versionId/transitions`. */
export const checklistVersionTransitionSchema = z.strictObject({
  action: z.enum(CHECKLIST_VERSION_ACTIONS),
  version,
  reason: reason.optional(),
});
export type ChecklistVersionTransitionRequest = z.infer<typeof checklistVersionTransitionSchema>;

export const CHECKLIST_LEVELS = ['all', 'tenant', 'site'] as const;
export const checklistListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(CHECKLIST_STATUSES).default('ACTIVE'),
  level: z.enum(CHECKLIST_LEVELS).default('all'),
  /** Number or title, in any language. */
  search: z.string().trim().max(100).optional(),
});
export type ChecklistListQuery = z.infer<typeof checklistListQuerySchema>;

export interface ChecklistSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

/** Where the caller may create a template: the tenant (permission on the whole tenant), sites. */
export interface ChecklistPlaces {
  tenant: boolean;
  sites: ChecklistSite[];
}

export interface ChecklistVersionRef {
  id: string;
  number: number;
}

export interface ChecklistSummary {
  id: string;
  number: string;
  title: ChecklistLabels;
  status: ChecklistStatus;
  /** `null`: a template of the whole tenant. */
  site: ChecklistSite | null;
  published: (ChecklistVersionRef & { publishedAt: string; points: number }) | null;
  draft: ChecklistVersionRef | null;
  updatedAt: string;
  /** The caller may change the template and its drafts. */
  canManage: boolean;
}

export interface ChecklistVersionSummary extends ChecklistVersionRef {
  status: ChecklistVersionStatus;
  createdAt: string;
  createdBy: string;
  publishedAt: string | null;
  retiredAt: string | null;
}

export interface ChecklistView extends ChecklistSummary {
  createdAt: string;
  createdBy: string;
  archivedAt: string | null;
  version: number;
  /** Newest first. */
  versions: ChecklistVersionSummary[];
  availableActions: ChecklistAction[];
}

export interface ChecklistVersionView extends ChecklistVersionSummary {
  checklistId: string;
  checklistNumber: string;
  title: ChecklistLabels;
  site: ChecklistSite | null;
  definition: ChecklistDefinition;
  /** What publication still needs; empty for a published or retired version. */
  gaps: ChecklistGap[];
  version: number;
  availableActions: ChecklistVersionAction[];
  /** A draft the caller may change. */
  canEdit: boolean;
}

export interface ChecklistHistoryEntry {
  id: string;
  occurredAt: string;
  /** `checklist.created`, `checklist.version_published`… */
  action: string;
  actorEmail: string | null;
  /** The version the event is about, when it is about one. */
  versionNumber: number | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/** Stable reasons in `details.reason` of the errors of the checklist routes. */
export const CHECKLIST_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'site_archived',
  'outside_scope',
  'not_editable',
  'draft_exists',
  'not_draft',
  'checklist_incomplete',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type ChecklistErrorReason = (typeof CHECKLIST_ERROR_REASONS)[number];
