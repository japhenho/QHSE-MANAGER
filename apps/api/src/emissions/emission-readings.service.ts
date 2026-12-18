import { HttpStatus, Injectable } from '@nestjs/common';
import {
  decimalUnits,
  EMISSION_READING_NUMBER_DEFAULTS,
  type EmissionInstrument,
  type EmissionReadingFormOptions,
  type EmissionReadingListQuery,
  type EmissionReadingSummary,
  type EmissionReadingView,
  emissionInstrumentFlagged,
  type EquipmentCalibrationState,
  ERROR_CODES,
  type FileDownloadLink,
  type Paginated,
  type RecordEmissionReadingFields,
  todayIn,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { EquipmentCalibrationsService } from '../equipment/equipment-calibrations.service.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import {
  EmissionParametersService,
  emissionConflict,
  emissionNotFound,
} from './emission-parameters.service.js';
import {
  fromDay,
  holds,
  LIMIT_INCLUDE,
  POINT_RESOURCE,
  type PointRow,
  pointsVisibleTo,
  READING_SUMMARY_INCLUDE,
  type ReadingSummaryRow,
  RECORD,
  SEES,
  SITE,
  toDay,
  toLimitViews,
  toPointSummary,
  toReadingSummary,
} from './emission-views.js';
import type { IndicatorRecords, IndicatorScope } from '../common/indicator.js';

const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'emission_reading';

const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const futureDate = () =>
  new AppException(ERROR_CODES.VALIDATION_FAILED, 'A reading is recorded once sampled', {
    status: HttpStatus.BAD_REQUEST,
    details: { reason: 'future_date', field: 'sampledOn' },
  });
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;
const notFound = () => emissionNotFound('Emission reading');

const POINT_INCLUDE = { site: SITE } as const;
const READING_INCLUDE = {
  ...READING_SUMMARY_INCLUDE,
  point: {
    select: {
      id: true,
      code: true,
      name: true,
      kind: true,
      archivedAt: true,
      site: SITE,
    },
  },
  parameter: { select: { id: true, code: true, labels: true, unit: true, archivedAt: true } },
  limit: { select: { id: true, effectiveFrom: true, origin: true } },
  equipment: { select: { id: true, number: true, name: true } },
  corrects: { select: { id: true, number: true } },
  report: { select: { originalName: true, mediaType: true, sizeBytes: true, sha256: true } },
  author: { select: { id: true, email: true } },
} as const;

interface ReadingRow extends ReadingSummaryRow {
  pointId: string;
  parameterId: string;
  method: string | null;
  laboratory: string | null;
  equipmentId: string | null;
  notes: string | null;
  correctionReason: string | null;
  createdBy: string;
  createdAt: Date;
  point: ReadingSummaryRow['point'] & { archivedAt: Date | null };
  parameter: ReadingSummaryRow['parameter'] & { archivedAt: Date | null };
  limit: { id: string; effectiveFrom: Date; origin: string } | null;
  equipment: EmissionInstrument | null;
  corrects: { id: string; number: string } | null;
  report: { originalName: string; mediaType: string; sizeBytes: number; sha256: string } | null;
  author: { id: string; email: string };
}

/** Readings whose point the caller sees. */
const readingsVisibleTo = (actor: Actor) => ({ point: { is: pointsVisibleTo(actor, SEES) } });

/**
 * Readings of emissions and discharges (lot P4-08, D-18 provisional option A).
 *
 * `emission:record` on the site of a point records readings, once and for all: a mistake
 * is corrected by a new reading of the same point and parameter that names the one it
 * replaces, with a reason. The database picks the limit in force on the day of the
 * reading, copies its bounds and computes the result, which never changes afterwards. The
 * instrument, if any, is a measuring instrument of the site, read through
 * `EquipmentCalibrationsService`; its calibration state on the day is kept. A reading
 * that exceeds its limit and is not corrected is a source of corrective actions.
 */
/** A decimal read as text (`12.500000`) without its trailing zeros (`12.5`). */
const trimDecimal = (value: string) =>
  value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;

@Injectable()
export class EmissionReadingsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly files: FilesService,
    private readonly numbering: NumberingService,
    private readonly parameters: EmissionParametersService,
    private readonly calibrations: EquipmentCalibrationsService,
  ) {}

  /**
   * Indicators (lot P4-10): readings sampled each month on the sites of the scope (the
   * sampling day is a day of the site calendar) and not corrected since, of `parameters`
   * (none named: all); `exceededOnly` keeps the exceedances.
   */
  async countByMonthForIndicator(
    scope: IndicatorScope,
    filter: { parameters: readonly string[]; exceededOnly: boolean },
  ): Promise<Map<string, number>> {
    if (scope.siteIds.length === 0) return new Map();
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<{ period: string; count: number }[]>`
        SELECT to_char(r.sampled_on, 'YYYY-MM') AS period, count(*)::int AS count
          FROM emission_readings r
          JOIN emission_points p ON p.tenant_id = r.tenant_id AND p.id = r.point_id
          JOIN emission_parameters m ON m.tenant_id = r.tenant_id AND m.id = r.parameter_id
         WHERE p.site_id = ANY(${scope.siteIds}::uuid[])
           AND to_char(r.sampled_on, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND NOT EXISTS (SELECT 1 FROM emission_readings c
                            WHERE c.tenant_id = r.tenant_id AND c.corrects_reading_id = r.id)
           AND (cardinality(${[...filter.parameters]}::text[]) = 0 OR m.code = ANY(${[...filter.parameters]}::text[]))
           AND (NOT ${filter.exceededOnly} OR r.result = 'EXCEEDED')
         GROUP BY 1`;
      return new Map(rows.map((row) => [row.period, row.count]));
    });
  }

  /** The readings `countByMonthForIndicator` counts, oldest first, at most `limit`. */
  async recordsForIndicator(
    scope: IndicatorScope,
    filter: { parameters: readonly string[]; exceededOnly: boolean },
    limit: number,
  ): Promise<IndicatorRecords> {
    if (scope.siteIds.length === 0) return { total: 0, items: [] };
    return this.db.run(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          number: string;
          code: string;
          value: string;
          unit: string;
          result: string;
          site_code: string;
          time_zone: string;
          day: string;
          total: number;
        }[]
      >`
        SELECT r.id, r.number, m.code, r.value::text AS value, m.unit, r.result,
               s.code AS site_code, s.time_zone, to_char(r.sampled_on, 'YYYY-MM-DD') AS day,
               (count(*) OVER ())::int AS total
          FROM emission_readings r
          JOIN emission_points p ON p.tenant_id = r.tenant_id AND p.id = r.point_id
          JOIN emission_parameters m ON m.tenant_id = r.tenant_id AND m.id = r.parameter_id
          JOIN sites s ON s.tenant_id = p.tenant_id AND s.id = p.site_id
         WHERE p.site_id = ANY(${scope.siteIds}::uuid[])
           AND to_char(r.sampled_on, 'YYYY-MM') BETWEEN ${scope.from} AND ${scope.to}
           AND NOT EXISTS (SELECT 1 FROM emission_readings c
                            WHERE c.tenant_id = r.tenant_id AND c.corrects_reading_id = r.id)
           AND (cardinality(${[...filter.parameters]}::text[]) = 0 OR m.code = ANY(${[...filter.parameters]}::text[]))
           AND (NOT ${filter.exceededOnly} OR r.result = 'EXCEEDED')
         ORDER BY r.sampled_on, r.number
         LIMIT ${limit}`;
      return {
        total: rows[0]?.total ?? 0,
        items: rows.map((row) => ({
          type: 'EMISSION_READING' as const,
          id: row.id,
          number: row.number,
          title: `${row.code} ${trimDecimal(row.value)} ${row.unit}`,
          status: row.result,
          siteCode: row.site_code,
          date: row.day,
          timeZone: row.time_zone,
        })),
      };
    });
  }

  list(actor: Actor, query: EmissionReadingListQuery): Promise<Paginated<EmissionReadingSummary>> {
    const where = {
      AND: [
        readingsVisibleTo(actor),
        query.siteId ? { point: { is: { siteId: query.siteId } } } : {},
        query.pointId ? { pointId: query.pointId } : {},
        query.parameterId ? { parameterId: query.parameterId } : {},
        query.result ? { result: query.result } : {},
        query.flagged
          ? { instrumentState: { not: null }, NOT: { instrumentState: 'CALIBRATED' } }
          : {},
        query.includeCorrected ? {} : { correction: { is: null } },
        query.from ? { sampledOn: { gte: fromDay(query.from) } } : {},
        query.to ? { sampledOn: { lte: fromDay(query.to) } } : {},
      ],
    };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.emissionReading.findMany({
          where,
          include: READING_SUMMARY_INCLUDE,
          orderBy: [{ sampledOn: 'desc' }, { number: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.emissionReading.count({ where }),
      ]);
      return {
        items: rows.map(toReadingSummary),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /** What a reading of a point may name: active parameters, its limits, the instruments. */
  options(actor: Actor, pointId: string): Promise<EmissionReadingFormOptions> {
    return this.db.run(async (tx) => {
      const point = await this.requireRecordablePoint(tx, actor, pointId);
      const today = todayIn(point.site.timeZone, this.clock.now());
      const [parameters, limits, instruments] = await Promise.all([
        this.parameters.active(),
        tx.emissionLimit.findMany({ where: { pointId }, include: LIMIT_INCLUDE }),
        this.calibrations.instrumentsOnSite(point.siteId),
      ]);
      return {
        point: toPointSummary(point),
        today,
        parameters,
        limits: toLimitViews(limits, today),
        instruments,
      };
    });
  }

  get(actor: Actor, id: string): Promise<EmissionReadingView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  async record(
    actor: Actor,
    file: ReceivedFile | undefined,
    fields: RecordEmissionReadingFields,
  ): Promise<EmissionReadingView> {
    // Every refusal is decided before the content is stored.
    const replayed = await this.db.run(async (tx) => this.checkRecordable(tx, actor, fields));
    const inspected = file ? await this.files.inspect(file) : null;
    if (replayed) {
      const replay = await this.findReplay(actor, fields, inspected?.sha256 ?? null);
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
    try {
      return await this.db.run(async (tx) => {
        const point = await this.checkRecordableAgain(tx, actor, fields);
        if (inspected && stored && storageKey) {
          await this.files.recordStored(tx, actor, {
            id: stored.fileId,
            storageKey,
            scanStatus: stored.scanStatus,
            file: inspected,
          });
        }
        const instrumentState: EquipmentCalibrationState | null = fields.equipmentId
          ? await this.calibrations.stateOn(fields.equipmentId, fields.sampledOn)
          : null;
        const number = await this.numbering.next(tx, RESOURCE, EMISSION_READING_NUMBER_DEFAULTS);
        await tx.emissionReading.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            pointId: point.id,
            parameterId: fields.parameterId,
            sampledOn: fromDay(fields.sampledOn),
            value: fields.value,
            method: fields.method ?? null,
            laboratory: fields.laboratory ?? null,
            equipmentId: fields.equipmentId ?? null,
            instrumentState,
            // Written again by the database from the limit in force on the day.
            result: 'NO_LIMIT',
            notes: fields.notes ?? null,
            correctsReadingId: fields.correctsReadingId ?? null,
            correctionReason: fields.correctionReason ?? null,
            reportFileId: stored?.fileId ?? null,
            createdBy: actor.userId,
            // The server clock, as the service's own "not in the future" check: the
            // database repeats that check against this instant (`emission_readings_guard`).
            createdAt: this.clock.now(),
          },
        });
        const written = await this.requireVisible(tx, actor, id);
        await this.audit.record(tx, {
          action: 'emission_point.reading_recorded',
          resource: { type: POINT_RESOURCE, id: point.id },
          ...(fields.correctionReason
            ? { transition: { from: 'ACTIVE', to: 'ACTIVE', reason: fields.correctionReason } }
            : {}),
          metadata: {
            code: point.code,
            readingId: id,
            reference: number,
            parameterId: fields.parameterId,
            sampledOn: fields.sampledOn,
            value: fields.value,
            result: written.result,
            ...(written.limitId ? { limitId: written.limitId } : {}),
            ...(instrumentState ? { equipmentId: fields.equipmentId, instrumentState } : {}),
            ...(fields.correctsReadingId ? { correctsReadingId: fields.correctsReadingId } : {}),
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
        return this.toView(actor, written);
      });
    } catch (error) {
      if (storageKey) await this.files.discard(storageKey);
      if (isUniqueViolation(error)) {
        if (fields.id) {
          const replay = await this.findReplay(actor, fields, inspected?.sha256 ?? null);
          if (replay) return replay;
        }
        // The same reading was corrected meanwhile.
        throw emissionConflict('not_correctable', 'This reading is already corrected');
      }
      throw error;
    }
  }

  /** The laboratory report of a reading, for a reader of its point. Traced. */
  issueReportLink(actor: Actor, id: string): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const reading = await tx.emissionReading.findUnique({
        where: { id },
        select: { reportFileId: true },
      });
      if (!reading?.reportFileId) throw emissionNotFound('Report');
      const link = this.files.signLink(actor, reading.reportFileId);
      await this.audit.record(tx, {
        action: 'emission_point.report_link_issued',
        resource: { type: POINT_RESOURCE, id: row.pointId },
        metadata: {
          code: row.point.code,
          readingId: id,
          reference: row.number,
          fileId: reading.reportFileId,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  /**
   * A reading as the source of a corrective action (CAPA source `EMISSION_READING`): seen
   * by the caller; settled once corrected. The CAPA module checks that it exceeded.
   */
  actionSource(
    actor: Actor,
    id: string,
  ): Promise<{ id: string; number: string; siteId: string; settled: boolean }> {
    return this.db.run(async (tx) => {
      const row = await tx.emissionReading.findFirst({
        where: { AND: [{ id }, readingsVisibleTo(actor)] },
        select: {
          id: true,
          number: true,
          result: true,
          point: { select: { siteId: true } },
          correction: { select: { id: true } },
        },
      });
      if (!row || row.result !== 'EXCEEDED') throw notFound();
      return {
        id: row.id,
        number: row.number,
        siteId: row.point.siteId,
        settled: row.correction !== null,
      };
    });
  }

  // -------------------------------------------------------------- helpers

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<ReadingRow> {
    const row = await tx.emissionReading.findFirst({
      where: { AND: [{ id }, readingsVisibleTo(actor)] },
      include: READING_INCLUDE,
    });
    if (!row) throw notFound();
    return row;
  }

  private async requireRecordablePoint(
    tx: TenantTransaction,
    actor: Actor,
    pointId: string,
  ): Promise<PointRow> {
    const point = await tx.emissionPoint.findFirst({
      where: { AND: [{ id: pointId }, pointsVisibleTo(actor, SEES)] },
      include: POINT_INCLUDE,
    });
    if (!point) throw emissionNotFound('Emission point');
    // Visible but without the permission on its site: forbidden. Not visible: 404.
    if (!holds(actor, point.site, RECORD)) throw outsideScope();
    return point;
  }

  /** `true` when the client identifier is already used: the caller answers by the replay. */
  private async checkRecordable(
    tx: TenantTransaction,
    actor: Actor,
    fields: RecordEmissionReadingFields,
  ): Promise<boolean> {
    const point = await this.requireRecordablePoint(tx, actor, fields.pointId);
    if (fields.id) {
      const existing = await tx.emissionReading.findUnique({
        where: { id: fields.id },
        select: { id: true },
      });
      if (existing) return true;
    }
    await this.checkContent(tx, point, fields);
    return false;
  }

  private async checkRecordableAgain(
    tx: TenantTransaction,
    actor: Actor,
    fields: RecordEmissionReadingFields,
  ): Promise<PointRow> {
    const point = await this.requireRecordablePoint(tx, actor, fields.pointId);
    await this.checkContent(tx, point, fields);
    return point;
  }

  private async checkContent(
    tx: TenantTransaction,
    point: PointRow,
    fields: RecordEmissionReadingFields,
  ): Promise<void> {
    if (point.archivedAt !== null) {
      throw emissionConflict('point_archived', 'An archived point takes no reading');
    }
    if (point.site.archivedAt !== null) {
      throw emissionConflict('site_archived', 'An archived site takes no reading');
    }
    const parameter = await tx.emissionParameter.findUnique({
      where: { id: fields.parameterId },
      select: { archivedAt: true },
    });
    if (!parameter) throw emissionNotFound('Emission parameter');
    if (parameter.archivedAt !== null) {
      throw emissionConflict('parameter_archived', 'An archived parameter takes no reading');
    }
    if (fields.sampledOn > todayIn(point.site.timeZone, this.clock.now())) throw futureDate();
    if (fields.equipmentId) {
      const instruments = await this.calibrations.instrumentsOnSite(point.siteId);
      if (!instruments.some((instrument) => instrument.id === fields.equipmentId)) {
        throw emissionConflict(
          'instrument_unknown',
          'The instrument is not a measuring instrument in use on the site of the point',
        );
      }
    }
    if (fields.correctsReadingId) {
      const corrected = await tx.emissionReading.findFirst({
        where: { id: fields.correctsReadingId, pointId: point.id },
        select: { parameterId: true, correction: { select: { id: true } } },
      });
      if (!corrected) throw notFound();
      if (corrected.parameterId !== fields.parameterId) {
        throw emissionConflict(
          'correction_mismatch',
          'A correction is a reading of the same parameter',
        );
      }
      if (corrected.correction !== null) {
        throw emissionConflict('not_correctable', 'This reading is already corrected');
      }
    }
  }

  private findReplay(
    actor: Actor,
    fields: RecordEmissionReadingFields,
    sha256: string | null,
  ): Promise<EmissionReadingView | null> {
    return this.db.run(async (tx) => {
      const existing = await tx.emissionReading.findUnique({
        where: { id: fields.id },
        select: {
          pointId: true,
          parameterId: true,
          sampledOn: true,
          value: true,
          createdBy: true,
          report: { select: { sha256: true } },
        },
      });
      if (!existing) return null;
      if (
        existing.pointId !== fields.pointId ||
        existing.parameterId !== fields.parameterId ||
        toDay(existing.sampledOn) !== fields.sampledOn ||
        decimalUnits(existing.value.toString()) !== decimalUnits(fields.value) ||
        existing.createdBy !== actor.userId ||
        (existing.report?.sha256 ?? null) !== sha256
      ) {
        throw emissionConflict('id_taken', 'This identifier is already used');
      }
      return this.toView(actor, await this.requireVisible(tx, actor, fields.id ?? ''));
    });
  }

  private async toView(actor: Actor, row: ReadingRow): Promise<EmissionReadingView> {
    const summary = toReadingSummary(row);
    const day = toDay(row.sampledOn);
    const instrumentStateNow = row.equipmentId
      ? await this.calibrations.stateOn(row.equipmentId, day)
      : null;
    const active = row.point.archivedAt === null && row.parameter.archivedAt === null;
    return {
      ...summary,
      instrumentFlagged: summary.instrumentFlagged || emissionInstrumentFlagged(instrumentStateNow),
      method: row.method,
      laboratory: row.laboratory,
      instrument: row.equipment,
      instrumentStateNow,
      notes: row.notes,
      limitOrigin: row.limit?.origin ?? null,
      corrects: row.corrects,
      correctionReason: row.correctionReason,
      report: row.report
        ? {
            name: row.report.originalName,
            mediaType: row.report.mediaType,
            sizeBytes: row.report.sizeBytes,
          }
        : null,
      recordedAt: row.createdAt.toISOString(),
      recordedBy: row.author,
      canCorrect:
        active &&
        row.correction === null &&
        row.point.site.archivedAt === null &&
        holds(actor, row.point.site, RECORD),
      actionable: row.result === 'EXCEEDED' && row.correction === null,
    };
  }
}
