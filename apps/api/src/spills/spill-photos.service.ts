import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type FileDownloadLink,
  type FileMediaType,
  type FileScanStatus,
  PERMISSIONS,
  SPILL_PHOTO_LIMIT,
  type SpillErrorReason,
  type SpillPhotoFields,
  type SpillPhotoList,
  type SpillPhotoView,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import type { UploadOutcome } from '../files/upload-outcome.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { SPILL_RESOURCE, spillConflict, spillNotFound, spillsVisibleTo } from './spills.service.js';

const REPORT = PERMISSIONS.SPILL_REPORT;
const MANAGE = PERMISSIONS.SPILL_MANAGE;
const UNIQUE_VIOLATION = 'P2002';

const failure = (reason: SpillErrorReason, message: string) => spillConflict(reason, message);
const forbidden = (message: string) => new AppException(ERROR_CODES.FORBIDDEN, message);
const idTaken = () => failure('id_taken', 'This identifier is already used');
const frozen = () => failure('not_editable', 'A closed spill takes no photo change');
const photoNotFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Photo not found');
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
  remover: { select: { id: true, email: true } },
} as const;

interface PhotoRow {
  id: string;
  spillId: string;
  caption: string | null;
  originalSizeBytes: number | null;
  createdBy: string;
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
  remover: { id: string; email: string } | null;
}

interface SpillRef {
  id: string;
  number: string;
  status: string;
  siteId: string;
  site: { id: string; companyId: string };
}

/**
 * Photos and documents of a spill (lot P4-07), like the attachments of an incident.
 *
 * The file is reached only through the spill: whoever sees the spill lists its photos
 * and gets a signed link; `/files` never shows them. Adding needs `spill:report` or
 * `spill:manage` on the site; removing (logical) is for the author, or whoever manages
 * spills there. Nothing changes once the spill is closed — the database refuses it too.
 * A retried upload under the same identifier gives the photo back: no duplicate.
 */
@Injectable()
export class SpillPhotosService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, spillId: string): Promise<SpillPhotoList> {
    return this.db.run(async (tx) => {
      const spill = await this.requireVisible(tx, actor, spillId);
      const rows = await tx.spillPhoto.findMany({
        where: { spillId },
        include: INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const active = rows.filter((row) => row.archivedAt === null).length;
      return {
        items: rows.map((row) => this.toView(actor, spill, row)),
        canAdd: this.mayAdd(actor, spill) && active < SPILL_PHOTO_LIMIT,
        limit: SPILL_PHOTO_LIMIT,
      };
    });
  }

  async add(
    actor: Actor,
    spillId: string,
    file: ReceivedFile | undefined,
    fields: SpillPhotoFields,
    expectedSha256?: string,
  ): Promise<UploadOutcome<SpillPhotoView>> {
    const inspected = await this.files.inspect(file, expectedSha256);

    if (fields.id) {
      const replay = await this.findReplay(actor, spillId, fields.id, inspected.sha256);
      if (replay) return { view: replay, replayed: true };
    }
    // Checked before the content is sent, so that a refused photo stores nothing.
    await this.db.run(async (tx) => {
      await this.assertMayAdd(tx, actor, await this.requireVisible(tx, actor, spillId));
    });

    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const id = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);

    try {
      const view = await this.db.run(async (tx) => {
        const spill = await this.requireVisible(tx, actor, spillId);
        await this.assertMayAdd(tx, actor, spill);
        await this.files.recordStored(tx, actor, {
          id: fileId,
          storageKey,
          scanStatus,
          file: inspected,
        });
        const row = await tx.spillPhoto.create({
          data: {
            id,
            tenantId: actor.tenantId,
            spillId,
            fileId,
            caption: fields.caption ?? null,
            originalSizeBytes: fields.originalSize ?? null,
            createdBy: actor.userId,
          },
          include: INCLUDE,
        });
        await this.audit.record(tx, {
          action: 'spill.photo_added',
          resource: { type: SPILL_RESOURCE, id: spillId },
          metadata: {
            number: spill.number,
            photoId: id,
            fileId,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
            sizeBytes: inspected.content.byteLength,
            originalSizeBytes: fields.originalSize ?? null,
          },
        });
        return this.toView(actor, spill, row);
      });
      return { view, replayed: false };
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && isUniqueViolation(error)) {
        // A concurrent attempt with the same identifier won: give its result back.
        const replay = await this.findReplay(actor, spillId, fields.id, inspected.sha256);
        if (replay) return { view: replay, replayed: true };
        throw idTaken();
      }
      throw error;
    }
  }

  remove(actor: Actor, spillId: string, photoId: string): Promise<SpillPhotoView> {
    return this.db.run(async (tx) => {
      const spill = await this.requireVisible(tx, actor, spillId);
      const row = await this.requirePhoto(tx, spillId, photoId);
      if (row.archivedAt !== null) throw failure('already_removed', 'Already removed');
      if (spill.status === 'CLOSED') throw frozen();
      if (!this.mayRemove(actor, spill, row)) {
        throw forbidden('Only its author, or whoever manages spills here, removes it');
      }
      const { count } = await tx.spillPhoto.updateMany({
        where: { id: photoId, archivedAt: null },
        data: { archivedAt: this.clock.now(), archivedBy: actor.userId },
      });
      if (count === 0) throw failure('already_removed', 'Already removed');
      await this.audit.record(tx, {
        action: 'spill.photo_removed',
        resource: { type: SPILL_RESOURCE, id: spillId },
        transition: { from: 'ACTIVE', to: 'ARCHIVED' },
        metadata: { number: spill.number, photoId, fileId: row.file.id },
      });
      return this.toView(actor, spill, await this.requirePhoto(tx, spillId, photoId));
    });
  }

  /** Any photo, removed or not, for whoever sees the spill. Traced. */
  issueDownloadLink(actor: Actor, spillId: string, photoId: string): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const spill = await this.requireVisible(tx, actor, spillId);
      const row = await this.requirePhoto(tx, spillId, photoId);
      const link = this.files.signLink(actor, row.file.id);
      await this.audit.record(tx, {
        action: 'spill.photo_download_link_issued',
        resource: { type: SPILL_RESOURCE, id: spillId },
        metadata: { number: spill.number, photoId, fileId: row.file.id, expiresAt: link.expiresAt },
      });
      return link;
    });
  }

  // ---------------------------------------------------------------- rules

  private covers(actor: Actor, spill: SpillRef, permission: typeof REPORT | typeof MANAGE) {
    return actor.scopeOf(permission).coversSite(spill.site);
  }

  private mayAdd(actor: Actor, spill: SpillRef): boolean {
    return (
      spill.status !== 'CLOSED' &&
      (this.covers(actor, spill, REPORT) || this.covers(actor, spill, MANAGE))
    );
  }

  private mayRemove(actor: Actor, spill: SpillRef, row: PhotoRow): boolean {
    if (row.archivedAt !== null || spill.status === 'CLOSED') return false;
    return (
      (row.createdBy === actor.userId && this.covers(actor, spill, REPORT)) ||
      this.covers(actor, spill, MANAGE)
    );
  }

  private async assertMayAdd(tx: TenantTransaction, actor: Actor, spill: SpillRef): Promise<void> {
    if (spill.status === 'CLOSED') throw frozen();
    if (!this.mayAdd(actor, spill)) {
      throw forbidden('Adding a photo needs spill:report or spill:manage on the site');
    }
    const active = await tx.spillPhoto.count({ where: { spillId: spill.id, archivedAt: null } });
    if (active >= SPILL_PHOTO_LIMIT) {
      throw failure('too_many_attachments', 'This spill carries the maximum of photos');
    }
  }

  // -------------------------------------------------------------- reading

  private async requireVisible(tx: TenantTransaction, actor: Actor, id: string): Promise<SpillRef> {
    const row = await tx.spill.findFirst({
      where: { AND: [{ id }, spillsVisibleTo(actor)] },
      select: {
        id: true,
        number: true,
        status: true,
        siteId: true,
        site: { select: { id: true, companyId: true } },
      },
    });
    if (!row) throw spillNotFound();
    return row;
  }

  private async requirePhoto(
    tx: TenantTransaction,
    spillId: string,
    photoId: string,
  ): Promise<PhotoRow> {
    const row = await tx.spillPhoto.findFirst({
      where: { id: photoId, spillId },
      include: INCLUDE,
    });
    if (!row) throw photoNotFound();
    return row;
  }

  /** Same identifier on the same spill with the same content: the client's retry. */
  private findReplay(
    actor: Actor,
    spillId: string,
    id: string,
    sha256: string,
  ): Promise<SpillPhotoView | null> {
    return this.db.run(async (tx) => {
      const spill = await this.requireVisible(tx, actor, spillId);
      const existing = await tx.spillPhoto.findUnique({ where: { id }, include: INCLUDE });
      if (!existing) return null;
      if (existing.spillId !== spillId || existing.file.sha256 !== sha256) throw idTaken();
      return this.toView(actor, spill, existing);
    });
  }

  private toView(actor: Actor, spill: SpillRef, row: PhotoRow): SpillPhotoView {
    return {
      id: row.id,
      caption: row.caption,
      originalSizeBytes: row.originalSizeBytes,
      file: { ...row.file, mediaType: row.file.mediaType as FileMediaType },
      createdBy: row.author,
      createdAt: row.createdAt.toISOString(),
      archivedAt: row.archivedAt?.toISOString() ?? null,
      archivedBy: row.remover,
      canRemove: this.mayRemove(actor, spill, row),
    };
  }
}
