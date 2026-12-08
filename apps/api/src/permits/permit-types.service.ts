import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreatePermitTypeDraftRequest,
  type CreatePermitTypeRequest,
  ERROR_CODES,
  type LocalizedLabels,
  localizedLabelsSchema,
  type Paginated,
  PERMISSIONS,
  type PermitTypeDefinition,
  permitTypeDefinitionSchema,
  type PermitTypeErrorReason,
  permitTypeGaps,
  type PermitTypeHistoryEntry,
  type PermitTypeListQuery,
  type PermitTypeOptions,
  type PermitTypePlaces,
  type PermitTypeReferences,
  type PermitTypeSite,
  type PermitTypeStatus,
  type PermitTypeSummary,
  type PermitTypeTransitionRequest,
  type PermitTypeVersionReferences,
  type PermitTypeVersionStatus,
  type PermitTypeVersionSummary,
  type PermitTypeVersionTransitionRequest,
  type PermitTypeVersionView,
  type PermitTypeView,
  type ResolvedPermitType,
  resolvePermitTypes,
  type UpdatePermitTypeDraftRequest,
  type UpdatePermitTypeRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { ChecklistsService } from '../checklists/checklists.service.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { QualificationTypesService } from '../qualifications/qualification-types.service.js';
import type { AccessScope } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { PERMIT_TYPE_VERSION_WORKFLOW, PERMIT_TYPE_WORKFLOW } from './permit-type.workflow.js';

const READ = PERMISSIONS.PERMIT_TYPE_READ;
const MANAGE = PERMISSIONS.PERMIT_TYPE_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const HISTORY_LIMIT = 500;
const SITE_LIMIT = 500;
const RESOURCE = 'permit_type';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: PermitTypeErrorReason,
  message: string,
  status: HttpStatus.CONFLICT | HttpStatus.FORBIDDEN = HttpStatus.CONFLICT,
  extra: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT ? ERROR_CODES.CONFLICT : ERROR_CODES.FORBIDDEN,
    message,
    { status, details: { reason, ...extra } },
  );
const forbidden = () =>
  new AppException(
    ERROR_CODES.FORBIDDEN,
    'Changing this permit type needs permit-type:manage on its place',
  );
const idTaken = () => failure('id_taken', 'This identifier is already used');
const codeTaken = () => failure('code_taken', 'This code is already used at this place');
const stale = () => failure('stale_version', 'The record was modified meanwhile; reload it');
const archived = () => failure('not_editable', 'The permit type is archived');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

const SITE = {
  select: {
    id: true,
    name: true,
    companyId: true,
    timeZone: true,
    company: { select: { name: true } },
  },
} as const;
const VERSION_SUMMARY = {
  id: true,
  number: true,
  status: true,
  createdAt: true,
  publishedAt: true,
  retiredAt: true,
  creator: { select: { email: true } },
} as const;
const TYPE_INCLUDE = {
  site: SITE,
  creator: { select: { email: true } },
  versions: { select: VERSION_SUMMARY, orderBy: { number: 'desc' as const } },
} as const;
const OPEN_STATUSES: PermitTypeVersionStatus[] = ['DRAFT', 'PUBLISHED'];
const LIST_INCLUDE = {
  site: SITE,
  versions: {
    where: { status: { in: OPEN_STATUSES } },
    select: { id: true, number: true, status: true, publishedAt: true },
  },
} as const;
const VERSION_INCLUDE = {
  creator: { select: { email: true } },
  type: {
    select: { id: true, code: true, title: true, status: true, siteId: true, site: SITE },
  },
} as const;

interface SiteRow {
  id: string;
  name: string;
  companyId: string;
  timeZone: string;
  company: { name: string };
}

interface Placed {
  siteId: string | null;
  site: SiteRow | null;
}

interface VersionSummaryRow {
  id: string;
  number: number;
  status: PermitTypeVersionStatus;
  createdAt: Date;
  publishedAt: Date | null;
  retiredAt: Date | null;
  creator: { email: string };
}

interface TypeBase extends Placed {
  id: string;
  code: string;
  title: unknown;
  status: PermitTypeStatus;
  updatedAt: Date;
}

interface TypeRow extends TypeBase {
  createdAt: Date;
  archivedAt: Date | null;
  version: number;
  creator: { email: string };
  versions: VersionSummaryRow[];
}

interface ListRow extends TypeBase {
  versions: {
    id: string;
    number: number;
    status: PermitTypeVersionStatus;
    publishedAt: Date | null;
  }[];
}

interface VersionRow extends VersionSummaryRow {
  typeId: string;
  definition: unknown;
  version: number;
  type: { id: string; code: string; title: unknown; status: PermitTypeStatus } & Placed;
}

const siteView = (site: SiteRow | null): PermitTypeSite | null =>
  site && { id: site.id, name: site.name, companyName: site.company.name, timeZone: site.timeZone };

const summaryOf = (row: VersionSummaryRow): PermitTypeVersionSummary => ({
  id: row.id,
  number: row.number,
  status: row.status,
  createdAt: row.createdAt.toISOString(),
  createdBy: row.creator.email,
  publishedAt: row.publishedAt?.toISOString() ?? null,
  retiredAt: row.retiredAt?.toISOString() ?? null,
});

/** A type of the tenant is read from anywhere (it applies everywhere); a site's, on the site. */
function visibleTo(scope: AccessScope): object {
  if (scope.tenantWide) return {};
  return { OR: [{ siteId: null }, { site: { is: scope.siteFilter() } }] };
}

/** A type of the tenant needs the permission on the whole tenant; a site's, on the site. */
function covers(scope: AccessScope, type: Placed): boolean {
  if (type.siteId === null || type.site === null) return scope.tenantWide;
  return scope.coversSite({ id: type.site.id, companyId: type.site.companyId });
}

/** Stored content, read back through the shared schemas: what was written was validated. */
const definitionOf = (value: unknown): PermitTypeDefinition =>
  permitTypeDefinitionSchema.parse(value);
const titleOf = (value: unknown): LocalizedLabels => localizedLabelsSchema.parse(value);

/**
 * Permit types (lot P3-05): of the whole tenant or of one site, known by a code, each
 * evolving by versions. Only a draft changes; publishing it retires the version published
 * before, in the same unit of work; a published or retired version never changes (trigger)
 * and nothing is deleted, so a permit (P3-06) always finds the conditions it was requested
 * under. Qualification types and checklist templates are read through their services.
 */
@Injectable()
export class PermitTypesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly qualificationTypes: QualificationTypesService,
    private readonly checklists: ChecklistsService,
  ) {}

  list(actor: Actor, query: PermitTypeListQuery): Promise<Paginated<PermitTypeSummary>> {
    const level =
      query.level === 'tenant'
        ? { siteId: null }
        : query.level === 'site'
          ? { siteId: { not: null } }
          : {};
    const search = query.search
      ? {
          OR: [
            { code: { contains: query.search, mode: 'insensitive' as const } },
            { title: { path: ['fr'], string_contains: query.search } },
            { title: { path: ['en'], string_contains: query.search } },
          ],
        }
      : {};
    const where = {
      AND: [visibleTo(actor.scopeOf(READ)), level, search, { status: query.status }],
    };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.permitType.findMany({
          where,
          include: LIST_INCLUDE,
          orderBy: [{ code: 'asc' }, { siteId: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.permitType.count({ where }),
      ]);
      return {
        items: rows.map((row) => this.toSummary(actor, row)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /** Where the caller may create a type: the tenant (permission on it all), active sites. */
  places(actor: Actor): Promise<PermitTypePlaces> {
    const scope = actor.scopeOf(MANAGE);
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, scope.siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      return {
        tenant: scope.tenantWide,
        sites: sites.map((site) => siteView(site) as PermitTypeSite),
      };
    });
  }

  /**
   * What a draft of a place may refer to: the active qualification types, the checklist
   * templates published there (the tenant's, and the site's for a type of a site).
   */
  options(actor: Actor, siteId: string | undefined): Promise<PermitTypeOptions> {
    const scope = actor.scopeOf(MANAGE);
    return this.db.run(async (tx) => {
      if (siteId) {
        const site = await tx.site.findFirst({ where: { id: siteId }, select: SITE.select });
        if (!site || !scope.coversSite(site)) throw notFound('Site');
      } else if (!scope.tenantWide) {
        throw failure(
          'outside_scope',
          'A type of the whole tenant needs the permission on the whole tenant',
          HttpStatus.FORBIDDEN,
        );
      }
      const [types, checklists] = await Promise.all([
        this.qualificationTypes.active(),
        this.checklists.publishedForSite(siteId ?? null),
      ]);
      return {
        qualificationTypes: types.map((type) => ({
          id: type.id,
          code: type.code,
          labels: type.labels,
        })),
        checklists: checklists.map((checklist) => ({
          id: checklist.id,
          number: checklist.number,
          title: checklist.title,
        })),
      };
    });
  }

  /**
   * The types offered on a site, each with its published version: the site's own type of a
   * code replaces the tenant's, whatever its state (`resolvePermitTypes`); then only active
   * types with a published version are kept.
   */
  resolved(actor: Actor, siteId: string): Promise<ResolvedPermitType[]> {
    return this.db.run(async (tx) => {
      const site = await tx.site.findFirst({ where: { id: siteId }, select: SITE.select });
      if (!site || !actor.scopeOf(READ).coversSite(site)) throw notFound('Site');
      return this.resolvedOn(tx, siteId);
    });
  }

  /**
   * For permits (P3-06): the types offered on a site, without checking the caller's
   * permission on permit types, which the permit module checks with its own.
   */
  resolvedForSite(siteId: string): Promise<ResolvedPermitType[]> {
    return this.db.run((tx) => this.resolvedOn(tx, siteId));
  }

  get(actor: Actor, id: string): Promise<PermitTypeView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  getVersion(actor: Actor, typeId: string, versionId: string): Promise<PermitTypeVersionView> {
    return this.db.run(async (tx) =>
      this.toVersionView(actor, await this.requireVersion(tx, actor, typeId, versionId)),
    );
  }

  history(actor: Actor, id: string): Promise<PermitTypeHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: RESOURCE, resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => {
        const metadata = (event.metadata ?? {}) as Record<string, unknown>;
        return {
          id: event.id,
          occurredAt: event.occurredAt.toISOString(),
          action: event.action,
          actorEmail: event.actor?.email ?? null,
          versionNumber: typeof metadata.versionNumber === 'number' ? metadata.versionNumber : null,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          reason: event.reason,
        };
      });
    });
  }

  /** A type of a place, with its first draft (version 1). */
  create(actor: Actor, input: CreatePermitTypeRequest): Promise<PermitTypeView> {
    const { id: clientId } = input;
    const scope = actor.scopeOf(MANAGE);
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.permitType.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same type back to its author.
          if (existing.createdBy !== actor.userId) throw idTaken();
          return this.toView(actor, await this.requireVisible(tx, actor, existing.id));
        }
      }
      if (input.siteId) {
        const site = await tx.site.findFirst({
          where: { id: input.siteId },
          select: { ...SITE.select, archivedAt: true },
        });
        if (!site || !scope.coversSite(site)) throw notFound('Site');
        if (site.archivedAt !== null) throw failure('site_archived', 'The site is archived');
      } else if (!scope.tenantWide) {
        throw failure(
          'outside_scope',
          'A type of the whole tenant needs the permission on the whole tenant',
          HttpStatus.FORBIDDEN,
        );
      }
      const siteId = input.siteId ?? null;
      const taken = await tx.permitType.findFirst({
        where: { code: input.code, siteId },
        select: { id: true },
      });
      if (taken) throw codeTaken();
      const id = clientId ?? uuidv7();
      const versionId = uuidv7();
      try {
        await tx.permitType.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            siteId,
            title: input.title,
            createdBy: actor.userId,
          },
        });
        await tx.permitTypeVersion.create({
          data: {
            id: versionId,
            tenantId: actor.tenantId,
            typeId: id,
            number: 1,
            definition: input.definition,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // A code taken meanwhile, or an identifier used in another tenant, invisible here.
        if (isUniqueViolation(error)) {
          const now = await tx.permitType.findFirst({
            where: { code: input.code, siteId },
            select: { id: true },
          });
          throw now ? codeTaken() : idTaken();
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'permit_type.created',
        resource: { type: RESOURCE, id },
        metadata: { code: input.code, siteId, versionId, versionNumber: 1 },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Renames a type, with the version that was read. */
  update(actor: Actor, id: string, input: UpdatePermitTypeRequest): Promise<PermitTypeView> {
    return this.db.run(async (tx) => {
      const type = await this.requireManaged(tx, actor, id);
      if (type.status !== 'ACTIVE') throw archived();
      if (type.version !== input.version) throw stale();
      if (JSON.stringify(titleOf(type.title)) === JSON.stringify(input.title)) {
        return this.toView(actor, type);
      }
      const { count } = await tx.permitType.updateMany({
        where: { id, version: input.version, status: 'ACTIVE' },
        data: { title: input.title, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'permit_type.updated',
        resource: { type: RESOURCE, id },
        metadata: { fields: ['title'] },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Archives (reason) or restores a type. */
  transition(
    actor: Actor,
    id: string,
    input: PermitTypeTransitionRequest,
  ): Promise<PermitTypeView> {
    return this.db.run(async (tx) => {
      const type = await this.requireVisible(tx, actor, id);
      const rule = PERMIT_TYPE_WORKFLOW.authorize({
        from: type.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => covers(actor.scopeOf(permission), type),
      });
      if (type.version !== input.version) throw stale();
      const { count } = await tx.permitType.updateMany({
        where: { id, version: input.version, status: type.status },
        data: {
          status: rule.to,
          archivedAt: rule.to === 'ARCHIVED' ? this.clock.now() : null,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        PERMIT_TYPE_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** A new draft, copied from the published version, or from the latest one. */
  createDraft(
    actor: Actor,
    typeId: string,
    input: CreatePermitTypeDraftRequest,
  ): Promise<PermitTypeVersionView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      const type = await this.requireManaged(tx, actor, typeId);
      if (clientId) {
        const existing = await tx.permitTypeVersion.findUnique({ where: { id: clientId } });
        if (existing) {
          if (existing.createdBy !== actor.userId || existing.typeId !== typeId) throw idTaken();
          return this.toVersionView(
            actor,
            await this.requireVersion(tx, actor, typeId, existing.id),
          );
        }
      }
      if (type.status !== 'ACTIVE') throw archived();
      if (type.versions.some((version) => version.status === 'DRAFT')) {
        throw failure('draft_exists', 'The permit type already has a draft');
      }
      const base =
        type.versions.find((version) => version.status === 'PUBLISHED') ?? type.versions[0];
      if (!base) throw new Error(`Permit type ${typeId} has no version`);
      const source = await tx.permitTypeVersion.findUniqueOrThrow({
        where: { id: base.id },
        select: { definition: true },
      });
      // Bumping the type serialises the numbering of its versions.
      await tx.permitType.update({
        where: { id: typeId },
        data: { version: { increment: 1 } },
        select: { id: true },
      });
      const number = Math.max(...type.versions.map((version) => version.number)) + 1;
      const id = clientId ?? uuidv7();
      try {
        await tx.permitTypeVersion.create({
          data: {
            id,
            tenantId: actor.tenantId,
            typeId,
            number,
            definition: definitionOf(source.definition),
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw clientId
            ? idTaken()
            : failure('draft_exists', 'The permit type already has a draft');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'permit_type.draft_created',
        resource: { type: RESOURCE, id: typeId },
        metadata: { versionId: id, versionNumber: number, copiedFrom: base.number },
      });
      return this.toVersionView(actor, await this.requireVersion(tx, actor, typeId, id));
    });
  }

  /** Replaces the content of a draft, with the version that was read. */
  updateDraft(
    actor: Actor,
    typeId: string,
    versionId: string,
    input: UpdatePermitTypeDraftRequest,
  ): Promise<PermitTypeVersionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVersion(tx, actor, typeId, versionId);
      if (!covers(actor.scopeOf(MANAGE), row.type)) throw forbidden();
      if (row.type.status !== 'ACTIVE') throw archived();
      if (row.status !== 'DRAFT') throw failure('not_draft', 'Only a draft can change');
      if (row.version !== input.version) throw stale();
      const { count } = await tx.permitTypeVersion.updateMany({
        where: { id: versionId, version: input.version, status: 'DRAFT' },
        data: { definition: input.definition, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'permit_type.draft_updated',
        resource: { type: RESOURCE, id: typeId },
        metadata: {
          versionId,
          versionNumber: row.number,
          approvalSteps: input.definition.approvals.steps.length,
          qualificationTypes: input.definition.qualificationTypeIds.length,
        },
      });
      return this.toVersionView(actor, await this.requireVersion(tx, actor, typeId, versionId));
    });
  }

  /** Publishes a draft (retiring the version published before) or retires a version. */
  transitionVersion(
    actor: Actor,
    typeId: string,
    versionId: string,
    input: PermitTypeVersionTransitionRequest,
  ): Promise<PermitTypeVersionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVersion(tx, actor, typeId, versionId);
      const rule = PERMIT_TYPE_VERSION_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => covers(actor.scopeOf(permission), row.type),
      });
      if (row.version !== input.version) throw stale();
      const now = this.clock.now();

      if (input.action === 'publish') {
        if (row.type.status !== 'ACTIVE') throw archived();
        const definition = definitionOf(row.definition);
        const gaps = permitTypeGaps(
          definition,
          await this.referencesOf(definition, row.type.siteId),
        );
        if (gaps.length > 0) {
          throw failure(
            'permit_type_incomplete',
            'The draft is not complete',
            HttpStatus.CONFLICT,
            { gaps },
          );
        }
        // The version published until now is retired first: one published version at most.
        const previous = await tx.permitTypeVersion.findFirst({
          where: { typeId, status: 'PUBLISHED' },
          select: { id: true, number: true },
        });
        if (previous) {
          await tx.permitTypeVersion.update({
            where: { id: previous.id },
            data: { status: 'RETIRED', retiredAt: now, version: { increment: 1 } },
          });
          await this.audit.record(tx, {
            action: 'permit_type.version_retired',
            resource: { type: RESOURCE, id: typeId },
            transition: { from: 'PUBLISHED', to: 'RETIRED' },
            metadata: {
              action: 'superseded',
              versionId: previous.id,
              versionNumber: previous.number,
              supersededBy: row.number,
            },
          });
        }
      }

      const { count } = await tx.permitTypeVersion.updateMany({
        where: { id: versionId, version: input.version, status: row.status },
        data: {
          status: rule.to,
          ...(input.action === 'publish'
            ? { publishedAt: now, publishedBy: actor.userId }
            : { retiredAt: now }),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        PERMIT_TYPE_VERSION_WORKFLOW.auditEntry(
          rule,
          { type: RESOURCE, id: typeId },
          input.reason,
          { versionId, versionNumber: row.number },
        ),
      );
      return this.toVersionView(actor, await this.requireVersion(tx, actor, typeId, versionId));
    });
  }

  // ---------------------------------------------------------------- reading

  private async resolvedOn(tx: TenantTransaction, siteId: string): Promise<ResolvedPermitType[]> {
    const rows = await tx.permitType.findMany({
      where: { OR: [{ siteId: null }, { siteId }] },
      select: {
        id: true,
        code: true,
        title: true,
        status: true,
        siteId: true,
        versions: {
          where: { status: 'PUBLISHED' },
          select: { id: true, number: true, definition: true },
        },
      },
      take: SITE_LIMIT,
    });
    return resolvePermitTypes(rows, siteId).flatMap((row) => {
      const published = row.versions[0];
      if (row.status !== 'ACTIVE' || !published) return [];
      return [
        {
          id: row.id,
          code: row.code,
          title: titleOf(row.title),
          siteId: row.siteId,
          versionId: published.id,
          versionNumber: published.number,
          definition: definitionOf(published.definition),
        },
      ];
    });
  }

  /** Which references of a definition are usable at the type's place. */
  private async referencesOf(
    definition: PermitTypeDefinition,
    siteId: string | null,
  ): Promise<PermitTypeReferences> {
    const [types, checklist] = await Promise.all([
      this.qualificationTypes.describe(definition.qualificationTypeIds),
      definition.checklistTemplateId === null
        ? Promise.resolve(null)
        : this.checklists.publishedOn(definition.checklistTemplateId, siteId),
    ]);
    return {
      usableQualificationTypeIds: new Set(
        [...types.values()].filter((type) => !type.archived).map((type) => type.id),
      ),
      checklistUsable: checklist !== null,
    };
  }

  private async describedReferences(
    definition: PermitTypeDefinition,
  ): Promise<PermitTypeVersionReferences> {
    const [types, checklists] = await Promise.all([
      this.qualificationTypes.describe(definition.qualificationTypeIds),
      definition.checklistTemplateId === null
        ? Promise.resolve(new Map<string, { id: string; number: string; title: LocalizedLabels }>())
        : this.checklists.references([definition.checklistTemplateId]),
    ]);
    const checklist =
      definition.checklistTemplateId === null
        ? null
        : (checklists.get(definition.checklistTemplateId) ?? null);
    return {
      qualificationTypes: definition.qualificationTypeIds.flatMap((id) => {
        const type = types.get(id);
        return type
          ? [{ id: type.id, code: type.code, labels: type.labels, archived: type.archived }]
          : [];
      }),
      checklist: checklist && {
        id: checklist.id,
        number: checklist.number,
        title: checklist.title,
      },
    };
  }

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<TypeRow> {
    const row = await tx.permitType.findFirst({
      where: { AND: [{ id }, visibleTo(actor.scopeOf(READ))] },
      include: TYPE_INCLUDE,
    });
    if (!row) throw notFound('Permit type');
    return row;
  }

  /** A type the caller sees (404 otherwise) and manages (403 otherwise). */
  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string) {
    const row = await this.requireVisible(tx, actor, id);
    if (!covers(actor.scopeOf(MANAGE), row)) throw forbidden();
    return row;
  }

  private async requireVersion(
    tx: TenantTransaction,
    actor: Actor,
    typeId: string,
    versionId: string,
  ): Promise<VersionRow> {
    const row = await tx.permitTypeVersion.findFirst({
      where: { id: versionId, typeId, type: visibleTo(actor.scopeOf(READ)) },
      include: VERSION_INCLUDE,
    });
    if (!row) throw notFound('Permit type version');
    return row;
  }

  private toSummary(actor: Actor, row: ListRow): PermitTypeSummary {
    const published = row.versions.find((version) => version.status === 'PUBLISHED');
    const draft = row.versions.find((version) => version.status === 'DRAFT');
    return {
      id: row.id,
      code: row.code,
      title: titleOf(row.title),
      status: row.status,
      site: siteView(row.site),
      published: published?.publishedAt
        ? {
            id: published.id,
            number: published.number,
            publishedAt: published.publishedAt.toISOString(),
          }
        : null,
      draft: draft ? { id: draft.id, number: draft.number } : null,
      updatedAt: row.updatedAt.toISOString(),
      canManage: row.status === 'ACTIVE' && covers(actor.scopeOf(MANAGE), row),
    };
  }

  private toView(actor: Actor, row: TypeRow): PermitTypeView {
    return {
      ...this.toSummary(actor, {
        ...row,
        versions: row.versions.filter((version) => OPEN_STATUSES.includes(version.status)),
      }),
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator.email,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      version: row.version,
      versions: row.versions.map(summaryOf),
      availableActions: PERMIT_TYPE_WORKFLOW.available(row.status, {}, (permission) =>
        covers(actor.scopeOf(permission), row),
      ),
    };
  }

  private async toVersionView(actor: Actor, row: VersionRow): Promise<PermitTypeVersionView> {
    const definition = definitionOf(row.definition);
    const [references, usable] = await Promise.all([
      this.describedReferences(definition),
      row.status === 'DRAFT'
        ? this.referencesOf(definition, row.type.siteId)
        : Promise.resolve(undefined),
    ]);
    const gaps = usable ? permitTypeGaps(definition, usable) : [];
    const active = row.type.status === 'ACTIVE';
    const manages = covers(actor.scopeOf(MANAGE), row.type);
    return {
      ...summaryOf(row),
      permitTypeId: row.typeId,
      code: row.type.code,
      title: titleOf(row.type.title),
      site: siteView(row.type.site),
      definition,
      references,
      gaps,
      version: row.version,
      // Publishing is offered only once nothing is missing, on an active type; the service
      // checks both again.
      availableActions: PERMIT_TYPE_VERSION_WORKFLOW.available(row.status, {}, (permission) =>
        covers(actor.scopeOf(permission), row.type),
      ).filter((action) => action !== 'publish' || (gaps.length === 0 && active)),
      canEdit: row.status === 'DRAFT' && active && manages,
    };
  }
}
