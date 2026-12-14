import {
  type EmissionLimitView,
  type EmissionParameterSummary,
  type EmissionPointKind,
  type EmissionPointSummary,
  type EmissionReadingSummary,
  type EmissionResult,
  type EmissionSite,
  emissionInstrumentFlagged,
  type EquipmentCalibrationState,
  type LocalizedLabels,
  type PermissionKey,
  PERMISSIONS,
} from '@qhse/shared';
import type { Actor } from '../auth/access.decorators.js';

export const READ = PERMISSIONS.EMISSION_READ;
export const RECORD = PERMISSIONS.EMISSION_RECORD;
export const MANAGE = PERMISSIONS.EMISSION_MANAGE;
/** A point and its readings are seen by whoever reads, records or manages on its site. */
export const SEES: readonly PermissionKey[] = [READ, RECORD, MANAGE];
/** Audit resource: limits and readings are traced on their point. */
export const POINT_RESOURCE = 'emission_point';

export const toDay = (date: Date) => date.toISOString().slice(0, 10);
export const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** A Prisma decimal, read as the exact text the database holds. */
export interface DecimalValue {
  toString(): string;
}
export const decimal = (value: DecimalValue) => value.toString();
export const optionalDecimal = (value: DecimalValue | null) =>
  value === null ? null : decimal(value);

export const SITE = {
  select: {
    id: true,
    name: true,
    timeZone: true,
    companyId: true,
    archivedAt: true,
    company: { select: { name: true } },
  },
} as const;

export interface SiteRow {
  id: string;
  name: string;
  timeZone: string;
  companyId: string;
  archivedAt: Date | null;
  company: { name: string };
}

export const toSite = (site: SiteRow): EmissionSite => ({
  id: site.id,
  name: site.name,
  timeZone: site.timeZone,
  companyName: site.company.name,
});

export const PARAMETER = { select: { id: true, code: true, labels: true, unit: true } } as const;

export interface ParameterRow {
  id: string;
  code: string;
  labels: unknown;
  unit: string;
}

export const toParameter = (row: ParameterRow): EmissionParameterSummary => ({
  id: row.id,
  code: row.code,
  labels: row.labels as Partial<LocalizedLabels>,
  unit: row.unit,
});

export interface PointRow {
  id: string;
  code: string;
  name: string;
  kind: string;
  description: string | null;
  siteId: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
  site: SiteRow;
}

export const toPointSummary = (row: PointRow): EmissionPointSummary => ({
  id: row.id,
  code: row.code,
  name: row.name,
  kind: row.kind as EmissionPointKind,
  site: toSite(row.site),
  archivedAt: row.archivedAt?.toISOString() ?? null,
});

/** Points whose site the caller covers with one of the permissions. */
export function pointsVisibleTo(actor: Actor, permissions: readonly PermissionKey[]): object {
  return {
    OR: permissions.map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

export const holds = (actor: Actor, site: SiteRow, permission: PermissionKey): boolean =>
  actor.scopeOf(permission).coversSite({ id: site.id, companyId: site.companyId });

export const LIMIT_INCLUDE = {
  parameter: PARAMETER,
  creator: { select: { id: true, email: true } },
} as const;

export interface LimitRow {
  id: string;
  parameterId: string;
  effectiveFrom: Date;
  minValue: DecimalValue | null;
  maxValue: DecimalValue | null;
  origin: string;
  createdAt: Date;
  parameter: ParameterRow;
  creator: { id: string; email: string };
}

/** Limits latest first; the latest effective today for each parameter is in force. */
export function toLimitViews(rows: readonly LimitRow[], today: string): EmissionLimitView[] {
  const inForce = new Map<string, string>();
  for (const row of rows) {
    const day = toDay(row.effectiveFrom);
    if (day > today) continue;
    const current = inForce.get(row.parameterId);
    const currentRow = current ? rows.find((candidate) => candidate.id === current) : undefined;
    if (!currentRow || toDay(currentRow.effectiveFrom) < day) inForce.set(row.parameterId, row.id);
  }
  return [...rows]
    .sort((a, b) =>
      a.effectiveFrom.getTime() === b.effectiveFrom.getTime()
        ? b.createdAt.getTime() - a.createdAt.getTime()
        : b.effectiveFrom.getTime() - a.effectiveFrom.getTime(),
    )
    .map((row) => ({
      id: row.id,
      parameter: toParameter(row.parameter),
      effectiveFrom: toDay(row.effectiveFrom),
      minValue: optionalDecimal(row.minValue),
      maxValue: optionalDecimal(row.maxValue),
      origin: row.origin,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      inForce: inForce.get(row.parameterId) === row.id,
    }));
}

export const READING_SUMMARY_INCLUDE = {
  point: { select: { id: true, code: true, name: true, kind: true, site: SITE } },
  parameter: PARAMETER,
  limit: { select: { id: true, effectiveFrom: true } },
  correction: { select: { id: true, number: true } },
} as const;

export interface ReadingSummaryRow {
  id: string;
  number: string;
  sampledOn: Date;
  value: DecimalValue;
  limitId: string | null;
  limitMin: DecimalValue | null;
  limitMax: DecimalValue | null;
  result: string;
  instrumentState: string | null;
  point: { id: string; code: string; name: string; kind: string; site: SiteRow };
  parameter: ParameterRow;
  limit: { id: string; effectiveFrom: Date } | null;
  correction: { id: string; number: string } | null;
}

export function toReadingSummary(row: ReadingSummaryRow): EmissionReadingSummary {
  const instrumentState = row.instrumentState as EquipmentCalibrationState | null;
  return {
    id: row.id,
    number: row.number,
    point: {
      id: row.point.id,
      code: row.point.code,
      name: row.point.name,
      kind: row.point.kind as EmissionPointKind,
    },
    site: toSite(row.point.site),
    parameter: toParameter(row.parameter),
    sampledOn: toDay(row.sampledOn),
    value: decimal(row.value),
    limit: row.limit
      ? {
          id: row.limit.id,
          effectiveFrom: toDay(row.limit.effectiveFrom),
          minValue: optionalDecimal(row.limitMin),
          maxValue: optionalDecimal(row.limitMax),
        }
      : null,
    result: row.result as EmissionResult,
    instrumentState,
    instrumentFlagged: emissionInstrumentFlagged(instrumentState),
    correctedBy: row.correction,
  };
}
