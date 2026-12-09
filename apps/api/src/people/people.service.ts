import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreatePersonRequest,
  ERROR_CODES,
  type Paginated,
  PERMISSIONS,
  type PeopleErrorReason,
  PERSON_NUMBER_DEFAULTS,
  type PersonFormOptions,
  type PersonListQuery,
  type PersonView,
  type UpdatePersonRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { ContractorsService } from '../contractors/contractors.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const READ = PERMISSIONS.PEOPLE_READ;
const MANAGE = PERMISSIONS.PEOPLE_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const OPTIONS_LIMIT = 500;
const RESOURCE = 'person';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
/** `reason` is a stable key the web application translates; `message` is for developers. */
const conflict = (reason: PeopleErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const idTaken = () => conflict('id_taken', 'This identifier is already used');

const PLACE = { select: { id: true, name: true } } as const;
const SITE = { select: { id: true, name: true, companyId: true, archivedAt: true } } as const;
const PERSON_INCLUDE = {
  site: SITE,
  employer: { select: { id: true, name: true, archivedAt: true } },
  account: { select: { id: true, email: true } },
} as const;

interface SiteRow {
  id: string;
  name: string;
  companyId: string;
  archivedAt: Date | null;
}

interface PersonRow {
  id: string;
  number: string;
  lastName: string;
  firstName: string;
  employeeNumber: string | null;
  siteId: string;
  employerId: string;
  userId: string | null;
  contractorId: string | null;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
  site: SiteRow;
  employer: { id: string; name: string; archivedAt: Date | null };
  account: { id: string; email: string } | null;
}

/**
 * Where a person works, for the modules that attach records to people (qualifications,
 * fitness...). It says nothing about who may see the person: the caller applies its own
 * permissions to `site` and answers 404 outside them.
 */
export interface PersonPlacement {
  id: string;
  number: string;
  lastName: string;
  firstName: string;
  archived: boolean;
  site: { id: string; name: string; companyId: string; timeZone: string };
  /** The contractor employing the person (P3-12), if any. */
  contractorId: string | null;
}

const location = (site: SiteRow) => ({ id: site.id, companyId: site.companyId });

/** A person is seen by whoever reads or manages the people of their site. */
function visibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

function archiveFilter(status: PersonListQuery['status']): object {
  if (status === 'active') return { archivedAt: null };
  if (status === 'archived') return { archivedAt: { not: null } };
  return {};
}

/**
 * Register of people (lot P3-01).
 *
 * A person is assigned to a site: whoever holds `people:read` or `people:manage` there
 * sees them; elsewhere they do not exist (404). `people:manage` on the site registers,
 * edits, archives and restores; moving a person to another site needs it on both. The
 * employer is an active company owning a site the caller manages people of (any active
 * company for a manager of the whole tenant). Linking an account needs `user:read` on
 * the whole tenant; an account is linked to one person at most and the link grants
 * nothing. Nothing is deleted (database trigger); every write is audited.
 */
const PLACEMENT = {
  id: true,
  number: true,
  lastName: true,
  firstName: true,
  archivedAt: true,
  contractorId: true,
  site: { select: { id: true, name: true, companyId: true, timeZone: true } },
} as const;

@Injectable()
export class PeopleService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly contractors: ContractorsService,
  ) {}

  list(actor: Actor, query: PersonListQuery): Promise<Paginated<PersonView>> {
    const where = {
      AND: [
        visibleTo(actor),
        archiveFilter(query.status),
        query.siteId ? { siteId: query.siteId } : {},
        query.employerId ? { employerId: query.employerId } : {},
        query.contractorId ? { contractorId: query.contractorId } : {},
        query.search
          ? {
              OR: ['lastName', 'firstName', 'number', 'employeeNumber'].map((field) => ({
                [field]: { contains: query.search, mode: 'insensitive' },
              })),
            }
          : {},
      ],
    };
    const orderBy =
      query.sort === 'lastName'
        ? [{ lastName: query.order }, { firstName: query.order }, { id: 'asc' as const }]
        : [{ [query.sort]: query.order }, { id: 'asc' as const }];
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.person.findMany({
          where,
          include: PERSON_INCLUDE,
          orderBy,
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.person.count({ where }),
      ]);
      return {
        items: await this.views(actor, rows),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  options(actor: Actor): Promise<PersonFormOptions> {
    const scope = actor.scopeOf(MANAGE);
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, scope.siteFilter()] },
        select: { id: true, name: true, companyId: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: OPTIONS_LIMIT,
      });
      const employers = await tx.company.findMany({
        where: {
          AND: [
            { archivedAt: null },
            scope.tenantWide ? {} : { id: { in: [...new Set(sites.map((s) => s.companyId))] } },
          ],
        },
        select: PLACE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: OPTIONS_LIMIT,
      });
      const contractors = scope.isEmpty
        ? []
        : (await this.contractors.available()).map(({ id, number, name }) => ({
            id,
            number,
            name,
          }));
      return { sites, employers, contractors, canLinkAccount: this.canLinkAccount(actor) };
    });
  }

  get(actor: Actor, id: string): Promise<PersonView> {
    return this.db.run(async (tx) => this.view(actor, await this.requireVisible(tx, actor, id)));
  }

  create(actor: Actor, input: CreatePersonRequest): Promise<PersonView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.person.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same person back to its author.
          if (existing.createdBy !== actor.userId) throw idTaken();
          return this.view(actor, await this.requireVisible(tx, actor, existing.id));
        }
      }
      const site = await this.requireManagedSite(tx, actor, input.siteId);
      await this.requireEmployer(tx, actor, input.employerId);
      const employeeNumber = input.employeeNumber ?? null;
      const userId = input.userId ?? null;
      await this.assertAvailable(tx, actor, { employeeNumber, userId });
      const contractorId = input.contractorId ?? null;
      if (contractorId !== null) await this.requireContractor(contractorId);

      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, 'person', PERSON_NUMBER_DEFAULTS);
      await this.unique(clientId, () =>
        tx.person.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            lastName: input.lastName,
            firstName: input.firstName,
            employeeNumber,
            siteId: site.id,
            employerId: input.employerId,
            userId,
            contractorId,
            createdBy: actor.userId,
          },
        }),
      );
      await this.audit.record(tx, {
        action: 'person.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          siteId: site.id,
          employerId: input.employerId,
          accountLinked: userId !== null,
          contractorId,
        },
      });
      return this.view(actor, await this.requireVisible(tx, actor, id));
    });
  }

  update(actor: Actor, id: string, input: UpdatePersonRequest): Promise<PersonView> {
    return this.db.run(async (tx) => {
      const person = await this.requireManaged(tx, actor, id);
      if (person.archivedAt !== null) {
        throw conflict('archived', 'An archived person cannot be modified');
      }
      if (person.version !== input.version) throw this.stale();

      const changes: Partial<{
        siteId: string;
        employerId: string;
        lastName: string;
        firstName: string;
        employeeNumber: string | null;
        userId: string | null;
        contractorId: string | null;
      }> = {};
      for (const field of [
        'siteId',
        'employerId',
        'lastName',
        'firstName',
        'employeeNumber',
        'userId',
        'contractorId',
      ] as const) {
        const value = input[field];
        if (value !== undefined && value !== person[field])
          Object.assign(changes, { [field]: value });
      }
      if (Object.keys(changes).length === 0) return this.view(actor, person);

      if (changes.siteId !== undefined) await this.requireManagedSite(tx, actor, changes.siteId);
      if (changes.employerId !== undefined) {
        await this.requireEmployer(tx, actor, changes.employerId);
      }
      if (changes.contractorId) await this.requireContractor(changes.contractorId);
      await this.assertAvailable(tx, actor, {
        employeeNumber: changes.employeeNumber ?? null,
        userId: changes.userId ?? null,
        // Unlinking needs the same right as linking: whoever cannot see accounts cannot
        // touch the link.
        unlinks: changes.userId === null,
      });

      const { count } = await this.unique(undefined, () =>
        tx.person.updateMany({
          where: { id, version: input.version, archivedAt: null },
          data: { ...changes, version: { increment: 1 } },
        }),
      );
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'person.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          // Field names only: the account linked is named by its identifier, never its e-mail.
          fields: Object.keys(changes).join(','),
          ...(changes.siteId !== undefined ? { siteId: changes.siteId } : {}),
          ...(changes.employerId !== undefined ? { employerId: changes.employerId } : {}),
          ...(changes.userId !== undefined ? { accountLinked: changes.userId !== null } : {}),
          ...(changes.contractorId !== undefined ? { contractorId: changes.contractorId } : {}),
        },
      });
      return this.view(actor, await this.requireVisible(tx, actor, id));
    });
  }

  archive(actor: Actor, id: string): Promise<PersonView> {
    return this.db.run(async (tx) => {
      const person = await this.requireManaged(tx, actor, id);
      if (person.archivedAt === null) {
        await tx.person.update({
          where: { id },
          data: {
            archivedAt: this.clock.now(),
            archivedBy: actor.userId,
            version: { increment: 1 },
          },
        });
        await this.audit.record(tx, {
          action: 'person.archived',
          resource: { type: RESOURCE, id },
          transition: { from: 'ACTIVE', to: 'ARCHIVED' },
        });
      }
      return this.view(actor, await this.requireVisible(tx, actor, id));
    });
  }

  restore(actor: Actor, id: string): Promise<PersonView> {
    return this.db.run(async (tx) => {
      const person = await this.requireManaged(tx, actor, id);
      if (person.archivedAt !== null) {
        if (person.site.archivedAt !== null) {
          throw conflict('site_archived', 'The site of this person is archived');
        }
        await tx.person.update({
          where: { id },
          data: { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: 'person.restored',
          resource: { type: RESOURCE, id },
          transition: { from: 'ARCHIVED', to: 'ACTIVE' },
        });
      }
      return this.view(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * The placement of a person of the tenant, or 404. No visibility check: see
   * `PersonPlacement`. Joins the caller's unit of work when called inside one.
   */
  placeOf(id: string): Promise<PersonPlacement> {
    return this.db.run(async (tx) => {
      const row = await tx.person.findFirst({ where: { id }, select: PLACEMENT });
      if (!row) throw notFound('Person');
      const { archivedAt, ...person } = row;
      return { ...person, archived: archivedAt !== null };
    });
  }

  /** Several people at once, by identifier; those unknown are left out (lot P3-03). */
  placesOf(ids: readonly string[]): Promise<Map<string, PersonPlacement>> {
    if (ids.length === 0) return Promise.resolve(new Map());
    return this.db.run(async (tx) => {
      const rows = await tx.person.findMany({
        where: { id: { in: [...new Set(ids)] } },
        select: PLACEMENT,
      });
      return new Map(
        rows.map(({ archivedAt, ...person }) => [
          person.id,
          { ...person, archived: archivedAt !== null },
        ]),
      );
    });
  }

  /**
   * The site of the active person record of each account that has one (lot P3-09: an
   * auditor does not audit their own site). No visibility check; joins the caller's unit
   * of work when called inside one.
   */
  sitesOfAccounts(userIds: readonly string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return Promise.resolve(new Map());
    return this.db.run(async (tx) => {
      const rows = await tx.person.findMany({
        where: { userId: { in: [...new Set(userIds)] }, archivedAt: null },
        select: { userId: true, siteId: true },
      });
      return new Map(
        rows.flatMap((row) => (row.userId === null ? [] : [[row.userId, row.siteId] as const])),
      );
    });
  }

  /** Active people of a site, by name, at most `limit` (lot P3-03). */
  activeOnSite(siteId: string, limit: number): Promise<PersonPlacement[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.person.findMany({
        where: { siteId, archivedAt: null },
        select: PLACEMENT,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { number: 'asc' }],
        take: limit,
      });
      return rows.map(({ archivedAt, ...person }) => ({
        ...person,
        archived: archivedAt !== null,
      }));
    });
  }

  // ---------------------------------------------------------------- helpers

  private canLinkAccount(actor: Actor): boolean {
    return actor.permissions.has(PERMISSIONS.USER_READ);
  }

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<PersonRow> {
    const row = await tx.person.findFirst({
      where: { AND: [{ id }, visibleTo(actor)] },
      include: PERSON_INCLUDE,
    });
    if (!row) throw notFound('Person');
    return row;
  }

  /** Visible but not manageable: forbidden. Not visible: 404, like an unknown id. */
  private async requireManaged(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<PersonRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!actor.scopeOf(MANAGE).coversSite(location(row.site))) throw outsideScope();
    return row;
  }

  private async requireManagedSite(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
  ): Promise<SiteRow> {
    const site = await tx.site.findFirst({ where: { id: siteId }, select: SITE.select });
    if (!site || !actor.scopeOf(MANAGE).coversSite(location(site))) throw notFound('Site');
    if (site.archivedAt !== null) throw conflict('site_archived', 'The site is archived');
    return site;
  }

  /** An active company owning a site the caller manages people of (any, tenant-wide). */
  private async requireEmployer(
    tx: TenantTransaction,
    actor: Actor,
    companyId: string,
  ): Promise<void> {
    const scope = actor.scopeOf(MANAGE);
    const company = await tx.company.findFirst({
      where: { id: companyId },
      select: { id: true, archivedAt: true },
    });
    const covered =
      company !== null &&
      (scope.tenantWide ||
        (await tx.site.count({
          where: { AND: [{ companyId }, { archivedAt: null }, scope.siteFilter()] },
        })) > 0);
    if (!company || !covered) throw notFound('Company');
    if (company.archivedAt !== null) {
      throw conflict('employer_archived', 'The employer is archived');
    }
  }

  /**
   * The staff number is free in the tenant; the account exists in the tenant, is linked
   * to nobody, and the caller may see accounts. Linking someone else's account to a
   * person grants that account nothing.
   */
  private async assertAvailable(
    tx: TenantTransaction,
    actor: Actor,
    wanted: { employeeNumber: string | null; userId: string | null; unlinks?: boolean },
  ): Promise<void> {
    if (wanted.employeeNumber !== null) {
      const taken = await tx.person.findFirst({
        where: { employeeNumber: wanted.employeeNumber },
        select: { id: true },
      });
      if (taken) {
        throw conflict('employee_number_taken', 'Another person has this staff number');
      }
    }
    if (wanted.userId === null && !wanted.unlinks) return;
    if (!this.canLinkAccount(actor)) throw outsideScope();
    if (wanted.userId === null) return;
    const user = await tx.user.findFirst({ where: { id: wanted.userId }, select: { id: true } });
    if (!user) throw notFound('User');
    const linked = await tx.person.findFirst({
      where: { userId: wanted.userId },
      select: { id: true },
    });
    if (linked) throw conflict('account_linked', 'This account is linked to another person');
  }

  /**
   * A unique violation after the checks above: a concurrent write, or a client
   * identifier used in ANOTHER tenant (invisible here), which must look like any other.
   */
  private async unique<T>(clientId: string | undefined, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if ((error as { code?: string }).code !== UNIQUE_VIOLATION) throw error;
      const target = String((error as { meta?: { target?: unknown } }).meta?.target ?? '');
      if (target.includes('employee_number')) {
        throw conflict('employee_number_taken', 'Another person has this staff number');
      }
      if (target.includes('user_id')) {
        throw conflict('account_linked', 'This account is linked to another person');
      }
      if (clientId) throw idTaken();
      throw error;
    }
  }

  private stale(): AppException {
    return conflict('stale_version', 'The person was modified meanwhile; reload it');
  }

  /** A person attached to a contractor only if it exists and is not rejected (P3-12). */
  private async requireContractor(id: string): Promise<void> {
    if (!(await this.contractors.attachable(id))) {
      throw conflict('contractor_unavailable', 'This contractor cannot receive people');
    }
  }

  private async view(actor: Actor, row: PersonRow): Promise<PersonView> {
    const [view] = await this.views(actor, [row]);
    if (!view) throw notFound('Person');
    return view;
  }

  private async views(actor: Actor, rows: readonly PersonRow[]): Promise<PersonView[]> {
    const contractors = await this.contractors.describe(
      rows.flatMap((row) => (row.contractorId ? [row.contractorId] : [])),
    );
    return rows.map((row) => {
      const contractor = row.contractorId ? contractors.get(row.contractorId) : undefined;
      return this.toView(
        actor,
        row,
        contractor ? { id: contractor.id, number: contractor.number, name: contractor.name } : null,
      );
    });
  }

  private toView(actor: Actor, row: PersonRow, contractor: PersonView['contractor']): PersonView {
    return {
      id: row.id,
      number: row.number,
      lastName: row.lastName,
      firstName: row.firstName,
      employeeNumber: row.employeeNumber,
      site: { id: row.site.id, name: row.site.name },
      employer: { id: row.employer.id, name: row.employer.name },
      contractor,
      hasAccount: row.userId !== null,
      account: row.account && this.canLinkAccount(actor) ? row.account : null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      archivedAt: row.archivedAt?.toISOString() ?? null,
      canManage: actor.scopeOf(MANAGE).coversSite(location(row.site)),
    };
  }
}
