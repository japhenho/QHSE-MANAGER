import { z } from 'zod';
import { type LocalizedLabels, localizedLabelsSchema } from './incident-classification';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';
import { permissionKeySchema, type PermissionKey } from './permissions';
import { qualificationTypeCodeSchema } from './qualifications';

/**
 * Permit types and what activating a permit of each type needs (lot P3-05). A type
 * belongs to the whole tenant or to one site, is known by a code and evolves by versions:
 * a draft, then published, then retired, like a checklist template (P2-10). A published
 * version never changes, so a permit (P3-06) keeps the conditions of the version it was
 * requested under. For a site, a type of the site replaces the tenant's type of the same
 * code, status included (`resolvePermitTypes`).
 *
 * Nothing here is a standard: durations, approvals and conditions are the tenant's.
 */
export const PERMIT_TYPE_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type PermitTypeStatus = (typeof PERMIT_TYPE_STATUSES)[number];

export const PERMIT_TYPE_ACTIONS = ['archive', 'restore'] as const;
export type PermitTypeAction = (typeof PERMIT_TYPE_ACTIONS)[number];
export const PERMIT_TYPE_ACTIONS_REQUIRING_REASON: readonly PermitTypeAction[] = ['archive'];

export const PERMIT_TYPE_VERSION_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type PermitTypeVersionStatus = (typeof PERMIT_TYPE_VERSION_STATUSES)[number];

export const PERMIT_TYPE_VERSION_ACTIONS = ['publish', 'retire'] as const;
export type PermitTypeVersionAction = (typeof PERMIT_TYPE_VERSION_ACTIONS)[number];
export const PERMIT_TYPE_VERSION_ACTIONS_REQUIRING_REASON: readonly PermitTypeVersionAction[] = [
  'retire',
];

/** Upper bounds of a configuration: a permit is a matter of hours or days, not months. */
export const PERMIT_DURATION_MAX_HOURS = 720;
export const PERMIT_EXTENSIONS_MAX = 10;
export const PERMIT_APPROVAL_STEPS_MAX = 5;
export const PERMIT_APPROVERS_PER_STEP_MAX = 5;
export const PERMIT_REQUIRED_QUALIFICATIONS_MAX = 20;
export const PERMIT_TYPE_REASON_MAX_LENGTH = 2000;

/** Permission offered by default for a new approval step. */
export const PERMIT_DEFAULT_APPROVAL_PERMISSION: PermissionKey = 'permit:approve';

const hours = z.number().int().min(1).max(PERMIT_DURATION_MAX_HOURS);

export const permitApprovalStepSchema = z.strictObject({
  /** Stable from version to version: an approval (P3-06) refers to it. */
  id: z.uuid(),
  /** Held on the permit's site by whoever approves this step. */
  permission: permissionKeySchema,
  /** Distinct approvers this step needs. */
  count: z.number().int().min(1).max(PERMIT_APPROVERS_PER_STEP_MAX),
});
export type PermitApprovalStep = z.infer<typeof permitApprovalStepSchema>;

/**
 * The content of a version. A draft may still lack its duration; `permitTypeGaps` says
 * what publication needs.
 */
export const permitTypeDefinitionSchema = z
  .strictObject({
    /** Longest a permit of this type may be active, extensions excluded. */
    maxDurationHours: hours.nullable(),
    extensions: z.strictObject({
      /** 0: no extension. */
      maxCount: z.number().int().min(0).max(PERMIT_EXTENSIONS_MAX),
      /** Longest each extension may be; `null` when no extension is admitted. */
      maxHours: hours.nullable(),
    }),
    approvals: z.strictObject({
      /** In order: a step is approved once the previous one is. */
      steps: z.array(permitApprovalStepSchema).max(PERMIT_APPROVAL_STEPS_MAX),
      /**
       * Nobody approves a permit they requested, nor two steps of the same permit. On by
       * default (D-15); a site loosens it with a type of its own.
       */
      separationOfDuties: z.boolean(),
    }),
    /** Qualification types (P3-02) every performer holds, and is fit, on the day. */
    qualificationTypeIds: z.array(z.uuid()).max(PERMIT_REQUIRED_QUALIFICATIONS_MAX),
    /** A validated task analysis (P3-04) is linked before activation. */
    taskAnalysisRequired: z.boolean(),
    /** A checklist template (P2-10) completed before activation; `null`: none. */
    checklistTemplateId: z.uuid().nullable(),
    /** A lockout (P3-07) is verified before activation. */
    lockoutRequired: z.boolean(),
    /**
     * Every performer employed by a contractor (P3-12) works for a qualified one whose
     * required documents are valid on the day. Absent from versions written before P3-12:
     * read as `false`.
     */
    contractorsClearedRequired: z.boolean().default(false),
  })
  .superRefine((value, context) => {
    const steps = new Set<string>();
    value.approvals.steps.forEach((step, index) => {
      if (steps.has(step.id)) {
        context.addIssue({
          code: 'custom',
          path: ['approvals', 'steps', index, 'id'],
          message: 'duplicate',
        });
      }
      steps.add(step.id);
    });
    const types = new Set<string>();
    value.qualificationTypeIds.forEach((id, index) => {
      if (types.has(id)) {
        context.addIssue({
          code: 'custom',
          path: ['qualificationTypeIds', index],
          message: 'duplicate',
        });
      }
      types.add(id);
    });
  });
export type PermitTypeDefinition = z.infer<typeof permitTypeDefinitionSchema>;

/** A first draft: strict separation, one approval, nothing else required. */
export function emptyPermitTypeDefinition(stepId: string): PermitTypeDefinition {
  return {
    maxDurationHours: null,
    extensions: { maxCount: 0, maxHours: null },
    approvals: {
      steps: [{ id: stepId, permission: PERMIT_DEFAULT_APPROVAL_PERMISSION, count: 1 }],
      separationOfDuties: true,
    },
    qualificationTypeIds: [],
    taskAnalysisRequired: false,
    checklistTemplateId: null,
    lockoutRequired: false,
    contractorsClearedRequired: false,
  };
}

/** What a draft lacks, or how it contradicts itself. Steps are 1-based. */
export type PermitTypeGap =
  | { kind: 'max_duration' }
  /** Extensions admitted without their duration, or a duration without extensions. */
  | { kind: 'extensions' }
  /** An extension longer than the permit itself. */
  | { kind: 'extension_too_long' }
  | { kind: 'no_approval' }
  /** Two steps asking the same permission: one step with a larger count says it. */
  | { kind: 'duplicate_approval'; step: number }
  /** A required qualification type that does not exist or is archived. */
  | { kind: 'qualification_type'; id: string }
  /** A checklist template that is not active and published where the type applies. */
  | { kind: 'checklist' };

/**
 * What the server knows of the references of a definition: which qualification types
 * are usable, whether the checklist template is. Without it, references are not checked.
 */
export interface PermitTypeReferences {
  usableQualificationTypeIds: ReadonlySet<string>;
  checklistUsable: boolean;
}

/** Empty when the definition can be published. */
export function permitTypeGaps(
  definition: PermitTypeDefinition,
  references?: PermitTypeReferences,
): PermitTypeGap[] {
  const gaps: PermitTypeGap[] = [];
  const { maxDurationHours, extensions, approvals } = definition;
  if (maxDurationHours === null) gaps.push({ kind: 'max_duration' });
  if (extensions.maxCount > 0 !== (extensions.maxHours !== null)) {
    gaps.push({ kind: 'extensions' });
  } else if (
    extensions.maxHours !== null &&
    maxDurationHours !== null &&
    extensions.maxHours > maxDurationHours
  ) {
    gaps.push({ kind: 'extension_too_long' });
  }
  if (approvals.steps.length === 0) gaps.push({ kind: 'no_approval' });
  const seen = new Set<string>();
  approvals.steps.forEach((step, index) => {
    if (seen.has(step.permission)) gaps.push({ kind: 'duplicate_approval', step: index + 1 });
    seen.add(step.permission);
  });
  if (references) {
    for (const id of definition.qualificationTypeIds) {
      if (!references.usableQualificationTypeIds.has(id)) {
        gaps.push({ kind: 'qualification_type', id });
      }
    }
    if (definition.checklistTemplateId !== null && !references.checklistUsable) {
      gaps.push({ kind: 'checklist' });
    }
  }
  return gaps;
}

/** Approvers a permit of this version needs in all. */
export function permitApprovalCount(definition: PermitTypeDefinition): number {
  return definition.approvals.steps.reduce((total, step) => total + step.count, 0);
}

/**
 * The types offered on a site: for each code, the site's own type if it has one, else the
 * tenant's. The site's wins whatever its state, so archiving it withdraws the code from the
 * site. Order: by code.
 */
export function resolvePermitTypes<T extends { code: string; siteId: string | null }>(
  types: readonly T[],
  siteId: string,
): T[] {
  const byCode = new Map<string, T>();
  for (const type of types) {
    if (type.siteId !== null && type.siteId !== siteId) continue;
    const current = byCode.get(type.code);
    if (!current || (current.siteId === null && type.siteId !== null)) byCode.set(type.code, type);
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
}

const version = z.number().int().min(1);
const reason = z.string().trim().min(1).max(PERMIT_TYPE_REASON_MAX_LENGTH);

export const permitTypeCodeSchema = qualificationTypeCodeSchema;

/** `POST /permit-types`: a type of a place, with its first draft. */
export const createPermitTypeSchema = z.strictObject({
  id: clientIdSchema.optional(),
  /** Without it, a type of the whole tenant. */
  siteId: z.uuid().optional(),
  code: permitTypeCodeSchema,
  title: localizedLabelsSchema,
  definition: permitTypeDefinitionSchema,
});
export type CreatePermitTypeRequest = z.infer<typeof createPermitTypeSchema>;

/** `PATCH /permit-types/:id`: the title, with the version that was read. */
export const updatePermitTypeSchema = z.strictObject({ version, title: localizedLabelsSchema });
export type UpdatePermitTypeRequest = z.infer<typeof updatePermitTypeSchema>;

/** `POST /permit-types/:id/transitions`. */
export const permitTypeTransitionSchema = z.strictObject({
  action: z.enum(PERMIT_TYPE_ACTIONS),
  version,
  reason: reason.optional(),
});
export type PermitTypeTransitionRequest = z.infer<typeof permitTypeTransitionSchema>;

/** `POST /permit-types/:id/versions`: a new draft, copied from the published version. */
export const createPermitTypeDraftSchema = z.strictObject({ id: clientIdSchema.optional() });
export type CreatePermitTypeDraftRequest = z.infer<typeof createPermitTypeDraftSchema>;

/** `PATCH /permit-types/:id/versions/:versionId`: the whole content of a draft. */
export const updatePermitTypeDraftSchema = z.strictObject({
  version,
  definition: permitTypeDefinitionSchema,
});
export type UpdatePermitTypeDraftRequest = z.infer<typeof updatePermitTypeDraftSchema>;

/** `POST /permit-types/:id/versions/:versionId/transitions`. */
export const permitTypeVersionTransitionSchema = z.strictObject({
  action: z.enum(PERMIT_TYPE_VERSION_ACTIONS),
  version,
  reason: reason.optional(),
});
export type PermitTypeVersionTransitionRequest = z.infer<typeof permitTypeVersionTransitionSchema>;

export const PERMIT_TYPE_LEVELS = ['all', 'tenant', 'site'] as const;
export const permitTypeListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PERMIT_TYPE_STATUSES).default('ACTIVE'),
  level: z.enum(PERMIT_TYPE_LEVELS).default('all'),
  /** Code or title, in any language. */
  search: z.string().trim().max(100).optional(),
});
export type PermitTypeListQuery = z.infer<typeof permitTypeListQuerySchema>;

/** `GET /permit-types/resolved?siteId=` and `GET /permit-types/options?siteId=`. */
export const permitTypeSiteQuerySchema = z.strictObject({ siteId: z.uuid() });
export const permitTypeOptionsQuerySchema = z.strictObject({ siteId: z.uuid().optional() });
export type PermitTypeSiteQuery = z.infer<typeof permitTypeSiteQuerySchema>;
export type PermitTypeOptionsQuery = z.infer<typeof permitTypeOptionsQuerySchema>;

export interface PermitTypeSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

/** Where the caller may create a type: the tenant (permission on the whole tenant), sites. */
export interface PermitTypePlaces {
  tenant: boolean;
  sites: PermitTypeSite[];
}

/** What a draft of a place may refer to. */
export interface PermitTypeOptions {
  qualificationTypes: { id: string; code: string; labels: Partial<LocalizedLabels> }[];
  /** Active templates with a published version, of the tenant or of the site. */
  checklists: { id: string; number: string; title: LocalizedLabels }[];
}

export interface PermitTypeVersionRef {
  id: string;
  number: number;
}

export interface PermitTypeSummary {
  id: string;
  code: string;
  title: LocalizedLabels;
  status: PermitTypeStatus;
  /** `null`: a type of the whole tenant. */
  site: PermitTypeSite | null;
  published: (PermitTypeVersionRef & { publishedAt: string }) | null;
  draft: PermitTypeVersionRef | null;
  updatedAt: string;
  canManage: boolean;
}

export interface PermitTypeVersionSummary extends PermitTypeVersionRef {
  status: PermitTypeVersionStatus;
  createdAt: string;
  createdBy: string;
  publishedAt: string | null;
  retiredAt: string | null;
}

export interface PermitTypeView extends PermitTypeSummary {
  createdAt: string;
  createdBy: string;
  archivedAt: string | null;
  version: number;
  /** Newest first. */
  versions: PermitTypeVersionSummary[];
  availableActions: PermitTypeAction[];
}

/** Names of what a version refers to, whatever their state now. */
export interface PermitTypeVersionReferences {
  qualificationTypes: {
    id: string;
    code: string;
    labels: Partial<LocalizedLabels>;
    archived: boolean;
  }[];
  checklist: { id: string; number: string; title: LocalizedLabels } | null;
}

export interface PermitTypeVersionView extends PermitTypeVersionSummary {
  permitTypeId: string;
  code: string;
  title: LocalizedLabels;
  site: PermitTypeSite | null;
  definition: PermitTypeDefinition;
  references: PermitTypeVersionReferences;
  /** What publication still needs; empty for a published or retired version. */
  gaps: PermitTypeGap[];
  version: number;
  availableActions: PermitTypeVersionAction[];
  canEdit: boolean;
}

/** A type offered on a site, with the version a permit would refer to. */
export interface ResolvedPermitType {
  id: string;
  code: string;
  title: LocalizedLabels;
  /** `null`: the tenant's type. */
  siteId: string | null;
  versionId: string;
  versionNumber: number;
  definition: PermitTypeDefinition;
}

export interface PermitTypeHistoryEntry {
  id: string;
  occurredAt: string;
  /** `permit_type.created`, `permit_type.version_published`… */
  action: string;
  actorEmail: string | null;
  versionNumber: number | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

/** Stable reasons in `details.reason` of the errors of the permit type routes. */
export const PERMIT_TYPE_ERROR_REASONS = [
  'id_taken',
  'code_taken',
  'stale_version',
  'site_archived',
  'outside_scope',
  'not_editable',
  'draft_exists',
  'not_draft',
  'permit_type_incomplete',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type PermitTypeErrorReason = (typeof PERMIT_TYPE_ERROR_REASONS)[number];
