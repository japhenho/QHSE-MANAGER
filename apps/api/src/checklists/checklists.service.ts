import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CHECKLIST_NUMBER_DEFAULTS,
  type ChecklistDefinition,
  checklistDefinitionSchema,
  type ChecklistErrorReason,
  checklistGaps,
  type ChecklistHistoryEntry,
  type ChecklistLabels,
  type ChecklistListQuery,
  type ChecklistPlaces,
  checklistPointCount,
  type ChecklistSite,
  type ChecklistStatus,
  type ChecklistSummary,
  type ChecklistTransitionRequest,
  type ChecklistVersionStatus,
  type ChecklistVersionSummary,
  type ChecklistVersionTransitionRequest,
  type ChecklistVersionView,
  type ChecklistView,
  type CreateChecklistDraftRequest,
  type CreateChecklistRequest,
  ERROR_CODES,
  localizedLabelsSchema,
  type Paginated,
  PERMISSIONS,
  type UpdateChecklistDraftRequest,
  type UpdateChecklistRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import type { AccessScope } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { CHECKLIST_VERSION_WORKFLOW, CHECKLIST_WORKFLOW } from './checklist.workflow.js';

const READ = PERMISSIONS.CHECKLIST_READ;
const MANAGE = PERMISSIONS.CHECKLIST_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const HISTORY_LIMIT = 500;
const SITE_LIMIT = 500;
const RESOURCE = 'checklist';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: ChecklistErrorReason,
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
    'Changing this template needs checklist:manage on its place',
  );
const idTaken = () => failure('id_taken', 'This identifier is already used');
const stale = () => failure('stale_version', 'The record was modified meanwhile; reload it');
const archived = () => failure('not_editable', 'The template is archived');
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
const TEMPLATE_INCLUDE = {
  site: SITE,
  creator: { select: { email: true } },
  versions: {
    select: { ...VERSION_SUMMARY, definition: true },
    orderBy: { number: 'desc' as const },
  },
} as const;
const OPEN_STATUSES: ChecklistVersionStatus[] = ['DRAFT', 'PUBLISHED'];
const LIST_INCLUDE = {
  site: SITE,
  versions: {
    where: { status: { in: OPEN_STATUSES } },
    select: { id: true, number: true, status: true, publishedAt: true, definition: true },
  },
} as const;
const VERSION_INCLUDE = {
  creator: { select: { email: true } },
  template: {
    select: { id: true, number: true, title: true, status: true, siteId: true, site: SITE },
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
  status: ChecklistVersionStatus;
  createdAt: Date;
  publishedAt: Date | null;
  retiredAt: Date | null;
  creator: { email: string };
}

interface TemplateBase extends Placed {
  id: string;
  number: string;
  title: unknown;
  status: ChecklistStatus;
  updatedAt: Date;
}

interface TemplateRow extends TemplateBase {
  createdAt: Date;
  archivedAt: Date | null;
  version: number;
  creator: { email: string };
  versions: (VersionSummaryRow & { definition: unknown })[];
}

interface ListRow extends TemplateBase {
  versions: {
    id: string;
    number: number;
    status: ChecklistVersionStatus;
    publishedAt: Date | null;
    definition: unknown;
  }[];
}

interface VersionRow extends VersionSummaryRow {
  templateId: string;
  definition: unknown;
  version: number;
  template: {
    id: string;
    number: string;
    title: unknown;
    status: ChecklistStatus;
  } & Placed;
}

const siteView = (site: SiteRow | null): ChecklistSite | null =>
  site && { id: site.id, name: site.name, companyName: site.company.name, timeZone: site.timeZone };

const summaryOf = (row: VersionSummaryRow): ChecklistVersionSummary => ({
  id: row.id,
  number: row.number,
  status: row.status,
  createdAt: row.createdAt.toISOString(),
  createdBy: row.creator.email,
  publishedAt: row.publishedAt?.toISOString() ?? null,
  retiredAt: row.retiredAt?.toISOString() ?? null,
});

/** A template of the tenant is read from anywhere (it applies everywhere); a site's, on the site. */
function visibleTo(scope: AccessScope): object {
  if (scope.tenantWide) return {};
  return { OR: [{ siteId: null }, { site: { is: scope.siteFilter() } }] };
}

/** A template of the tenant needs the permission on the whole tenant; a site's, on the site. */
function covers(scope: AccessScope, template: Placed): boolean {
  if (template.siteId === null || template.site === null) return scope.tenantWide;
  return scope.coversSite({ id: template.site.id, companyId: template.site.companyId });
}

/** Stored content, read back through the shared schemas: what was written was validated. */
const definitionOf = (value: unknown): ChecklistDefinition =>
  checklistDefinitionSchema.parse(value);
const titleOf = (value: unknown): ChecklistLabels => localizedLabelsSchema.parse(value);

export interface ChecklistReference {
  id: string;
  number: string;
  title: ChecklistLabels;
}

/** A template that may be inspected now, with the version an inspection would freeze. */
export interface PublishedChecklist extends ChecklistReference {
  versionId: string;
  versionNumber: number;
  definition: ChecklistDefinition;
}

const PUBLISHED_SELECT = {
  id: true,
  number: true,
  title: true,
  versions: {
    where: { status: 'PUBLISHED' as const },
    select: { id: true, number: true, definition: true },
  },
} as const;

const publishedOf = (row: {
  id: string;
  number: string;
  title: unknown;
  versions: { id: string; number: number; definition: unknown }[];
}): PublishedChecklist[] =>
  row.versions.slice(0, 1).map((version) => ({
    id: row.id,
    number: row.number,
    title: titleOf(row.title),
    versionId: version.id,
    versionNumber: version.number,
    definition: definitionOf(version.definition),
  }));

/**
 * Checklist templates (lot P2-10): of the whole tenant or of one site, each evolving by
 * versions. Only a draft changes; publishing it retires the version published before, in
 * the same unit of work; a published or retired version never changes (trigger) and
 * nothing is deleted, so an inspection (P2-11) always finds the version it was run with.
 */
@Injectable()
export class ChecklistsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
  ) {}

  list(actor: Actor, query: ChecklistListQuery): Promise<Paginated<ChecklistSummary>> {
    const level =
      query.level === 'tenant'
        ? { siteId: null }
        : query.level === 'site'
          ? { siteId: { not: null } }
          : {};
    const search = query.search
      ? {
          OR: [
            { number: { contains: query.search, mode: 'insensitive' as const } },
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
        tx.checklistTemplate.findMany({
          where,
          include: LIST_INCLUDE,
          orderBy: [{ number: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.checklistTemplate.count({ where }),
      ]);
      return {
        items: rows.map((row) => this.toSummary(actor, row)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /** Where the caller may create a template: the tenant (permission on it all), active sites. */
  places(actor: Actor): Promise<ChecklistPlaces> {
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
        sites: sites.map((site) => siteView(site) as ChecklistSite),
      };
    });
  }

  get(actor: Actor, id: string): Promise<ChecklistView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  getVersion(actor: Actor, templateId: string, versionId: string): Promise<ChecklistVersionView> {
    return this.db.run(async (tx) =>
      this.toVersionView(actor, await this.requireVersion(tx, actor, templateId, versionId)),
    );
  }

  history(actor: Actor, id: string): Promise<ChecklistHistoryEntry[]> {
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

  /** A template of a place, numbered by the server, with its first draft (version 1). */
  create(actor: Actor, input: CreateChecklistRequest): Promise<ChecklistView> {
    const { id: clientId } = input;
    const scope = actor.scopeOf(MANAGE);
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.checklistTemplate.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same template back to its author.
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
          'A template of the whole tenant needs the permission on the whole tenant',
          HttpStatus.FORBIDDEN,
        );
      }
      const siteId = input.siteId ?? null;
      const id = clientId ?? uuidv7();
      const versionId = uuidv7();
      const number = await this.numbering.next(tx, 'checklist', CHECKLIST_NUMBER_DEFAULTS);
      try {
        await tx.checklistTemplate.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId,
            title: input.title,
            createdBy: actor.userId,
          },
        });
        await tx.checklistTemplateVersion.create({
          data: {
            id: versionId,
            tenantId: actor.tenantId,
            templateId: id,
            number: 1,
            definition: input.definition,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // An identifier used in another tenant, invisible here.
        if (isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'checklist.created',
        resource: { type: RESOURCE, id },
        metadata: { number, siteId, versionId, versionNumber: 1 },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Renames a template, with the version that was read. */
  update(actor: Actor, id: string, input: UpdateChecklistRequest): Promise<ChecklistView> {
    return this.db.run(async (tx) => {
      const template = await this.requireManaged(tx, actor, id);
      if (template.status !== 'ACTIVE') throw archived();
      if (template.version !== input.version) throw stale();
      if (JSON.stringify(titleOf(template.title)) === JSON.stringify(input.title)) {
        return this.toView(actor, template);
      }
      const { count } = await tx.checklistTemplate.updateMany({
        where: { id, version: input.version, status: 'ACTIVE' },
        data: { title: input.title, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'checklist.updated',
        resource: { type: RESOURCE, id },
        metadata: { fields: ['title'] },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Archives (reason) or restores a template. */
  transition(actor: Actor, id: string, input: ChecklistTransitionRequest): Promise<ChecklistView> {
    return this.db.run(async (tx) => {
      const template = await this.requireVisible(tx, actor, id);
      const rule = CHECKLIST_WORKFLOW.authorize({
        from: template.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => covers(actor.scopeOf(permission), template),
      });
      if (template.version !== input.version) throw stale();
      const { count } = await tx.checklistTemplate.updateMany({
        where: { id, version: input.version, status: template.status },
        data: {
          status: rule.to,
          archivedAt: rule.to === 'ARCHIVED' ? this.clock.now() : null,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        CHECKLIST_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** A new draft, copied from the published version, or from the latest one. */
  createDraft(
    actor: Actor,
    templateId: string,
    input: CreateChecklistDraftRequest,
  ): Promise<ChecklistVersionView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      const template = await this.requireManaged(tx, actor, templateId);
      if (clientId) {
        const existing = await tx.checklistTemplateVersion.findUnique({ where: { id: clientId } });
        if (existing) {
          if (existing.createdBy !== actor.userId || existing.templateId !== templateId) {
            throw idTaken();
          }
          return this.toVersionView(
            actor,
            await this.requireVersion(tx, actor, templateId, existing.id),
          );
        }
      }
      if (template.status !== 'ACTIVE') throw archived();
      if (template.versions.some((version) => version.status === 'DRAFT')) {
        throw failure('draft_exists', 'The template already has a draft');
      }
      const base =
        template.versions.find((version) => version.status === 'PUBLISHED') ?? template.versions[0];
      if (!base) throw new Error(`Checklist template ${templateId} has no version`);
      const source = await tx.checklistTemplateVersion.findUniqueOrThrow({
        where: { id: base.id },
        select: { definition: true },
      });
      // Bumping the template serialises the numbering of its versions.
      await tx.checklistTemplate.update({
        where: { id: templateId },
        data: { version: { increment: 1 } },
        select: { id: true },
      });
      const number = Math.max(...template.versions.map((version) => version.number)) + 1;
      const id = clientId ?? uuidv7();
      try {
        await tx.checklistTemplateVersion.create({
          data: {
            id,
            tenantId: actor.tenantId,
            templateId,
            number,
            definition: definitionOf(source.definition),
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw clientId ? idTaken() : failure('draft_exists', 'The template already has a draft');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'checklist.draft_created',
        resource: { type: RESOURCE, id: templateId },
        metadata: { versionId: id, versionNumber: number, copiedFrom: base.number },
      });
      return this.toVersionView(actor, await this.requireVersion(tx, actor, templateId, id));
    });
  }

  /** Replaces the content of a draft, with the version that was read. */
  updateDraft(
    actor: Actor,
    templateId: string,
    versionId: string,
    input: UpdateChecklistDraftRequest,
  ): Promise<ChecklistVersionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVersion(tx, actor, templateId, versionId);
      if (!covers(actor.scopeOf(MANAGE), row.template)) throw forbidden();
      if (row.template.status !== 'ACTIVE') throw archived();
      if (row.status !== 'DRAFT') throw failure('not_draft', 'Only a draft can change');
      if (row.version !== input.version) throw stale();
      const { count } = await tx.checklistTemplateVersion.updateMany({
        where: { id: versionId, version: input.version, status: 'DRAFT' },
        data: { definition: input.definition, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'checklist.draft_updated',
        resource: { type: RESOURCE, id: templateId },
        metadata: {
          versionId,
          versionNumber: row.number,
          sections: input.definition.sections.length,
          points: checklistPointCount(input.definition),
        },
      });
      return this.toVersionView(actor, await this.requireVersion(tx, actor, templateId, versionId));
    });
  }

  /** Publishes a draft (retiring the version published before) or retires a version. */
  transitionVersion(
    actor: Actor,
    templateId: string,
    versionId: string,
    input: ChecklistVersionTransitionRequest,
  ): Promise<ChecklistVersionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVersion(tx, actor, templateId, versionId);
      const rule = CHECKLIST_VERSION_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => covers(actor.scopeOf(permission), row.template),
      });
      if (row.version !== input.version) throw stale();
      const now = this.clock.now();

      if (input.action === 'publish') {
        if (row.template.status !== 'ACTIVE') throw archived();
        const gaps = checklistGaps(definitionOf(row.definition));
        if (gaps.length > 0) {
          throw failure('checklist_incomplete', 'The draft is not complete', HttpStatus.CONFLICT, {
            gaps,
          });
        }
        // The version published until now is retired first: one published version at most.
        const previous = await tx.checklistTemplateVersion.findFirst({
          where: { templateId, status: 'PUBLISHED' },
          select: { id: true, number: true },
        });
        if (previous) {
          await tx.checklistTemplateVersion.update({
            where: { id: previous.id },
            data: { status: 'RETIRED', retiredAt: now, version: { increment: 1 } },
          });
          await this.audit.record(tx, {
            action: 'checklist.version_retired',
            resource: { type: RESOURCE, id: templateId },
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

      const { count } = await tx.checklistTemplateVersion.updateMany({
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
        CHECKLIST_VERSION_WORKFLOW.auditEntry(
          rule,
          { type: RESOURCE, id: templateId },
          input.reason,
          { versionId, versionNumber: row.number },
        ),
      );
      return this.toVersionView(actor, await this.requireVersion(tx, actor, templateId, versionId));
    });
  }

  // ------------------------------------------------- for inspections (P2-11)

  /**
   * Active templates that apply to a site (its own and the tenant's; with `null`, the
   * tenant's only) with their published version, by number. The caller's right to plan inspections there is checked by the
   * inspection module, not `checklist:read`: an inspector never needs to manage templates.
   */
  publishedForSite(siteId: string | null): Promise<PublishedChecklist[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.checklistTemplate.findMany({
        where: {
          status: 'ACTIVE',
          OR: [{ siteId: null }, { siteId }],
          versions: { some: { status: 'PUBLISHED' } },
        },
        select: PUBLISHED_SELECT,
        orderBy: [{ number: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      return rows.flatMap(publishedOf);
    });
  }

  /**
   * One template applying to a site (or, with `null`, to the whole tenant: a template of the
   * tenant), with its published version; null otherwise.
   */
  publishedOn(templateId: string, siteId: string | null): Promise<PublishedChecklist | null> {
    return this.db.run(async (tx) => {
      const row = await tx.checklistTemplate.findFirst({
        where: { id: templateId, status: 'ACTIVE', OR: [{ siteId: null }, { siteId }] },
        select: PUBLISHED_SELECT,
      });
      return row ? (publishedOf(row)[0] ?? null) : null;
    });
  }

  /** Number and title of templates, whatever their status: what an inspection shows. */
  references(ids: readonly string[]): Promise<Map<string, ChecklistReference>> {
    return this.db.run(async (tx) => {
      const rows = await tx.checklistTemplate.findMany({
        where: { id: { in: [...new Set(ids)] } },
        select: { id: true, number: true, title: true },
      });
      return new Map(
        rows.map((row) => [row.id, { id: row.id, number: row.number, title: titleOf(row.title) }]),
      );
    });
  }

  /** A version's number and content, whatever its status: a frozen version stays readable. */
  versionContent(
    versionId: string,
  ): Promise<{ id: string; number: number; definition: ChecklistDefinition } | null> {
    return this.db.run(async (tx) => {
      const row = await tx.checklistTemplateVersion.findFirst({
        where: { id: versionId },
        select: { id: true, number: true, definition: true },
      });
      return row && { id: row.id, number: row.number, definition: definitionOf(row.definition) };
    });
  }

  // ---------------------------------------------------------------- reading

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<TemplateRow> {
    const row = await tx.checklistTemplate.findFirst({
      where: { AND: [{ id }, visibleTo(actor.scopeOf(READ))] },
      include: TEMPLATE_INCLUDE,
    });
    if (!row) throw notFound('Checklist template');
    return row;
  }

  /** A template the caller sees (404 otherwise) and manages (403 otherwise). */
  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string) {
    const row = await this.requireVisible(tx, actor, id);
    if (!covers(actor.scopeOf(MANAGE), row)) throw forbidden();
    return row;
  }

  private async requireVersion(
    tx: TenantTransaction,
    actor: Actor,
    templateId: string,
    versionId: string,
  ): Promise<VersionRow> {
    const row = await tx.checklistTemplateVersion.findFirst({
      where: { id: versionId, templateId, template: visibleTo(actor.scopeOf(READ)) },
      include: VERSION_INCLUDE,
    });
    if (!row) throw notFound('Checklist template version');
    return row;
  }

  private toSummary(actor: Actor, row: ListRow): ChecklistSummary {
    const published = row.versions.find((version) => version.status === 'PUBLISHED');
    const draft = row.versions.find((version) => version.status === 'DRAFT');
    return {
      id: row.id,
      number: row.number,
      title: titleOf(row.title),
      status: row.status,
      site: siteView(row.site),
      published: published?.publishedAt
        ? {
            id: published.id,
            number: published.number,
            publishedAt: published.publishedAt.toISOString(),
            points: checklistPointCount(definitionOf(published.definition)),
          }
        : null,
      draft: draft ? { id: draft.id, number: draft.number } : null,
      updatedAt: row.updatedAt.toISOString(),
      canManage: row.status === 'ACTIVE' && covers(actor.scopeOf(MANAGE), row),
    };
  }

  private toView(actor: Actor, row: TemplateRow): ChecklistView {
    const published = row.versions.find((version) => version.status === 'PUBLISHED');
    const draft = row.versions.find((version) => version.status === 'DRAFT');
    const manages = covers(actor.scopeOf(MANAGE), row);
    return {
      id: row.id,
      number: row.number,
      title: titleOf(row.title),
      status: row.status,
      site: siteView(row.site),
      published: published?.publishedAt
        ? {
            id: published.id,
            number: published.number,
            publishedAt: published.publishedAt.toISOString(),
            points: checklistPointCount(definitionOf(published.definition)),
          }
        : null,
      draft: draft ? { id: draft.id, number: draft.number } : null,
      updatedAt: row.updatedAt.toISOString(),
      canManage: row.status === 'ACTIVE' && manages,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator.email,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      version: row.version,
      versions: row.versions.map(summaryOf),
      availableActions: CHECKLIST_WORKFLOW.available(row.status, {}, (permission) =>
        covers(actor.scopeOf(permission), row),
      ),
    };
  }

  private toVersionView(actor: Actor, row: VersionRow): ChecklistVersionView {
    const definition = definitionOf(row.definition);
    const gaps = row.status === 'DRAFT' ? checklistGaps(definition) : [];
    const active = row.template.status === 'ACTIVE';
    const manages = covers(actor.scopeOf(MANAGE), row.template);
    return {
      ...summaryOf(row),
      checklistId: row.templateId,
      checklistNumber: row.template.number,
      title: titleOf(row.template.title),
      site: siteView(row.template.site),
      definition,
      gaps,
      version: row.version,
      // Publishing is offered only once nothing is missing, on an active template; the
      // service checks both again.
      availableActions: CHECKLIST_VERSION_WORKFLOW.available(row.status, {}, (permission) =>
        covers(actor.scopeOf(permission), row.template),
      ).filter((action) => action !== 'publish' || (gaps.length === 0 && active)),
      canEdit: row.status === 'DRAFT' && active && manages,
    };
  }
}
