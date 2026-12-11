import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type ContractorFlag,
  type CreateWasteManifestRequest,
  ERROR_CODES,
  type FileDownloadLink,
  isFutureDay,
  type LocalizedLabels,
  type Paginated,
  type PdfParams,
  type PermissionKey,
  PERMISSIONS,
  type RecordWasteReceiptRequest,
  type SetWasteManifestLotsRequest,
  sumWasteQuantities,
  todayIn,
  type UpdateWasteManifestRequest,
  WASTE_MANIFEST_NUMBER_DEFAULTS,
  type WasteManifestAction,
  type WasteManifestBlocker,
  wasteManifestBlockers,
  type WasteManifestFormOptions,
  type WasteManifestHistoryEntry,
  type WasteManifestListQuery,
  type WasteManifestStatus,
  type WasteManifestSummary,
  type WasteManifestTransitionRequest,
  type WasteManifestView,
  type WasteReceiptFileFields,
  type WasteRoute,
  type WasteRouteRef,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { ContractorsService } from '../contractors/contractors.service.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { pdfAuditEntry, pdfAuthorship, pdfContext } from '../pdf/pdf.js';
import { renderRecordPdf } from '../pdf/record-pdf.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { WasteTypesService, wasteConflict } from './waste-types.service.js';
import {
  type DecimalValue,
  LOT_INCLUDE,
  type LotRow,
  SITE,
  type SiteRow,
  TYPE,
  toSite,
  toSummary,
  toType,
  type TypeRow,
} from './waste-lots.service.js';
import { WASTE_MANIFEST_WORKFLOW } from './waste-manifest.workflow.js';
import { wasteManifestPdf } from './waste-manifest-pdf.js';

const READ = PERMISSIONS.WASTE_READ;
const MANAGE = PERMISSIONS.WASTE_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const OPTIONS_LIMIT = 500;
const HISTORY_LIMIT = 300;
const RESOURCE = 'waste_manifest';
const LOT_RESOURCE = 'waste_lot';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const invalid = (reason: string, message: string) =>
  new AppException(ERROR_CODES.VALIDATION_FAILED, message, {
    status: HttpStatus.BAD_REQUEST,
    details: { reason },
  });
const idTaken = () => wasteConflict('id_taken', 'This identifier is already used');
const stale = () =>
  wasteConflict('stale_version', 'The manifest was modified meanwhile; reload it');
const notEditable = () =>
  wasteConflict('not_editable', 'The manifest cannot be changed in its current status');
const blocked = (blockers: WasteManifestBlocker[]) =>
  new AppException(ERROR_CODES.CONFLICT, 'The manifest is not ready for this step', {
    status: HttpStatus.CONFLICT,
    details: { reason: blockers[0], blockers },
  });

const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);
const decimal = (value: DecimalValue | null) => (value === null ? null : value.toString());

const USER = { select: { id: true, email: true } } as const;
const INCLUDE = {
  site: SITE,
  type: { select: { ...TYPE.select, routes: true } },
  creator: USER,
  lots: {
    where: { releasedAt: null },
    select: { lot: { include: LOT_INCLUDE } },
    orderBy: { addedAt: 'asc' as const },
  },
  files: {
    select: {
      id: true,
      createdAt: true,
      author: USER,
      file: { select: { originalName: true, mediaType: true, sizeBytes: true } },
    },
    orderBy: { createdAt: 'desc' as const },
  },
} as const;

interface ManifestRow {
  id: string;
  number: string;
  siteId: string;
  typeId: string;
  collectorId: string;
  carrier: string;
  destination: string;
  plannedRouteCode: string;
  notes: string | null;
  status: string;
  removedOn: Date | null;
  removedQuantity: DecimalValue | null;
  receivedOn: Date | null;
  receivedQuantity: DecimalValue | null;
  actualRouteCode: string | null;
  discrepancyReason: string | null;
  statusReason: string | null;
  statusChangedAt: Date | null;
  createdAt: Date;
  version: number;
  site: SiteRow;
  type: TypeRow & { routes: unknown };
  creator: { id: string; email: string };
  lots: { lot: LotRow }[];
  files: {
    id: string;
    createdAt: Date;
    author: { id: string; email: string };
    file: { originalName: string; mediaType: string; sizeBytes: number };
  }[];
}

const location = (site: { id: string; companyId: string }) => ({
  id: site.id,
  companyId: site.companyId,
});

/** A manifest is seen by whoever reads or manages the waste of its site. */
function visibleTo(actor: Actor): object {
  return {
    OR: [READ, MANAGE].map((permission) => ({
      site: { is: actor.scopeOf(permission).siteFilter() },
    })),
  };
}

const routesOf = (type: { routes: unknown }) => type.routes as WasteRoute[];
function routeRef(type: { routes: unknown }, code: string): WasteRouteRef {
  const route = routesOf(type).find((item) => item.code === code);
  return { code, labels: (route?.labels as Partial<LocalizedLabels> | undefined) ?? null };
}

/**
 * Waste removals and their tracking manifests (lot P4-06).
 *
 * A manifest belongs to a site: whoever holds `waste:read` or `waste:manage` there sees
 * it; elsewhere it does not exist (404). `waste:manage` on the site creates and edits a
 * draft, chooses its lots (in stock, of its site and type, in no other active manifest),
 * removes it (with a collector qualified on the site's day, read through
 * `ContractorsService`), records the receipt, adds receipt files, receives and closes
 * it, or cancels a draft with a reason. Every step is checked again by the database
 * triggers and audited in the same unit of work.
 */
@Injectable()
export class WasteManifestsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly types: WasteTypesService,
    private readonly contractors: ContractorsService,
    private readonly files: FilesService,
  ) {}

  list(actor: Actor, query: WasteManifestListQuery): Promise<Paginated<WasteManifestSummary>> {
    const where = this.listWhere(actor, query);
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.wasteManifest.findMany({
          where,
          include: INCLUDE,
          orderBy: [{ [query.sort]: query.order }, { number: query.order }, { id: 'asc' as const }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.wasteManifest.count({ where }),
      ]);
      const collectors = await this.contractors.describe(rows.map((row) => row.collectorId));
      return {
        items: rows.map((row) => this.toSummary(row, collectors)),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  options(actor: Actor): Promise<WasteManifestFormOptions> {
    const scope = actor.scopeOf(MANAGE);
    if (scope.isEmpty) return Promise.resolve({ sites: [], types: [], collectors: [] });
    return this.db.run(async (tx) => {
      const sites = await tx.site.findMany({
        where: { AND: [{ archivedAt: null }, scope.siteFilter()] },
        select: SITE.select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: OPTIONS_LIMIT,
      });
      return {
        sites: sites.map(toSite),
        types: await this.types.active(),
        collectors: await this.contractors.available(),
      };
    });
  }

  get(actor: Actor, id: string): Promise<WasteManifestView> {
    return this.db.run(async (tx) => this.toView(actor, await this.requireVisible(tx, actor, id)));
  }

  history(actor: Actor, id: string): Promise<WasteManifestHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.requireVisible(tx, actor, id);
      return this.readHistory(tx, id);
    });
  }

  create(actor: Actor, input: CreateWasteManifestRequest): Promise<WasteManifestView> {
    const { id: clientId } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.wasteManifest.findUnique({ where: { id: clientId } });
        if (existing) {
          // A retried creation (lost answer) gives the same manifest back to its author.
          if (existing.createdBy !== actor.userId || existing.siteId !== input.siteId) {
            throw idTaken();
          }
          return this.toView(actor, await this.requireVisible(tx, actor, existing.id));
        }
      }
      const site = await tx.site.findFirst({ where: { id: input.siteId }, select: SITE.select });
      if (!site || !actor.scopeOf(MANAGE).coversSite(location(site))) throw notFound('Site');
      if (site.archivedAt !== null) throw wasteConflict('site_archived', 'The site is archived');
      const type = await tx.wasteType.findFirst({
        where: { id: input.typeId },
        select: { archivedAt: true, routes: true },
      });
      if (!type) throw notFound('Waste type');
      if (type.archivedAt !== null) {
        throw wasteConflict('type_archived', 'The waste type is archived');
      }
      this.requireRoute(type, input.plannedRouteCode);
      await this.requireCollector(input.collectorId);
      const id = clientId ?? uuidv7();
      const number = await this.numbering.next(tx, RESOURCE, WASTE_MANIFEST_NUMBER_DEFAULTS);
      try {
        await tx.wasteManifest.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            siteId: site.id,
            typeId: input.typeId,
            collectorId: input.collectorId,
            carrier: input.carrier,
            destination: input.destination,
            plannedRouteCode: input.plannedRouteCode,
            notes: input.notes ?? null,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'waste_manifest.created',
        resource: { type: RESOURCE, id },
        metadata: {
          number,
          siteId: site.id,
          typeId: input.typeId,
          collectorId: input.collectorId,
          plannedRouteCode: input.plannedRouteCode,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** Edit a draft: collector, carrier, destination, planned route, notes. */
  update(actor: Actor, id: string, input: UpdateWasteManifestRequest): Promise<WasteManifestView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.status !== 'DRAFT') throw notEditable();
      if (row.version !== input.version) throw stale();
      const changes: Record<string, string | null> = {};
      const fields = ['collectorId', 'carrier', 'destination', 'plannedRouteCode'] as const;
      for (const field of fields) {
        const value = input[field];
        if (value !== undefined && value !== row[field]) changes[field] = value;
      }
      if (input.notes !== undefined && (input.notes ?? null) !== row.notes) {
        changes.notes = input.notes ?? null;
      }
      if (Object.keys(changes).length === 0) return this.toView(actor, row);
      if (changes.plannedRouteCode) this.requireRoute(row.type, changes.plannedRouteCode);
      if (changes.collectorId) await this.requireCollector(changes.collectorId);
      const { count } = await tx.wasteManifest.updateMany({
        where: { id, version: input.version, status: 'DRAFT' },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'waste_manifest.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          fields: Object.keys(changes).join(','),
          ...(changes.collectorId
            ? { collectorId: { from: row.collectorId, to: changes.collectorId } }
            : {}),
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * The lots of a draft, given as the full list: lots taken out are released (never
   * deleted), new ones must be in stock, of the manifest's site and type, and in no other
   * active manifest.
   */
  setLots(
    actor: Actor,
    id: string,
    input: SetWasteManifestLotsRequest,
  ): Promise<WasteManifestView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.status !== 'DRAFT') throw notEditable();
      if (row.version !== input.version) throw stale();
      const current = new Set(row.lots.map((link) => link.lot.id));
      const wanted = new Set(input.lotIds);
      const added = input.lotIds.filter((lotId) => !current.has(lotId));
      const removed = [...current].filter((lotId) => !wanted.has(lotId));
      if (added.length === 0 && removed.length === 0) return this.toView(actor, row);

      const candidates = await tx.wasteLot.findMany({
        where: { id: { in: added }, siteId: row.siteId, typeId: row.typeId },
        select: {
          id: true,
          number: true,
          status: true,
          manifestLinks: { where: { releasedAt: null }, select: { manifestId: true } },
        },
      });
      // A lot of another site, type or tenant is unknown here: nothing is told about it.
      if (candidates.length !== added.length) throw notFound('Waste lot');
      for (const lot of candidates) {
        if (lot.status !== 'IN_STOCK') {
          throw wasteConflict('lot_not_in_stock', `Lot ${lot.number} is not in stock`);
        }
        if (lot.manifestLinks.length > 0) {
          throw wasteConflict('lot_taken', `Lot ${lot.number} is in another active manifest`);
        }
      }
      const now = this.clock.now();
      const { count } = await tx.wasteManifest.updateMany({
        where: { id, version: input.version, status: 'DRAFT' },
        data: { version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      if (removed.length > 0) {
        await tx.wasteManifestLot.updateMany({
          where: { manifestId: id, lotId: { in: removed }, releasedAt: null },
          data: { releasedAt: now },
        });
      }
      try {
        await tx.wasteManifestLot.createMany({
          data: added.map((lotId) => ({
            id: uuidv7(),
            tenantId: actor.tenantId,
            manifestId: id,
            lotId,
            addedBy: actor.userId,
            addedAt: now,
          })),
        });
      } catch (error) {
        // Two drafts taking the same lot at once: the partial unique index keeps one.
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw wasteConflict('lot_taken', 'A lot is in another active manifest');
        }
        throw error;
      }
      const numberOf = new Map([
        ...row.lots.map((link) => [link.lot.id, link.lot.number] as const),
        ...candidates.map((lot) => [lot.id, lot.number] as const),
      ]);
      await this.audit.record(tx, {
        action: 'waste_manifest.lots_changed',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          added: added.map((lotId) => numberOf.get(lotId) ?? lotId).join(','),
          removed: removed.map((lotId) => numberOf.get(lotId) ?? lotId).join(','),
          lotCount: wanted.size,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** What the destination received, while the manifest is removed. */
  recordReceipt(
    actor: Actor,
    id: string,
    input: RecordWasteReceiptRequest,
  ): Promise<WasteManifestView> {
    return this.db.run(async (tx) => {
      const row = await this.requireManaged(tx, actor, id);
      if (row.status !== 'REMOVED') throw notEditable();
      if (row.version !== input.version) throw stale();
      if (isFutureDay(input.receivedOn, row.site.timeZone, this.clock.now())) {
        throw invalid('future_date', 'A manifest is never received after today');
      }
      if (row.removedOn && input.receivedOn < toDay(row.removedOn)) {
        throw invalid('before_removal', 'A manifest is never received before its removal');
      }
      this.requireRoute(row.type, input.actualRouteCode);
      const discrepancyReason = input.discrepancyReason?.trim() || null;
      const { count } = await tx.wasteManifest.updateMany({
        where: { id, version: input.version, status: 'REMOVED' },
        data: {
          receivedOn: fromDay(input.receivedOn),
          receivedQuantity: input.receivedQuantity,
          actualRouteCode: input.actualRouteCode,
          discrepancyReason,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        action: 'waste_manifest.receipt_recorded',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          receivedOn: input.receivedOn,
          removedQuantity: decimal(row.removedQuantity),
          receivedQuantity: input.receivedQuantity,
          actualRouteCode: input.actualRouteCode,
          discrepancy: discrepancyReason !== null,
        },
      });
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  transition(
    actor: Actor,
    id: string,
    input: WasteManifestTransitionRequest,
  ): Promise<WasteManifestView> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const rule = WASTE_MANIFEST_WORKFLOW.authorize({
        from: row.status as WasteManifestStatus,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => this.holds(actor, row, permission),
      });
      if (row.version !== input.version) throw stale();
      const now = this.clock.now();
      const blockers = await this.blockersOf(row, now);
      if (input.action !== 'cancel' && blockers.length > 0) throw blocked(blockers);

      const lots = row.lots.map((link) => link.lot);
      const removal =
        input.action === 'remove'
          ? {
              removedOn: fromDay(todayIn(row.site.timeZone, now)),
              removedQuantity: sumWasteQuantities(lots.map((lot) => lot.quantity.toString())),
            }
          : {};
      const { count } = await tx.wasteManifest.updateMany({
        where: { id, version: row.version, status: row.status },
        data: {
          status: rule.to,
          statusReason: input.reason?.trim() ?? '',
          statusChangedAt: now,
          ...removal,
          version: { increment: 1 },
        },
      });
      if (count !== 1) throw stale();

      if (input.action === 'cancel') {
        // The lots go back to the stock, free for another manifest.
        await tx.wasteManifestLot.updateMany({
          where: { manifestId: id, releasedAt: null },
          data: { releasedAt: now },
        });
      }
      await this.audit.record(
        tx,
        WASTE_MANIFEST_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          siteId: row.siteId,
          lotCount: lots.length,
          ...('removedQuantity' in removal ? { removedQuantity: removal.removedQuantity } : {}),
        }),
      );
      if (input.action === 'remove') {
        // Each lot leaves the stock: a change of its status, in its own history.
        await tx.wasteLot.updateMany({
          where: { id: { in: lots.map((lot) => lot.id) }, status: 'IN_STOCK' },
          data: {
            status: 'REMOVED',
            statusReason: row.number,
            statusChangedAt: now,
            version: { increment: 1 },
          },
        });
        for (const lot of lots) {
          await this.audit.record(tx, {
            action: 'waste_lot.removed',
            resource: { type: LOT_RESOURCE, id: lot.id },
            transition: { from: 'IN_STOCK', to: 'REMOVED' },
            metadata: { number: lot.number, manifestId: id, manifestNumber: row.number },
          });
        }
      }
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /**
   * A receipt file, while the manifest is removed or received. Checked before the
   * content is sent, so that a refused file stores nothing; a retried upload under the
   * same identifier gives the manifest back, without a second file.
   */
  async addReceiptFile(
    actor: Actor,
    id: string,
    file: ReceivedFile | undefined,
    fields: WasteReceiptFileFields,
  ): Promise<WasteManifestView> {
    await this.db.run(async (tx) => this.receiptTarget(tx, actor, id));
    const inspected = await this.files.inspect(file);
    if (fields.id) {
      const replay = await this.findFileReplay(actor, id, fields.id, inspected.sha256);
      if (replay) return replay;
    }
    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const receiptId = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);
    try {
      return await this.db.run(async (tx) => {
        const row = await this.receiptTarget(tx, actor, id);
        await this.files.recordStored(tx, actor, {
          id: fileId,
          storageKey,
          scanStatus,
          file: inspected,
        });
        await tx.wasteManifestFile.create({
          data: {
            id: receiptId,
            tenantId: actor.tenantId,
            manifestId: id,
            fileId,
            createdBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'waste_manifest.receipt_file_added',
          resource: { type: RESOURCE, id },
          metadata: {
            number: row.number,
            fileId,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
            sizeBytes: inspected.content.byteLength,
          },
        });
        return this.toView(actor, await this.requireVisible(tx, actor, id));
      });
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && (error as { code?: string }).code === UNIQUE_VIOLATION) {
        const replay = await this.findFileReplay(actor, id, fields.id, inspected.sha256);
        if (replay) return replay;
        throw idTaken();
      }
      throw error;
    }
  }

  /** A short-lived link to a receipt file, for a reader of the manifest. Traced. */
  issueReceiptFileLink(actor: Actor, id: string, receiptId: string): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const row = await this.requireVisible(tx, actor, id);
      const receipt = await tx.wasteManifestFile.findFirst({
        where: { id: receiptId, manifestId: id },
        select: { fileId: true },
      });
      if (!receipt) throw notFound('File');
      const link = this.files.signLink(actor, receipt.fileId);
      await this.audit.record(tx, {
        action: 'waste_manifest.receipt_file_link_issued',
        resource: { type: RESOURCE, id },
        metadata: { number: row.number, fileId: receipt.fileId, expiresAt: link.expiresAt },
      });
      return link;
    });
  }

  /** The manifest as a PDF, with what the caller sees; audited. */
  async pdf(
    actor: Actor,
    id: string,
    params: PdfParams,
  ): Promise<{ number: string; content: Uint8Array }> {
    const read = await this.db.run(async (tx) => {
      const view = await this.toView(actor, await this.requireVisible(tx, actor, id));
      const history = await this.readHistory(tx, id);
      const authorship = await pdfAuthorship(tx, actor);
      await this.audit.record(tx, pdfAuditEntry('wasteManifest', id, params));
      return { view, history, authorship, now: this.clock.now() };
    });
    const record = wasteManifestPdf(read.view, read.history, pdfContext(params.locale), read);
    return { number: read.view.number, content: await renderRecordPdf(record) };
  }

  // ---------------------------------------------------------------- helpers

  private listWhere(actor: Actor, query: WasteManifestListQuery): object {
    return {
      AND: [
        visibleTo(actor),
        query.status ? { status: query.status } : {},
        query.siteId ? { siteId: query.siteId } : {},
        query.typeId ? { typeId: query.typeId } : {},
        query.collectorId ? { collectorId: query.collectorId } : {},
        query.search
          ? {
              OR: ['number', 'carrier', 'destination'].map((field) => ({
                [field]: { contains: query.search, mode: 'insensitive' },
              })),
            }
          : {},
      ],
    };
  }

  private readHistory(tx: TenantTransaction, id: string): Promise<WasteManifestHistoryEntry[]> {
    return tx.auditEvent
      .findMany({
        where: { resourceType: RESOURCE, resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      })
      .then((events) =>
        events.map((event) => ({
          id: event.id,
          occurredAt: event.occurredAt.toISOString(),
          action: event.action,
          actorEmail: event.actor?.email ?? null,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          reason: event.reason,
        })),
      );
  }

  private holds(actor: Actor, row: ManifestRow, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite(location(row.site));
  }

  private requireRoute(type: { routes: unknown }, code: string): void {
    if (!routesOf(type).some((route) => route.code === code)) {
      throw wasteConflict('route_unknown', 'The waste type does not accept this route');
    }
  }

  private async requireCollector(collectorId: string): Promise<void> {
    if (!(await this.contractors.attachable(collectorId))) {
      throw wasteConflict('collector_unknown', 'The collector is not in the register');
    }
  }

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<ManifestRow> {
    const row = await tx.wasteManifest.findFirst({
      where: { AND: [{ id }, visibleTo(actor)] },
      include: INCLUDE,
    });
    if (!row) throw notFound('Waste manifest');
    return row;
  }

  /** Visible but not manageable: forbidden. Not visible: 404, like an unknown id. */
  private async requireManaged(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<ManifestRow> {
    const row = await this.requireVisible(tx, actor, id);
    if (!this.holds(actor, row, MANAGE)) throw outsideScope();
    return row;
  }

  private async receiptTarget(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<ManifestRow> {
    const row = await this.requireManaged(tx, actor, id);
    if (row.status !== 'REMOVED' && row.status !== 'RECEIVED') throw notEditable();
    return row;
  }

  private findFileReplay(
    actor: Actor,
    id: string,
    receiptId: string,
    sha256: string,
  ): Promise<WasteManifestView | null> {
    return this.db.run(async (tx) => {
      const existing = await tx.wasteManifestFile.findUnique({
        where: { id: receiptId },
        select: { manifestId: true, file: { select: { sha256: true } } },
      });
      if (!existing) return null;
      if (existing.manifestId !== id || existing.file.sha256 !== sha256) throw idTaken();
      return this.toView(actor, await this.requireVisible(tx, actor, id));
    });
  }

  /** The collector's standing on today's day of the site, for a draft. */
  private async standing(
    row: ManifestRow,
    now: Date,
  ): Promise<{ cleared: boolean; flags: ContractorFlag[] } | null> {
    if (row.status !== 'DRAFT') return null;
    const standing = await this.contractors.standingOn(
      [row.collectorId],
      todayIn(row.site.timeZone, now),
    );
    return standing.get(row.collectorId) ?? { cleared: false, flags: [] };
  }

  private async blockersOf(row: ManifestRow, now: Date): Promise<WasteManifestBlocker[]> {
    const standing = await this.standing(row, now);
    return wasteManifestBlockers({
      status: row.status as WasteManifestStatus,
      lotCount: row.lots.length,
      collectorCleared: standing?.cleared ?? false,
      removedQuantity: decimal(row.removedQuantity),
      receivedOn: row.receivedOn ? toDay(row.receivedOn) : null,
      receivedQuantity: decimal(row.receivedQuantity),
      actualRouteCode: row.actualRouteCode,
      discrepancyReason: row.discrepancyReason,
      receiptFileCount: row.files.length,
    });
  }

  private toSummary(
    row: ManifestRow,
    collectors: Map<string, { id: string; number: string; name: string }>,
  ): WasteManifestSummary {
    const collector = collectors.get(row.collectorId);
    const lots = row.lots.map((link) => link.lot);
    return {
      id: row.id,
      number: row.number,
      site: toSite(row.site),
      type: toType(row.type),
      collector: collector
        ? { id: collector.id, number: collector.number, name: collector.name }
        : { id: row.collectorId, number: '', name: '' },
      status: row.status as WasteManifestStatus,
      lotCount: lots.length,
      quantity:
        decimal(row.removedQuantity) ??
        sumWasteQuantities(lots.map((lot) => lot.quantity.toString())),
      removedOn: row.removedOn ? toDay(row.removedOn) : null,
      receivedQuantity: decimal(row.receivedQuantity),
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async toView(actor: Actor, row: ManifestRow): Promise<WasteManifestView> {
    const now = this.clock.now();
    const [collectors, standing] = await Promise.all([
      this.contractors.describe([row.collectorId]),
      this.standing(row, now),
    ]);
    const blockers = await this.blockersOf(row, now);
    const holds = (permission: PermissionKey) => this.holds(actor, row, permission);
    const actions = WASTE_MANIFEST_WORKFLOW.available(
      row.status as WasteManifestStatus,
      {},
      holds,
    ).filter((action: WasteManifestAction) => action === 'cancel' || blockers.length === 0);
    return {
      ...this.toSummary(row, collectors),
      carrier: row.carrier,
      destination: row.destination,
      plannedRoute: routeRef(row.type, row.plannedRouteCode),
      notes: row.notes,
      lots: row.lots.map((link) => toSummary(link.lot)),
      collectorStanding: standing,
      receivedOn: row.receivedOn ? toDay(row.receivedOn) : null,
      actualRoute: row.actualRouteCode ? routeRef(row.type, row.actualRouteCode) : null,
      discrepancyReason: row.discrepancyReason,
      receiptFiles: row.files.map((item) => ({
        id: item.id,
        originalName: item.file.originalName,
        mediaType: item.file.mediaType,
        sizeBytes: item.file.sizeBytes,
        createdAt: item.createdAt.toISOString(),
        createdBy: item.author,
      })),
      statusReason: row.statusReason || null,
      statusChangedAt: row.statusChangedAt?.toISOString() ?? null,
      createdBy: row.creator,
      version: row.version,
      canManage: holds(MANAGE),
      blockers,
      availableActions: actions,
    };
  }
}
