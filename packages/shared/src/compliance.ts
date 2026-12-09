import { z } from 'zod';
import { calendarDateSchema } from './capa';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * Compliance frameworks and the compliance register (lot P3-10, provisional answer to D-16:
 * option A). A framework is data of the tenant — a standard, an internal requirement set or
 * a regulation the client follows — and evolves by versions: a draft, then published, then
 * retired when the next one is published. A version lists requirements, each with a stable
 * identifier, the clause reference and a wording written by the client: never the text of
 * a standard. A national legal obligation is never assumed by the product.
 *
 * The register of a site lists the frameworks applied to it; each requirement of the
 * published version is assessed on the site (compliant, partial, non-compliant, not
 * applicable), with a justification and a day of the site's calendar. Assessments are
 * append-only: the latest one is the current state, and a new version of the framework
 * leaves past assessments as they were. The register is an internal self-assessment: it is
 * neither a certification nor a guarantee.
 */

export const COMPLIANCE_FRAMEWORK_KINDS = ['STANDARD', 'INTERNAL', 'REGULATORY'] as const;
export type ComplianceFrameworkKind = (typeof COMPLIANCE_FRAMEWORK_KINDS)[number];

export const COMPLIANCE_FRAMEWORK_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export type ComplianceFrameworkStatus = (typeof COMPLIANCE_FRAMEWORK_STATUSES)[number];
export const COMPLIANCE_FRAMEWORK_ACTIONS = ['archive', 'restore'] as const;
export type ComplianceFrameworkAction = (typeof COMPLIANCE_FRAMEWORK_ACTIONS)[number];
export const COMPLIANCE_FRAMEWORK_ACTIONS_REQUIRING_REASON: readonly ComplianceFrameworkAction[] = [
  'archive',
];

export const COMPLIANCE_VERSION_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type ComplianceVersionStatus = (typeof COMPLIANCE_VERSION_STATUSES)[number];
/** Retiring is never asked for: publishing the next version retires the previous one. */
export const COMPLIANCE_VERSION_ACTIONS = ['publish'] as const;
export type ComplianceVersionAction = (typeof COMPLIANCE_VERSION_ACTIONS)[number];

export const COMPLIANCE_STATUSES = [
  'COMPLIANT',
  'PARTIAL',
  'NON_COMPLIANT',
  'NOT_APPLICABLE',
] as const;
export type ComplianceStatus = (typeof COMPLIANCE_STATUSES)[number];

export const COMPLIANCE_CODE_MAX_LENGTH = 40;
export const COMPLIANCE_TITLE_MAX_LENGTH = 200;
export const COMPLIANCE_LABEL_MAX_LENGTH = 60;
export const COMPLIANCE_CLAUSE_MAX_LENGTH = 40;
export const COMPLIANCE_REQUIREMENT_MAX_LENGTH = 1000;
export const COMPLIANCE_REQUIREMENTS_MAX = 500;
export const COMPLIANCE_EVIDENCE_MAX_LENGTH = 2000;
export const COMPLIANCE_REASON_MAX_LENGTH = 2000;
/** A code: capitals, digits, `-` and `_`, starting with a capital. */
export const COMPLIANCE_CODE_PATTERN = /^[A-Z][A-Z0-9_-]*$/;

// ------------------------------------------------------------------ content

export const complianceRequirementSchema = z.strictObject({
  /** Stable across versions: assessments refer to it. */
  id: z.uuid(),
  /** The clause reference (e.g. "4.1", "ART-12"); may stay empty in a draft. */
  clause: z.string().trim().max(COMPLIANCE_CLAUSE_MAX_LENGTH),
  /** The client's own wording; may stay empty in a draft. */
  text: z.string().trim().max(COMPLIANCE_REQUIREMENT_MAX_LENGTH),
});
export type ComplianceRequirement = z.infer<typeof complianceRequirementSchema>;

/** The content of a version, in display order; identifiers unique within it. */
export const complianceDefinitionSchema = z
  .strictObject({
    requirements: z.array(complianceRequirementSchema).max(COMPLIANCE_REQUIREMENTS_MAX),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    value.requirements.forEach((requirement, index) => {
      if (seen.has(requirement.id)) {
        context.addIssue({
          code: 'custom',
          path: ['requirements', index, 'id'],
          message: 'duplicate',
        });
      }
      seen.add(requirement.id);
    });
  });
export type ComplianceDefinition = z.infer<typeof complianceDefinitionSchema>;

/** What a draft still lacks before publication. Ranks are 1-based. */
export type ComplianceGap =
  | { kind: 'label' }
  | { kind: 'no_requirements' }
  | { kind: 'clause'; requirement: number }
  | { kind: 'text'; requirement: number };

/** Empty when the draft can be published. */
export function complianceGaps(label: string, definition: ComplianceDefinition): ComplianceGap[] {
  const gaps: ComplianceGap[] = [];
  if (label.trim() === '') gaps.push({ kind: 'label' });
  if (definition.requirements.length === 0) gaps.push({ kind: 'no_requirements' });
  definition.requirements.forEach((requirement, index) => {
    if (requirement.clause.trim() === '') gaps.push({ kind: 'clause', requirement: index + 1 });
    if (requirement.text.trim() === '') gaps.push({ kind: 'text', requirement: index + 1 });
  });
  return gaps;
}

/** The count of each current state, "not assessed" included, of a framework on a site. */
export type ComplianceSummary = Record<ComplianceStatus | 'NOT_ASSESSED', number>;

export function complianceSummary(
  current: readonly (ComplianceStatus | null)[],
): ComplianceSummary {
  const summary: ComplianceSummary = {
    COMPLIANT: 0,
    PARTIAL: 0,
    NON_COMPLIANT: 0,
    NOT_APPLICABLE: 0,
    NOT_ASSESSED: 0,
  };
  for (const status of current) summary[status ?? 'NOT_ASSESSED'] += 1;
  return summary;
}

// ------------------------------------------------------------------ requests

const version = z.number().int().min(1);
const text = (max: number) => z.string().trim().min(1).max(max);

/** `POST /compliance-frameworks`: a framework of the tenant, with an empty first draft. */
export const createComplianceFrameworkSchema = z.strictObject({
  id: clientIdSchema.optional(),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(1)
    .max(COMPLIANCE_CODE_MAX_LENGTH)
    .regex(COMPLIANCE_CODE_PATTERN),
  kind: z.enum(COMPLIANCE_FRAMEWORK_KINDS),
  title: text(COMPLIANCE_TITLE_MAX_LENGTH),
});
export type CreateComplianceFrameworkRequest = z.infer<typeof createComplianceFrameworkSchema>;

/** `PATCH /compliance-frameworks/:id`: the title and kind; the code never changes. */
export const updateComplianceFrameworkSchema = z
  .strictObject({
    version,
    kind: z.enum(COMPLIANCE_FRAMEWORK_KINDS).optional(),
    title: text(COMPLIANCE_TITLE_MAX_LENGTH).optional(),
  })
  .refine((value) => value.kind !== undefined || value.title !== undefined, {
    message: 'Change at least one field',
  });
export type UpdateComplianceFrameworkRequest = z.infer<typeof updateComplianceFrameworkSchema>;

export const complianceFrameworkTransitionSchema = z.strictObject({
  action: z.enum(COMPLIANCE_FRAMEWORK_ACTIONS),
  version,
  reason: text(COMPLIANCE_REASON_MAX_LENGTH).optional(),
});
export type ComplianceFrameworkTransitionRequest = z.infer<
  typeof complianceFrameworkTransitionSchema
>;

/** `POST /compliance-frameworks/:id/versions`: a new draft, copied from the latest version. */
export const createComplianceDraftSchema = z.strictObject({ id: clientIdSchema.optional() });
export type CreateComplianceDraftRequest = z.infer<typeof createComplianceDraftSchema>;

/** `PATCH /compliance-frameworks/:id/versions/:versionId`: the whole content of a draft. */
export const updateComplianceDraftSchema = z.strictObject({
  version,
  /** The version's name (e.g. "2026", "rev. B"); may stay empty in a draft. */
  label: z.string().trim().max(COMPLIANCE_LABEL_MAX_LENGTH),
  definition: complianceDefinitionSchema,
});
export type UpdateComplianceDraftRequest = z.infer<typeof updateComplianceDraftSchema>;

export const complianceVersionTransitionSchema = z.strictObject({
  action: z.enum(COMPLIANCE_VERSION_ACTIONS),
  version,
});
export type ComplianceVersionTransitionRequest = z.infer<typeof complianceVersionTransitionSchema>;

export const complianceFrameworkListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(COMPLIANCE_FRAMEWORK_STATUSES).default('ACTIVE'),
  /** Code or title. */
  search: z.string().trim().max(100).optional(),
});
export type ComplianceFrameworkListQuery = z.infer<typeof complianceFrameworkListQuerySchema>;

/** `POST /compliance/sites/:siteId/frameworks`: apply a framework to the site. */
export const applyComplianceFrameworkSchema = z.strictObject({ frameworkId: z.uuid() });
export type ApplyComplianceFrameworkRequest = z.infer<typeof applyComplianceFrameworkSchema>;

/** `POST /compliance/sites/:siteId/frameworks/:frameworkId/withdraw`. */
export const withdrawComplianceFrameworkSchema = z.strictObject({
  reason: text(COMPLIANCE_REASON_MAX_LENGTH),
});
export type WithdrawComplianceFrameworkRequest = z.infer<typeof withdrawComplianceFrameworkSchema>;

/** `POST /compliance/sites/:siteId/assessments`: the state of a requirement on the site. */
export const createComplianceAssessmentSchema = z.strictObject({
  id: clientIdSchema.optional(),
  frameworkId: z.uuid(),
  requirementId: z.uuid(),
  status: z.enum(COMPLIANCE_STATUSES),
  /** A day of the site's calendar, not in the future. */
  assessedOn: calendarDateSchema,
  /** What the assessment rests on (documents seen, observations), or why it does not apply. */
  evidence: text(COMPLIANCE_EVIDENCE_MAX_LENGTH),
  /** A finding of an audit of the same site. */
  auditFindingId: z.uuid().nullable().default(null),
  /** A corrective action of the same site. */
  capaActionId: z.uuid().nullable().default(null),
});
export type CreateComplianceAssessmentRequest = z.input<typeof createComplianceAssessmentSchema>;

export const complianceAssessmentQuerySchema = z.strictObject({
  frameworkId: z.uuid(),
  requirementId: z.uuid(),
});
export type ComplianceAssessmentQuery = z.infer<typeof complianceAssessmentQuerySchema>;

// ------------------------------------------------------------------ views

export interface CompliancePerson {
  id: string;
  email: string;
}

export interface ComplianceSite {
  id: string;
  name: string;
  companyName: string;
  timeZone: string;
}

export interface ComplianceVersionRef {
  id: string;
  number: number;
  label: string;
}

export interface ComplianceFrameworkSummary {
  id: string;
  code: string;
  kind: ComplianceFrameworkKind;
  title: string;
  status: ComplianceFrameworkStatus;
  published: (ComplianceVersionRef & { publishedAt: string; requirements: number }) | null;
  draft: ComplianceVersionRef | null;
  updatedAt: string;
}

export interface ComplianceVersionSummary extends ComplianceVersionRef {
  status: ComplianceVersionStatus;
  createdAt: string;
  createdBy: string;
  publishedAt: string | null;
  retiredAt: string | null;
}

export interface ComplianceFrameworkView extends ComplianceFrameworkSummary {
  createdAt: string;
  createdBy: string;
  archivedAt: string | null;
  version: number;
  /** Newest first. */
  versions: ComplianceVersionSummary[];
  availableActions: ComplianceFrameworkAction[];
}

export interface ComplianceVersionView extends ComplianceVersionSummary {
  frameworkId: string;
  frameworkCode: string;
  frameworkTitle: string;
  definition: ComplianceDefinition;
  /** What publication still needs; empty for a published or retired version. */
  gaps: ComplianceGap[];
  version: number;
  availableActions: ComplianceVersionAction[];
  /** A draft of an active framework. */
  canEdit: boolean;
}

export interface ComplianceFrameworkHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  versionNumber: number | null;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
}

export interface ComplianceAssessmentView {
  id: string;
  requirementId: string;
  /** The clause as written in the version assessed. */
  clause: string;
  status: ComplianceStatus;
  assessedOn: string;
  evidence: string;
  /** The framework version the assessment was made on. */
  versionId: string;
  versionNumber: number;
  auditFinding: { id: string; reference: string } | null;
  capaAction: { id: string; number: string } | null;
  createdBy: CompliancePerson;
  createdAt: string;
}

export interface ComplianceRegisterRequirement extends ComplianceRequirement {
  current: ComplianceAssessmentView | null;
  /** The current assessment was made on an earlier version of the framework. */
  earlierVersion: boolean;
}

export interface ComplianceRegisterFramework {
  framework: {
    id: string;
    code: string;
    kind: ComplianceFrameworkKind;
    title: string;
    archived: boolean;
  };
  /** `null` while the framework has no published version. */
  version: ComplianceVersionRef | null;
  appliedAt: string;
  appliedBy: string;
  requirements: ComplianceRegisterRequirement[];
  summary: ComplianceSummary;
}

/** `GET /compliance/sites/:siteId`: the register of a site. */
export interface ComplianceRegister {
  site: ComplianceSite;
  frameworks: ComplianceRegisterFramework[];
  /** Frameworks the caller may apply: active, published, not applied yet. */
  available: { id: string; code: string; title: string }[];
  /** The caller records assessments and applies frameworks on the site. */
  canAssess: boolean;
}

/** Stable reasons in `details.reason` of the errors of the compliance routes. */
export const COMPLIANCE_ERROR_REASONS = [
  'id_taken',
  'code_taken',
  'stale_version',
  'site_archived',
  'not_editable',
  'draft_exists',
  'not_draft',
  'framework_incomplete',
  'framework_unavailable',
  'already_applied',
  'not_applied',
  'unknown_requirement',
  'date_in_future',
  'invalid_reference',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type ComplianceErrorReason = (typeof COMPLIANCE_ERROR_REASONS)[number];
