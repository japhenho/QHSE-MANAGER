import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ComplianceDefinition,
  complianceDefinitionSchema,
  type ComplianceFrameworkHistoryEntry,
  type ComplianceFrameworkListQuery,
  type ComplianceFrameworkStatus,
  type ComplianceFrameworkSummary,
  type ComplianceFrameworkTransitionRequest,
  type ComplianceFrameworkView,
  complianceGaps,
  type ComplianceVersionStatus,
  type ComplianceVersionSummary,
  type ComplianceVersionTransitionRequest,
  type ComplianceVersionView,
  type CreateComplianceDraftRequest,
  type CreateComplianceFrameworkRequest,
  type Paginated,
  PERMISSIONS,
  type UpdateComplianceDraftRequest,
  type UpdateComplianceFrameworkRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { failure, idTaken, isUniqueViolation, notFound, stale } from './compliance.errors.js';
import {
  COMPLIANCE_FRAMEWORK_WORKFLOW,
  COMPLIANCE_VERSION_WORKFLOW,
} from './compliance.workflow.js';

const MANAGE = PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE;
const HISTORY_LIMIT = 500;
export const FRAMEWORK_RESOURCE = 'compliance_framework';

const archived = () => failure('not_editable', 'The framework is archived');

const VERSION_SUMMARY = {
  id: true,
  number: true,
  label: true,
  status: true,
  createdAt: true,
  publishedAt: true,
  retiredAt: true,
  creator: { select: { email: true } },
} as const;
const FRAMEWORK_INCLUDE = {
  creator: { select: { email: true } },
  versions: {
    select: { ...VERSION_SUMMARY, definition: true },
    orderBy: { number: 'desc' as const },
  },
} as const;
const OPEN_STATUSES: ComplianceVersionStatus[] = ['DRAFT', 'PUBLISHED'];
const LIST_INCLUDE = {
  versions: {
    where: { status: { in: OPEN_STATUSES } },
    select: {
      id: true,
      number: true,
      label: true,
      status: true,
      publishedAt: true,
      definition: true,
    },
  },
} as const;
const VERSION_INCLUDE = {
  creator: { select: { email: true } },
  framework: { select: { id: true, code: true, title: true, status: true } },
} as const;

interface VersionSummaryRow {
  id: string;
  number: number;
  label: string;
  status: ComplianceVersionStatus;
  createdAt: Date;
  publishedAt: Date | null;
  retiredAt: Date | null;
  creator: { email: string };
}

interface OpenVersionRow {
  id: string;
  number: number;
  label: string;
  status: ComplianceVersionStatus;
  publishedAt: Date | null;
  definition: unknown;
}

interface FrameworkBase {
  id: string;
  code: string;
  kind: ComplianceFrameworkSummary['kind'];
  title: string;
  status: ComplianceFrameworkStatus;
  updatedAt: Date;
}

interface FrameworkRow extends FrameworkBase {
  createdAt: Date;
  archivedAt: Date | null;
  version: number;
  creator: { email: string };
  versions: (VersionSummaryRow & { definition: unknown })[];
}

interface VersionRow extends VersionSummaryRow {
  frameworkId: string;
  definition: unknown;
  version: number;
  framework: { id: string; code: string; title: string; status: ComplianceFrameworkStatus };
}

/** Stored content, read back through the shared schema: what was written was validated. */
export const definitionOf = (value: unknown): ComplianceDefinition =>
  complianceDefinitionSchema.parse(value);

const summaryOf = (row: VersionSummaryRow): ComplianceVersionSummary => ({
  id: row.id,
  number: row.number,
  label: row.label,
  status: row.status,
  createdAt: row.createdAt.toISOString(),
  createdBy: row.creator.email,
  publishedAt: row.publishedAt?.toISOString() ?? null,
  retiredAt: row.retiredAt?.toISOString() ?? null,
});

function frameworkSummary(
  row: FrameworkBase,
  versions: readonly OpenVersionRow[],
): ComplianceFrameworkSummary {
  const published = versions.find((version) => version.status === 'PUBLISHED');
  const draft = versions.find((version) => version.status === 'DRAFT');
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    title: row.title,
    status: row.status,
    published: published?.publishedAt
      ? {
          id: published.id,
          number: published.number,
          label: published.label,
          publishedAt: published.publishedAt.toISOString(),
          requirements: definitionOf(published.definition).requirements.length,
        }
      : null,
    draft: draft ? { id: draft.id, number: draft.number, label: draft.label } : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Compliance frameworks of the tenant (lot P3-10), managed with
 * `compliance-framework:manage` on the whole tenant. A framework evolves by versions: only
 * a draft changes; publishing it retires the version published before, in the same unit of
 * work; a published or retired version never changes (trigger) and nothing is deleted, so
 * an assessment always finds the version it was made on.
 */
@Injectable()
export class ComplianceFrameworksService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  list(query: ComplianceFrameworkListQuery): Promise<Paginated<ComplianceFrameworkSummary>> {
    const search = query.search
      ? {
          OR: [
            { code: { contains: query.search, mode: 'insensitive' as const } },
            { title: { contains: query.search, mode: 'insensitive' as const } },
          ],
        }
      : {};
    const where = { AND: [search, { status: query.status }] };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.complianceFramework.findMany({
          where,
          include: LIST_INCLUDE,
          orderBy: [{ code: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.complianceFramework.count({ where }),
      ]);
      return {
        items: rows.map((row) => frameworkSummary(row, row.versions)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  get(actor: Actor, id: string): Promise<ComplianceFrameworkView> {
    return this.db.run(async (tx) => this.toView(actor, await this.require(tx, id)));
  }

  getVersion(actor: Actor, frameworkId: string, versionId: string): Promise<ComplianceVersionView> {
    return this.db.run(async (tx) =>
      this.toVersionView(actor, await this.requireVersion(tx, frameworkId, versionId)),
    );
  }

  history(id: string): Promise<ComplianceFrameworkHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.require(tx, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: FRAMEWORK_RESOURCE, resourceId: id },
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

  /** A framework of the tenant, with an empty first draft (version 1). */
  create(actor: Actor, input: CreateComplianceFrameworkRequest): Promise<ComplianceFrameworkView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.complianceFramework.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same framework back to its author.
          if (existing.createdBy !== actor.userId) throw idTaken();
          return this.toView(actor, await this.require(tx, existing.id));
        }
      }
      const taken = await tx.complianceFramework.findFirst({
        where: { code: input.code },
        select: { id: true },
      });
      if (taken) throw failure('code_taken', 'This code is already used');
      const id = clientId ?? uuidv7();
      const versionId = uuidv7();
      try {
        await tx.complianceFramework.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            kind: input.kind,
            title: input.title,
            createdBy: actor.userId,
          },
        });
        await tx.complianceFrameworkVersion.create({
          data: {
            id: versionId,
            tenantId: actor.tenantId,
            frameworkId: id,
            number: 1,
            definition: { requirements: [] },
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // An identifier used in another tenant, invisible here, or a code taken meanwhile.
        if (isUniqueViolation(error)) {
          throw clientId ? idTaken() : failure('code_taken', 'This code is already used');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'compliance.framework_created',
        resource: { type: FRAMEWORK_RESOURCE, id },
        metadata: { code: input.code, kind: input.kind, versionId, versionNumber: 1 },
      });
      return this.toView(actor, await this.require(tx, id));
    });
  }

  /** Renames a framework or changes its kind, with the version that was read. */
  update(
    actor: Actor,
    id: string,
    input: UpdateComplianceFrameworkRequest,
  ): Promise<ComplianceFrameworkView> {
    return this.db.run(async (tx) => {
      const framework = await this.require(tx, id);
      if (framework.status !== 'ACTIVE') throw archived();
      if (framework.version !== input.version) throw stale();
      const changes: { title?: string; kind?: ComplianceFrameworkSummary['kind'] } = {};
      if (input.title !== undefined && input.title !== framework.title) changes.title = input.title;
      if (input.kind !== undefined && input.kind !== framework.kind) changes.kind = input.kind;
      const fields = Object.keys(changes);
      if (fields.length === 0) return this.toView(actor, framework);
      const { count } = await tx.complianceFramework.updateMany({
        where: { id, version: input.version, status: 'ACTIVE' },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'compliance.framework_updated',
        resource: { type: FRAMEWORK_RESOURCE, id },
        metadata: { fields: fields.join(',') },
      });
      return this.toView(actor, await this.require(tx, id));
    });
  }

  /** Archives (reason) or restores a framework. */
  transition(
    actor: Actor,
    id: string,
    input: ComplianceFrameworkTransitionRequest,
  ): Promise<ComplianceFrameworkView> {
    return this.db.run(async (tx) => {
      const framework = await this.require(tx, id);
      const rule = COMPLIANCE_FRAMEWORK_WORKFLOW.authorize({
        from: framework.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => actor.scopeOf(permission).tenantWide,
      });
      if (framework.version !== input.version) throw stale();
      const { count } = await tx.complianceFramework.updateMany({
        where: { id, version: input.version, status: framework.status },
        data: {
          status: rule.to,
          archivedAt: rule.to === 'ARCHIVED' ? this.clock.now() : null,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        COMPLIANCE_FRAMEWORK_WORKFLOW.auditEntry(
          rule,
          { type: FRAMEWORK_RESOURCE, id },
          input.reason,
        ),
      );
      return this.toView(actor, await this.require(tx, id));
    });
  }

  /** A new draft, copied from the published version, or from the latest one. */
  createDraft(
    actor: Actor,
    frameworkId: string,
    input: CreateComplianceDraftRequest,
  ): Promise<ComplianceVersionView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      const framework = await this.require(tx, frameworkId);
      if (clientId) {
        const existing = await tx.complianceFrameworkVersion.findUnique({
          where: { id: clientId },
        });
        if (existing) {
          if (existing.createdBy !== actor.userId || existing.frameworkId !== frameworkId) {
            throw idTaken();
          }
          return this.toVersionView(actor, await this.requireVersion(tx, frameworkId, existing.id));
        }
      }
      if (framework.status !== 'ACTIVE') throw archived();
      if (framework.versions.some((version) => version.status === 'DRAFT')) {
        throw failure('draft_exists', 'The framework already has a draft');
      }
      const base =
        framework.versions.find((version) => version.status === 'PUBLISHED') ??
        framework.versions[0];
      if (!base) throw new Error(`Compliance framework ${frameworkId} has no version`);
      // Bumping the framework serialises the numbering of its versions.
      await tx.complianceFramework.update({
        where: { id: frameworkId },
        data: { version: { increment: 1 } },
        select: { id: true },
      });
      const number = Math.max(...framework.versions.map((version) => version.number)) + 1;
      const id = clientId ?? uuidv7();
      try {
        await tx.complianceFrameworkVersion.create({
          data: {
            id,
            tenantId: actor.tenantId,
            frameworkId,
            number,
            definition: definitionOf(base.definition),
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw clientId ? idTaken() : failure('draft_exists', 'The framework already has a draft');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'compliance.draft_created',
        resource: { type: FRAMEWORK_RESOURCE, id: frameworkId },
        metadata: { versionId: id, versionNumber: number, copiedFrom: base.number },
      });
      return this.toVersionView(actor, await this.requireVersion(tx, frameworkId, id));
    });
  }

  /** Replaces the name and content of a draft, with the version that was read. */
  updateDraft(
    actor: Actor,
    frameworkId: string,
    versionId: string,
    input: UpdateComplianceDraftRequest,
  ): Promise<ComplianceVersionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVersion(tx, frameworkId, versionId);
      if (row.framework.status !== 'ACTIVE') throw archived();
      if (row.status !== 'DRAFT') throw failure('not_draft', 'Only a draft can change');
      if (row.version !== input.version) throw stale();
      const { count } = await tx.complianceFrameworkVersion.updateMany({
        where: { id: versionId, version: input.version, status: 'DRAFT' },
        data: { label: input.label, definition: input.definition, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'compliance.draft_updated',
        resource: { type: FRAMEWORK_RESOURCE, id: frameworkId },
        metadata: {
          versionId,
          versionNumber: row.number,
          requirements: input.definition.requirements.length,
        },
      });
      return this.toVersionView(actor, await this.requireVersion(tx, frameworkId, versionId));
    });
  }

  /** Publishes a draft, retiring the version published before. */
  transitionVersion(
    actor: Actor,
    frameworkId: string,
    versionId: string,
    input: ComplianceVersionTransitionRequest,
  ): Promise<ComplianceVersionView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVersion(tx, frameworkId, versionId);
      const rule = COMPLIANCE_VERSION_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: undefined,
        context: {},
        holds: (permission) => actor.scopeOf(permission).tenantWide,
      });
      if (row.version !== input.version) throw stale();
      if (row.framework.status !== 'ACTIVE') throw archived();
      const gaps = complianceGaps(row.label, definitionOf(row.definition));
      if (gaps.length > 0) {
        throw failure('framework_incomplete', 'The draft is not complete', HttpStatus.CONFLICT, {
          gaps,
        });
      }
      const now = this.clock.now();
      // The version published until now is retired first: one published version at most.
      const previous = await tx.complianceFrameworkVersion.findFirst({
        where: { frameworkId, status: 'PUBLISHED' },
        select: { id: true, number: true },
      });
      if (previous) {
        await tx.complianceFrameworkVersion.update({
          where: { id: previous.id },
          data: { status: 'RETIRED', retiredAt: now, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: 'compliance.version_retired',
          resource: { type: FRAMEWORK_RESOURCE, id: frameworkId },
          transition: { from: 'PUBLISHED', to: 'RETIRED' },
          metadata: {
            action: 'superseded',
            versionId: previous.id,
            versionNumber: previous.number,
            supersededBy: row.number,
          },
        });
      }
      const { count } = await tx.complianceFrameworkVersion.updateMany({
        where: { id: versionId, version: input.version, status: 'DRAFT' },
        data: {
          status: rule.to,
          publishedAt: now,
          publishedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        COMPLIANCE_VERSION_WORKFLOW.auditEntry(
          rule,
          { type: FRAMEWORK_RESOURCE, id: frameworkId },
          undefined,
          { versionId, versionNumber: row.number },
        ),
      );
      return this.toVersionView(actor, await this.requireVersion(tx, frameworkId, versionId));
    });
  }

  // ---------------------------------------------------------------- reading

  private async require(tx: TenantTransaction, id: string): Promise<FrameworkRow> {
    const row = await tx.complianceFramework.findFirst({
      where: { id },
      include: FRAMEWORK_INCLUDE,
    });
    if (!row) throw notFound('Compliance framework');
    return row;
  }

  private async requireVersion(
    tx: TenantTransaction,
    frameworkId: string,
    versionId: string,
  ): Promise<VersionRow> {
    const row = await tx.complianceFrameworkVersion.findFirst({
      where: { id: versionId, frameworkId },
      include: VERSION_INCLUDE,
    });
    if (!row) throw notFound('Compliance framework version');
    return row;
  }

  private toView(actor: Actor, row: FrameworkRow): ComplianceFrameworkView {
    return {
      ...frameworkSummary(
        row,
        row.versions.filter((version) => OPEN_STATUSES.includes(version.status)),
      ),
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator.email,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      version: row.version,
      versions: row.versions.map(summaryOf),
      availableActions: COMPLIANCE_FRAMEWORK_WORKFLOW.available(
        row.status,
        {},
        (permission) => actor.scopeOf(permission).tenantWide,
      ),
    };
  }

  private toVersionView(actor: Actor, row: VersionRow): ComplianceVersionView {
    const definition = definitionOf(row.definition);
    const gaps = row.status === 'DRAFT' ? complianceGaps(row.label, definition) : [];
    const active = row.framework.status === 'ACTIVE';
    const manages = actor.scopeOf(MANAGE).tenantWide;
    return {
      ...summaryOf(row),
      frameworkId: row.frameworkId,
      frameworkCode: row.framework.code,
      frameworkTitle: row.framework.title,
      definition,
      gaps,
      version: row.version,
      // Publishing is offered only once nothing is missing, on an active framework; the
      // service checks both again.
      availableActions: COMPLIANCE_VERSION_WORKFLOW.available(
        row.status,
        {},
        (permission) => actor.scopeOf(permission).tenantWide,
      ).filter((action) => action !== 'publish' || (gaps.length === 0 && active)),
      canEdit: row.status === 'DRAFT' && active && manages,
    };
  }
}
