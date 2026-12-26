import { Injectable } from '@nestjs/common';
import {
  type FileDownloadLink,
  type FileMediaType,
  type FileScanStatus,
  INSPECTION_PHOTO_LIMIT,
  type InspectionPhotoFields,
  type InspectionPhotoList,
  type InspectionPhotoView,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import type { UploadOutcome } from '../files/upload-outcome.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import {
  actsAsInspector,
  failure,
  findPoint,
  type InspectionRow,
  InspectionsService,
  notAnswerable,
  notFound,
  notInspector,
} from './inspections.service.js';

const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'inspection';

const idTaken = () => failure('id_taken', 'This identifier is already used');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

const INCLUDE = {
  file: {
    select: {
      id: true,
      originalName: true,
      mediaType: true,
      sizeBytes: true,
      sha256: true,
      scanStatus: true,
    },
  },
  author: { select: { id: true, email: true } },
} as const;

interface PhotoRow {
  id: string;
  inspectionId: string;
  pointId: string;
  originalSizeBytes: number | null;
  createdAt: Date;
  archivedAt: Date | null;
  file: {
    id: string;
    originalName: string;
    mediaType: string;
    sizeBytes: number;
    sha256: string;
    scanStatus: FileScanStatus;
  };
  author: { id: string; email: string };
}

/**
 * Photos of the points of an inspection (lot P2-11), on the model of the evidence of a
 * corrective action: the file is reached only through the inspection — whoever sees it
 * lists the photos and gets a signed link; `/files` never shows them. The inspector adds
 * and removes photos while the inspection is in progress; afterwards they are frozen,
 * which the database refuses too. A retried upload under the same identifier gives the
 * photo back: no duplicate.
 */
@Injectable()
export class InspectionPhotosService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly clock: Clock,
    private readonly inspections: InspectionsService,
  ) {}

  list(actor: Actor, inspectionId: string): Promise<InspectionPhotoList> {
    return this.db.run(async (tx) => {
      const inspection = await this.inspections.requireVisible(tx, actor, inspectionId);
      const rows = await tx.inspectionPhoto.findMany({
        where: { inspectionId },
        include: INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const active = rows.filter((row) => row.archivedAt === null).length;
      return {
        items: rows.map((row) => this.toView(actor, inspection, row)),
        canAdd: this.mayChange(actor, inspection) && active < INSPECTION_PHOTO_LIMIT,
        limit: INSPECTION_PHOTO_LIMIT,
      };
    });
  }

  async add(
    actor: Actor,
    inspectionId: string,
    file: ReceivedFile | undefined,
    fields: InspectionPhotoFields,
    expectedSha256?: string,
  ): Promise<UploadOutcome<InspectionPhotoView>> {
    const inspected = await this.files.inspect(file, expectedSha256);

    if (fields.id) {
      const replay = await this.findReplay(actor, inspectionId, fields.id, inspected.sha256);
      if (replay) return { view: replay, replayed: true };
    }
    // Checked before the content is sent, so that a refused photo stores nothing.
    await this.db.run(async (tx) => {
      await this.assertMayAdd(tx, actor, inspectionId, fields.pointId);
    });

    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const id = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);

    try {
      const view = await this.db.run(async (tx) => {
        const inspection = await this.assertMayAdd(tx, actor, inspectionId, fields.pointId);
        await this.files.recordStored(tx, actor, {
          id: fileId,
          storageKey,
          scanStatus,
          file: inspected,
        });
        const row = await tx.inspectionPhoto.create({
          data: {
            id,
            tenantId: actor.tenantId,
            inspectionId,
            pointId: fields.pointId,
            fileId,
            originalSizeBytes: fields.originalSize ?? null,
            createdBy: actor.userId,
          },
          include: INCLUDE,
        });
        await this.audit.record(tx, {
          action: 'inspection.photo_added',
          resource: { type: RESOURCE, id: inspectionId },
          metadata: {
            number: inspection.number,
            photoId: id,
            pointId: fields.pointId,
            fileId,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
            sizeBytes: inspected.content.byteLength,
            originalSizeBytes: fields.originalSize ?? null,
          },
        });
        return this.toView(actor, inspection, row);
      });
      return { view, replayed: false };
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && isUniqueViolation(error)) {
        // A concurrent attempt with the same identifier won: give its result back.
        const replay = await this.findReplay(actor, inspectionId, fields.id, inspected.sha256);
        if (replay) return { view: replay, replayed: true };
        throw idTaken();
      }
      throw error;
    }
  }

  remove(actor: Actor, inspectionId: string, photoId: string): Promise<InspectionPhotoView> {
    return this.db.run(async (tx) => {
      const inspection = await this.inspections.requireVisible(tx, actor, inspectionId);
      const row = await this.requirePhoto(tx, inspectionId, photoId);
      if (row.archivedAt !== null) throw failure('already_removed', 'Already removed');
      this.assertMayChange(actor, inspection);
      const { count } = await tx.inspectionPhoto.updateMany({
        where: { id: photoId, archivedAt: null },
        data: { archivedAt: this.clock.now(), archivedBy: actor.userId },
      });
      if (count === 0) throw failure('already_removed', 'Already removed');
      await this.audit.record(tx, {
        action: 'inspection.photo_removed',
        resource: { type: RESOURCE, id: inspectionId },
        transition: { from: 'ACTIVE', to: 'ARCHIVED' },
        metadata: {
          number: inspection.number,
          photoId,
          pointId: row.pointId,
          fileId: row.file.id,
        },
      });
      return this.toView(actor, inspection, await this.requirePhoto(tx, inspectionId, photoId));
    });
  }

  /** Any photo, removed or not, for whoever sees the inspection. Traced. */
  issueDownloadLink(
    actor: Actor,
    inspectionId: string,
    photoId: string,
  ): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const inspection = await this.inspections.requireVisible(tx, actor, inspectionId);
      const row = await this.requirePhoto(tx, inspectionId, photoId);
      const link = this.files.signLink(actor, row.file.id);
      await this.audit.record(tx, {
        action: 'inspection.photo_download_link_issued',
        resource: { type: RESOURCE, id: inspectionId },
        metadata: {
          number: inspection.number,
          photoId,
          fileId: row.file.id,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  // ---------------------------------------------------------------- rules

  /** The inspector, while the inspection is in progress. */
  private mayChange(actor: Actor, inspection: InspectionRow): boolean {
    return inspection.status === 'IN_PROGRESS' && actsAsInspector(actor, inspection);
  }

  private assertMayChange(actor: Actor, inspection: InspectionRow): void {
    if (!actsAsInspector(actor, inspection)) throw notInspector();
    if (inspection.status !== 'IN_PROGRESS') throw notAnswerable();
  }

  private async assertMayAdd(
    tx: TenantTransaction,
    actor: Actor,
    inspectionId: string,
    pointId: string,
  ): Promise<InspectionRow> {
    const inspection = await this.inspections.requireVisible(tx, actor, inspectionId);
    this.assertMayChange(actor, inspection);
    if (!findPoint(await this.inspections.frozenDefinition(inspection), pointId)) {
      throw notFound('Point');
    }
    const active = await tx.inspectionPhoto.count({
      where: { inspectionId, archivedAt: null },
    });
    if (active >= INSPECTION_PHOTO_LIMIT) {
      throw failure('too_many_photos', 'This inspection carries the maximum of photos');
    }
    return inspection;
  }

  // -------------------------------------------------------------- reading

  private async requirePhoto(
    tx: TenantTransaction,
    inspectionId: string,
    photoId: string,
  ): Promise<PhotoRow> {
    const row = await tx.inspectionPhoto.findFirst({
      where: { id: photoId, inspectionId },
      include: INCLUDE,
    });
    if (!row) throw notFound('Photo');
    return row;
  }

  /** Same identifier on the same inspection with the same content: the client's retry. */
  private findReplay(
    actor: Actor,
    inspectionId: string,
    id: string,
    sha256: string,
  ): Promise<InspectionPhotoView | null> {
    return this.db.run(async (tx) => {
      const inspection = await this.inspections.requireVisible(tx, actor, inspectionId);
      const existing = await tx.inspectionPhoto.findUnique({ where: { id }, include: INCLUDE });
      if (!existing) return null;
      if (existing.inspectionId !== inspectionId || existing.file.sha256 !== sha256) {
        throw idTaken();
      }
      return this.toView(actor, inspection, existing);
    });
  }

  private toView(actor: Actor, inspection: InspectionRow, row: PhotoRow): InspectionPhotoView {
    return {
      id: row.id,
      pointId: row.pointId,
      originalSizeBytes: row.originalSizeBytes,
      file: { ...row.file, mediaType: row.file.mediaType as FileMediaType },
      createdBy: row.author,
      createdAt: row.createdAt.toISOString(),
      archivedAt: row.archivedAt?.toISOString() ?? null,
      canRemove: row.archivedAt === null && this.mayChange(actor, inspection),
    };
  }
}
