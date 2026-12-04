import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateIncidentRequest,
  ERROR_CODES,
  INCIDENT_NUMBER_DEFAULTS,
  type IncidentClassificationKind,
  type IncidentClassificationRef,
  type IncidentErrorReason,
  type IncidentListQuery,
  type IncidentStatus,
  type IncidentTransitionRequest,
  type IncidentView,
  missingIncidentFields,
  type Paginated,
  type PermissionKey,
  type ReportingSite,
  type ResolvedClassificationValue,
  PERMISSIONS,
  type UpdateIncidentRequest,
  utcToZonedLocal,
  zonedLocalToUtc,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import {
  IncidentClassificationService,
  labelsOf,
} from '../incident-classification/incident-classification.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { INCIDENT_WORKFLOW } from './incident.workflow.js';

const UNIQUE_VIOLATION = 'P2002';
const READ = PERMISSIONS.INCIDENT_READ;
const REPORT = PERMISSIONS.INCIDENT_REPORT;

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
      company: { select: { name: true } },
    },
  },
  eventType: CLASSIFICATION_SELECT,
  severity: CLASSIFICATION_SELECT,
  reporter: { select: { id: true, email: true } },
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
  site: {
    name: string;
    timeZone: string;
    companyId: string;
    archivedAt: Date | null;
    company: { name: string };
  };
  eventType: ClassificationRow | null;
  severity: ClassificationRow | null;
  reporter: { id: string; email: string };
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

  list(actor: Actor, query: IncidentListQuery): Promise<Paginated<IncidentView>> {
    const where = {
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
      return (await this.classification.applicable(tx, site.id)).map((row) => ({
        id: row.id,
        kind: row.kind,
        code: row.code,
        labels: labelsOf(row.labels),
        rank: row.rank,
        origin: row.siteId === null ? ('tenant' as const) : ('site' as const),
      }));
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
        context: { isReporter: incident.reportedBy === actor.userId },
        holds: (permission) => actor.scopeOf(permission).coversSite(location),
      });
      if (incident.version !== input.version) throw stale();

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

  /** Drafts of the caller, and submitted incidents of the sites where they read incidents. */
  private visibleTo(actor: Actor): object {
    return {
      OR: [
        { status: 'DRAFT', reportedBy: actor.userId },
        { status: { not: 'DRAFT' }, site: { is: actor.scopeOf(READ).siteFilter() } },
      ],
    };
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
      availableActions: INCIDENT_WORKFLOW.available(
        row.status,
        { isReporter: row.reportedBy === actor.userId },
        holds,
      ),
      missingFields: missingIncidentFields({ ...row, occurredAtLocal }),
    };
  }
}
