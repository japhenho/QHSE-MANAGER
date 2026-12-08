import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreatePpeIssueRequest,
  ERROR_CODES,
  type LocalizedLabels,
  type Paginated,
  type PermissionKey,
  PERMISSIONS,
  PPE_ISSUE_NUMBER_DEFAULTS,
  type PpeIssueHistoryEntry,
  type PpeIssueListQuery,
  type PpeIssueOptions,
  type PpeIssueOptionsQuery,
  type PpeIssueStatus,
  type PpeIssueSummary,
  type PpeIssueTransitionRequest,
  type PpeIssueView,
  type PpePerson,
  type PpeRenewalFilter,
  type PpeSite,
  ppeDueOn,
  ppeRenewalHorizon,
  ppeRenewalState,
  todayIn,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { type PersonPlacement, PeopleService } from '../people/people.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { PPE_ISSUE_WORKFLOW } from './ppe-issue.workflow.js';
import { ppeConflict, PpeItemsService } from './ppe-items.service.js';

const READ = PERMISSIONS.PPE_READ;
const MANAGE = PERMISSIONS.PPE_MANAGE;
const RESOURCE = 'ppe_issue';
const UNIQUE_VIOLATION = 'P2002';
/** Sites offered to issue an article, at most. */
const SITE_LIMIT = 500;
/** People offered to receive an article, at most. */
const PEOPLE_LIMIT = 500;
const HISTORY_LIMIT = 200;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const invalidDate = (reason: 'date_in_future' | 'date_before_issue', message: string) =>
  new AppException(ERROR_CODES.VALIDATION_FAILED, message, {
    status: HttpStatus.BAD_REQUEST,
    details: { reason },
  });
const idTaken = () => ppeConflict('id_taken', 'This identifier is already used');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

const toDay = (date: Date) => date.toISOString().slice(0, 10);
const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

const USER = { select: { id: true, email: true } } as const;
const SITE = {
  select: {
    id: true,
    name: true,
    timeZone: true,
    companyId: true,
    archivedAt: true,
    company: { select: { name: true } },
  },
} as const;
const ITEM = { select: { id: true, code: true, labels: true } } as const;
const SUMMARY_INCLUDE = { item: ITEM, site: SITE } as const;
const INCLUDE = { ...SUMMARY_INCLUDE, creator: USER, closer: USER } as const;

interface SiteRow {
  id: string;
  name: string;
  timeZone: string;
  companyId: string;
  archivedAt: Date | null;
  company: { name: string };
}

interface SummaryRow {
  id: string;
  number: string;
  personId: string;
  size: string | null;
  issuedOn: Date;
  dueOn: Date | null;
  status: string;
  item: { id: string; code: string; labels: unknown };
  site: SiteRow;
}

type IssueRow = NonNullable<Awaited<ReturnType<PpeIssuesService['findVisible']>>>;

const toSite = (site: SiteRow): PpeSite => ({
  id: site.id,
  name: site.name,
  companyName: site.company.name,
  timeZone: site.timeZone,
});
const toPerson = (person: PersonPlacement): PpePerson => ({
  id: person.id,
  number: person.number,
  lastName: person.lastName,
  firstName: person.firstName,
  archived: person.archived,
});

/** Issues on the sites where the caller reads or manages PPE. */
function issuesVisibleTo(actor: Actor): object {
  return {
    OR: [
      { site: { is: actor.scopeOf(READ).siteFilter() } },
      { site: { is: actor.scopeOf(MANAGE).siteFilter() } },
    ],
  };
}

/**
 * PPE issues (lot P3-11).
 *
 * An issue belongs to the site of the person when it was made: whoever holds `ppe:read`
 * or `ppe:manage` there sees it; elsewhere it does not exist (404). Seen, a holder of
 * `ppe:manage` on the site (else `403` `outside_scope`) issues articles to the people of
 * the site and records a return, or a loss with a reason. Its renewal date is computed
 * when issued, from the article's lifespan; whether it is due is decided on the site's
 * calendar. Nothing is deleted and what was issued never changes (database trigger).
 *
 * People are read through `PeopleService`, never the `people` table.
 */
@Injectable()
export class PpeIssuesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly people: PeopleService,
    private readonly items: PpeItemsService,
  ) {}

  list(actor: Actor, query: PpeIssueListQuery): Promise<Paginated<PpeIssueSummary>> {
    return this.db.run(async (tx) => {
      const where = {
        AND: [
          issuesVisibleTo(actor),
          ...(query.status ? [{ status: query.status }] : []),
          ...(query.siteId ? [{ siteId: query.siteId }] : []),
          ...(query.personId ? [{ personId: query.personId }] : []),
          ...(query.itemId ? [{ itemId: query.itemId }] : []),
          ...(query.renewal ? [await this.renewalFilter(tx, query.renewal)] : []),
        ],
      };
      const orderBy = query.renewal
        ? [{ dueOn: 'asc' as const }, { number: 'asc' as const }]
        : [{ issuedOn: 'desc' as const }, { number: 'desc' as const }];
      const [rows, total] = await Promise.all([
        tx.ppeIssue.findMany({
          where,
          include: SUMMARY_INCLUDE,
          orderBy,
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.ppeIssue.count({ where }),
      ]);
      const people = await this.people.placesOf(rows.map((row) => row.personId));
      return {
        items: rows.map((row) => this.summaryOf(row, people)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /**
   * Active sites where the caller issues articles; with one of them, its active people,
   * the active articles and today on its calendar.
   */
  options(actor: Actor, query: PpeIssueOptionsQuery): Promise<PpeIssueOptions> {
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, actor.scopeOf(MANAGE).siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: SITE_LIMIT,
      });
      const site = query.siteId ? sites.find((candidate) => candidate.id === query.siteId) : null;
      if (query.siteId && !site) throw notFound('Site');
      if (!site) return { sites: sites.map(toSite), items: [], people: [], today: null };
      const [items, people] = await Promise.all([
        this.items.active(),
        this.people.activeOnSite(site.id, PEOPLE_LIMIT),
      ]);
      return {
        sites: sites.map(toSite),
        items,
        people: people.map(toPerson),
        today: todayIn(site.timeZone, this.clock.now()),
      };
    });
  }

  get(actor: Actor, id: string): Promise<PpeIssueView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  history(actor: Actor, id: string): Promise<PpeIssueHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: RESOURCE, resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => ({
        id: event.id,
        occurredAt: event.occurredAt.toISOString(),
        action: event.action,
        actorEmail: event.actor?.email ?? null,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        reason: event.reason,
      }));
    });
  }

  create(actor: Actor, input: CreatePpeIssueRequest): Promise<PpeIssueView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.ppeIssue.findUnique({
          where: { id: input.id },
          select: { createdBy: true, personId: true, itemId: true },
        });
        if (existing) {
          // A retried issue (lost answer) gives the same record back to its author.
          if (
            existing.createdBy !== actor.userId ||
            existing.personId !== input.personId ||
            existing.itemId !== input.itemId
          ) {
            throw idTaken();
          }
          return this.toView(actor, await this.requireVisible(tx, actor, input.id));
        }
      }
      const person = await this.people.placeOf(input.personId);
      const location = { id: person.site.id, companyId: person.site.companyId };
      if (!actor.scopeOf(MANAGE).coversSite(location)) {
        if (actor.scopeOf(READ).coversSite(location)) throw outsideScope();
        throw notFound('Person');
      }
      if (person.archived) {
        throw ppeConflict('person_archived', 'No article is issued to an archived person');
      }
      const site = await tx.site.findUnique({ where: { id: person.site.id }, select: SITE.select });
      if (!site) throw notFound('Site');
      if (site.archivedAt !== null) {
        throw ppeConflict('site_archived', 'No article is issued on an archived site');
      }
      const item = await tx.ppeItem.findUnique({ where: { id: input.itemId } });
      if (!item) throw notFound('PPE article');
      if (item.archivedAt !== null) throw ppeConflict('item_archived', 'This article is archived');
      if (input.issuedOn > todayIn(site.timeZone, this.clock.now())) {
        throw invalidDate('date_in_future', 'An article is not issued in the future');
      }
      const dueOn = ppeDueOn(input.issuedOn, item.lifespanMonths);
      const id = input.id ?? uuidv7();
      const number = await this.numbering.next(tx, 'ppe_issue', PPE_ISSUE_NUMBER_DEFAULTS);
      try {
        await tx.ppeIssue.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            personId: person.id,
            itemId: item.id,
            siteId: site.id,
            size: input.size,
            issuedOn: fromDay(input.issuedOn),
            dueOn: dueOn === null ? null : fromDay(dueOn),
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (input.id && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'ppe_issue.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          personNumber: person.number,
          itemCode: item.code,
          siteId: site.id,
          issuedOn: input.issuedOn,
          dueOn,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(actor: Actor, id: string, input: PpeIssueTransitionRequest): Promise<PpeIssueView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const rule = PPE_ISSUE_WORKFLOW.authorize({
        from: row.status as PpeIssueStatus,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => this.holds(actor, row, permission),
      });
      if (row.version !== input.version) throw this.stale();
      if (input.on > this.today(row)) {
        throw invalidDate('date_in_future', 'This day is not over yet on the site');
      }
      if (input.on < toDay(row.issuedOn)) {
        throw invalidDate('date_before_issue', 'This day is before the article was issued');
      }
      const day = fromDay(input.on);
      const { count } = await tx.ppeIssue.updateMany({
        where: { id, version: input.version, status: rule.from },
        data: {
          status: rule.to,
          ...(rule.action === 'return'
            ? { returnedOn: day }
            : { lostOn: day, lossReason: input.reason?.trim() ?? null }),
          closedAt: this.clock.now(),
          closedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(
        tx,
        PPE_ISSUE_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          itemCode: row.item.code,
          on: input.on,
        }),
      );
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  // ---------------------------------------------------------------- helpers

  /**
   * Issues still held whose renewal date is reached (`due`) or reached within the window
   * (`soon`, due ones included) — today being, for each time zone of the tenant's sites,
   * the date on that zone's clocks.
   */
  private async renewalFilter(tx: TenantTransaction, filter: PpeRenewalFilter): Promise<object> {
    const zones = await tx.site.findMany({ select: { timeZone: true }, distinct: ['timeZone'] });
    const now = this.clock.now();
    return {
      status: 'ISSUED',
      OR: zones.map(({ timeZone }) => {
        const today = todayIn(timeZone, now);
        const limit = filter === 'due' ? today : ppeRenewalHorizon(today);
        return { site: { is: { timeZone } }, dueOn: { lte: fromDay(limit) } };
      }),
    };
  }

  findVisible(tx: TenantTransaction, actor: Actor, id: string) {
    return tx.ppeIssue.findFirst({
      where: { AND: [{ id }, issuesVisibleTo(actor)] },
      include: INCLUDE,
    });
  }

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<IssueRow> {
    const row = await this.findVisible(tx, actor, id);
    if (!row) throw notFound('PPE issue');
    return row;
  }

  private holds(actor: Actor, row: IssueRow, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite({ id: row.site.id, companyId: row.site.companyId });
  }

  private today(row: { site: { timeZone: string } }): string {
    return todayIn(row.site.timeZone, this.clock.now());
  }

  private stale(): AppException {
    return ppeConflict('stale_version', 'The issue changed since it was read');
  }

  private summaryOf(
    row: SummaryRow,
    people: ReadonlyMap<string, PersonPlacement>,
  ): PpeIssueSummary {
    const person = people.get(row.personId);
    if (!person) throw notFound('Person');
    const status = row.status as PpeIssueStatus;
    const dueOn = row.dueOn ? toDay(row.dueOn) : null;
    return {
      id: row.id,
      number: row.number,
      person: toPerson(person),
      item: {
        id: row.item.id,
        code: row.item.code,
        labels: row.item.labels as Partial<LocalizedLabels>,
      },
      site: toSite(row.site),
      size: row.size,
      issuedOn: toDay(row.issuedOn),
      dueOn,
      status,
      renewal: ppeRenewalState({ status, dueOn }, this.today(row)),
    };
  }

  private async toView(actor: Actor, row: IssueRow): Promise<PpeIssueView> {
    const people = await this.people.placesOf([row.personId]);
    const status = row.status as PpeIssueStatus;
    return {
      ...this.summaryOf(row, people),
      today: this.today(row),
      returnedOn: row.returnedOn ? toDay(row.returnedOn) : null,
      lostOn: row.lostOn ? toDay(row.lostOn) : null,
      lossReason: row.lossReason,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedBy: row.closer,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      version: row.version,
      availableActions: PPE_ISSUE_WORKFLOW.available(status, {}, (permission) =>
        this.holds(actor, row, permission),
      ),
    };
  }
}
