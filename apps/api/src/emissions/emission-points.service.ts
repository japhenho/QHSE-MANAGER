import { Injectable } from '@nestjs/common';
import {
  type CreateEmissionLimitRequest,
  type CreateEmissionPointRequest,
  EMISSION_POINT_READINGS_LIMIT,
  type EmissionPointFormOptions,
  type EmissionPointHistoryEntry,
  type EmissionPointListQuery,
  type EmissionPointSummary,
  type EmissionPointView,
  ERROR_CODES,
  type Paginated,
  todayIn,
  type UpdateEmissionPointRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { emissionConflict, emissionNotFound } from './emission-parameters.service.js';
import {
  fromDay,
  holds,
  LIMIT_INCLUDE,
  MANAGE,
  POINT_RESOURCE,
  type PointRow,
  pointsVisibleTo,
  READING_SUMMARY_INCLUDE,
  RECORD,
  SEES,
  SITE,
  type SiteRow,
  toLimitViews,
  toPointSummary,
  toReadingSummary,
  toSite,
} from './emission-views.js';

const UNIQUE_VIOLATION = 'P2002';
const OPTIONS_LIMIT = 500;
const HISTORY_LIMIT = 200;

const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const idTaken = () => emissionConflict('id_taken', 'This identifier is already used');
const stale = () =>
  emissionConflict('stale_version', 'The point was modified meanwhile; reload it');
const archived = () => emissionConflict('point_archived', 'An archived point changes no more');
const codeTaken = () =>
  emissionConflict('point_code_taken', 'Another point of the site has this code');

const POINT_INCLUDE = { site: SITE } as const;

/**
 * Measuring points of emissions and discharges and their limits (lot P4-08, D-18
 * provisional option A). A point belongs to a site: `emission:manage` there creates,
 * edits, archives it and sets its limits; `emission:read`, `emission:record` or
 * `emission:manage` there shows it (404 elsewhere). A limit is recorded once, from a day,
 * with the origin the client relies on; a later limit takes over from its day. Limits and
 * readings are traced in the history of their point.
 */
@Injectable()
export class EmissionPointsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, query: EmissionPointListQuery): Promise<Paginated<EmissionPointSummary>> {
    const search = query.search?.trim();
    const where = {
      AND: [
        pointsVisibleTo(actor, SEES),
        query.siteId ? { siteId: query.siteId } : {},
        query.kind ? { kind: query.kind } : {},
        query.status === 'active'
          ? { archivedAt: null }
          : query.status === 'archived'
            ? { archivedAt: { not: null } }
            : {},
        search
          ? {
              OR: [
                { code: { contains: search, mode: 'insensitive' as const } },
                { name: { contains: search, mode: 'insensitive' as const } },
              ],
            }
          : {},
      ],
    };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.emissionPoint.findMany({
          where,
          include: POINT_INCLUDE,
          orderBy: [{ site: { name: 'asc' } }, { code: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.emissionPoint.count({ where }),
      ]);
      return {
        items: (rows as PointRow[]).map(toPointSummary),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  options(actor: Actor): Promise<EmissionPointFormOptions> {
    const scope = actor.scopeOf(MANAGE);
    if (scope.isEmpty) return Promise.resolve({ sites: [] });
    return this.db.run(async (tx) => {
      const sites: SiteRow[] = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, scope.siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: OPTIONS_LIMIT,
      });
      return { sites: sites.map(toSite) };
    });
  }

  get(actor: Actor, id: string): Promise<EmissionPointView> {
    return this.db.run(async (tx) =>
      this.toView(tx, actor, await this.requireVisible(tx, actor, id)),
    );
  }

  history(actor: Actor, id: string): Promise<EmissionPointHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: POINT_RESOURCE, resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => {
        const metadata = (event.metadata ?? {}) as { fields?: unknown; reference?: unknown };
        return {
          id: event.id,
          occurredAt: event.occurredAt.toISOString(),
          action: event.action,
          actorEmail: event.actor?.email ?? null,
          reference: typeof metadata.reference === 'string' ? metadata.reference : null,
          reason: event.reason,
          changes:
            typeof metadata.fields === 'string' && metadata.fields
              ? metadata.fields.split(',')
              : [],
        };
      });
    });
  }

  create(actor: Actor, input: CreateEmissionPointRequest): Promise<EmissionPointView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.emissionPoint.findUnique({
          where: { id: input.id },
          include: POINT_INCLUDE,
        });
        if (existing) {
          // A retried creation (lost answer) gives the same point back to its author.
          if (
            existing.createdBy !== actor.userId ||
            existing.siteId !== input.siteId ||
            existing.code !== input.code
          ) {
            throw idTaken();
          }
          return this.toView(tx, actor, existing);
        }
      }
      const site = await tx.site.findFirst({
        where: { AND: [{ id: input.siteId }, actor.scopeOf(MANAGE).siteFilter()] },
        select: SITE.select,
      });
      if (!site) throw emissionNotFound('Site');
      if (site.archivedAt !== null) {
        throw emissionConflict('site_archived', 'An archived site takes no new point');
      }
      if (await tx.emissionPoint.findFirst({ where: { siteId: site.id, code: input.code } })) {
        throw codeTaken();
      }
      const id = input.id ?? uuidv7();
      try {
        await tx.emissionPoint.create({
          data: {
            id,
            tenantId: actor.tenantId,
            siteId: site.id,
            code: input.code,
            name: input.name,
            kind: input.kind,
            description: input.description ?? null,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw codeTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'emission_point.created',
        resource: { type: POINT_RESOURCE, id },
        metadata: { code: input.code, kind: input.kind, siteId: site.id },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  update(actor: Actor, id: string, input: UpdateEmissionPointRequest): Promise<EmissionPointView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.archivedAt !== null) throw archived();
      if (row.version !== input.version) throw stale();
      const data: { name?: string; kind?: string; description?: string | null } = {};
      if (input.name !== undefined && input.name !== row.name) data.name = input.name;
      if (input.kind !== undefined && input.kind !== row.kind) data.kind = input.kind;
      if (input.description !== undefined && (input.description ?? null) !== row.description) {
        data.description = input.description ?? null;
      }
      if (Object.keys(data).length === 0) return this.toView(tx, actor, row);
      const { count } = await tx.emissionPoint.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'emission_point.updated',
        resource: { type: POINT_RESOURCE, id },
        metadata: { code: row.code, fields: Object.keys(data).join(',') },
      });
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  archive(actor: Actor, id: string): Promise<EmissionPointView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<EmissionPointView> {
    return this.setArchived(actor, id, false);
  }

  /** A limit from a day, recorded once; a later one takes over from its own day. */
  addLimit(
    actor: Actor,
    id: string,
    input: CreateEmissionLimitRequest,
  ): Promise<EmissionPointView> {
    return this.db.run(async (tx) => {
      const point = await this.requireManaged(tx, actor, id);
      if (input.id) {
        const existing = await tx.emissionLimit.findUnique({ where: { id: input.id } });
        if (existing) {
          if (
            existing.createdBy !== actor.userId ||
            existing.pointId !== id ||
            existing.parameterId !== input.parameterId
          ) {
            throw idTaken();
          }
          return this.toView(tx, actor, point);
        }
      }
      if (point.archivedAt !== null) throw archived();
      const parameter = await tx.emissionParameter.findUnique({
        where: { id: input.parameterId },
        select: { id: true, code: true, archivedAt: true },
      });
      if (!parameter) throw emissionNotFound('Emission parameter');
      if (parameter.archivedAt !== null) {
        throw emissionConflict('parameter_archived', 'An archived parameter takes no limit');
      }
      const dateTaken = () =>
        emissionConflict(
          'limit_date_taken',
          'A limit of this parameter already starts that day; record a later one',
        );
      const effectiveFrom = fromDay(input.effectiveFrom);
      if (
        await tx.emissionLimit.findFirst({
          where: { pointId: id, parameterId: parameter.id, effectiveFrom },
          select: { id: true },
        })
      ) {
        throw dateTaken();
      }
      const limitId = input.id ?? uuidv7();
      try {
        await tx.emissionLimit.create({
          data: {
            id: limitId,
            tenantId: actor.tenantId,
            pointId: id,
            parameterId: parameter.id,
            effectiveFrom,
            minValue: input.minValue ?? null,
            maxValue: input.maxValue ?? null,
            origin: input.origin,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw dateTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'emission_point.limit_added',
        resource: { type: POINT_RESOURCE, id },
        metadata: {
          code: point.code,
          limitId,
          reference: `${parameter.code} ${input.effectiveFrom}`,
          parameterId: parameter.id,
          effectiveFrom: input.effectiveFrom,
          ...(input.minValue ? { minValue: input.minValue } : {}),
          ...(input.maxValue ? { maxValue: input.maxValue } : {}),
        },
      });
      return this.toView(tx, actor, point);
    });
  }

  // -------------------------------------------------------------- helpers

  private setArchived(actor: Actor, id: string, archive: boolean): Promise<EmissionPointView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if ((row.archivedAt !== null) !== archive) {
        await tx.emissionPoint.update({
          where: { id },
          data: archive
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archive ? 'emission_point.archived' : 'emission_point.restored',
          resource: { type: POINT_RESOURCE, id },
          transition: archive
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return this.toView(tx, actor, await this.requireVisible(tx, actor, id));
    });
  }

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<PointRow> {
    const row = await tx.emissionPoint.findFirst({
      where: { AND: [{ id }, pointsVisibleTo(actor, SEES)] },
      include: POINT_INCLUDE,
    });
    if (!row) throw emissionNotFound('Emission point');
    return row;
  }

  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string): Promise<PointRow> {
    const row = await this.requireVisible(tx, actor, id);
    // Visible but without the permission on its site: forbidden. Not visible: 404.
    if (!holds(actor, row.site, MANAGE)) throw outsideScope();
    return row;
  }

  private async toView(
    tx: TenantTransaction,
    actor: Actor,
    row: PointRow,
  ): Promise<EmissionPointView> {
    const today = todayIn(row.site.timeZone, this.clock.now());
    const [limits, readings] = await Promise.all([
      tx.emissionLimit.findMany({ where: { pointId: row.id }, include: LIMIT_INCLUDE }),
      tx.emissionReading.findMany({
        where: { pointId: row.id },
        include: READING_SUMMARY_INCLUDE,
        orderBy: [{ sampledOn: 'desc' }, { number: 'desc' }],
        take: EMISSION_POINT_READINGS_LIMIT,
      }),
    ]);
    const active = row.archivedAt === null;
    return {
      ...toPointSummary(row),
      description: row.description,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      today,
      limits: toLimitViews(limits, today),
      readings: readings.map(toReadingSummary),
      canManage: holds(actor, row.site, MANAGE),
      canRecord: active && row.site.archivedAt === null && holds(actor, row.site, RECORD),
    };
  }
}
