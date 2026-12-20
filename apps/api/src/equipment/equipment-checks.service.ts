import { Injectable } from '@nestjs/common';
import {
  addDays,
  checkDueState,
  type CreateEquipmentCheckPlanRequest,
  EQUIPMENT_CHECK_ACTIONABLE,
  EQUIPMENT_CHECK_SOON_DAYS,
  EQUIPMENT_CHECKS_LIMIT,
  type EndEquipmentCheckPlanRequest,
  type EquipmentCalibrationResult,
  type EquipmentCheckDueItem,
  type EquipmentCheckDueQuery,
  type EquipmentCheckKind,
  type EquipmentCheckPlanView,
  type EquipmentCheckResult,
  type EquipmentChecksView,
  type EquipmentCheckTypeRef,
  type EquipmentCheckView,
  type EquipmentCriticality,
  equipmentAvailability,
  type EquipmentStatus,
  ERROR_CODES,
  type FileDownloadLink,
  type LocalizedLabels,
  type OfflineEquipmentSection,
  type Paginated,
  type PermissionKey,
  PERMISSIONS,
  type RecordEquipmentCheckFields,
  todayIn,
  type UpdateEquipmentCheckPlanRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import type { SiteLocation } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import {
  checkConflict,
  checkNotFound,
  EquipmentCheckTypesService,
} from './equipment-check-types.service.js';

const READ = PERMISSIONS.EQUIPMENT_READ;
const MANAGE = PERMISSIONS.EQUIPMENT_MANAGE;
const CHECK = PERMISSIONS.EQUIPMENT_CHECK;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'equipment';

const toDay = (date: Date) => date.toISOString().slice(0, 10);
const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const idTaken = () => checkConflict('id_taken', 'This identifier is already used');
const stale = () => checkConflict('stale_version', 'The plan was modified meanwhile; reload it');
const decommissioned = () =>
  checkConflict('decommissioned', 'Decommissioned equipment changes no more');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

const EQUIPMENT_SELECT = {
  id: true,
  number: true,
  name: true,
  status: true,
  calibrationDueOn: true,
  calibrationResult: true,
  category: { select: { measuringInstrument: true } },
  site: {
    select: {
      id: true,
      name: true,
      timeZone: true,
      companyId: true,
      company: { select: { name: true } },
    },
  },
} as const;

interface EquipmentRow {
  id: string;
  number: string;
  name: string;
  status: string;
  calibrationDueOn: Date | null;
  calibrationResult: string | null;
  category: { measuringInstrument: boolean };
  site: {
    id: string;
    name: string;
    timeZone: string;
    companyId: string;
    company: { name: string };
  };
}

const TYPE_REF = { select: { id: true, code: true, labels: true, kind: true } } as const;

interface TypeRefRow {
  id: string;
  code: string;
  labels: unknown;
  kind: string;
}

interface PlanRow {
  id: string;
  intervalMonths: number;
  mandatory: boolean;
  firstDueOn: Date;
  nextDueOn: Date;
  lastResult: string | null;
  endedAt: Date | null;
  endReason: string | null;
  version: number;
  checkType: TypeRefRow;
}

const CHECK_INCLUDE = {
  plan: { select: { checkType: TYPE_REF } },
  corrects: { select: { id: true, rank: true } },
  correction: { select: { id: true, rank: true } },
  report: { select: { originalName: true, mediaType: true, sizeBytes: true } },
  author: { select: { id: true, email: true } },
} as const;

interface CheckRow {
  id: string;
  planId: string;
  rank: number;
  performedOn: Date;
  performedBy: string;
  result: string;
  observations: string | null;
  correctionReason: string | null;
  createdAt: Date;
  plan: { checkType: TypeRefRow };
  corrects: { id: string; rank: number } | null;
  correction: { id: string; rank: number } | null;
  report: { originalName: string; mediaType: string; sizeBytes: number } | null;
  author: { id: string; email: string };
}

const location = (site: { id: string; companyId: string }) => ({
  id: site.id,
  companyId: site.companyId,
});

/** Equipment whose site the caller reads, manages or checks. */
function visibleTo(actor: Actor, permissions: readonly PermissionKey[]): object {
  return {
    OR: permissions.map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

const typeRef = (row: TypeRefRow): EquipmentCheckTypeRef => ({
  id: row.id,
  code: row.code,
  labels: row.labels as Partial<LocalizedLabels>,
  kind: row.kind as EquipmentCheckKind,
});

const actionable = (result: string, corrected: boolean) =>
  !corrected && EQUIPMENT_CHECK_ACTIONABLE.includes(result as EquipmentCheckResult);

/**
 * Periodic checks and HSE maintenance of equipment (lot P4-02).
 *
 * A plan says that a piece of equipment undergoes a type of check every so many months:
 * `equipment:manage` on its site adds, changes and ends plans. `equipment:check` on the
 * site records the checks, once and for all: a mistake is corrected by a new check that
 * names the one it replaces. The next due day and the last result of a plan are computed
 * by the database from the checks in force; availability is derived on the day of the
 * site, never stored. A report file goes with the check, outside `/files`.
 */
@Injectable()
export class EquipmentChecksService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly files: FilesService,
    private readonly checkTypes: EquipmentCheckTypesService,
  ) {}

  view(actor: Actor, equipmentId: string): Promise<EquipmentChecksView> {
    return this.db.run(async (tx) =>
      this.toView(tx, actor, await this.requireEquipment(tx, actor, equipmentId, [READ, MANAGE])),
    );
  }

  /**
   * Offline pack of a site (lot P5-03): the equipment in use on the site, with its QR
   * label, its plans in force and its availability on the site's day. `null` without
   * `equipment:read` or `equipment:manage` on the site, as for the register. At most
   * `limit + 1` items (the caller refuses beyond `limit`). The site is located by the
   * caller; this method only filters.
   */
  async forOffline(
    actor: Actor,
    site: SiteLocation & { timeZone: string },
    limit: number,
  ): Promise<OfflineEquipmentSection | null> {
    if (![READ, MANAGE].some((permission) => actor.scopeOf(permission).coversSite(site))) {
      return null;
    }
    const today = todayIn(site.timeZone, this.clock.now());
    const rows = await this.db.run((tx) =>
      tx.equipment.findMany({
        where: { siteId: site.id, status: { not: 'DECOMMISSIONED' } },
        select: {
          id: true,
          number: true,
          name: true,
          label: true,
          criticality: true,
          status: true,
          location: true,
          calibrationDueOn: true,
          calibrationResult: true,
          category: {
            select: { id: true, code: true, labels: true, measuringInstrument: true },
          },
          checkPlans: {
            where: { endedAt: null },
            select: PLAN_SELECT,
            orderBy: [{ nextDueOn: 'asc' }, { id: 'asc' }],
          },
        },
        orderBy: [{ number: 'asc' }, { id: 'asc' }],
        take: limit + 1,
      }),
    );
    return {
      items: rows.map((row) => {
        const plans = row.checkPlans.map((plan) => toPlanView(plan, today));
        const status = row.status as EquipmentStatus;
        return {
          id: row.id,
          number: row.number,
          name: row.name,
          label: row.label,
          category: {
            id: row.category.id,
            code: row.category.code,
            labels: row.category.labels as Partial<LocalizedLabels>,
            measuringInstrument: row.category.measuringInstrument,
          },
          criticality: row.criticality as EquipmentCriticality,
          status,
          location: row.location,
          availability: equipmentAvailability(
            {
              status,
              plans,
              calibration: row.category.measuringInstrument
                ? {
                    dueOn: row.calibrationDueOn ? toDay(row.calibrationDueOn) : null,
                    result: row.calibrationResult as EquipmentCalibrationResult | null,
                  }
                : null,
            },
            today,
          ),
          plans,
        };
      }),
      canRecordChecks: actor.scopeOf(CHECK).coversSite(site),
    };
  }

  // ---------------------------------------------------------------- plans

  addPlan(
    actor: Actor,
    equipmentId: string,
    input: CreateEquipmentCheckPlanRequest,
  ): Promise<EquipmentChecksView> {
    return this.db.run(async (tx) => {
      const equipment = await this.requireActing(tx, actor, equipmentId, MANAGE);
      if (input.id) {
        const existing = await tx.equipmentCheckPlan.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same plan back to its author.
          if (
            existing.createdBy !== actor.userId ||
            existing.equipmentId !== equipmentId ||
            existing.checkTypeId !== input.checkTypeId
          ) {
            throw idTaken();
          }
          return this.toView(tx, actor, equipment);
        }
      }
      if (equipment.status === 'DECOMMISSIONED') throw decommissioned();
      const type = await tx.equipmentCheckType.findUnique({ where: { id: input.checkTypeId } });
      if (!type) throw checkNotFound('Check type');
      if (type.archivedAt !== null) {
        throw checkConflict('check_type_archived', 'The type of check is archived');
      }
      if (
        await tx.equipmentCheckPlan.findFirst({
          where: { equipmentId, checkTypeId: type.id, endedAt: null },
          select: { id: true },
        })
      ) {
        throw this.planExists();
      }
      const id = input.id ?? uuidv7();
      const intervalMonths = input.intervalMonths ?? type.intervalMonths;
      try {
        await tx.equipmentCheckPlan.create({
          data: {
            id,
            tenantId: actor.tenantId,
            equipmentId,
            checkTypeId: type.id,
            intervalMonths,
            mandatory: input.mandatory,
            firstDueOn: fromDay(input.firstDueOn),
            // Computed again by the database trigger.
            nextDueOn: fromDay(input.firstDueOn),
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw input.id ? idTaken() : this.planExists();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'equipment.check_plan_added',
        resource: { type: RESOURCE, id: equipmentId },
        metadata: {
          number: equipment.number,
          planId: id,
          checkTypeCode: type.code,
          intervalMonths,
          mandatory: input.mandatory,
          firstDueOn: input.firstDueOn,
        },
      });
      return this.toView(tx, actor, equipment);
    });
  }

  updatePlan(
    actor: Actor,
    equipmentId: string,
    planId: string,
    input: UpdateEquipmentCheckPlanRequest,
  ): Promise<EquipmentChecksView> {
    return this.db.run(async (tx) => {
      const equipment = await this.requireActing(tx, actor, equipmentId, MANAGE);
      const plan = await this.requirePlan(tx, equipmentId, planId);
      if (equipment.status === 'DECOMMISSIONED') throw decommissioned();
      if (plan.endedAt !== null) throw this.planEnded();
      if (plan.version !== input.version) throw stale();
      const changes: { intervalMonths?: number; mandatory?: boolean; firstDueOn?: Date } = {};
      if (input.intervalMonths !== undefined && input.intervalMonths !== plan.intervalMonths) {
        changes.intervalMonths = input.intervalMonths;
      }
      if (input.mandatory !== undefined && input.mandatory !== plan.mandatory) {
        changes.mandatory = input.mandatory;
      }
      if (input.firstDueOn !== undefined && input.firstDueOn !== toDay(plan.firstDueOn)) {
        changes.firstDueOn = fromDay(input.firstDueOn);
      }
      if (Object.keys(changes).length === 0) return this.toView(tx, actor, equipment);
      const { count } = await tx.equipmentCheckPlan.updateMany({
        where: { id: planId, version: input.version, endedAt: null },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count !== 1) throw stale();
      await this.audit.record(tx, {
        action: 'equipment.check_plan_updated',
        resource: { type: RESOURCE, id: equipmentId },
        metadata: {
          number: equipment.number,
          planId,
          checkTypeCode: plan.checkType.code,
          fields: Object.keys(changes).join(','),
          ...(changes.intervalMonths !== undefined
            ? { intervalMonths: changes.intervalMonths }
            : {}),
          ...(changes.mandatory !== undefined ? { mandatory: changes.mandatory } : {}),
          ...(input.firstDueOn !== undefined && changes.firstDueOn
            ? { firstDueOn: input.firstDueOn }
            : {}),
        },
      });
      return this.toView(tx, actor, equipment);
    });
  }

  endPlan(
    actor: Actor,
    equipmentId: string,
    planId: string,
    input: EndEquipmentCheckPlanRequest,
  ): Promise<EquipmentChecksView> {
    return this.db.run(async (tx) => {
      const equipment = await this.requireActing(tx, actor, equipmentId, MANAGE);
      const plan = await this.requirePlan(tx, equipmentId, planId);
      if (equipment.status === 'DECOMMISSIONED') throw decommissioned();
      if (plan.endedAt !== null) throw this.planEnded();
      if (plan.version !== input.version) throw stale();
      const { count } = await tx.equipmentCheckPlan.updateMany({
        where: { id: planId, version: input.version, endedAt: null },
        data: {
          endedAt: this.clock.now(),
          endedBy: actor.userId,
          endReason: input.reason,
          version: { increment: 1 },
        },
      });
      if (count !== 1) throw stale();
      await this.audit.record(tx, {
        action: 'equipment.check_plan_ended',
        resource: { type: RESOURCE, id: equipmentId },
        // The reason rides on a transition at the same status of the equipment.
        transition: { from: equipment.status, to: equipment.status, reason: input.reason },
        metadata: { number: equipment.number, planId, checkTypeCode: plan.checkType.code },
      });
      return this.toView(tx, actor, equipment);
    });
  }

  // --------------------------------------------------------------- checks

  async record(
    actor: Actor,
    equipmentId: string,
    file: ReceivedFile | undefined,
    fields: RecordEquipmentCheckFields,
  ): Promise<EquipmentChecksView> {
    // Every refusal is decided before the content is stored.
    await this.db.run(async (tx) => this.checkRecordable(tx, actor, equipmentId, fields));
    const inspected = file ? await this.files.inspect(file) : null;
    if (fields.id) {
      const replay = await this.findReplay(actor, equipmentId, fields, inspected?.sha256 ?? null);
      if (replay) return replay;
    }
    const stored = inspected
      ? {
          fileId: uuidv7(),
          scanStatus: await this.files.scan(inspected),
        }
      : null;
    const storageKey =
      inspected && stored
        ? await this.files.putContent(actor.tenantId, stored.fileId, inspected)
        : null;
    const id = fields.id ?? uuidv7();
    try {
      return await this.db.run(async (tx) => {
        const { equipment, plan } = await this.checkRecordable(tx, actor, equipmentId, fields);
        if (inspected && stored && storageKey) {
          await this.files.recordStored(tx, actor, {
            id: stored.fileId,
            storageKey,
            scanStatus: stored.scanStatus,
            file: inspected,
          });
        }
        const last = await tx.equipmentCheck.findFirst({
          where: { equipmentId },
          orderBy: { rank: 'desc' },
          select: { rank: true },
        });
        const rank = (last?.rank ?? 0) + 1;
        await tx.equipmentCheck.create({
          data: {
            id,
            tenantId: actor.tenantId,
            equipmentId,
            planId: plan.id,
            rank,
            performedOn: fromDay(fields.performedOn),
            performedBy: fields.performedBy,
            result: fields.result,
            observations: fields.observations ?? null,
            correctsCheckId: fields.correctsCheckId ?? null,
            correctionReason: fields.correctionReason ?? null,
            reportFileId: stored?.fileId ?? null,
            createdBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'equipment.check_recorded',
          resource: { type: RESOURCE, id: equipmentId },
          ...(fields.correctionReason
            ? {
                transition: {
                  from: equipment.status,
                  to: equipment.status,
                  reason: fields.correctionReason,
                },
              }
            : {}),
          metadata: {
            number: equipment.number,
            checkId: id,
            reference: `${equipment.number}-${rank}`,
            planId: plan.id,
            checkTypeCode: plan.checkType.code,
            performedOn: fields.performedOn,
            result: fields.result,
            ...(fields.correctsCheckId ? { correctsCheckId: fields.correctsCheckId } : {}),
            ...(inspected && stored
              ? {
                  fileId: stored.fileId,
                  sha256: inspected.sha256,
                  mediaType: inspected.mediaType,
                  sizeBytes: inspected.content.byteLength,
                }
              : {}),
          },
        });
        return this.toView(tx, actor, equipment);
      });
    } catch (error) {
      if (storageKey) await this.files.discard(storageKey);
      if (isUniqueViolation(error)) {
        if (fields.id) {
          const replay = await this.findReplay(
            actor,
            equipmentId,
            fields,
            inspected?.sha256 ?? null,
          );
          if (replay) return replay;
        }
        // Another check of the same equipment, or a correction, was recorded meanwhile.
        throw checkConflict('stale_version', 'The checks changed meanwhile; reload them');
      }
      throw error;
    }
  }

  /** The report of a check, for a reader of the equipment. Traced. */
  issueReportLink(actor: Actor, equipmentId: string, checkId: string): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const equipment = await this.requireEquipment(tx, actor, equipmentId, [READ, MANAGE]);
      const check = await tx.equipmentCheck.findFirst({
        where: { id: checkId, equipmentId },
        select: { rank: true, reportFileId: true },
      });
      if (!check?.reportFileId) throw checkNotFound('Report');
      const link = this.files.signLink(actor, check.reportFileId);
      await this.audit.record(tx, {
        action: 'equipment.check_report_link_issued',
        resource: { type: RESOURCE, id: equipmentId },
        metadata: {
          number: equipment.number,
          checkId,
          reference: `${equipment.number}-${check.rank}`,
          fileId: check.reportFileId,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  /**
   * `GET /equipment-checks/due`: plans in force of equipment still in use whose check is
   * overdue, or due within `EQUIPMENT_CHECK_SOON_DAYS` (overdue included), on the day of
   * each site.
   */
  due(actor: Actor, query: EquipmentCheckDueQuery): Promise<Paginated<EquipmentCheckDueItem>> {
    return this.db.run(async (tx) => {
      const zones = await tx.site.findMany({ select: { timeZone: true }, distinct: ['timeZone'] });
      const now = this.clock.now();
      const where = {
        AND: [
          { endedAt: null },
          query.mandatoryOnly ? { mandatory: true } : {},
          {
            equipment: {
              is: {
                AND: [
                  visibleTo(actor, [READ, MANAGE]),
                  { status: { not: 'DECOMMISSIONED' } },
                  query.siteId ? { siteId: query.siteId } : {},
                ],
              },
            },
          },
          {
            OR: zones.map(({ timeZone }) => {
              const today = todayIn(timeZone, now);
              return {
                equipment: { is: { site: { is: { timeZone } } } },
                nextDueOn:
                  query.state === 'overdue'
                    ? { lt: fromDay(today) }
                    : { lte: fromDay(addDays(today, EQUIPMENT_CHECK_SOON_DAYS)) },
              };
            }),
          },
        ],
      };
      const [rows, total] = await Promise.all([
        tx.equipmentCheckPlan.findMany({
          where,
          select: {
            id: true,
            mandatory: true,
            nextDueOn: true,
            checkType: TYPE_REF,
            equipment: { select: EQUIPMENT_SELECT },
          },
          orderBy: [{ nextDueOn: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.equipmentCheckPlan.count({ where }),
      ]);
      return {
        items: rows.map((row) => {
          const nextDueOn = toDay(row.nextDueOn);
          const site = row.equipment.site;
          return {
            planId: row.id,
            equipment: {
              id: row.equipment.id,
              number: row.equipment.number,
              name: row.equipment.name,
              site: {
                id: site.id,
                name: site.name,
                timeZone: site.timeZone,
                companyName: site.company.name,
              },
            },
            checkType: typeRef(row.checkType),
            mandatory: row.mandatory,
            nextDueOn,
            dueState: checkDueState(nextDueOn, todayIn(site.timeZone, now)),
          };
        }),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /**
   * A check as the source of a corrective action (CAPA module): one with reservations or
   * non-conforming, not corrected, on equipment still in use, is open; any other is settled.
   * Invisible to the caller: 404, like an unknown id.
   */
  actionSource(
    actor: Actor,
    checkId: string,
  ): Promise<{ id: string; number: string; siteId: string; settled: boolean }> {
    return this.db.run(async (tx) => {
      const check = await tx.equipmentCheck.findFirst({
        where: { id: checkId, equipment: { is: visibleTo(actor, [READ, MANAGE]) } },
        select: {
          id: true,
          rank: true,
          result: true,
          correction: { select: { id: true } },
          equipment: { select: { number: true, siteId: true, status: true } },
        },
      });
      if (!check) throw checkNotFound('Check');
      return {
        id: check.id,
        number: `${check.equipment.number}-${check.rank}`,
        siteId: check.equipment.siteId,
        settled:
          check.equipment.status === 'DECOMMISSIONED' ||
          !actionable(check.result, check.correction !== null),
      };
    });
  }

  // -------------------------------------------------------------- helpers

  private holds(actor: Actor, equipment: EquipmentRow, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite(location(equipment.site));
  }

  private async requireEquipment(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
    permissions: readonly PermissionKey[],
  ): Promise<EquipmentRow> {
    const row = await tx.equipment.findFirst({
      where: { AND: [{ id }, visibleTo(actor, permissions)] },
      select: EQUIPMENT_SELECT,
    });
    if (!row) throw checkNotFound('Equipment');
    return row;
  }

  /** Visible but without the permission on its site: forbidden. Not visible: 404. */
  private async requireActing(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
    permission: PermissionKey,
  ): Promise<EquipmentRow> {
    const row = await this.requireEquipment(tx, actor, id, [READ, MANAGE, CHECK]);
    if (!this.holds(actor, row, permission)) throw outsideScope();
    return row;
  }

  private async requirePlan(
    tx: TenantTransaction,
    equipmentId: string,
    planId: string,
  ): Promise<PlanRow> {
    const plan = await tx.equipmentCheckPlan.findFirst({
      where: { id: planId, equipmentId },
      select: PLAN_SELECT,
    });
    if (!plan) throw checkNotFound('Check plan');
    return plan;
  }

  private async checkRecordable(
    tx: TenantTransaction,
    actor: Actor,
    equipmentId: string,
    fields: RecordEquipmentCheckFields,
  ): Promise<{ equipment: EquipmentRow; plan: PlanRow }> {
    const equipment = await this.requireActing(tx, actor, equipmentId, CHECK);
    const plan = await this.requirePlan(tx, equipmentId, fields.planId);
    if (fields.id) {
      // A retry is answered by the replay, whatever happened since.
      const existing = await tx.equipmentCheck.findUnique({
        where: { id: fields.id },
        select: { id: true },
      });
      if (existing) return { equipment, plan };
    }
    if (equipment.status === 'DECOMMISSIONED') throw decommissioned();
    if (plan.endedAt !== null) throw this.planEnded();
    if (fields.performedOn > todayIn(equipment.site.timeZone, this.clock.now())) {
      throw checkConflict('date_in_future', 'A check is recorded once performed');
    }
    if (fields.correctsCheckId) {
      const corrected = await tx.equipmentCheck.findFirst({
        where: { id: fields.correctsCheckId, equipmentId },
        select: { planId: true, correction: { select: { id: true } } },
      });
      if (!corrected) throw checkNotFound('Check');
      if (corrected.planId !== plan.id || corrected.correction !== null) {
        throw checkConflict(
          'not_correctable',
          'Only a check of the same plan, not yet corrected, can be corrected',
        );
      }
    }
    return { equipment, plan };
  }

  private findReplay(
    actor: Actor,
    equipmentId: string,
    fields: RecordEquipmentCheckFields,
    sha256: string | null,
  ): Promise<EquipmentChecksView | null> {
    return this.db.run(async (tx) => {
      const existing = await tx.equipmentCheck.findUnique({
        where: { id: fields.id },
        select: {
          equipmentId: true,
          planId: true,
          createdBy: true,
          report: { select: { sha256: true } },
        },
      });
      if (!existing) return null;
      if (
        existing.equipmentId !== equipmentId ||
        existing.planId !== fields.planId ||
        existing.createdBy !== actor.userId ||
        (existing.report?.sha256 ?? null) !== sha256
      ) {
        throw idTaken();
      }
      return this.toView(
        tx,
        actor,
        await this.requireEquipment(tx, actor, equipmentId, [READ, MANAGE, CHECK]),
      );
    });
  }

  private async toView(
    tx: TenantTransaction,
    actor: Actor,
    equipment: EquipmentRow,
  ): Promise<EquipmentChecksView> {
    const today = todayIn(equipment.site.timeZone, this.clock.now());
    const [plans, checks] = await Promise.all([
      tx.equipmentCheckPlan.findMany({
        where: { equipmentId: equipment.id },
        select: PLAN_SELECT,
        orderBy: [{ nextDueOn: 'asc' }, { id: 'asc' }],
      }),
      tx.equipmentCheck.findMany({
        where: { equipmentId: equipment.id },
        include: CHECK_INCLUDE,
        orderBy: [{ performedOn: 'desc' }, { rank: 'desc' }],
        take: EQUIPMENT_CHECKS_LIMIT,
      }),
    ]);
    const planViews = plans
      .map((plan) => toPlanView(plan, today))
      // Plans in force first, then ended ones.
      .sort((a, b) => Number(a.endedAt !== null) - Number(b.endedAt !== null));
    const inUse = equipment.status !== 'DECOMMISSIONED';
    const canPlan = inUse && this.holds(actor, equipment, MANAGE);
    return {
      today,
      availability: equipmentAvailability(
        {
          status: equipment.status as EquipmentStatus,
          plans: planViews.filter((plan) => plan.endedAt === null),
          // A measuring instrument also needs its calibration in force (lot P4-03).
          calibration: equipment.category.measuringInstrument
            ? {
                dueOn: equipment.calibrationDueOn ? toDay(equipment.calibrationDueOn) : null,
                result: equipment.calibrationResult as EquipmentCalibrationResult | null,
              }
            : null,
        },
        today,
      ),
      plans: planViews,
      checks: checks.map((check) => toCheckView(equipment.number, check)),
      canPlan,
      canRecord: inUse && this.holds(actor, equipment, CHECK),
      checkTypes: canPlan ? await this.checkTypes.active() : [],
    };
  }

  private planExists(): AppException {
    return checkConflict('plan_exists', 'This type of check is already planned');
  }

  private planEnded(): AppException {
    return checkConflict('plan_ended', 'This plan is ended');
  }
}

const PLAN_SELECT = {
  id: true,
  intervalMonths: true,
  mandatory: true,
  firstDueOn: true,
  nextDueOn: true,
  lastResult: true,
  endedAt: true,
  endReason: true,
  version: true,
  checkType: TYPE_REF,
} as const;

function toPlanView(plan: PlanRow, today: string): EquipmentCheckPlanView {
  const nextDueOn = toDay(plan.nextDueOn);
  return {
    id: plan.id,
    checkType: typeRef(plan.checkType),
    intervalMonths: plan.intervalMonths,
    mandatory: plan.mandatory,
    firstDueOn: toDay(plan.firstDueOn),
    nextDueOn,
    dueState: checkDueState(nextDueOn, today),
    lastResult: plan.lastResult as EquipmentCheckResult | null,
    endedAt: plan.endedAt?.toISOString() ?? null,
    endReason: plan.endReason,
    version: plan.version,
  };
}

function toCheckView(number: string, check: CheckRow): EquipmentCheckView {
  const reference = (rank: number) => `${number}-${rank}`;
  return {
    id: check.id,
    reference: reference(check.rank),
    planId: check.planId,
    checkType: typeRef(check.plan.checkType),
    performedOn: toDay(check.performedOn),
    performedBy: check.performedBy,
    result: check.result as EquipmentCheckResult,
    observations: check.observations,
    corrects: check.corrects
      ? { id: check.corrects.id, reference: reference(check.corrects.rank) }
      : null,
    correctionReason: check.correctionReason,
    correctedBy: check.correction
      ? { id: check.correction.id, reference: reference(check.correction.rank) }
      : null,
    report: check.report
      ? {
          name: check.report.originalName,
          mediaType: check.report.mediaType,
          sizeBytes: check.report.sizeBytes,
        }
      : null,
    actionable: actionable(check.result, check.correction !== null),
    recordedAt: check.createdAt.toISOString(),
    recordedBy: check.author,
  };
}
