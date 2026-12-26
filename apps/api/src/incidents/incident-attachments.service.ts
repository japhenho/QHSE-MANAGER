import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type FileDownloadLink,
  type FileMediaType,
  type FileScanStatus,
  INCIDENT_ATTACHMENT_LIMIT,
  type IncidentAttachmentFields,
  type IncidentAttachmentList,
  type IncidentAttachmentView,
  type IncidentErrorReason,
  type IncidentStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import type { UploadOutcome } from '../files/upload-outcome.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { incidentsVisibleTo } from './incidents.service.js';

const REPORT = PERMISSIONS.INCIDENT_REPORT;
const QUALIFY = PERMISSIONS.INCIDENT_QUALIFY;
const UNIQUE_VIOLATION = 'P2002';
/** Statuses in which nothing is attached nor removed any more (the database agrees). */
const FROZEN: readonly IncidentStatus[] = ['CLOSED', 'REJECTED'];

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (reason: IncidentErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });
const forbidden = (message: string) => new AppException(ERROR_CODES.FORBIDDEN, message);
const idTaken = () => failure('id_taken', 'This identifier is already used');
const frozen = () =>
  failure('not_editable', 'A closed or rejected incident takes no attachment change');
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

interface AttachmentRow {
  id: string;
  incidentId: string;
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

interface IncidentRef {
  id: string;
  number: string;
  status: IncidentStatus;
  siteId: string;
  site: { companyId: string };
}

/**
 * Photos and documents attached to an incident (lot P2-04).
 *
 * The file is reached only through the incident: whoever sees the incident lists its
 * attachments and gets a signed link; `/files` never shows them. Adding needs
 * `incident:report` on the site (a draft: its reporter alone); removing is for the
 * author of the attachment, or whoever qualifies incidents on the site. Nothing changes
 * once the incident is closed or rejected — the database refuses it too. A retried upload
 * under the same identifier gives the attachment back: no duplicate.
 */
@Injectable()
export class IncidentAttachmentsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, incidentId: string): Promise<IncidentAttachmentList> {
    return this.db.run(async (tx) => {
      const incident = await this.requireVisible(tx, actor, incidentId);
      const rows = await tx.incidentAttachment.findMany({
        where: { incidentId },
        include: INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const active = rows.filter((row) => row.archivedAt === null).length;
      return {
        items: rows.map((row) => this.toView(actor, incident, row)),
        canAdd: this.mayAdd(actor, incident) && active < INCIDENT_ATTACHMENT_LIMIT,
        limit: INCIDENT_ATTACHMENT_LIMIT,
      };
    });
  }

  async add(
    actor: Actor,
    incidentId: string,
    file: ReceivedFile | undefined,
    fields: IncidentAttachmentFields,
    expectedSha256?: string,
  ): Promise<UploadOutcome<IncidentAttachmentView>> {
    const inspected = await this.files.inspect(file, expectedSha256);

    if (fields.id) {
      const replay = await this.findReplay(actor, incidentId, fields.id, inspected.sha256);
      if (replay) return { view: replay, replayed: true };
    }
    // Checked before the content is sent, so that a refused attachment stores nothing.
    await this.db.run(async (tx) => {
      await this.assertMayAdd(tx, actor, await this.requireVisible(tx, actor, incidentId));
    });

    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const id = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);

    try {
      const view = await this.db.run(async (tx) => {
        const incident = await this.requireVisible(tx, actor, incidentId);
        await this.assertMayAdd(tx, actor, incident);
        await this.files.recordStored(tx, actor, {
          id: fileId,
          storageKey,
          scanStatus,
          file: inspected,
        });
        const row = await tx.incidentAttachment.create({
          data: {
            id,
            tenantId: actor.tenantId,
            incidentId,
            fileId,
            caption: fields.caption ?? null,
            originalSizeBytes: fields.originalSize ?? null,
            createdBy: actor.userId,
          },
          include: INCLUDE,
        });
        await this.audit.record(tx, {
          action: 'incident.attachment_added',
          resource: { type: 'incident', id: incidentId },
          metadata: {
            number: incident.number,
            attachmentId: id,
            fileId,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
            sizeBytes: inspected.content.byteLength,
            originalSizeBytes: fields.originalSize ?? null,
          },
        });
        return this.toView(actor, incident, row);
      });
      return { view, replayed: false };
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && isUniqueViolation(error)) {
        // A concurrent attempt with the same identifier won: give its result back.
        const replay = await this.findReplay(actor, incidentId, fields.id, inspected.sha256);
        if (replay) return { view: replay, replayed: true };
        throw idTaken();
      }
      throw error;
    }
  }

  remove(actor: Actor, incidentId: string, attachmentId: string): Promise<IncidentAttachmentView> {
    return this.db.run(async (tx) => {
      const incident = await this.requireVisible(tx, actor, incidentId);
      const row = await this.requireAttachment(tx, incidentId, attachmentId);
      if (row.archivedAt !== null) throw failure('already_removed', 'Already removed');
      if (FROZEN.includes(incident.status)) throw frozen();
      if (!this.mayRemove(actor, incident, row)) {
        throw forbidden('Only its author, or whoever qualifies incidents here, removes it');
      }
      const { count } = await tx.incidentAttachment.updateMany({
        where: { id: attachmentId, archivedAt: null },
        data: { archivedAt: this.clock.now(), archivedBy: actor.userId },
      });
      if (count === 0) throw failure('already_removed', 'Already removed');
      await this.audit.record(tx, {
        action: 'incident.attachment_removed',
        resource: { type: 'incident', id: incidentId },
        transition: { from: 'ACTIVE', to: 'ARCHIVED' },
        metadata: { number: incident.number, attachmentId, fileId: row.file.id },
      });
      return this.toView(
        actor,
        incident,
        await this.requireAttachment(tx, incidentId, attachmentId),
      );
    });
  }

  /** Any attachment, removed or not, for whoever sees the incident. Traced. */
  issueDownloadLink(
    actor: Actor,
    incidentId: string,
    attachmentId: string,
  ): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const incident = await this.requireVisible(tx, actor, incidentId);
      const row = await this.requireAttachment(tx, incidentId, attachmentId);
      const link = this.files.signLink(actor, row.file.id);
      await this.audit.record(tx, {
        action: 'incident.attachment_download_link_issued',
        resource: { type: 'incident', id: incidentId },
        metadata: {
          number: incident.number,
          attachmentId,
          fileId: row.file.id,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  // ---------------------------------------------------------------- rules

  private mayAdd(actor: Actor, incident: IncidentRef): boolean {
    return (
      !FROZEN.includes(incident.status) &&
      actor.scopeOf(REPORT).coversSite({ id: incident.siteId, companyId: incident.site.companyId })
    );
  }

  private mayRemove(actor: Actor, incident: IncidentRef, row: AttachmentRow): boolean {
    if (row.archivedAt !== null || FROZEN.includes(incident.status)) return false;
    const location = { id: incident.siteId, companyId: incident.site.companyId };
    return (
      (row.createdBy === actor.userId && actor.scopeOf(REPORT).coversSite(location)) ||
      actor.scopeOf(QUALIFY).coversSite(location)
    );
  }

  private async assertMayAdd(
    tx: TenantTransaction,
    actor: Actor,
    incident: IncidentRef,
  ): Promise<void> {
    if (FROZEN.includes(incident.status)) throw frozen();
    if (!this.mayAdd(actor, incident)) {
      throw forbidden('Adding an attachment needs incident:report on the site');
    }
    const active = await tx.incidentAttachment.count({
      where: { incidentId: incident.id, archivedAt: null },
    });
    if (active >= INCIDENT_ATTACHMENT_LIMIT) {
      throw failure('too_many_attachments', 'This incident carries the maximum of attachments');
    }
  }

  // -------------------------------------------------------------- reading

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<IncidentRef> {
    const row = await tx.incident.findFirst({
      where: { AND: [{ id }, incidentsVisibleTo(actor)] },
      select: {
        id: true,
        number: true,
        status: true,
        siteId: true,
        site: { select: { companyId: true } },
      },
    });
    if (!row) throw notFound('Incident');
    return row;
  }

  private async requireAttachment(
    tx: TenantTransaction,
    incidentId: string,
    attachmentId: string,
  ): Promise<AttachmentRow> {
    const row = await tx.incidentAttachment.findFirst({
      where: { id: attachmentId, incidentId },
      include: INCLUDE,
    });
    if (!row) throw notFound('Attachment');
    return row;
  }

  /** Same identifier on the same incident with the same content: the client's retry. */
  private findReplay(
    actor: Actor,
    incidentId: string,
    id: string,
    sha256: string,
  ): Promise<IncidentAttachmentView | null> {
    return this.db.run(async (tx) => {
      const incident = await this.requireVisible(tx, actor, incidentId);
      const existing = await tx.incidentAttachment.findUnique({ where: { id }, include: INCLUDE });
      if (!existing) return null;
      if (existing.incidentId !== incidentId || existing.file.sha256 !== sha256) throw idTaken();
      return this.toView(actor, incident, existing);
    });
  }

  private toView(actor: Actor, incident: IncidentRef, row: AttachmentRow): IncidentAttachmentView {
    return {
      id: row.id,
      caption: row.caption,
      originalSizeBytes: row.originalSizeBytes,
      file: { ...row.file, mediaType: row.file.mediaType as FileMediaType },
      createdBy: row.author,
      createdAt: row.createdAt.toISOString(),
      archivedAt: row.archivedAt?.toISOString() ?? null,
      archivedBy: row.remover,
      canRemove: this.mayRemove(actor, incident, row),
    };
  }
}
