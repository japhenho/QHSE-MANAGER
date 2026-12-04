import { z } from 'zod';
import { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES } from './locales';
import { clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * Incident classification referential (lot P2-01): event types and severity levels,
 * configured by each tenant, for the whole tenant or for one site. They are data: no
 * business code depends on a particular value. One severity scale serves both the
 * actual and the potential severity of an event.
 */
export const INCIDENT_CLASSIFICATION_KINDS = ['EVENT_TYPE', 'SEVERITY'] as const;
export type IncidentClassificationKind = (typeof INCIDENT_CLASSIFICATION_KINDS)[number];

/** Stable identifier of a value within its kind, e.g. "NEAR_MISS". Never changes. */
export const classificationCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z][A-Z0-9_]{1,31}$/,
    'must start with a letter, then 1 to 31 letters, digits or underscores',
  );

/** Display order; for severities, a higher rank is more severe. */
export const classificationRankSchema = z.number().int().min(1).max(999);

const label = z.string().trim().min(1).max(120);

/** A label in every supported language: a missing language is refused, field by field. */
export const localizedLabelsSchema = z.strictObject(
  Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, label])) as Record<
    Locale,
    typeof label
  >,
);
export type LocalizedLabels = z.infer<typeof localizedLabelsSchema>;

/** `POST /incident-classification/values`. Without `siteId`, the value is for the whole tenant. */
export const createClassificationValueSchema = z.strictObject({
  id: clientIdSchema.optional(),
  kind: z.enum(INCIDENT_CLASSIFICATION_KINDS),
  code: classificationCodeSchema,
  labels: localizedLabelsSchema,
  rank: classificationRankSchema,
  /** A site value with the code of a tenant value replaces it on that site. */
  siteId: z.uuid().optional(),
});
export type CreateClassificationValueRequest = z.infer<typeof createClassificationValueSchema>;

/** Kind, code and level are immutable: only labels and rank change. */
export const updateClassificationValueSchema = z
  .strictObject({
    version: z.number().int().min(1),
    labels: localizedLabelsSchema.optional(),
    rank: classificationRankSchema.optional(),
  })
  .refine((value) => value.labels !== undefined || value.rank !== undefined, {
    message: 'Nothing to change',
  });
export type UpdateClassificationValueRequest = z.infer<typeof updateClassificationValueSchema>;

export const ACTIVE_FILTERS = ['active', 'inactive', 'all'] as const;
export type ActiveFilter = (typeof ACTIVE_FILTERS)[number];

/** Which values a list returns: the tenant's, the sites', or both. */
export const CLASSIFICATION_LEVELS = ['all', 'tenant', 'site'] as const;
export type ClassificationLevel = (typeof CLASSIFICATION_LEVELS)[number];

export const classificationValueListQuerySchema = paginationQuerySchema.extend({
  kind: z.enum(INCIDENT_CLASSIFICATION_KINDS).optional(),
  level: z.enum(CLASSIFICATION_LEVELS).default('all'),
  /** Values of this site only (implies the site level). */
  siteId: z.uuid().optional(),
  status: z.enum(ACTIVE_FILTERS).default('active'),
});
export type ClassificationValueListQuery = z.infer<typeof classificationValueListQuerySchema>;

/** `GET /incident-classification/resolved`: the values that apply on a site. */
export const resolvedClassificationQuerySchema = z.object({
  /** Without a site: the values of the whole tenant. */
  siteId: z.uuid().optional(),
  kind: z.enum(INCIDENT_CLASSIFICATION_KINDS).optional(),
});
export type ResolvedClassificationQuery = z.infer<typeof resolvedClassificationQuerySchema>;

export interface ClassificationValueView {
  id: string;
  kind: IncidentClassificationKind;
  code: string;
  /** May lack a language added to the platform after the value was written. */
  labels: Partial<LocalizedLabels>;
  rank: number;
  /** Null for a value of the whole tenant. */
  siteId: string | null;
  siteName: string | null;
  active: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  deactivatedAt: string | null;
}

/** A value as it applies on a site: the site's own value wins over the tenant's. */
export interface ResolvedClassificationValue {
  id: string;
  kind: IncidentClassificationKind;
  code: string;
  labels: Partial<LocalizedLabels>;
  rank: number;
  origin: 'tenant' | 'site';
}

/** Stable reasons carried in `details.reason` of classification errors. */
export const CLASSIFICATION_ERROR_REASONS = [
  'code_taken',
  'id_taken',
  'stale_version',
  'site_archived',
  'outside_scope',
] as const;
export type ClassificationErrorReason = (typeof CLASSIFICATION_ERROR_REASONS)[number];

/** The label to show in `locale`, else in the default language, else the code. */
export function classificationLabel(
  value: { code: string; labels: Partial<LocalizedLabels> },
  locale: string,
): string {
  const labels: Partial<Record<string, string>> = value.labels;
  return labels[locale] ?? labels[DEFAULT_LOCALE] ?? value.code;
}

/**
 * Resolution on a site (P2-01): for each kind and code, the site's value if it exists —
 * active or not — else the tenant's. Inactive values are then left out. Sorted by kind,
 * rank, code. Pure: the server and the tests share it.
 */
export function resolveClassification<
  T extends {
    kind: IncidentClassificationKind;
    code: string;
    rank: number;
    siteId: string | null;
    active: boolean;
  },
>(values: readonly T[], siteId: string | null): T[] {
  const chosen = new Map<string, T>();
  for (const value of values) {
    if (value.siteId !== null && value.siteId !== siteId) continue;
    const key = `${value.kind}:${value.code}`;
    const current = chosen.get(key);
    if (!current || (current.siteId === null && value.siteId !== null)) chosen.set(key, value);
  }
  return [...chosen.values()]
    .filter((value) => value.active)
    .sort(
      (a, b) =>
        INCIDENT_CLASSIFICATION_KINDS.indexOf(a.kind) -
          INCIDENT_CLASSIFICATION_KINDS.indexOf(b.kind) ||
        a.rank - b.rank ||
        a.code.localeCompare(b.code),
    );
}
