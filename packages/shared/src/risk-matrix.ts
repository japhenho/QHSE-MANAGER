import { z } from 'zod';
import { type Locale, SUPPORTED_LOCALES } from './locales';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * Risk matrices (lot P2-08): one per place — the whole tenant, or one site — evolving by
 * versions. A version is a draft, then published, then retired; a published version never
 * changes, so an assessment keeps the meaning of the version it was made with (P2-09).
 * On a site, the site's published version applies, otherwise the tenant's.
 *
 * Nothing here is a standard: the content of a matrix is data configured by each tenant.
 */
export const RISK_MATRIX_VERSION_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type RiskMatrixVersionStatus = (typeof RISK_MATRIX_VERSION_STATUSES)[number];

export const RISK_MATRIX_ACTIONS = ['publish', 'retire'] as const;
export type RiskMatrixAction = (typeof RISK_MATRIX_ACTIONS)[number];

/** Compared with the transition table by a test of the API. */
export const RISK_MATRIX_ACTIONS_REQUIRING_REASON: readonly RiskMatrixAction[] = ['retire'];

/** Number of steps of a scale (likelihood or severity). */
export const RISK_SCALE_MIN = 2;
export const RISK_SCALE_MAX = 10;
/** Number of risk levels of a matrix. */
export const RISK_LEVELS_MIN = 2;
export const RISK_LEVELS_MAX = 10;

/** A closed palette: the screen maps each to its own tokens, and always shows the label too. */
export const RISK_LEVEL_COLORS = ['green', 'yellow', 'orange', 'red', 'purple'] as const;
export type RiskLevelColor = (typeof RISK_LEVEL_COLORS)[number];

/** Stable identifier of a level within a version, e.g. "HIGH". */
export const riskLevelCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z][A-Z0-9_]{0,31}$/,
    'must start with a letter, then up to 31 letters, digits or underscores',
  );

/**
 * Labels of a draft: every language present, possibly still empty. Publication requires
 * them all (`riskMatrixGaps`).
 */
const draftLabel = z.string().trim().max(120);
export const draftLabelsSchema = z.strictObject(
  Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, draftLabel])) as Record<
    Locale,
    typeof draftLabel
  >,
);
export type DraftLabels = z.infer<typeof draftLabelsSchema>;

/** One step of a scale. Its rank is its position: the first step is the lowest. */
export const riskScaleStepSchema = z.strictObject({ labels: draftLabelsSchema });
export type RiskScaleStep = z.infer<typeof riskScaleStepSchema>;

const scale = z.array(riskScaleStepSchema).min(RISK_SCALE_MIN).max(RISK_SCALE_MAX);

/** A risk level, from the lowest to the highest in the list. */
export const riskLevelSchema = z.strictObject({
  code: riskLevelCodeSchema,
  labels: draftLabelsSchema,
  color: z.enum(RISK_LEVEL_COLORS),
  /** An assessment at this level cannot be validated without a control measure (P2-09). */
  requiresMeasures: z.boolean(),
});
export type RiskLevel = z.infer<typeof riskLevelSchema>;

/**
 * The content of a version. `grid[l][s]` is the level code of likelihood rank `l + 1` and
 * severity rank `s + 1`, or `null` while the draft leaves it open. A cell holds one code
 * at most: two levels on one cell cannot be written.
 */
export const riskMatrixDefinitionSchema = z
  .strictObject({
    likelihood: scale,
    severity: scale,
    levels: z.array(riskLevelSchema).min(RISK_LEVELS_MIN).max(RISK_LEVELS_MAX),
    grid: z.array(z.array(riskLevelCodeSchema.nullable())),
  })
  .superRefine((value, context) => {
    const codes = value.levels.map((level) => level.code);
    codes.forEach((code, index) => {
      if (codes.indexOf(code) !== index) {
        context.addIssue({ code: 'custom', path: ['levels', index, 'code'], message: 'duplicate' });
      }
    });
    if (value.grid.length !== value.likelihood.length) {
      context.addIssue({
        code: 'custom',
        path: ['grid'],
        message: 'one row per likelihood step',
      });
      return;
    }
    value.grid.forEach((row, l) => {
      if (row.length !== value.severity.length) {
        context.addIssue({
          code: 'custom',
          path: ['grid', l],
          message: 'one cell per severity step',
        });
        return;
      }
      row.forEach((cell, s) => {
        if (cell !== null && !codes.includes(cell)) {
          context.addIssue({ code: 'custom', path: ['grid', l, s], message: 'unknown level' });
        }
      });
    });
  });
export type RiskMatrixDefinition = z.infer<typeof riskMatrixDefinitionSchema>;

/** What a draft still lacks before it can be published. Ranks are 1-based. */
export type RiskMatrixGap =
  | { kind: 'label'; part: 'likelihood' | 'severity' | 'level'; rank: number; locale: Locale }
  | { kind: 'cell'; likelihood: number; severity: number };

/** Empty when the definition can be published: every label written, every cell set. */
export function riskMatrixGaps(definition: RiskMatrixDefinition): RiskMatrixGap[] {
  const gaps: RiskMatrixGap[] = [];
  const labels = (part: 'likelihood' | 'severity' | 'level', items: { labels: DraftLabels }[]) =>
    items.forEach((item, index) => {
      for (const locale of SUPPORTED_LOCALES) {
        if (item.labels[locale].trim() === '') {
          gaps.push({ kind: 'label', part, rank: index + 1, locale });
        }
      }
    });
  labels('likelihood', definition.likelihood);
  labels('severity', definition.severity);
  labels('level', definition.levels);
  definition.grid.forEach((row, l) =>
    row.forEach((cell, s) => {
      if (cell === null) gaps.push({ kind: 'cell', likelihood: l + 1, severity: s + 1 });
    }),
  );
  return gaps;
}

/** The level of a cell, ranks 1-based; `null` for an open cell or ranks out of the grid. */
export function riskLevelOf(
  definition: RiskMatrixDefinition,
  likelihood: number,
  severity: number,
): RiskLevel | null {
  const code = definition.grid[likelihood - 1]?.[severity - 1] ?? null;
  return definition.levels.find((level) => level.code === code) ?? null;
}

/** An empty draft of the given dimensions, every label and cell still to fill. */
export function emptyRiskMatrixDefinition(
  likelihoodSteps: number,
  severitySteps: number,
): RiskMatrixDefinition {
  const blank = () =>
    Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, ''])) as DraftLabels;
  return {
    likelihood: Array.from({ length: likelihoodSteps }, () => ({ labels: blank() })),
    severity: Array.from({ length: severitySteps }, () => ({ labels: blank() })),
    levels: [
      { code: 'LOW', labels: blank(), color: 'green', requiresMeasures: false },
      { code: 'HIGH', labels: blank(), color: 'red', requiresMeasures: true },
    ],
    grid: Array.from({ length: likelihoodSteps }, () =>
      Array.from({ length: severitySteps }, () => null),
    ),
  };
}

/**
 * Which published version applies on a site: the site's own, otherwise the tenant's.
 * `matrices` are the published versions of the tenant's matrix and of this site's.
 */
export function resolveRiskMatrix<T extends { siteId: string | null }>(
  published: readonly T[],
  siteId: string,
): (T & { origin: 'tenant' | 'site' }) | null {
  const own = published.find((entry) => entry.siteId === siteId);
  if (own) return { ...own, origin: 'site' };
  const tenant = published.find((entry) => entry.siteId === null);
  return tenant ? { ...tenant, origin: 'tenant' } : null;
}

/** `POST /risk-matrices`: the matrix of a place, with its first draft. */
export const createRiskMatrixSchema = z.strictObject({
  id: clientIdSchema.optional(),
  /** Without it, the matrix of the whole tenant. */
  siteId: z.uuid().optional(),
  definition: riskMatrixDefinitionSchema,
});
export type CreateRiskMatrixRequest = z.infer<typeof createRiskMatrixSchema>;

/** `POST /risk-matrices/:id/versions`: a new draft, copied from the latest version. */
export const createRiskMatrixDraftSchema = z.strictObject({
  id: clientIdSchema.optional(),
});
export type CreateRiskMatrixDraftRequest = z.infer<typeof createRiskMatrixDraftSchema>;

/** `PATCH /risk-matrices/:id/versions/:versionId`: the whole content of a draft. */
export const updateRiskMatrixDraftSchema = z.strictObject({
  version: z.number().int().min(1),
  definition: riskMatrixDefinitionSchema,
});
export type UpdateRiskMatrixDraftRequest = z.infer<typeof updateRiskMatrixDraftSchema>;

/** `POST /risk-matrices/:id/versions/:versionId/transitions`. */
export const riskMatrixTransitionSchema = z.strictObject({
  action: z.enum(RISK_MATRIX_ACTIONS),
  version: z.number().int().min(1),
  reason: z.string().trim().min(1).max(2000).optional(),
});
export type RiskMatrixTransitionRequest = z.infer<typeof riskMatrixTransitionSchema>;

export const RISK_MATRIX_LEVELS = ['all', 'tenant', 'site'] as const;
export const riskMatrixListQuerySchema = paginationQuerySchema.extend({
  level: z.enum(RISK_MATRIX_LEVELS).default('all'),
});
export type RiskMatrixListQuery = z.infer<typeof riskMatrixListQuerySchema>;

/** `GET /risk-matrices/resolved?siteId=…`. */
export const resolvedRiskMatrixQuerySchema = z.object({ siteId: z.uuid() });

export interface RiskMatrixSite {
  id: string;
  name: string;
  companyName: string;
  /** IANA zone the dates of the site's matrix are shown in. */
  timeZone: string;
}

export interface RiskMatrixVersionRef {
  id: string;
  number: number;
}

export interface RiskMatrixSummary {
  id: string;
  /** `null`: the matrix of the whole tenant. */
  site: RiskMatrixSite | null;
  published: (RiskMatrixVersionRef & { publishedAt: string }) | null;
  draft: RiskMatrixVersionRef | null;
  /** The caller may create drafts, edit them, publish and retire. */
  canManage: boolean;
}

export interface RiskMatrixVersionSummary extends RiskMatrixVersionRef {
  status: RiskMatrixVersionStatus;
  createdAt: string;
  createdBy: string | null;
  publishedAt: string | null;
  retiredAt: string | null;
}

export interface RiskMatrixView extends RiskMatrixSummary {
  createdAt: string;
  versions: RiskMatrixVersionSummary[];
}

export interface RiskMatrixVersionView extends RiskMatrixVersionSummary {
  matrixId: string;
  site: RiskMatrixSite | null;
  definition: RiskMatrixDefinition;
  /** What publication still needs; empty for a published or retired version. */
  gaps: RiskMatrixGap[];
  /** Concurrency version of the row, to send back with a change. */
  version: number;
  availableActions: RiskMatrixAction[];
  /** A draft the caller may change. */
  canEdit: boolean;
}

/**
 * The version that applies on a site, and where it comes from; both `null` when neither
 * the site nor the tenant has a published version.
 */
export type ResolvedRiskMatrix =
  { origin: 'tenant' | 'site'; version: RiskMatrixVersionView } | { origin: null; version: null };

/** Where the caller may create a matrix: the tenant (if it has none yet), sites without one. */
export interface RiskMatrixPlaces {
  tenant: boolean;
  sites: RiskMatrixSite[];
}

/** Stable reasons in `details.reason` of the errors of the risk matrix routes. */
export const RISK_MATRIX_ERROR_REASONS = [
  'id_taken',
  'stale_version',
  'site_archived',
  'outside_scope',
  'matrix_exists',
  'draft_exists',
  'not_draft',
  'matrix_incomplete',
  'transition_not_allowed',
  'transition_forbidden',
  'reason_required',
] as const;
export type RiskMatrixErrorReason = (typeof RISK_MATRIX_ERROR_REASONS)[number];

export interface RiskMatrixHistoryEntry {
  id: string;
  occurredAt: string;
  action: string;
  actorEmail: string | null;
  /** The version the event is about, when it is about one. */
  versionNumber: number | null;
  fromStatus: RiskMatrixVersionStatus | null;
  toStatus: RiskMatrixVersionStatus | null;
  reason: string | null;
}
