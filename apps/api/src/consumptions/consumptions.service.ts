import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CONSUMPTION_ITEMS_LIMIT,
  CONSUMPTION_SITES_LIMIT,
  type ConsumptionEntryRequest,
  type ConsumptionEntryView,
  type ConsumptionErrorReason,
  type ConsumptionImportLineError,
  type ConsumptionImportRequest,
  type ConsumptionImportResult,
  consumptionPeriodMissing,
  type ConsumptionQuery,
  consumptionQuantityUnits,
  type ConsumptionValidationRequest,
  type ConsumptionYearView,
  ERROR_CODES,
  formatConsumptionQuantityUnits,
  isFuturePeriod,
  parseConsumptionCsv,
  PERMISSIONS,
  periodsOfYear,
  monthsBetween,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { toConsumptionItemView } from './consumption-items.service.js';
import type { IndicatorScope } from '../common/indicator.js';

const READ = PERMISSIONS.CONSUMPTION_READ;
const MANAGE = PERMISSIONS.CONSUMPTION_MANAGE;
const VALIDATE = PERMISSIONS.CONSUMPTION_VALIDATE;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: ConsumptionErrorReason,
  message: string,
  status: HttpStatus = HttpStatus.CONFLICT,
  details: Record<string, unknown> = {},
) =>
  new AppException(
    status === HttpStatus.CONFLICT ? ERROR_CODES.CONFLICT : ERROR_CODES.BAD_REQUEST,
    message,
    { status, details: { reason, ...details } },
  );
const stale = () => failure('stale_version', 'The quantity was entered meanwhile; reload it');

/** The canonical text of a stored quantity: `1250.5`, never `1250.500`. */
const quantityText = (value: { toFixed(decimals: number): string }) =>
  formatConsumptionQuantityUnits(consumptionQuantityUnits(value.toFixed(3)));

const ENTRY = {
  id: true,
  siteId: true,
  period: true,
  itemId: true,
  quantity: true,
  version: true,
  updatedAt: true,
  updater: { select: { email: true } },
} as const;

interface EntryRow {
  id: string;
  siteId: string;
  period: string;
  itemId: string;
  quantity: { toFixed(decimals: number): string };
  version: number;
  updatedAt: Date;
  updater: { email: string };
}

function entryView(row: EntryRow): ConsumptionEntryView {
  return {
    id: row.id,
    itemId: row.itemId,
    quantity: quantityText(row.quantity),
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    updatedByEmail: row.updater.email,
  };
}

/**
 * Consumptions (lot P4-09, D-18 provisional option A): one cell per site, month and item,
 * entered, imported from a CSV file and validated per site and month, like the worked
 * hours (P2-12). Reading, entering and validating are three permissions, each limitable to
 * sites; a site outside the scope answers as an unknown one. A cell is never erased: a
 * missing cell is "not entered", which is never zero.
 */
@Injectable()
export class ConsumptionsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /**
   * Indicators (lot P4-10): the cells of one item on the sites and months of the scope. A
   * cell not entered leaves the total unknown (`null`), never zero; `missing` names it.
   */
  async totalForIndicator(
    scope: IndicatorScope,
    item: string,
  ): Promise<{
    total: number | null;
    /** Month by month, `null` for a month where a cell is missing. */
    monthly: Map<string, number | null>;
    missing: { siteId: string; period: string; item: string }[];
  }> {
    const months = monthsBetween(scope.from, scope.to);
    const rows =
      scope.siteIds.length === 0
        ? []
        : await this.db.run((tx) =>
            tx.consumption.findMany({
              where: {
                siteId: { in: scope.siteIds },
                period: { in: months },
                item: { code: item },
              },
              select: { siteId: true, period: true, quantity: true },
            }),
          );
    const missing = scope.siteIds.flatMap((siteId) =>
      months
        .filter((period) => !rows.some((row) => row.siteId === siteId && row.period === period))
        .map((period) => ({ siteId, period, item })),
    );
    const add = (selected: typeof rows) =>
      selected.reduce((sum, row) => sum + Number(row.quantity), 0);
    const monthly = new Map(
      months.map((period) => [
        period,
        missing.some((cell) => cell.period === period)
          ? null
          : add(rows.filter((row) => row.period === period)),
      ]),
    );
    return { total: missing.length > 0 ? null : add(rows), monthly, missing };
  }

  /** Every site the caller reads, with the twelve months of the year asked. */
  year(actor: Actor, query: ConsumptionQuery): Promise<ConsumptionYearView> {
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
        select: {
          id: true,
          code: true,
          name: true,
          companyId: true,
          timeZone: true,
          company: { select: { name: true } },
        },
        orderBy: [{ company: { name: 'asc' } }, { name: 'asc' }],
        take: CONSUMPTION_SITES_LIMIT,
      });
      const siteIds = sites.map((site) => site.id);
      const [entries, validations] = await Promise.all([
        tx.consumption.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: ENTRY,
        }),
        tx.consumptionPeriod.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: {
            siteId: true,
            period: true,
            validatedAt: true,
            validator: { select: { email: true } },
          },
        }),
      ]);
      const enteredItemIds = [...new Set(entries.map((entry) => entry.itemId))];
      const items = await tx.consumptionItem.findMany({
        where: { OR: [{ archivedAt: null }, { id: { in: enteredItemIds } }] },
        orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { code: 'asc' }, { id: 'asc' }],
        take: CONSUMPTION_ITEMS_LIMIT,
      });
      const manage = actor.scopeOf(MANAGE);
      const validate = actor.scopeOf(VALIDATE);
      return {
        year: query.year,
        items: items.map(toConsumptionItemView),
        sites: sites.map((site) => ({
          siteId: site.id,
          siteCode: site.code,
          siteName: site.name,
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
              entries: entries
                .filter((entry) => entry.siteId === site.id && entry.period === period)
                .map(entryView),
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
   * Enters the quantity of a site, a month and an item, or corrects it. The first entry
   * sends `version: null`, a correction the version it read. On a validated month, a
   * correction needs `consumption:validate` on the site and a reason. An archived item
   * takes no new cell; its past cells stay correctable.
   */
  record(actor: Actor, body: ConsumptionEntryRequest): Promise<ConsumptionEntryView> {
    return this.db.run(async (tx) => {
      const site = await this.siteFor(tx, actor, body.siteId, MANAGE);
      const item = await tx.consumptionItem.findUnique({
        where: { id: body.itemId },
        select: { id: true, code: true, archivedAt: true },
      });
      if (!item) throw notFound('Consumption item');
      if (isFuturePeriod(body.period, site.timeZone, this.clock.now())) {
        throw failure('future_period', 'A quantity cannot be entered for a month still to come');
      }
      const validated = await tx.consumptionPeriod.findFirst({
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
      const where = { siteId: site.id, period: body.period, itemId: item.id };
      const quantity = formatConsumptionQuantityUnits(consumptionQuantityUnits(body.quantity));
      const existing = await tx.consumption.findFirst({ where, select: ENTRY });
      if (existing === null) {
        if (body.version !== null) throw stale();
        if (validated) throw failure('period_validated', 'A validated month takes no new entry');
        if (item.archivedAt !== null) {
          throw failure('item_archived', 'An archived item takes no new entry');
        }
        const created = await tx.consumption.create({
          data: {
            id: uuidv7(),
            tenantId: actor.tenantId,
            ...where,
            quantity,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          },
          select: ENTRY,
        });
        await this.audit.record(tx, {
          action: 'consumption.recorded',
          resource: { type: 'consumption', id: created.id },
          metadata: { ...where, itemCode: item.code, quantity, previousQuantity: null },
        });
        return entryView(created);
      }
      if (body.version !== existing.version) throw stale();
      const previous = quantityText(existing.quantity);
      if (previous === quantity) return entryView(existing);
      const { count } = await tx.consumption.updateMany({
        where: { id: existing.id, version: existing.version },
        data: { quantity, updatedBy: actor.userId, version: { increment: 1 } },
      });
      if (count !== 1) throw stale();
      await this.audit.record(tx, {
        action: validated ? 'consumption.corrected' : 'consumption.recorded',
        resource: { type: 'consumption', id: existing.id },
        metadata: {
          ...where,
          itemCode: item.code,
          quantity,
          previousQuantity: previous,
          ...(validated ? { reason: body.reason ?? null } : {}),
        },
      });
      return entryView(
        await tx.consumption.findUniqueOrThrow({ where: { id: existing.id }, select: ENTRY }),
      );
    });
  }

  /** Validates a month of a site: every active item entered (zero counts), then locked. */
  validate(actor: Actor, body: ConsumptionValidationRequest): Promise<void> {
    return this.db.run(async (tx) => {
      const site = await this.siteFor(tx, actor, body.siteId, VALIDATE);
      if (isFuturePeriod(body.period, site.timeZone, this.clock.now())) {
        throw failure('future_period', 'A month still to come cannot be validated');
      }
      const where = { siteId: site.id, period: body.period };
      if (await tx.consumptionPeriod.findFirst({ where, select: { id: true } })) {
        throw failure('already_validated', 'This month is already validated');
      }
      const [active, entered] = await Promise.all([
        tx.consumptionItem.findMany({
          where: { archivedAt: null },
          select: { id: true, code: true },
          orderBy: { code: 'asc' },
        }),
        tx.consumption.findMany({ where, select: { itemId: true } }),
      ]);
      const missing = consumptionPeriodMissing(
        active.map((item) => item.id),
        entered.map((row) => row.itemId),
      );
      if (missing.length > 0) {
        throw failure('period_incomplete', 'Every active item must be entered first', undefined, {
          missing,
        });
      }
      const id = uuidv7();
      await tx.consumptionPeriod.create({
        data: { id, tenantId: actor.tenantId, ...where, validatedBy: actor.userId },
      });
      await this.audit.record(tx, {
        action: 'consumption.period_validated',
        resource: { type: 'consumption_period', id },
        metadata: where,
      });
    });
  }

  /**
   * Imports a CSV file, all or nothing: every line is checked (form, site in the scope of
   * `consumption:manage`, item known and active, month started and not validated) before
   * anything is written. A line holding the quantity already entered changes nothing:
   * replaying a file is harmless.
   */
  import(actor: Actor, body: ConsumptionImportRequest): Promise<ConsumptionImportResult> {
    const parsed = parseConsumptionCsv(body.content);
    const now = this.clock.now();
    return this.db.run(async (tx) => {
      const errors: ConsumptionImportLineError[] = [...parsed.errors];
      const siteCodes = [...new Set(parsed.lines.map((line) => line.siteCode))];
      const itemCodes = [...new Set(parsed.lines.map((line) => line.itemCode))];
      const insensitive = (code: string) => ({
        code: { equals: code, mode: 'insensitive' as const },
      });
      const [sites, items] = await Promise.all([
        siteCodes.length
          ? tx.site.findMany({
              where: {
                AND: [
                  actor.scopeOf(MANAGE).siteFilter(),
                  { archivedAt: null },
                  { OR: siteCodes.map(insensitive) },
                ],
              },
              select: { id: true, code: true, timeZone: true },
            })
          : [],
        itemCodes.length
          ? tx.consumptionItem.findMany({
              where: { OR: itemCodes.map(insensitive) },
              select: { id: true, code: true, archivedAt: true },
            })
          : [],
      ]);
      const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();
      const siteIds = sites.map((site) => site.id);
      const periods = [...new Set(parsed.lines.map((line) => line.period))];
      const [validations, existing] = await Promise.all([
        tx.consumptionPeriod.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: { siteId: true, period: true },
        }),
        tx.consumption.findMany({
          where: { siteId: { in: siteIds }, period: { in: periods } },
          select: { id: true, siteId: true, period: true, itemId: true, quantity: true },
        }),
      ]);
      const writes: {
        siteId: string;
        item: { id: string; code: string };
        line: (typeof parsed.lines)[number];
      }[] = [];
      for (const line of parsed.lines) {
        const site = sites.find((candidate) => same(candidate.code, line.siteCode));
        const item = items.find((candidate) => same(candidate.code, line.itemCode));
        const row = existing.find(
          (candidate) =>
            candidate.siteId === site?.id &&
            candidate.period === line.period &&
            candidate.itemId === item?.id,
        );
        if (!site) errors.push({ line: line.line, reason: 'site' });
        else if (!item || (item.archivedAt !== null && !row)) {
          errors.push({ line: line.line, reason: 'item' });
        } else if (isFuturePeriod(line.period, site.timeZone, now)) {
          errors.push({ line: line.line, reason: 'future_period' });
        } else if (validations.some((v) => v.siteId === site.id && v.period === line.period)) {
          errors.push({ line: line.line, reason: 'validated_period' });
        } else writes.push({ siteId: site.id, item, line });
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
      for (const { siteId, item, line } of writes) {
        const where = { siteId, period: line.period, itemId: item.id };
        const row = existing.find(
          (candidate) =>
            candidate.siteId === siteId &&
            candidate.period === line.period &&
            candidate.itemId === item.id,
        );
        const previous = row ? quantityText(row.quantity) : null;
        if (previous === line.quantity) continue;
        changed += 1;
        const id = row?.id ?? uuidv7();
        if (row) {
          await tx.consumption.update({
            where: { id: row.id },
            data: { quantity: line.quantity, updatedBy: actor.userId, version: { increment: 1 } },
          });
        } else {
          await tx.consumption.create({
            data: {
              id,
              tenantId: actor.tenantId,
              ...where,
              quantity: line.quantity,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            },
          });
        }
        await this.audit.record(tx, {
          action: 'consumption.recorded',
          resource: { type: 'consumption', id },
          metadata: {
            ...where,
            itemCode: item.code,
            quantity: line.quantity,
            previousQuantity: previous,
            source: 'import',
          },
        });
      }
      const result = {
        lines: parsed.lines.length,
        changed,
        unchanged: parsed.lines.length - changed,
      };
      await this.audit.record(tx, { action: 'consumption.imported', metadata: { ...result } });
      return result;
    });
  }

  /** A site of the caller's scope for this permission, else the answer of an unknown one. */
  private async siteFor(
    tx: TenantTransaction,
    actor: Actor,
    siteId: string,
    permission: typeof MANAGE | typeof VALIDATE,
  ) {
    const site = await tx.site.findFirst({
      where: { AND: [{ id: siteId, archivedAt: null }, actor.scopeOf(permission).siteFilter()] },
      select: { id: true, companyId: true, timeZone: true },
    });
    if (!site) throw notFound('Site');
    return site;
  }
}
