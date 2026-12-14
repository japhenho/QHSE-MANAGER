import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CAPA_EDITABLE_STATUSES,
  CAPA_NUMBER_DEFAULTS,
  CAPA_PENDING_STATUSES,
  CAPA_STATUSES,
  type CapaAction,
  type CapaAssignmentRequest,
  type CapaErrorReason,
  type CapaHistoryEntry,
  type CapaListQuery,
  type CapaPerson,
  type CapaPriority,
  type CapaRequirements,
  capaRequirements,
  type CapaSite,
  type CapaSourceType,
  type CapaStatus,
  type CapaSummary,
  type CapaTransitionRequest,
  type CapaType,
  type CapaView,
  type CreateCapaRequest,
  ERROR_CODES,
  isOverdue,
  type Paginated,
  PERMISSIONS,
  todayIn,
  type UpdateCapaRequest,
  type PdfParams,
} from '@qhse/shared';
import type { ExportParams } from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import type { IndicatorScope, IndicatorRecords } from '../common/indicator.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import {
  assertExportable,
  exportAuditEntry,
  exportContext,
  type ExportTable,
} from '../exports/exports.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { AuditsService } from '../audits/audits.service.js';
import { EquipmentChecksService } from '../equipment/equipment-checks.service.js';
import { SpillsService } from '../spills/spills.service.js';
import { EmissionReadingsService } from '../emissions/emission-readings.service.js';
import { InspectionsService } from '../inspections/inspections.service.js';
import { RisksService } from '../risks/risks.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { activeHoldersOn, loadGrants, type SiteLocation } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { capaTable } from './capa-export.js';
import { CAPA_WORKFLOW } from './capa.workflow.js';
import { capaPdf } from './capa-pdf.js';
import { pdfAuditEntry, pdfAuthorship, pdfContext } from '../pdf/pdf.js';
import { renderRecordPdf } from '../pdf/record-pdf.js';

const READ = PERMISSIONS.CAPA_READ;
const MANAGE = PERMISSIONS.CAPA_MANAGE;
const EXPORT = PERMISSIONS.CAPA_EXPORT;
const UNIQUE_VIOLATION = 'P2002';
const HISTORY_LIMIT = 500;
const CANDIDATE_LIMIT = 500;
const SITE_LIMIT = 500;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: CapaErrorReason,
  message: string,
  status: HttpStatus.CONFLICT | HttpStatus.BAD_REQUEST = HttpStatus.CONFLICT,
) =>
  new AppException(
    status === HttpStatus.CONFLICT ? ERROR_CODES.CONFLICT : ERROR_CODES.BAD_REQUEST,
    message,
    { status, details: { reason } },
  );
const forbidden = (message: string) => new AppException(ERROR_CODES.FORBIDDEN, message);
const idTaken = () => failure('id_taken', 'This identifier is already used');
const stale = () => failure('stale_version', 'The action was modified meanwhile; reload it');
const notEditable = () =>
  failure('not_editable', 'An action changes only while it is open or in progress');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const asStatus = (value: string | null): CapaStatus | null =>
  value !== null && (CAPA_STATUSES as readonly string[]).includes(value)
    ? (value as CapaStatus)
    : null;

/** A `date` column holds the day at UTC midnight. */
const toDay = (date: Date) => date.toISOString().slice(0, 10);
const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

const PERSON = { select: { id: true, email: true } } as const;
const INCLUDE = {
  site: {
    select: {
      name: true,
      timeZone: true,
      companyId: true,
      company: { select: { name: true } },
      capaClosureWithoutEvidenceAllowed: true,
      capaClosureWithoutVerificationAllowed: true,
    },
  },
  owner: PERSON,
  creator: PERSON,
  verifier: PERSON,
  _count: { select: { evidence: { where: { archivedAt: null } } } },
} as const;

interface CapaRow {
  id: string;
  number: string;
  status: CapaStatus;
  type: CapaType;
  priority: CapaPriority;
  title: string;
  description: string | null;
  siteId: string;
  ownerId: string;
  dueDate: Date;
  sourceType: CapaSourceType | null;
  sourceId: string | null;
  sourceReference: string | null;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  verifiedAt: Date | null;
  closedAt: Date | null;
  version: number;
  site: {
    name: string;
    timeZone: string;
    companyId: string;
    company: { name: string };
    capaClosureWithoutEvidenceAllowed: boolean;
    capaClosureWithoutVerificationAllowed: boolean;
  };
  owner: CapaPerson;
  creator: CapaPerson;
  verifier: CapaPerson | null;
  _count: { evidence: number };
}

interface SiteRow {
  id: string;
  companyId: string;
  timeZone: string;
  archivedAt: Date | null;
}

const locationOf = (row: { siteId: string; site: { companyId: string } }): SiteLocation => ({
  id: row.siteId,
  companyId: row.site.companyId,
});

const requirementsOf = (row: CapaRow): CapaRequirements => capaRequirements(row.priority, row.site);

/**
 * What the action still lacks for an action of the table, or nothing. Master prompt 5.3:
 * a critical action of a strict site is completed and closed only with evidence, and
 * closed only once someone else verified it.
 */
function missingFor(row: CapaRow, action: CapaAction): CapaErrorReason | null {
  const needs = requirementsOf(row);
  if (
    (action === 'complete' || action === 'close') &&
    needs.evidence &&
    row._count.evidence === 0
  ) {
    return 'evidence_required';
  }
  if (action === 'close' && row.status === 'COMPLETED' && needs.verification) {
    return 'verification_required';
  }
  return null;
}

/** Visibility of actions, shared with the evidence service: the sites where one reads. */
export function capaVisibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

/**
 * Corrective and preventive actions (lots P2-06, P2-07).
 *
 * An action is located on a site: whoever holds `capa:read` or `capa:manage` there sees
 * it; elsewhere it does not exist (404). `capa:manage` on the site creates it, describes
 * it and assigns it — a change of owner or due date always with a reason. Its owner, who
 * reads the actions of the site, starts it. An action from an incident, a risk or an
 * inspection finding is checked by its module (`…Service.actionSource`):
 * this module never reads another module's tables. Late or not is decided here, on the clocks of the action's site.
 *
 * Its owner completes it; someone else, never the owner, verifies its effectiveness;
 * it is then closed. Once completed nothing describes it any more but its transitions.
 */
@Injectable()
export class CapaService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly incidents: IncidentsService,
    private readonly risks: RisksService,
    private readonly inspections: InspectionsService,
    private readonly audits: AuditsService,
    private readonly equipmentChecks: EquipmentChecksService,
    private readonly spills: SpillsService,
    private readonly emissionReadings: EmissionReadingsService,
  ) {}

  /**
   * Indicator measure `ACTIONS_DUE` (P2-13): actions due in the months of the scope (due
   * dates are days of their site's calendar), not cancelled; with `completedOnTime`, only
   * those completed (and still completed, verified or closed) on or before their due day.
   */
  async countByMonthForIndicator(
    scope: IndicatorScope,
    filter: { completedOnTime: boolean },
  ): Promise<Map<string, number>> {
    if (scope.siteIds.length === 0) return new Map();
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<{ period: string; count: number }[]>`
        SELECT to_char(a.due_date, 'YYYY-MM') AS period, count(*)::int AS count
          FROM capa_actions a
          JOIN sites s ON s.tenant_id = a.tenant_id AND s.id = a.site_id
         WHERE a.site_id = ANY(${scope.siteIds}::uuid[])
           AND a.status <> 'CANCELLED'
           AND to_char(a.due_date, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND (NOT ${filter.completedOnTime}::boolean OR (
             a.status IN ('COMPLETED', 'VERIFIED', 'CLOSED')
             AND (a.completed_at AT TIME ZONE s.time_zone)::date <= a.due_date
           ))
         GROUP BY 1`;
      return new Map(rows.map((row) => [row.period, row.count]));
    });
  }

  /** The actions `countByMonthForIndicator` counts, by due date, at most `limit`. */
  async recordsForIndicator(
    scope: IndicatorScope,
    filter: { completedOnTime: boolean },
    limit: number,
  ): Promise<IndicatorRecords> {
    if (scope.siteIds.length === 0) return { total: 0, items: [] };
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          number: string;
          title: string;
          status: string;
          site_code: string;
          time_zone: string;
          due: string;
          total: number;
        }[]
      >`
        SELECT a.id, a.number, a.title, a.status::text AS status, s.code AS site_code,
               s.time_zone, to_char(a.due_date, 'YYYY-MM-DD') AS due,
               (count(*) OVER ())::int AS total
          FROM capa_actions a
          JOIN sites s ON s.tenant_id = a.tenant_id AND s.id = a.site_id
         WHERE a.site_id = ANY(${scope.siteIds}::uuid[])
           AND a.status <> 'CANCELLED'
           AND to_char(a.due_date, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND (NOT ${filter.completedOnTime}::boolean OR (
             a.status IN ('COMPLETED', 'VERIFIED', 'CLOSED')
             AND (a.completed_at AT TIME ZONE s.time_zone)::date <= a.due_date
           ))
         ORDER BY a.due_date, a.number
         LIMIT ${limit}`;
      return {
        total: rows[0]?.total ?? 0,
        items: rows.map((row) => ({
          type: 'CAPA' as const,
          id: row.id,
          number: row.number,
          title: row.title,
          status: row.status,
          siteCode: row.site_code,
          date: row.due,
          timeZone: row.time_zone,
        })),
      };
    });
  }

  list(actor: Actor, query: CapaListQuery): Promise<Paginated<CapaSummary>> {
    return this.db.run(async (tx) => {
      const where = await this.listWhere(tx, actor, query);
      const [rows, total] = await Promise.all([
        tx.capaAction.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ [query.sort]: query.order }, { number: 'asc' as const }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.capaAction.count({ where }),
      ]);
      const now = this.clock.now();
      return {
        items: rows.map((row) => this.toSummary(row, now)),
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
    query: CapaListQuery,
    params: ExportParams,
  ): Promise<{ table: ExportTable; at: Date }> {
    return this.db.run(async (tx) => {
      const where = {
        AND: [
          await this.listWhere(tx, actor, query),
          { site: { is: actor.scopeOf(EXPORT).siteFilter() } },
        ],
      };
      assertExportable(await tx.capaAction.count({ where }));
      const rows = await tx.capaAction.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ [query.sort]: query.order }, { number: 'asc' as const }],
      });
      await this.audit.record(tx, exportAuditEntry('capa', params, query, rows.length));
      const now = this.clock.now();
      const summaries = rows.map((row) => this.toSummary(row, now));
      return { table: capaTable(summaries, exportContext(params.locale)), at: now };
    });
  }

  /** What the list shows with these filters (shared by the list and its export). */
  private async listWhere(
    tx: TenantTransaction,
    actor: Actor,
    query: CapaListQuery,
  ): Promise<object> {
    return {
      AND: [
        capaVisibleTo(actor),
        query.status ? { status: query.status } : {},
        query.priority ? { priority: query.priority } : {},
        query.siteId ? { siteId: query.siteId } : {},
        query.mine ? { ownerId: actor.userId } : {},
        query.active ? { status: { in: ['OPEN' as const, 'IN_PROGRESS' as const] } } : {},
        query.sourceType && query.sourceId
          ? { sourceType: query.sourceType, sourceId: query.sourceId }
          : {},
        query.overdue ? await this.overdueFilter(tx) : {},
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

  get(actor: Actor, id: string): Promise<CapaView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  /** Active sites where the caller may create actions, by name. */
  creationSites(actor: Actor): Promise<CapaSite[]> {
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, actor.scopeOf(MANAGE).siteFilter()] },
        select: { id: true, name: true, timeZone: true, company: { select: { name: true } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      return sites.map((site) => ({
        id: site.id,
        name: site.name,
        companyName: site.company.name,
        timeZone: site.timeZone,
      }));
    });
  }

  /** Who may own an action of a site: active accounts that read the site's actions. */
  ownerCandidates(actor: Actor, siteId: string): Promise<CapaPerson[]> {
    return this.db.run(async (tx) => {
      const site = await this.requireManagedSite(tx, actor, siteId);
      return activeHoldersOn(tx, READ, site, CANDIDATE_LIMIT);
    });
  }

  create(actor: Actor, input: CreateCapaRequest): Promise<CapaView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.capaAction.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same action back to its author.
          if (existing.createdBy !== actor.userId) throw idTaken();
          return this.toView(actor, await this.requireVisible(tx, actor, existing.id));
        }
      }

      let site: SiteRow;
      let source: { type: CapaSourceType; id: string; reference: string } | null = null;
      if (input.source) {
        // The source's module decides what the caller sees: unknown, outside their scope
        // or a draft → 404 from there.
        const origin = await this.sourceOf(actor, input.source.type, input.source.id);
        if (origin.settled) throw failure('source_closed', 'The source is closed or archived');
        site = await this.requireSite(tx, origin.siteId);
        if (!actor.scopeOf(MANAGE).coversSite(site)) {
          throw forbidden('Creating actions needs capa:manage on the site of the source');
        }
        source = { type: input.source.type, id: origin.id, reference: origin.number };
      } else {
        site = await this.requireManagedSite(tx, actor, input.siteId ?? '');
      }
      if (site.archivedAt !== null) throw failure('site_archived', 'The site is archived');
      this.assertFutureOrToday(input.dueDate, site.timeZone);
      await this.assertOwner(tx, input.ownerId, site);

      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, 'capa', CAPA_NUMBER_DEFAULTS);
      try {
        await tx.capaAction.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            type: input.type,
            priority: input.priority,
            title: input.title,
            description: input.description ?? null,
            siteId: site.id,
            ownerId: input.ownerId,
            dueDate: fromDay(input.dueDate),
            sourceType: source?.type ?? null,
            sourceId: source?.id ?? null,
            sourceReference: source?.reference ?? null,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // Identifier used in another tenant (invisible here) or by a concurrent creation.
        if (clientId && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'capa.created',
        resource: { type: 'capa', id },
        metadata: {
          number,
          siteId: site.id,
          type: input.type,
          priority: input.priority,
          ownerId: input.ownerId,
          dueDate: input.dueDate,
          source,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** What describes the action. The priority is audited before and after. */
  update(actor: Actor, id: string, input: UpdateCapaRequest): Promise<CapaView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.version !== input.version) throw stale();
      if (!CAPA_EDITABLE_STATUSES.includes(row.status)) throw notEditable();
      const { version, ...fields } = input;
      const changed = Object.fromEntries(
        Object.entries(fields).filter(
          ([key, value]) => value !== undefined && row[key as keyof typeof fields] !== value,
        ),
      ) as Omit<UpdateCapaRequest, 'version'>;
      const { count } = await tx.capaAction.updateMany({
        where: { id, version },
        data: { ...changed, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'capa.updated',
        resource: { type: 'capa', id },
        metadata: {
          number: row.number,
          fields: Object.keys(changed).sort(),
          ...(changed.priority === undefined
            ? {}
            : { priority: { before: row.priority, after: changed.priority } }),
          ...(changed.type === undefined
            ? {}
            : { type: { before: row.type, after: changed.type } }),
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Owner and due date, with a reason, audited before and after. */
  reassign(actor: Actor, id: string, input: CapaAssignmentRequest): Promise<CapaView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.version !== input.version) throw stale();
      if (!CAPA_EDITABLE_STATUSES.includes(row.status)) throw notEditable();
      const before = { ownerId: row.ownerId, dueDate: toDay(row.dueDate) };
      if (input.dueDate !== before.dueDate) {
        this.assertFutureOrToday(input.dueDate, row.site.timeZone);
      }
      if (input.ownerId !== before.ownerId) {
        await this.assertOwner(tx, input.ownerId, locationOf(row));
      }
      const { count } = await tx.capaAction.updateMany({
        where: { id, version: input.version },
        data: {
          ownerId: input.ownerId,
          dueDate: fromDay(input.dueDate),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'capa.reassigned',
        resource: { type: 'capa', id },
        // The status does not change; the transition carries the reason to the journal.
        transition: { from: row.status, to: row.status, reason: input.reason },
        metadata: {
          number: row.number,
          before,
          after: { ownerId: input.ownerId, dueDate: input.dueDate },
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: CapaTransitionRequest): Promise<CapaView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const location = locationOf(row);
      const rule = CAPA_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: { isOwner: row.ownerId === actor.userId },
        holds: (permission) => actor.scopeOf(permission).coversSite(location),
      });
      if (row.version !== input.version) throw stale();
      const missing = missingFor(row, input.action);
      if (missing === 'evidence_required') {
        throw failure(missing, 'A critical action needs evidence on this site');
      }
      if (missing === 'verification_required') {
        throw failure(missing, 'A critical action is verified by someone else before closure');
      }
      const { count } = await tx.capaAction.updateMany({
        where: { id, version: input.version, status: rule.from },
        data: {
          status: rule.to,
          ...this.effectsOf(input.action, rule.to, actor),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(
        tx,
        CAPA_WORKFLOW.auditEntry(rule, { type: 'capa', id }, input.reason, {
          number: row.number,
          siteId: row.siteId,
        }),
      );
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
      await this.audit.record(tx, pdfAuditEntry('capa', id, params));
      return { view, history, authorship, now: this.clock.now() };
    });
    const record = capaPdf(read.view, read.history, pdfContext(params.locale), read);
    return { number: read.view.number, content: await renderRecordPdf(record) };
  }

  /** What happened to an action, oldest first, read from the audit log. */
  history(actor: Actor, id: string): Promise<CapaHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: 'capa', resourceId: id },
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
   * An action named by another module (the compliance register, P3-10): its number and
   * site, if the caller sees it; 404 otherwise.
   */
  reference(actor: Actor, id: string): Promise<{ id: string; number: string; siteId: string }> {
    return this.db.run(async (tx) => {
      const row = await tx.capaAction.findFirst({
        where: { AND: [{ id }, capaVisibleTo(actor)] },
        select: { id: true, number: true, siteId: true },
      });
      if (!row) throw new AppException(ERROR_CODES.NOT_FOUND, 'Action not found');
      return row;
    });
  }

  // ---------------------------------------------------------------- rules

  /** Asks the source's module: each decides what the caller sees of its records. */
  private sourceOf(
    actor: Actor,
    type: CapaSourceType,
    id: string,
  ): Promise<{ id: string; number: string; siteId: string; settled: boolean }> {
    switch (type) {
      case 'INCIDENT':
        return this.incidents.actionSource(actor, id);
      case 'RISK':
        return this.risks.actionSource(actor, id);
      case 'INSPECTION_FINDING':
        return this.inspections.actionSource(actor, id);
      case 'AUDIT_FINDING':
        return this.audits.actionSource(actor, id);
      case 'EQUIPMENT_CHECK':
        return this.equipmentChecks.actionSource(actor, id);
      case 'SPILL':
        return this.spills.actionSource(actor, id);
      case 'EMISSION_READING':
        return this.emissionReadings.actionSource(actor, id);
    }
  }

  /** What a transition writes besides the status: dates, and the verification. */
  private effectsOf(action: CapaAction, to: CapaStatus, actor: Actor): object {
    const now = this.clock.now();
    const forgetVerification = { verifiedBy: null, verifiedAt: null };
    switch (action) {
      case 'start':
        return { startedAt: now };
      case 'complete':
        return { completedAt: now };
      case 'verify_effective':
        return { verifiedBy: actor.userId, verifiedAt: now };
      case 'verify_ineffective':
        return { completedAt: null };
      case 'close':
        return { closedAt: now };
      case 'cancel':
        return {};
      case 'reopen':
        // Back to work: what was done and verified is to be done and verified again.
        return to === 'OPEN'
          ? { ...forgetVerification, startedAt: null, completedAt: null, closedAt: null }
          : { ...forgetVerification, completedAt: null, closedAt: null };
    }
  }

  /**
   * Late actions: still to be done, due before today — today being, for each time zone
   * of the tenant's sites, the date on that zone's clocks.
   */
  private async overdueFilter(tx: TenantTransaction): Promise<object> {
    const zones = await tx.site.findMany({ select: { timeZone: true }, distinct: ['timeZone'] });
    const now = this.clock.now();
    return {
      status: { in: [...CAPA_PENDING_STATUSES] },
      OR: zones.map(({ timeZone }) => ({
        site: { is: { timeZone } },
        dueDate: { lt: fromDay(todayIn(timeZone, now)) },
      })),
    };
  }

  /** A due date is never set in the past of the site's calendar. */
  private assertFutureOrToday(dueDate: string, timeZone: string): void {
    if (dueDate < todayIn(timeZone, this.clock.now())) {
      throw failure('due_date_past', 'The due date is over', HttpStatus.BAD_REQUEST);
    }
  }

  /** The owner is an active account that reads the actions of the site. */
  private async assertOwner(tx: TenantTransaction, ownerId: string, site: SiteLocation) {
    const user = await tx.user.findFirst({
      where: { id: ownerId, status: 'ACTIVE', archivedAt: null },
      select: { id: true },
    });
    const grants = user ? await loadGrants(tx, user.id) : undefined;
    if (!grants?.scopeOf(READ).coversSite(site)) {
      throw failure(
        'owner_unavailable',
        'The owner must be an active account that reads the actions of the site',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // -------------------------------------------------------------- reading

  private async requireSite(tx: TenantTransaction, siteId: string): Promise<SiteRow> {
    const site = await tx.site.findFirst({
      where: { id: siteId },
      select: { id: true, companyId: true, timeZone: true, archivedAt: true },
    });
    if (!site) throw notFound('Site');
    return site;
  }

  /** A site where the caller manages actions; elsewhere, the answer of an unknown site. */
  private async requireManagedSite(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
  ): Promise<SiteRow> {
    const site = await tx.site.findFirst({
      where: { AND: [{ id: siteId }, actor.scopeOf(MANAGE).siteFilter()] },
      select: { id: true, companyId: true, timeZone: true, archivedAt: true },
    });
    if (!site) throw notFound('Site');
    return site;
  }

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<CapaRow> {
    const row = await tx.capaAction.findFirst({
      where: { AND: [{ id }, capaVisibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Action');
    return row;
  }

  /** An action the caller sees and manages; seen but not managed: 403. */
  private async requireManaged(tx: TenantTransaction, actor: Actor, id: string): Promise<CapaRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!actor.scopeOf(MANAGE).coversSite(locationOf(row))) {
      throw forbidden('Changing an action needs capa:manage on its site');
    }
    return row;
  }

  private toSummary(row: CapaRow, now: Date): CapaSummary {
    const dueDate = toDay(row.dueDate);
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      type: row.type,
      priority: row.priority,
      title: row.title,
      siteId: row.siteId,
      siteName: row.site.name,
      siteTimeZone: row.site.timeZone,
      owner: row.owner,
      dueDate,
      overdue: isOverdue({ status: row.status, dueDate }, row.site.timeZone, now),
      source:
        row.sourceType && row.sourceId && row.sourceReference
          ? { type: row.sourceType, id: row.sourceId, reference: row.sourceReference }
          : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toView(actor: Actor, row: CapaRow): CapaView {
    const location = locationOf(row);
    return {
      ...this.toSummary(row, this.clock.now()),
      description: row.description,
      companyName: row.site.company.name,
      createdBy: row.creator,
      startedAt: row.startedAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      verification:
        row.verifier && row.verifiedAt
          ? { by: row.verifier, at: row.verifiedAt.toISOString() }
          : null,
      closedAt: row.closedAt?.toISOString() ?? null,
      requirements: requirementsOf(row),
      evidenceCount: row._count.evidence,
      version: row.version,
      availableActions: CAPA_WORKFLOW.available(
        row.status,
        { isOwner: row.ownerId === actor.userId },
        (permission) => actor.scopeOf(permission).coversSite(location),
      ).filter((action) => missingFor(row, action) === null),
      canManage:
        CAPA_EDITABLE_STATUSES.includes(row.status) && actor.scopeOf(MANAGE).coversSite(location),
    };
  }
}
