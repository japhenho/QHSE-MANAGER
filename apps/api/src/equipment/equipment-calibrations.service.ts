import { Injectable } from '@nestjs/common';
import {
  type CalibrationInForce,
  calibrationDueOn,
  calibrationDueState,
  calibrationResult,
  calibrationReviewFrom,
  calibrationSoonLimit,
  calibrationStateOn,
  EQUIPMENT_CALIBRATIONS_LIMIT,
  type EquipmentCalibrationDueItem,
  type EquipmentCalibrationDueQuery,
  type EquipmentCalibrationResult,
  type EquipmentCalibrationsView,
  type EquipmentCalibrationState,
  type EquipmentCalibrationView,
  ERROR_CODES,
  type FileDownloadLink,
  type Paginated,
  type PermissionKey,
  PERMISSIONS,
  type RecordEquipmentCalibrationFields,
  todayIn,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { checkConflict, checkNotFound } from './equipment-check-types.service.js';

const READ = PERMISSIONS.EQUIPMENT_READ;
const MANAGE = PERMISSIONS.EQUIPMENT_MANAGE;
const CALIBRATE = PERMISSIONS.EQUIPMENT_CALIBRATE;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'equipment';

const toDay = (date: Date) => date.toISOString().slice(0, 10);
const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const reference = (number: string, rank: number) => `${number}-CAL${rank}`;

/** A Prisma decimal, read as the exact text the database holds. */
interface DecimalValue {
  toString(): string;
}
const decimal = (value: DecimalValue) => value.toString();
const optionalDecimal = (value: DecimalValue | null) => (value === null ? null : decimal(value));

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

const CALIBRATION_INCLUDE = {
  corrects: { select: { id: true, rank: true } },
  correction: { select: { id: true, rank: true } },
  report: { select: { originalName: true, mediaType: true, sizeBytes: true } },
  author: { select: { id: true, email: true } },
} as const;

interface CalibrationRow {
  id: string;
  rank: number;
  performedOn: Date;
  performedBy: string;
  quantity: string;
  unit: string;
  rangeMin: DecimalValue | null;
  rangeMax: DecimalValue | null;
  tolerance: DecimalValue;
  asFoundDeviation: DecimalValue;
  asLeftDeviation: DecimalValue | null;
  result: string;
  intervalMonths: number;
  dueOn: Date;
  observations: string | null;
  correctionReason: string | null;
  createdAt: Date;
  corrects: { id: string; rank: number } | null;
  correction: { id: string; rank: number } | null;
  report: { originalName: string; mediaType: string; sizeBytes: number } | null;
  author: { id: string; email: string };
}

/** Equipment whose site the caller reads, manages or calibrates. */
function visibleTo(actor: Actor, permissions: readonly PermissionKey[]): object {
  return {
    OR: permissions.map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

const inForce = (row: CalibrationRow): CalibrationInForce => ({
  rank: row.rank,
  performedOn: toDay(row.performedOn),
  dueOn: toDay(row.dueOn),
  result: row.result as EquipmentCalibrationResult,
});

/**
 * Calibrations of measuring instruments (lot P4-03).
 *
 * `equipment:calibrate` on the site of an instrument records its calibrations, once and
 * for all: a mistake is corrected by a new calibration that names the one it replaces.
 * The result and the due day are computed here, and again by the database, which keeps
 * the due day and the result of the calibration in force on the equipment. A report file
 * goes with the calibration, outside `/files`.
 */
@Injectable()
export class EquipmentCalibrationsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly files: FilesService,
  ) {}

  view(actor: Actor, equipmentId: string): Promise<EquipmentCalibrationsView> {
    return this.db.run(async (tx) =>
      this.toView(tx, actor, await this.requireEquipment(tx, actor, equipmentId, [READ, MANAGE])),
    );
  }

  /**
   * State of an instrument on a day of its site (`calibrationStateOn`), for the readings of
   * lot P4-08; `null` for an equipment that is not a measuring instrument. Not filtered by
   * the caller's scope: the calling module checks the visibility of its own record.
   */
  stateOn(equipmentId: string, day: string): Promise<EquipmentCalibrationState | null> {
    return this.db.run(async (tx) => {
      const equipment = await tx.equipment.findUnique({
        where: { id: equipmentId },
        select: { category: { select: { measuringInstrument: true } } },
      });
      if (!equipment) throw checkNotFound('Equipment');
      if (!equipment.category.measuringInstrument) return null;
      return calibrationStateOn(
        (await this.calibrationsInForce(tx, equipmentId)).map(inForce),
        day,
      );
    });
  }

  /**
   * Measuring instruments of a site still in use, for the readings of lot P4-08. Not
   * filtered by the caller's scope: the calling module checks the visibility of its own
   * record on the same site.
   */
  instrumentsOnSite(siteId: string): Promise<{ id: string; number: string; name: string }[]> {
    return this.db.run((tx) =>
      tx.equipment.findMany({
        where: {
          siteId,
          status: { not: 'DECOMMISSIONED' },
          category: { is: { measuringInstrument: true } },
        },
        select: { id: true, number: true, name: true },
        orderBy: [{ number: 'asc' }, { id: 'asc' }],
        take: EQUIPMENT_CALIBRATIONS_LIMIT,
      }),
    );
  }

  async record(
    actor: Actor,
    equipmentId: string,
    file: ReceivedFile | undefined,
    fields: RecordEquipmentCalibrationFields,
  ): Promise<EquipmentCalibrationsView> {
    // Every refusal is decided before the content is stored.
    await this.db.run(async (tx) => this.checkRecordable(tx, actor, equipmentId, fields));
    const inspected = file ? await this.files.inspect(file) : null;
    if (fields.id) {
      const replay = await this.findReplay(actor, equipmentId, fields, inspected?.sha256 ?? null);
      if (replay) return replay;
    }
    const stored = inspected
      ? { fileId: uuidv7(), scanStatus: await this.files.scan(inspected) }
      : null;
    const storageKey =
      inspected && stored
        ? await this.files.putContent(actor.tenantId, stored.fileId, inspected)
        : null;
    const id = fields.id ?? uuidv7();
    const result = calibrationResult({
      tolerance: fields.tolerance,
      asFoundDeviation: fields.asFoundDeviation,
      asLeftDeviation: fields.asLeftDeviation ?? null,
    });
    const dueOn = calibrationDueOn(fields.performedOn, fields.intervalMonths);
    try {
      return await this.db.run(async (tx) => {
        const equipment = await this.checkRecordable(tx, actor, equipmentId, fields);
        if (inspected && stored && storageKey) {
          await this.files.recordStored(tx, actor, {
            id: stored.fileId,
            storageKey,
            scanStatus: stored.scanStatus,
            file: inspected,
          });
        }
        const last = await tx.equipmentCalibration.findFirst({
          where: { equipmentId },
          orderBy: { rank: 'desc' },
          select: { rank: true },
        });
        const rank = (last?.rank ?? 0) + 1;
        await tx.equipmentCalibration.create({
          data: {
            id,
            tenantId: actor.tenantId,
            equipmentId,
            rank,
            performedOn: fromDay(fields.performedOn),
            performedBy: fields.performedBy,
            quantity: fields.quantity,
            unit: fields.unit,
            rangeMin: fields.rangeMin ?? null,
            rangeMax: fields.rangeMax ?? null,
            tolerance: fields.tolerance,
            asFoundDeviation: fields.asFoundDeviation,
            asLeftDeviation: fields.asLeftDeviation ?? null,
            // Computed again by the database, whatever is written here.
            result,
            intervalMonths: fields.intervalMonths,
            dueOn: fromDay(dueOn),
            observations: fields.observations ?? null,
            correctsCalibrationId: fields.correctsCalibrationId ?? null,
            correctionReason: fields.correctionReason ?? null,
            reportFileId: stored?.fileId ?? null,
            createdBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'equipment.calibration_recorded',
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
            calibrationId: id,
            reference: reference(equipment.number, rank),
            performedOn: fields.performedOn,
            result,
            dueOn,
            ...(fields.correctsCalibrationId
              ? { correctsCalibrationId: fields.correctsCalibrationId }
              : {}),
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
        return this.toView(
          tx,
          actor,
          await this.requireEquipment(tx, actor, equipmentId, [READ, MANAGE, CALIBRATE]),
        );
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
        // Another calibration of the same instrument, or a correction, was recorded meanwhile.
        throw checkConflict('stale_version', 'The calibrations changed meanwhile; reload them');
      }
      throw error;
    }
  }

  /** The report of a calibration, for a reader of the equipment. Traced. */
  issueReportLink(
    actor: Actor,
    equipmentId: string,
    calibrationId: string,
  ): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const equipment = await this.requireEquipment(tx, actor, equipmentId, [READ, MANAGE]);
      const calibration = await tx.equipmentCalibration.findFirst({
        where: { id: calibrationId, equipmentId },
        select: { rank: true, reportFileId: true },
      });
      if (!calibration?.reportFileId) throw checkNotFound('Report');
      const link = this.files.signLink(actor, calibration.reportFileId);
      await this.audit.record(tx, {
        action: 'equipment.calibration_report_link_issued',
        resource: { type: RESOURCE, id: equipmentId },
        metadata: {
          number: equipment.number,
          calibrationId,
          reference: reference(equipment.number, calibration.rank),
          fileId: calibration.reportFileId,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  /**
   * `GET /equipment-calibrations/due`: measuring instruments still in use never
   * calibrated, out of tolerance, overdue, or (with `soon`) due within the window, on the
   * day of each site.
   */
  due(
    actor: Actor,
    query: EquipmentCalibrationDueQuery,
  ): Promise<Paginated<EquipmentCalibrationDueItem>> {
    return this.db.run(async (tx) => {
      const zones = await tx.site.findMany({ select: { timeZone: true }, distinct: ['timeZone'] });
      const now = this.clock.now();
      const where = {
        AND: [
          visibleTo(actor, [READ, MANAGE]),
          { status: { not: 'DECOMMISSIONED' } },
          { category: { is: { measuringInstrument: true } } },
          query.siteId ? { siteId: query.siteId } : {},
          {
            OR: [
              { calibrationDueOn: null },
              { calibrationResult: 'OUT_OF_TOLERANCE' },
              ...zones.map(({ timeZone }) => {
                const today = todayIn(timeZone, now);
                return {
                  site: { is: { timeZone } },
                  calibrationDueOn:
                    query.state === 'overdue'
                      ? { lt: fromDay(today) }
                      : { lte: fromDay(calibrationSoonLimit(today)) },
                };
              }),
            ],
          },
        ],
      };
      const [rows, total] = await Promise.all([
        tx.equipment.findMany({
          where,
          select: EQUIPMENT_SELECT,
          orderBy: [{ calibrationDueOn: { sort: 'asc', nulls: 'first' } }, { number: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.equipment.count({ where }),
      ]);
      return {
        items: rows.map((row) => {
          const dueOn = row.calibrationDueOn ? toDay(row.calibrationDueOn) : null;
          const result = row.calibrationResult as EquipmentCalibrationResult | null;
          const site = row.site;
          return {
            equipment: {
              id: row.id,
              number: row.number,
              name: row.name,
              site: {
                id: site.id,
                name: site.name,
                timeZone: site.timeZone,
                companyName: site.company.name,
              },
            },
            dueOn,
            result,
            dueState: calibrationDueState({ dueOn, result }, todayIn(site.timeZone, now)),
          };
        }),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  // -------------------------------------------------------------- helpers

  private holds(actor: Actor, equipment: EquipmentRow, permission: PermissionKey): boolean {
    return actor
      .scopeOf(permission)
      .coversSite({ id: equipment.site.id, companyId: equipment.site.companyId });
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

  private calibrationsInForce(tx: TenantTransaction, equipmentId: string) {
    return tx.equipmentCalibration.findMany({
      where: { equipmentId, correction: { is: null } },
      include: CALIBRATION_INCLUDE,
    });
  }

  private async checkRecordable(
    tx: TenantTransaction,
    actor: Actor,
    equipmentId: string,
    fields: RecordEquipmentCalibrationFields,
  ): Promise<EquipmentRow> {
    const equipment = await this.requireEquipment(tx, actor, equipmentId, [
      READ,
      MANAGE,
      CALIBRATE,
    ]);
    // Visible but without the permission on its site: forbidden. Not visible: 404.
    if (!this.holds(actor, equipment, CALIBRATE)) throw outsideScope();
    if (fields.id) {
      // A retry is answered by the replay, whatever happened since.
      const existing = await tx.equipmentCalibration.findUnique({
        where: { id: fields.id },
        select: { id: true },
      });
      if (existing) return equipment;
    }
    if (!equipment.category.measuringInstrument) {
      throw checkConflict('not_measuring_instrument', 'Only a measuring instrument is calibrated');
    }
    if (equipment.status === 'DECOMMISSIONED') {
      throw checkConflict('decommissioned', 'Decommissioned equipment changes no more');
    }
    if (fields.performedOn > todayIn(equipment.site.timeZone, this.clock.now())) {
      throw checkConflict('date_in_future', 'A calibration is recorded once performed');
    }
    if (fields.correctsCalibrationId) {
      const corrected = await tx.equipmentCalibration.findFirst({
        where: { id: fields.correctsCalibrationId, equipmentId },
        select: { correction: { select: { id: true } } },
      });
      if (!corrected) throw checkNotFound('Calibration');
      if (corrected.correction !== null) {
        throw checkConflict('not_correctable', 'This calibration is already corrected');
      }
    }
    return equipment;
  }

  private findReplay(
    actor: Actor,
    equipmentId: string,
    fields: RecordEquipmentCalibrationFields,
    sha256: string | null,
  ): Promise<EquipmentCalibrationsView | null> {
    return this.db.run(async (tx) => {
      const existing = await tx.equipmentCalibration.findUnique({
        where: { id: fields.id },
        select: { equipmentId: true, createdBy: true, report: { select: { sha256: true } } },
      });
      if (!existing) return null;
      if (
        existing.equipmentId !== equipmentId ||
        existing.createdBy !== actor.userId ||
        (existing.report?.sha256 ?? null) !== sha256
      ) {
        throw checkConflict('id_taken', 'This identifier is already used');
      }
      return this.toView(
        tx,
        actor,
        await this.requireEquipment(tx, actor, equipmentId, [READ, MANAGE, CALIBRATE]),
      );
    });
  }

  private async toView(
    tx: TenantTransaction,
    actor: Actor,
    equipment: EquipmentRow,
  ): Promise<EquipmentCalibrationsView> {
    const today = todayIn(equipment.site.timeZone, this.clock.now());
    const instrument = equipment.category.measuringInstrument;
    const rows: CalibrationRow[] = await tx.equipmentCalibration.findMany({
      where: { equipmentId: equipment.id },
      include: CALIBRATION_INCLUDE,
      orderBy: [{ performedOn: 'desc' }, { rank: 'desc' }],
      take: EQUIPMENT_CALIBRATIONS_LIMIT,
    });
    const current = rows.filter((row) => row.correction === null).map(inForce);
    const dueOn = equipment.calibrationDueOn ? toDay(equipment.calibrationDueOn) : null;
    const result = equipment.calibrationResult as EquipmentCalibrationResult | null;
    return {
      today,
      instrument,
      state: instrument ? calibrationStateOn(current, today) : null,
      dueOn,
      dueState: instrument ? calibrationDueState({ dueOn, result }, today) : null,
      calibrations: rows.map((row) => toCalibrationView(equipment.number, row, current)),
      canRecord:
        instrument &&
        equipment.status !== 'DECOMMISSIONED' &&
        this.holds(actor, equipment, CALIBRATE),
    };
  }
}

function toCalibrationView(
  number: string,
  row: CalibrationRow,
  current: readonly CalibrationInForce[],
): EquipmentCalibrationView {
  const corrected = row.correction !== null;
  const reviewFrom = corrected ? undefined : calibrationReviewFrom(current, inForce(row));
  return {
    id: row.id,
    reference: reference(number, row.rank),
    performedOn: toDay(row.performedOn),
    performedBy: row.performedBy,
    quantity: row.quantity,
    unit: row.unit,
    rangeMin: optionalDecimal(row.rangeMin),
    rangeMax: optionalDecimal(row.rangeMax),
    tolerance: decimal(row.tolerance),
    asFoundDeviation: decimal(row.asFoundDeviation),
    asLeftDeviation: optionalDecimal(row.asLeftDeviation),
    result: row.result as EquipmentCalibrationResult,
    intervalMonths: row.intervalMonths,
    dueOn: toDay(row.dueOn),
    observations: row.observations,
    corrects: row.corrects
      ? { id: row.corrects.id, reference: reference(number, row.corrects.rank) }
      : null,
    correctionReason: row.correctionReason,
    correctedBy: row.correction
      ? { id: row.correction.id, reference: reference(number, row.correction.rank) }
      : null,
    ...(reviewFrom === undefined ? {} : { reviewFrom }),
    report: row.report
      ? {
          name: row.report.originalName,
          mediaType: row.report.mediaType,
          sizeBytes: row.report.sizeBytes,
        }
      : null,
    recordedAt: row.createdAt.toISOString(),
    recordedBy: row.author,
  };
}
