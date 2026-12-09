import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ContractorHoursEntryRequest,
  type ContractorHoursQuery,
  type ContractorHoursView,
  ERROR_CODES,
  isFuturePeriod,
  monthsBetween,
  parseWorkedHoursCsv,
  PERMISSIONS,
  periodsOfYear,
  WORKED_HOURS_CATEGORIES,
  type WorkedHoursCategory,
  type WorkedHoursEntryRequest,
  type WorkedHoursEntryView,
  type WorkedHoursErrorReason,
  type WorkedHoursImportLineError,
  type WorkedHoursImportRequest,
  type WorkedHoursImportResult,
  type WorkedHoursQuery,
  type WorkedHoursValidationRequest,
  type WorkedHoursYearView,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import type { IndicatorScope } from '../common/indicator.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { ContractorsService } from '../contractors/contractors.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const READ = PERMISSIONS.WORKED_HOURS_READ;
const MANAGE = PERMISSIONS.WORKED_HOURS_MANAGE;
const VALIDATE = PERMISSIONS.WORKED_HOURS_VALIDATE;
const SITE_LIMIT = 500;

const notFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Site not found');
const failure = (
  reason: WorkedHoursErrorReason,
  message: string,
  status: HttpStatus = HttpStatus.CONFLICT,
  details: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT ? ERROR_CODES.CONFLICT : ERROR_CODES.BAD_REQUEST,
    message,
    { status, details: { reason, ...details } },
  );
const stale = () => failure('stale_version', 'The hours were entered meanwhile; reload them');

const SITE = {
  id: true,
  code: true,
  name: true,
  companyId: true,
  timeZone: true,
  company: { select: { name: true } },
} as const;

interface EntryRow {
  id: string;
  siteId: string;
  period: string;
  category: WorkedHoursCategory;
  hours: number;
  version: number;
  updatedAt: Date;
  updater: { email: string };
}

const ENTRY = {
  id: true,
  siteId: true,
  period: true,
  category: true,
  hours: true,
  version: true,
  updatedAt: true,
  updater: { select: { email: true } },
} as const;

function entryView(row: EntryRow): WorkedHoursEntryView {
  return {
    id: row.id,
    category: row.category,
    hours: row.hours,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    updatedByEmail: row.updater.email,
  };
}

/**
 * Worked hours (lot P2-12, decision D-11): entered per site, month and population
 * category, imported from a CSV file, validated per site and month. Every route keeps to
 * the caller's scope on the site: reading, entering and validating are three permissions,
 * each limitable to sites. A site outside the scope answers as an unknown one.
 */
@Injectable()
export class WorkedHoursService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly contractors: ContractorsService,
  ) {}

  /**
   * Indicator measure `WORKED_HOURS` (P2-13): the hours of the population on the sites
   * and months of the scope. Every site, month and category of the population must be
   * entered (zero counts): otherwise the total is `null` and `missing` says what lacks,
   * so that a rate is "not computable", never computed on part of the hours.
   */
  async totalForIndicator(
    scope: IndicatorScope,
    categories: readonly WorkedHoursCategory[],
  ): Promise<{
    total: number | null;
    /** Month by month, `null` for a month where an entry is missing. */
    monthly: Map<string, number | null>;
    missing: { siteId: string; period: string; categories: WorkedHoursCategory[] }[];
  }> {
    const months = monthsBetween(scope.from, scope.to);
    const rows =
      scope.siteIds.length === 0
        ? []
        : await this.db.run((tx) =>
            tx.workedHours.findMany({
              where: {
                siteId: { in: scope.siteIds },
                period: { in: months },
                category: { in: [...categories] },
              },
              select: { siteId: true, period: true, category: true, hours: true },
            }),
          );
    const missing = scope.siteIds.flatMap((siteId) =>
      months.flatMap((period) => {
        const absent = categories.filter(
          (category) =>
            !rows.some(
              (row) => row.siteId === siteId && row.period === period && row.category === category,
            ),
        );
        return absent.length > 0 ? [{ siteId, period, categories: absent }] : [];
      }),
    );
    const total = rows.reduce((sum, row) => sum + row.hours, 0);
    const monthly = new Map(
      months.map((period) => [
        period,
        missing.some((item) => item.period === period)
          ? null
          : rows.filter((row) => row.period === period).reduce((sum, row) => sum + row.hours, 0),
      ]),
    );
    return { total: missing.length > 0 ? null : total, monthly, missing };
  }

  /** Every site the caller reads, with the twelve months of the year asked. */
  async year(actor: Actor, query: WorkedHoursQuery): Promise<WorkedHoursYearView> {
    const now = this.clock.now();
    const periods = periodsOfYear(query.year);
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: {
          AND: [
            actor.scopeOf(READ).siteFilter(),
            { archivedAt: null },
            ...(query.siteId ? [{ id: query.siteId }] : []),
          ],
        },
        select: SITE,
        orderBy: [{ company: { name: 'asc' } }, { name: 'asc' }],
        take: SITE_LIMIT,
      });
      const siteIds = sites.map((site) => site.id);
      const [entries, validations] = await Promise.all([
        tx.workedHours.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: ENTRY,
        }),
        tx.workedHoursPeriod.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: {
            siteId: true,
            period: true,
            validatedAt: true,
            validator: { select: { email: true } },
          },
        }),
      ]);
      const manage = actor.scopeOf(MANAGE);
      const validate = actor.scopeOf(VALIDATE);
      return {
        year: query.year,
        sites: sites.map((site) => ({
          siteId: site.id,
          siteCode: site.code,
          siteName: site.name,
          companyId: site.companyId,
          companyName: site.company.name,
          timeZone: site.timeZone,
          canManage: manage.coversSite(site),
          canValidate: validate.coversSite(site),
          periods: periods.map((period) => {
            const validation = validations.find(
              (item) => item.siteId === site.id && item.period === period,
            );
            return {
              period,
              entries: WORKED_HOURS_CATEGORIES.flatMap((category) => {
                const row = entries.find(
                  (item) =>
                    item.siteId === site.id && item.period === period && item.category === category,
                );
                return row ? [entryView(row)] : [];
              }),
              validated: validation
                ? {
                    at: validation.validatedAt.toISOString(),
                    byEmail: validation.validator.email,
                  }
                : null,
              future: isFuturePeriod(period, site.timeZone, now),
            };
          }),
        })),
      };
    });
  }

  /**
   * Enters the hours of a site, a month and a category, or corrects them. The first entry
   * sends `version: null`, a correction the version it read. On a validated month, a
   * correction needs `worked-hours:validate` on the site and a reason.
   */
  async record(actor: Actor, body: WorkedHoursEntryRequest): Promise<WorkedHoursEntryView> {
    return this.db.run(async (tx) => {
      const site = await this.siteFor(tx, actor, body.siteId);
      if (isFuturePeriod(body.period, site.timeZone, this.clock.now())) {
        throw failure('future_period', 'Hours cannot be entered for a month still to come');
      }
      const validated = await tx.workedHoursPeriod.findFirst({
        where: { siteId: site.id, period: body.period },
        select: { id: true },
      });
      if (validated) {
        if (!actor.scopeOf(VALIDATE).coversSite(site)) {
          throw failure('period_validated', 'This month is validated: it is locked');
        }
        if (body.reason === undefined) {
          throw failure(
            'reason_required',
            'Correcting a validated month needs a reason',
            HttpStatus.BAD_REQUEST,
          );
        }
      }
      if (body.category === 'CONTRACTORS' && (await this.detailed(tx, site.id, body.period))) {
        throw failure(
          'contractor_detail_entered',
          'The contractors hours of this month are the sum of their detail by contractor',
        );
      }
      const where = { siteId: site.id, period: body.period, category: body.category };
      const existing = await tx.workedHours.findFirst({ where, select: ENTRY });
      if (existing === null) {
        if (body.version !== null) throw stale();
        if (validated) throw failure('period_validated', 'A validated month takes no new entry');
        const created = await tx.workedHours.create({
          data: {
            id: uuidv7(),
            tenantId: actor.tenantId,
            ...where,
            hours: body.hours,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          },
          select: ENTRY,
        });
        await this.audit.record(tx, {
          action: 'worked_hours.recorded',
          resource: { type: 'worked_hours', id: created.id },
          metadata: { ...where, hours: body.hours, previousHours: null },
        });
        return entryView(created);
      }
      if (body.version !== existing.version) throw stale();
      if (existing.hours === body.hours) return entryView(existing);
      const { count } = await tx.workedHours.updateMany({
        where: { id: existing.id, version: existing.version },
        data: { hours: body.hours, updatedBy: actor.userId, version: { increment: 1 } },
      });
      if (count !== 1) throw stale();
      await this.audit.record(tx, {
        action: validated ? 'worked_hours.corrected' : 'worked_hours.recorded',
        resource: { type: 'worked_hours', id: existing.id },
        metadata: {
          ...where,
          hours: body.hours,
          previousHours: existing.hours,
          ...(validated ? { reason: body.reason ?? null } : {}),
        },
      });
      return entryView(
        await tx.workedHours.findUniqueOrThrow({ where: { id: existing.id }, select: ENTRY }),
      );
    });
  }

  /** Validates a month of a site: every category entered, then locked. */
  async validate(actor: Actor, body: WorkedHoursValidationRequest): Promise<void> {
    await this.db.run(async (tx) => {
      const site = await this.siteFor(tx, actor, body.siteId, VALIDATE);
      if (isFuturePeriod(body.period, site.timeZone, this.clock.now())) {
        throw failure('future_period', 'A month still to come cannot be validated');
      }
      const where = { siteId: site.id, period: body.period };
      if (await tx.workedHoursPeriod.findFirst({ where, select: { id: true } })) {
        throw failure('already_validated', 'This month is already validated');
      }
      const entered = await tx.workedHours.findMany({ where, select: { category: true } });
      const missing = WORKED_HOURS_CATEGORIES.filter(
        (category) => !entered.some((row) => row.category === category),
      );
      if (missing.length > 0) {
        throw failure('period_incomplete', 'Every category must be entered first', undefined, {
          missing,
        });
      }
      const id = uuidv7();
      await tx.workedHoursPeriod.create({
        data: { id, tenantId: actor.tenantId, ...where, validatedBy: actor.userId },
      });
      await this.audit.record(tx, {
        action: 'worked_hours.period_validated',
        resource: { type: 'worked_hours_period', id },
        metadata: where,
      });
    });
  }

  /**
   * Imports a CSV file, all or nothing: every line is checked (form, site in the scope of
   * `worked-hours:manage`, month started and not validated) before anything is written.
   * A line holding the value already entered changes nothing: replaying a file is harmless.
   */
  async import(actor: Actor, body: WorkedHoursImportRequest): Promise<WorkedHoursImportResult> {
    const parsed = parseWorkedHoursCsv(body.content);
    const now = this.clock.now();
    return this.db.run(async (tx) => {
      const errors: WorkedHoursImportLineError[] = [...parsed.errors];
      const codes = [...new Set(parsed.lines.map((line) => line.siteCode))];
      const sites = codes.length
        ? await tx.site.findMany({
            where: {
              AND: [
                actor.scopeOf(MANAGE).siteFilter(),
                { archivedAt: null },
                {
                  OR: codes.map((code) => ({
                    code: { equals: code, mode: 'insensitive' as const },
                  })),
                },
              ],
            },
            select: { id: true, code: true, timeZone: true },
          })
        : [];
      const siteOf = (code: string) =>
        sites.find((site) => site.code.toUpperCase() === code.toUpperCase());
      const siteIds = sites.map((site) => site.id);
      const periods = [...new Set(parsed.lines.map((line) => line.period))];
      const [validations, existing, details] = await Promise.all([
        tx.workedHoursPeriod.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: { siteId: true, period: true },
        }),
        tx.workedHours.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: {
            id: true,
            siteId: true,
            period: true,
            category: true,
            hours: true,
            version: true,
          },
        }),
        tx.contractorWorkedHours.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: { siteId: true, period: true },
          distinct: ['siteId', 'period'],
        }),
      ]);
      const writes: { siteId: string; line: (typeof parsed.lines)[number] }[] = [];
      for (const line of parsed.lines) {
        const site = siteOf(line.siteCode);
        if (!site) errors.push({ line: line.line, reason: 'site' });
        else if (isFuturePeriod(line.period, site.timeZone, now)) {
          errors.push({ line: line.line, reason: 'future_period' });
        } else if (validations.some((v) => v.siteId === site.id && v.period === line.period)) {
          errors.push({ line: line.line, reason: 'validated_period' });
        } else if (
          line.category === 'CONTRACTORS' &&
          details.some((d) => d.siteId === site.id && d.period === line.period)
        ) {
          errors.push({ line: line.line, reason: 'contractor_detail' });
        } else writes.push({ siteId: site.id, line });
      }
      if (errors.length > 0) {
        errors.sort((a, b) => a.line - b.line);
        throw failure(
          'import_invalid',
          'The file holds faulty lines: nothing was imported',
          HttpStatus.UNPROCESSABLE_ENTITY,
          { errors },
        );
      }

      let changed = 0;
      for (const { siteId, line } of writes) {
        const where = { siteId, period: line.period, category: line.category };
        const row = existing.find(
          (item) =>
            item.siteId === siteId &&
            item.period === line.period &&
            item.category === line.category,
        );
        if (row?.hours === line.hours) continue;
        changed += 1;
        const id = row?.id ?? uuidv7();
        if (row) {
          await tx.workedHours.update({
            where: { id: row.id },
            data: { hours: line.hours, updatedBy: actor.userId, version: { increment: 1 } },
          });
        } else {
          await tx.workedHours.create({
            data: {
              id,
              tenantId: actor.tenantId,
              ...where,
              hours: line.hours,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            },
          });
        }
        await this.audit.record(tx, {
          action: 'worked_hours.recorded',
          resource: { type: 'worked_hours', id },
          metadata: {
            ...where,
            hours: line.hours,
            previousHours: row?.hours ?? null,
            source: 'import',
          },
        });
      }
      const result = {
        lines: parsed.lines.length,
        changed,
        unchanged: parsed.lines.length - changed,
      };
      await this.audit.record(tx, { action: 'worked_hours.imported', metadata: { ...result } });
      return result;
    });
  }

  // ---------------------------------------------------------------- detail by contractor

  /**
   * The hours of each contractor on a site during a year (lot P3-12), beside the
   * "contractors" hours of each month. A month without detail keeps its aggregate as
   * entered; "not entered" is never zero.
   */
  contractorYear(actor: Actor, query: ContractorHoursQuery): Promise<ContractorHoursView> {
    return this.db.run(async (tx) => {
      const site = await this.siteFor(tx, actor, query.siteId, READ);
      return this.contractorView(tx, actor, site, query.year);
    });
  }

  /**
   * Enters or corrects the hours of one contractor on a site and a month. The month's
   * "contractors" hours become the sum of its detail in the same unit of work (the
   * database checks it at commit). Same rules as the hours: no month to come, a validated
   * month is corrected with `worked-hours:validate` and a reason.
   */
  recordContractor(actor: Actor, body: ContractorHoursEntryRequest): Promise<ContractorHoursView> {
    return this.db.run(async (tx) => {
      const site = await this.siteFor(tx, actor, body.siteId);
      if (isFuturePeriod(body.period, site.timeZone, this.clock.now())) {
        throw failure('future_period', 'Hours cannot be entered for a month still to come');
      }
      const validated = await tx.workedHoursPeriod.findFirst({
        where: { siteId: site.id, period: body.period },
        select: { id: true },
      });
      if (validated) {
        if (!actor.scopeOf(VALIDATE).coversSite(site)) {
          throw failure('period_validated', 'This month is validated: it is locked');
        }
        if (body.reason === undefined) {
          throw failure(
            'reason_required',
            'Correcting a validated month needs a reason',
            HttpStatus.BAD_REQUEST,
          );
        }
      }
      const where = { siteId: site.id, period: body.period, contractorId: body.contractorId };
      const existing = await tx.contractorWorkedHours.findFirst({
        where,
        select: { id: true, hours: true, version: true },
      });
      if (existing === null) {
        if (body.version !== null) throw stale();
        if (validated) throw failure('period_validated', 'A validated month takes no new entry');
        const contractor = await this.contractors.attachable(body.contractorId);
        if (!contractor) {
          throw failure('contractor_unavailable', 'This contractor cannot receive hours');
        }
        const id = uuidv7();
        await tx.contractorWorkedHours.create({
          data: {
            id,
            tenantId: actor.tenantId,
            ...where,
            hours: body.hours,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'worked_hours.contractor_recorded',
          resource: { type: 'contractor_worked_hours', id },
          metadata: { ...where, hours: body.hours, previousHours: null },
        });
      } else {
        if (body.version !== existing.version) throw stale();
        if (existing.hours === body.hours) {
          return this.contractorView(tx, actor, site, Number(body.period.slice(0, 4)));
        }
        const { count } = await tx.contractorWorkedHours.updateMany({
          where: { id: existing.id, version: existing.version },
          data: { hours: body.hours, updatedBy: actor.userId, version: { increment: 1 } },
        });
        if (count !== 1) throw stale();
        await this.audit.record(tx, {
          action: validated
            ? 'worked_hours.contractor_corrected'
            : 'worked_hours.contractor_recorded',
          resource: { type: 'contractor_worked_hours', id: existing.id },
          metadata: {
            ...where,
            hours: body.hours,
            previousHours: existing.hours,
            ...(validated ? { reason: body.reason ?? null } : {}),
          },
        });
      }
      await this.syncContractorsTotal(tx, actor, site.id, body.period, validated !== null);
      return this.contractorView(tx, actor, site, Number(body.period.slice(0, 4)));
    });
  }

  /** The month's "contractors" hours, set to the sum of its detail. */
  private async syncContractorsTotal(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
    period: string,
    validated: boolean,
  ): Promise<void> {
    const { _sum } = await tx.contractorWorkedHours.aggregate({
      where: { siteId, period },
      _sum: { hours: true },
    });
    const total = _sum.hours ?? 0;
    const where = { siteId, period, category: 'CONTRACTORS' as const };
    const aggregate = await tx.workedHours.findFirst({
      where,
      select: { id: true, hours: true },
    });
    if (aggregate?.hours === total) return;
    const id = aggregate?.id ?? uuidv7();
    if (aggregate) {
      await tx.workedHours.update({
        where: { id: aggregate.id },
        data: { hours: total, updatedBy: actor.userId, version: { increment: 1 } },
      });
    } else {
      await tx.workedHours.create({
        data: {
          id,
          tenantId: actor.tenantId,
          ...where,
          hours: total,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        },
      });
    }
    await this.audit.record(tx, {
      action: validated ? 'worked_hours.corrected' : 'worked_hours.recorded',
      resource: { type: 'worked_hours', id },
      metadata: {
        ...where,
        hours: total,
        previousHours: aggregate?.hours ?? null,
        source: 'contractor_detail',
      },
    });
  }

  private async detailed(tx: TenantTransaction, siteId: string, period: string) {
    return (
      (await tx.contractorWorkedHours.findFirst({
        where: { siteId, period },
        select: { id: true },
      })) !== null
    );
  }

  private async contractorView(
    tx: TenantTransaction,
    actor: Actor,
    site: { id: string; companyId: string; timeZone: string },
    year: number,
  ): Promise<ContractorHoursView> {
    const now = this.clock.now();
    const periods = periodsOfYear(year);
    const [details, aggregates, validations] = await Promise.all([
      tx.contractorWorkedHours.findMany({
        where: { siteId: site.id, period: { in: periods } },
        select: { contractorId: true, period: true, hours: true, version: true },
      }),
      tx.workedHours.findMany({
        where: { siteId: site.id, period: { in: periods }, category: 'CONTRACTORS' },
        select: { period: true, hours: true, version: true },
      }),
      tx.workedHoursPeriod.findMany({
        where: { siteId: site.id, period: { in: periods } },
        select: { period: true },
      }),
    ]);
    const canManage = actor.scopeOf(MANAGE).coversSite(site);
    const [described, available] = await Promise.all([
      this.contractors.describe(details.map((detail) => detail.contractorId)),
      canManage ? this.contractors.available() : Promise.resolve([]),
    ]);
    const rows = [...described.values()]
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((contractor) => {
        const cells = periods.map((period) => {
          const detail = details.find(
            (item) => item.contractorId === contractor.id && item.period === period,
          );
          return { period, hours: detail?.hours ?? null, version: detail?.version ?? null };
        });
        const entered = cells.filter((cell) => cell.hours !== null);
        return {
          contractor: { id: contractor.id, number: contractor.number, name: contractor.name },
          periods: cells,
          total:
            entered.length > 0 ? entered.reduce((sum, cell) => sum + (cell.hours ?? 0), 0) : null,
        };
      });
    return {
      siteId: site.id,
      year,
      rows,
      aggregate: periods.map((period) => {
        const row = aggregates.find((item) => item.period === period);
        return { period, hours: row?.hours ?? null, version: row?.version ?? null };
      }),
      detailedPeriods: periods.filter((period) => details.some((d) => d.period === period)),
      validatedPeriods: validations.map((validation) => validation.period).sort(),
      futurePeriods: periods.filter((period) => isFuturePeriod(period, site.timeZone, now)),
      canManage,
      canValidate: actor.scopeOf(VALIDATE).coversSite(site),
      available,
    };
  }

  /** A site of the caller's scope for this permission, else the answer of an unknown one. */
  private async siteFor(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
    permission: typeof READ | typeof MANAGE | typeof VALIDATE = MANAGE,
  ) {
    const site = await tx.site.findFirst({
      where: { AND: [{ id: siteId, archivedAt: null }, actor.scopeOf(permission).siteFilter()] },
      select: { id: true, companyId: true, timeZone: true },
    });
    if (!site) throw notFound();
    return site;
  }
}
