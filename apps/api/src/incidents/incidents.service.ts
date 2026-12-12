import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateIncidentRequest,
  ERROR_CODES,
  INCIDENT_NUMBER_DEFAULTS,
  type IncidentClassificationKind,
  type IncidentClassificationRef,
  type IncidentErrorReason,
  type IncidentHistoryEntry,
  type IncidentInvestigationRef,
  type IncidentListQuery,
  type IncidentQualificationRequest,
  type IncidentQualificationView,
  type IncidentStatus,
  type IncidentTransitionRequest,
  type IncidentView,
  INCIDENT_QUALIFIABLE_STATUSES,
  INCIDENT_STATUSES,
  missingIncidentFields,
  type Paginated,
  type PermissionKey,
  type ReportingSite,
  type ResolvedClassificationValue,
  PERMISSIONS,
  type UpdateIncidentRequest,
  utcToZonedLocal,
  zonedLocalToUtc,
  type PdfParams,
} from '@qhse/shared';
import type { ExportParams } from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import type { IndicatorScope, IndicatorRecords } from '../common/indicator.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import {
  IncidentClassificationService,
  labelsOf,
} from '../incident-classification/incident-classification.service.js';
import {
  assertExportable,
  exportAuditEntry,
  exportContext,
  type ExportTable,
} from '../exports/exports.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { incidentTable } from './incident-export.js';
import { ACTIONS_NEEDING_QUALIFICATION, INCIDENT_WORKFLOW } from './incident.workflow.js';
import { incidentPdf } from './incident-pdf.js';
import { pdfAuditEntry, pdfAuthorship, pdfContext } from '../pdf/pdf.js';
import { renderRecordPdf } from '../pdf/record-pdf.js';

const UNIQUE_VIOLATION = 'P2002';
const READ = PERMISSIONS.INCIDENT_READ;
const REPORT = PERMISSIONS.INCIDENT_REPORT;
const QUALIFY = PERMISSIONS.INCIDENT_QUALIFY;
const MANAGE_INVESTIGATION = PERMISSIONS.INVESTIGATION_MANAGE;
const EXPORT = PERMISSIONS.INCIDENT_EXPORT;
/** The history shows at most this many events (an incident has a few dozen at most). */
const HISTORY_LIMIT = 500;

const isQualifiable = (status: IncidentStatus) =>
  (INCIDENT_QUALIFIABLE_STATUSES as readonly IncidentStatus[]).includes(status);
const asStatus = (value: string | null): IncidentStatus | null =>
  value !== null && (INCIDENT_STATUSES as readonly string[]).includes(value)
    ? (value as IncidentStatus)
    : null;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: IncidentErrorReason,
  message: string,
  status: HttpStatus.CONFLICT | HttpStatus.BAD_REQUEST = HttpStatus.CONFLICT,
  extra: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT ? ERROR_CODES.CONFLICT : ERROR_CODES.BAD_REQUEST,
    message,
    { status, details: { reason, ...extra } },
  );
const idTaken = () => failure('id_taken', 'This identifier is already used');
const stale = () => failure('stale_version', 'The incident was modified meanwhile; reload it');

const CLASSIFICATION_SELECT = { select: { id: true, code: true, labels: true } } as const;
const INCLUDE = {
  site: {
    select: {
      name: true,
      timeZone: true,
      companyId: true,
      archivedAt: true,
      incidentSelfClosureAllowed: true,
      company: { select: { name: true } },
    },
  },
  eventType: CLASSIFICATION_SELECT,
  severity: CLASSIFICATION_SELECT,
  reporter: { select: { id: true, email: true } },
  qualifiedEventType: CLASSIFICATION_SELECT,
  actualSeverity: CLASSIFICATION_SELECT,
  potentialSeverity: CLASSIFICATION_SELECT,
  qualifier: { select: { id: true, email: true } },
  investigation: { select: { id: true, number: true, status: true } },
} as const;

interface ClassificationRow {
  id: string;
  code: string;
  labels: unknown;
}

interface IncidentRow {
  id: string;
  number: string;
  status: IncidentStatus;
  siteId: string;
  occurredAt: Date | null;
  eventTypeId: string | null;
  severityId: string | null;
  title: string | null;
  description: string | null;
  locationDetail: string | null;
  reportedBy: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  submittedAt: Date | null;
  qualifiedEventTypeId: string | null;
  actualSeverityId: string | null;
  potentialSeverityId: string | null;
  qualifiedAt: Date | null;
  site: {
    name: string;
    timeZone: string;
    companyId: string;
    archivedAt: Date | null;
    incidentSelfClosureAllowed: boolean;
    company: { name: string };
  };
  eventType: ClassificationRow | null;
  severity: ClassificationRow | null;
  reporter: { id: string; email: string };
  qualifiedEventType: ClassificationRow | null;
  actualSeverity: ClassificationRow | null;
  potentialSeverity: ClassificationRow | null;
  qualifier: { id: string; email: string } | null;
  investigation: IncidentInvestigationRef | null;
}

function qualificationOf(row: IncidentRow): IncidentQualificationView | null {
  if (
    !row.qualifiedEventType ||
    !row.actualSeverity ||
    !row.potentialSeverity ||
    !row.qualifier ||
    !row.qualifiedAt
  ) {
    return null;
  }
  return {
    eventType: { ...row.qualifiedEventType, labels: labelsOf(row.qualifiedEventType.labels) },
    actualSeverity: { ...row.actualSeverity, labels: labelsOf(row.actualSeverity.labels) },
    potentialSeverity: { ...row.potentialSeverity, labels: labelsOf(row.potentialSeverity.labels) },
    qualifiedBy: row.qualifier,
    qualifiedAt: row.qualifiedAt.toISOString(),
  };
}

const refOf = (row: ClassificationRow | null): IncidentClassificationRef | null =>
  row ? { id: row.id, code: row.code, labels: labelsOf(row.labels) } : null;

/** Draft fields as stored, after conversion and checks. */
interface DraftValues {
  occurredAt?: Date | null;
  eventTypeId?: string | null;
  severityId?: string | null;
  title?: string | null;
  description?: string | null;
  locationDetail?: string | null;
}

/** Drafts of the caller, and submitted incidents of the sites where they read incidents. */
export function incidentsVisibleTo(actor: Actor): object {
  return {
    OR: [
      { status: 'DRAFT', reportedBy: actor.userId },
      { status: { not: 'DRAFT' }, site: { is: actor.scopeOf(READ).siteFilter() } },
    ],
  };
}

/** An incident named by another module's record. */
export interface IncidentLink {
  id: string;
  number: string;
}

/** An incident as a source of another module's record. */
export interface IncidentActionSource {
  id: string;
  number: string;
  siteId: string;
  /** Closed or rejected: nothing more is attached to it. */
  settled: boolean;
}

const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

/**
 * Incident reporting (lot P2-02).
 *
 * An incident is located on a site. A draft is visible to its reporter alone and accepts
 * an incomplete input; once submitted, it is visible to whoever reads incidents on its
 * site, and its declaration no longer changes (the database refuses it too). The status
 * changes only through `transition`, decided by `INCIDENT_WORKFLOW` and audited in the
 * same transaction. Draft edits are not audited: the draft is private to its author, and
 * what counts — what was submitted — is frozen and audited at submission.
 */
@Injectable()
export class IncidentsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly classification: IncidentClassificationService,
  ) {}

  /**
   * Indicator measure `INCIDENTS` (P2-13): incidents that occurred in the months of the
   * scope (their site's calendar), submitted and not rejected, of the event types and
   * severities named by their codes (none named: all). The qualified classification wins
   * over the declared one. The caller's scope is decided by the KPI module.
   */
  async countByMonthForIndicator(
    scope: IndicatorScope,
    filter: { eventTypes: string[]; severities: string[] },
  ): Promise<Map<string, number>> {
    if (scope.siteIds.length === 0) return new Map();
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<{ period: string; count: number }[]>`
        SELECT to_char(i.occurred_at AT TIME ZONE s.time_zone, 'YYYY-MM') AS period,
               count(*)::int AS count
          FROM incidents i
          JOIN sites s ON s.tenant_id = i.tenant_id AND s.id = i.site_id
          LEFT JOIN incident_classification_values t
            ON t.tenant_id = i.tenant_id AND t.id = COALESCE(i.qualified_event_type_id, i.event_type_id)
          LEFT JOIN incident_classification_values g
            ON g.tenant_id = i.tenant_id AND g.id = COALESCE(i.actual_severity_id, i.severity_id)
         WHERE i.site_id = ANY(${scope.siteIds}::uuid[])
           AND i.status NOT IN ('DRAFT', 'REJECTED')
           AND i.occurred_at IS NOT NULL
           AND to_char(i.occurred_at AT TIME ZONE s.time_zone, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND (cardinality(${filter.eventTypes}::text[]) = 0 OR t.code = ANY(${filter.eventTypes}::text[]))
           AND (cardinality(${filter.severities}::text[]) = 0 OR g.code = ANY(${filter.severities}::text[]))
         GROUP BY 1`;
      return new Map(rows.map((row) => [row.period, row.count]));
    });
  }

  /**
   * The incidents `countByMonthForIndicator` counts, oldest first, at most `limit`; the
   * KPI module narrows the scope to the sites where the caller reads incidents.
   */
  async recordsForIndicator(
    scope: IndicatorScope,
    filter: { eventTypes: string[]; severities: string[] },
    limit: number,
  ): Promise<IndicatorRecords> {
    if (scope.siteIds.length === 0) return { total: 0, items: [] };
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          number: string;
          title: string | null;
          status: string;
          site_code: string;
          time_zone: string;
          at: Date;
          total: number;
        }[]
      >`
        SELECT i.id, i.number, i.title, i.status::text AS status, s.code AS site_code,
               s.time_zone, i.occurred_at AS at, (count(*) OVER ())::int AS total
          FROM incidents i
          JOIN sites s ON s.tenant_id = i.tenant_id AND s.id = i.site_id
          LEFT JOIN incident_classification_values t
            ON t.tenant_id = i.tenant_id AND t.id = COALESCE(i.qualified_event_type_id, i.event_type_id)
          LEFT JOIN incident_classification_values g
            ON g.tenant_id = i.tenant_id AND g.id = COALESCE(i.actual_severity_id, i.severity_id)
         WHERE i.site_id = ANY(${scope.siteIds}::uuid[])
           AND i.status NOT IN ('DRAFT', 'REJECTED')
           AND i.occurred_at IS NOT NULL
           AND to_char(i.occurred_at AT TIME ZONE s.time_zone, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND (cardinality(${filter.eventTypes}::text[]) = 0 OR t.code = ANY(${filter.eventTypes}::text[]))
           AND (cardinality(${filter.severities}::text[]) = 0 OR g.code = ANY(${filter.severities}::text[]))
         ORDER BY i.occurred_at, i.number
         LIMIT ${limit}`;
      return {
        total: rows[0]?.total ?? 0,
        items: rows.map((row) => ({
          type: 'INCIDENT' as const,
          id: row.id,
          number: row.number,
          title: row.title,
          status: row.status,
          siteCode: row.site_code,
          date: row.at.toISOString(),
          timeZone: row.time_zone,
        })),
      };
    });
  }

  list(actor: Actor, query: IncidentListQuery): Promise<Paginated<IncidentView>> {
    const where = this.listWhere(actor, query);
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.incident.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ [query.sort]: query.order }, { id: 'asc' as const }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.incident.count({ where }),
      ]);
      return {
        items: rows.map((row) => this.toView(actor, row)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /**
   * The list as a file (lot P2-15): the rows of the list with these filters, every page,
   * narrowed to the sites where the caller may export; refused over the maximum.
   */
  exportRows(
    actor: Actor,
    query: IncidentListQuery,
    params: ExportParams,
  ): Promise<{ table: ExportTable; at: Date }> {
    const where = {
      AND: [this.listWhere(actor, query), { site: { is: actor.scopeOf(EXPORT).siteFilter() } }],
    };
    return this.db.run(async (tx) => {
      assertExportable(await tx.incident.count({ where }));
      const rows = await tx.incident.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ [query.sort]: query.order }, { id: 'asc' as const }],
      });
      await this.audit.record(tx, exportAuditEntry('incidents', params, query, rows.length));
      const views = rows.map((row) => this.toView(actor, row));
      return { table: incidentTable(views, exportContext(params.locale)), at: this.clock.now() };
    });
  }

  /** What the list shows with these filters (shared by the list and its export). */
  private listWhere(actor: Actor, query: IncidentListQuery): object {
    return {
      AND: [
        this.visibleTo(actor),
        query.status ? { status: query.status } : {},
        query.siteId ? { siteId: query.siteId } : {},
        query.mine ? { reportedBy: actor.userId } : {},
        query.search
          ? {
              OR: [
                { number: { contains: query.search, mode: 'insensitive' as const } },
                { title: { contains: query.search, mode: 'insensitive' as const } },
              ],
            }
          : {},
      ],
    };
  }

  get(actor: Actor, id: string): Promise<IncidentView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  /** Active sites where the caller may report, by name (the server-side maximum: 500). */
  reportingSites(actor: Actor): Promise<ReportingSite[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.site.findMany({
        where: { AND: [actor.scopeOf(REPORT).siteFilter(), { archivedAt: null }] },
        include: { company: { select: { name: true } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: 500,
      });
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        companyName: row.company.name,
        timeZone: row.timeZone,
      }));
    });
  }

  /**
   * Event types and severities a declaration may use on a site where the caller reports
   * (no classification permission needed). Elsewhere: the answer of an unknown site.
   */
  reportingClassification(actor: Actor, siteId: string): Promise<ResolvedClassificationValue[]> {
    return this.db.run(async (tx) => {
      const site = await this.requireReportableSite(tx, actor, siteId);
      return this.resolvedOn(tx, site.id);
    });
  }

  private async resolvedOn(
    tx: TenantTransaction,
    siteId: string,
  ): Promise<ResolvedClassificationValue[]> {
    return (await this.classification.applicable(tx, siteId)).map((row) => ({
      id: row.id,
      kind: row.kind,
      code: row.code,
      labels: labelsOf(row.labels),
      rank: row.rank,
      origin: row.siteId === null ? ('tenant' as const) : ('site' as const),
    }));
  }

  /** Event types and severities that apply on the site of an incident the caller sees. */
  applicableClassification(actor: Actor, id: string): Promise<ResolvedClassificationValue[]> {
    return this.db.run(async (tx) => {
      const incident = await this.requireVisible(tx, actor, id);
      return this.resolvedOn(tx, incident.siteId);
    });
  }

  create(actor: Actor, input: CreateIncidentRequest): Promise<IncidentView> {
    const { id: clientId, siteId, ...fields } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.incident.findUnique({
          where: { id: clientId },
          include: INCLUDE,
        });
        if (existing) {
          // A retried creation (lost answer) gives the draft back to its reporter.
          if (existing.reportedBy !== actor.userId || existing.siteId !== siteId) throw idTaken();
          return this.toView(actor, existing);
        }
      }
      const site = await this.requireReportableSite(tx, actor, siteId);
      const values = await this.draftValues(tx, site, fields);

      const number = await this.numbering.next(tx, 'incident', INCIDENT_NUMBER_DEFAULTS);
      const id = clientId ?? uuidv7();
      try {
        await tx.incident.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId,
            reportedBy: actor.userId,
            ...values,
          },
        });
      } catch (error) {
        // Identifier used in another tenant (invisible here) or by a concurrent creation.
        if (clientId && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'incident.created',
        resource: { type: 'incident', id },
        metadata: { number, siteId },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  update(actor: Actor, id: string, input: UpdateIncidentRequest): Promise<IncidentView> {
    const { version, siteId, ...fields } = input;
    return this.db.run(async (tx) => {
      const incident = await this.requireVisible(tx, actor, id);
      if (incident.status !== 'DRAFT') {
        throw failure('not_editable', 'A submitted incident can no longer be changed');
      }
      const site = await this.requireReportableSite(tx, actor, siteId ?? incident.siteId);
      // A change of site checks the classification kept from before against the new one.
      const checked =
        siteId !== undefined && siteId !== incident.siteId
          ? {
              eventTypeId: incident.eventTypeId,
              severityId: incident.severityId,
              ...fields,
            }
          : fields;
      const values = await this.draftValues(tx, site, checked);

      const { count } = await tx.incident.updateMany({
        where: { id, version, status: 'DRAFT' },
        data: { ...values, siteId: site.id, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: IncidentTransitionRequest): Promise<IncidentView> {
    return this.db.run(async (tx) => {
      const incident = await this.requireVisible(tx, actor, id);
      const location = { id: incident.siteId, companyId: incident.site.companyId };
      const rule = INCIDENT_WORKFLOW.authorize({
        from: incident.status,
        action: input.action,
        reason: input.reason,
        context: this.contextOf(actor, incident),
        holds: (permission) => actor.scopeOf(permission).coversSite(location),
      });
      if (incident.version !== input.version) throw stale();
      if (ACTIONS_NEEDING_QUALIFICATION.includes(rule.action) && incident.qualifiedAt === null) {
        throw failure('not_qualified', 'Qualify the incident first');
      }
      if (rule.action === 'propose_closure' && !this.investigationSettled(incident)) {
        throw failure('investigation_not_approved', 'Its investigation is not approved yet');
      }

      const now = this.clock.now();
      if (rule.to === 'SUBMITTED') await this.assertSubmittable(tx, incident);

      const { count } = await tx.incident.updateMany({
        where: { id, version: input.version, status: rule.from },
        data: {
          status: rule.to,
          ...(rule.to === 'SUBMITTED' ? { submittedAt: now } : {}),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        INCIDENT_WORKFLOW.auditEntry(rule, { type: 'incident', id }, input.reason, {
          number: incident.number,
          siteId: incident.siteId,
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * What another module needs to attach a record to an incident (a CAPA action...): the
   * incident as the caller sees it. Unknown, outside the caller's scope or still a draft:
   * the answer of an unknown incident. Called inside the caller's unit of work.
   */
  actionSource(actor: Actor, id: string): Promise<IncidentActionSource> {
    return this.db.run(async (tx) => {
      const incident = await tx.incident.findFirst({
        where: { AND: [{ id, status: { not: 'DRAFT' } }, this.visibleTo(actor)] },
        select: { id: true, number: true, status: true, siteId: true },
      });
      if (!incident) throw notFound('Incident');
      return {
        id: incident.id,
        number: incident.number,
        siteId: incident.siteId,
        settled: incident.status === 'CLOSED' || incident.status === 'REJECTED',
      };
    });
  }

  /**
   * Incidents another module's record may name (a spill, lot P4-07): submitted, seen by
   * the caller, on the given site. Absent from the answer otherwise. Called inside the
   * caller's unit of work.
   */
  async linkableOnSite(
    actor: Actor,
    siteId: string,
    ids: readonly string[],
  ): Promise<Map<string, IncidentLink>> {
    if (ids.length === 0) return new Map();
    return this.db.run(async (tx) => {
      const rows = await tx.incident.findMany({
        where: {
          AND: [{ id: { in: [...ids] }, siteId, status: { not: 'DRAFT' } }, this.visibleTo(actor)],
        },
        select: { id: true, number: true },
      });
      return new Map(rows.map((row) => [row.id, row]));
    });
  }

  /**
   * The reviewer's qualification: confirmed event type, actual and potential severities,
   * values that apply on the site. Only under review or investigation; audited with the
   * values before and after. What was declared does not change.
   */
  qualify(actor: Actor, id: string, input: IncidentQualificationRequest): Promise<IncidentView> {
    return this.db.run(async (tx) => {
      const incident = await this.requireVisible(tx, actor, id);
      const location = { id: incident.siteId, companyId: incident.site.companyId };
      // Outside the caller's qualify scope: the answer of an unknown incident.
      if (!actor.scopeOf(QUALIFY).coversSite(location)) throw notFound('Incident');
      if (!isQualifiable(incident.status)) {
        throw failure('not_editable', 'The qualification changes only under review');
      }
      if (incident.version !== input.version) throw stale();

      const applicable = await this.classification.applicable(tx, incident.siteId);
      for (const [field, kind] of [
        ['eventTypeId', 'EVENT_TYPE'],
        ['actualSeverityId', 'SEVERITY'],
        ['potentialSeverityId', 'SEVERITY'],
      ] as const) {
        if (!applicable.some((item) => item.id === input[field] && item.kind === kind)) {
          throw failure(
            'classification_not_applicable',
            'This value does not apply on the site',
            HttpStatus.BAD_REQUEST,
            { field },
          );
        }
      }

      const before = {
        eventTypeId: incident.qualifiedEventTypeId,
        actualSeverityId: incident.actualSeverityId,
        potentialSeverityId: incident.potentialSeverityId,
      };
      const after = {
        eventTypeId: input.eventTypeId,
        actualSeverityId: input.actualSeverityId,
        potentialSeverityId: input.potentialSeverityId,
      };
      const { count } = await tx.incident.updateMany({
        where: { id, version: input.version, status: incident.status },
        data: {
          qualifiedEventTypeId: after.eventTypeId,
          actualSeverityId: after.actualSeverityId,
          potentialSeverityId: after.potentialSeverityId,
          qualifiedBy: actor.userId,
          qualifiedAt: this.clock.now(),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'incident.qualified',
        resource: { type: 'incident', id },
        metadata: {
          number: incident.number,
          siteId: incident.siteId,
          before: incident.qualifiedAt === null ? null : before,
          after,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * The printed record (lot P2-16): what the caller may read of the file at this instant,
   * as the detail route shows it, with its history; the generation is audited in the same
   * unit of work. The PDF is laid out once the unit of work is over.
   */
  async pdf(
    actor: Actor,
    id: string,
    params: PdfParams,
  ): Promise<{ number: string; content: Uint8Array }> {
    const read = await this.db.run(async (tx) => {
      // Read before the audit entry below: the history stops at this generation.
      const view = await this.get(actor, id);
      const history = await this.history(actor, id);
      const authorship = await pdfAuthorship(tx, actor);
      await this.audit.record(tx, pdfAuditEntry('incident', id, params));
      return { view, history, authorship, now: this.clock.now() };
    });
    const record = incidentPdf(read.view, read.history, pdfContext(params.locale), read);
    return { number: read.view.number, content: await renderRecordPdf(record) };
  }

  /**
   * What happened to an incident, oldest first, read from the audit log (never from a
   * field of the incident): creation, transitions with their reason, qualifications.
   */
  history(actor: Actor, id: string): Promise<IncidentHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: 'incident', resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => ({
        id: event.id,
        occurredAt: event.occurredAt.toISOString(),
        action: event.action,
        actorEmail: event.actor?.email ?? null,
        fromStatus: asStatus(event.fromStatus),
        toStatus: asStatus(event.toStatus),
        reason: event.reason,
      }));
    });
  }

  /**
   * Under investigation, the incident moves on only with its investigation approved (lot
   * P2-05; the database checks it too). Elsewhere nothing waits for an investigation.
   */
  private investigationSettled(incident: IncidentRow): boolean {
    return incident.status !== 'INVESTIGATING' || incident.investigation?.status === 'APPROVED';
  }

  private contextOf(actor: Actor, incident: IncidentRow) {
    return {
      isReporter: incident.reportedBy === actor.userId,
      selfClosureAllowed: incident.site.incidentSelfClosureAllowed,
    };
  }

  private visibleTo(actor: Actor): object {
    return incidentsVisibleTo(actor);
  }

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<IncidentRow> {
    const row = await tx.incident.findFirst({
      where: { AND: [{ id }, this.visibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Incident');
    return row;
  }

  /** A site the caller reports on, still active. Elsewhere: the answer of an unknown site. */
  private async requireReportableSite(tx: TenantTransaction, actor: Actor, siteId: string) {
    const site = await tx.site.findFirst({ where: { id: siteId } });
    if (!site || !actor.scopeOf(REPORT).coversSite(site)) throw notFound('Site');
    if (site.archivedAt !== null) throw failure('site_archived', 'The site is archived');
    return site;
  }

  /** Converts the date to UTC on the site's clocks and checks the classification. */
  private async draftValues(
    tx: TenantTransaction,
    site: { id: string; timeZone: string },
    fields: Omit<CreateIncidentRequest, 'id' | 'siteId'>,
  ): Promise<DraftValues> {
    const { occurredAtLocal, ...rest } = fields;
    const values: DraftValues = { ...rest };
    if (occurredAtLocal !== undefined) {
      values.occurredAt = occurredAtLocal === null ? null : this.occurredAt(occurredAtLocal, site);
    }
    const wanted: [string | null | undefined, IncidentClassificationKind][] = [
      [fields.eventTypeId, 'EVENT_TYPE'],
      [fields.severityId, 'SEVERITY'],
    ];
    if (wanted.some(([value]) => value)) {
      const applicable = await this.classification.applicable(tx, site.id);
      for (const [value, kind] of wanted) {
        if (value && !applicable.some((item) => item.id === value && item.kind === kind)) {
          throw failure(
            'classification_not_applicable',
            `This ${kind === 'EVENT_TYPE' ? 'event type' : 'severity'} does not apply on the site`,
            HttpStatus.BAD_REQUEST,
            { field: kind === 'EVENT_TYPE' ? 'eventTypeId' : 'severityId' },
          );
        }
      }
    }
    return values;
  }

  private occurredAt(local: string, site: { timeZone: string }): Date {
    const instant = zonedLocalToUtc(local, site.timeZone);
    if (!instant) {
      throw failure(
        'nonexistent_local_time',
        'This time does not exist on the clocks of the site',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (instant.getTime() > this.clock.now().getTime()) {
      throw failure(
        'occurred_in_future',
        'The event cannot be in the future',
        HttpStatus.BAD_REQUEST,
      );
    }
    return instant;
  }

  /** Every required field, an active site, and a classification still applicable there. */
  private async assertSubmittable(tx: TenantTransaction, incident: IncidentRow): Promise<void> {
    const missing = missingIncidentFields({ ...incident, occurredAtLocal: incident.occurredAt });
    if (missing.length > 0) {
      throw failure('incomplete', 'Required fields are missing', HttpStatus.CONFLICT, {
        fields: missing,
      });
    }
    if (incident.site.archivedAt !== null) throw failure('site_archived', 'The site is archived');
    const applicable = await this.classification.applicable(tx, incident.siteId);
    for (const [value, field] of [
      [incident.eventTypeId, 'eventTypeId'],
      [incident.severityId, 'severityId'],
    ] as const) {
      if (!applicable.some((item) => item.id === value)) {
        throw failure(
          'classification_not_applicable',
          'A value of the classification no longer applies on the site',
          HttpStatus.CONFLICT,
          { field },
        );
      }
    }
  }

  private toView(actor: Actor, row: IncidentRow): IncidentView {
    const location = { id: row.siteId, companyId: row.site.companyId };
    const holds = (permission: PermissionKey) => actor.scopeOf(permission).coversSite(location);
    const occurredAtLocal = row.occurredAt
      ? utcToZonedLocal(row.occurredAt, row.site.timeZone)
      : null;
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      siteId: row.siteId,
      siteName: row.site.name,
      siteTimeZone: row.site.timeZone,
      companyId: row.site.companyId,
      companyName: row.site.company.name,
      occurredAt: row.occurredAt?.toISOString() ?? null,
      occurredAtLocal,
      eventType: refOf(row.eventType),
      severity: refOf(row.severity),
      title: row.title,
      description: row.description,
      locationDetail: row.locationDetail,
      reportedBy: row.reporter,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      submittedAt: row.submittedAt?.toISOString() ?? null,
      qualification: qualificationOf(row),
      availableActions: INCIDENT_WORKFLOW.available(
        row.status,
        this.contextOf(actor, row),
        holds,
      ).filter((action) => action !== 'propose_closure' || this.investigationSettled(row)),
      canQualify: isQualifiable(row.status) && holds(QUALIFY),
      missingFields: missingIncidentFields({ ...row, occurredAtLocal }),
      investigation: row.investigation,
      canOpenInvestigation:
        row.status === 'INVESTIGATING' && row.investigation === null && holds(MANAGE_INVESTIGATION),
    };
  }
}
