import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CAPA_EDITABLE_STATUSES,
  CAPA_EVIDENCE_LIMIT,
  type CapaErrorReason,
  type CapaEvidenceFields,
  type CapaEvidenceList,
  type CapaEvidenceView,
  type CapaStatus,
  ERROR_CODES,
  type FileDownloadLink,
  type FileMediaType,
  type FileScanStatus,
  PERMISSIONS,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { capaVisibleTo } from './capa.service.js';

const MANAGE = PERMISSIONS.CAPA_MANAGE;
const UNIQUE_VIOLATION = 'P2002';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (reason: CapaErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });
const forbidden = (message: string) => new AppException(ERROR_CODES.FORBIDDEN, message);
const idTaken = () => failure('id_taken', 'This identifier is already used');
const frozen = () =>
  failure('not_editable', 'The evidence of an action changes only while it is open or in progress');
const editable = (status: CapaStatus) => CAPA_EDITABLE_STATUSES.includes(status);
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

interface EvidenceRow {
  id: string;
  capaActionId: string;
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

interface ActionRef {
  id: string;
  number: string;
  status: CapaStatus;
  siteId: string;
  ownerId: string;
  site: { companyId: string };
}

/**
 * Evidence of what was done on a corrective or preventive action (lot P2-07).
 *
 * The file is reached only through the action: whoever sees the action lists its
 * evidence and gets a signed link; `/files` never shows it. The owner of the action, or
 * whoever manages actions on its site, adds and removes evidence while the action is open
 * or in progress; once completed, it is frozen — the database refuses it too. A retried
 * upload under the same identifier gives the evidence back: no duplicate.
 */
@Injectable()
export class CapaEvidenceService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor, actionId: string): Promise<CapaEvidenceList> {
    return this.db.run(async (tx) => {
      const action = await this.requireVisible(tx, actor, actionId);
      const rows = await tx.capaEvidence.findMany({
        where: { capaActionId: actionId },
        include: INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const active = rows.filter((row) => row.archivedAt === null).length;
      return {
        items: rows.map((row) => this.toView(actor, action, row)),
        canAdd: this.mayAdd(actor, action) && active < CAPA_EVIDENCE_LIMIT,
        limit: CAPA_EVIDENCE_LIMIT,
      };
    });
  }

  async add(
    actor: Actor,
    actionId: string,
    file: ReceivedFile | undefined,
    fields: CapaEvidenceFields,
  ): Promise<CapaEvidenceView> {
    const inspected = await this.files.inspect(file);

    if (fields.id) {
      const replay = await this.findReplay(actor, actionId, fields.id, inspected.sha256);
      if (replay) return replay;
    }
    // Checked before the content is sent, so that a refused piece stores nothing.
    await this.db.run(async (tx) => {
      await this.assertMayAdd(tx, actor, await this.requireVisible(tx, actor, actionId));
    });

    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const id = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);

    try {
      return await this.db.run(async (tx) => {
        const action = await this.requireVisible(tx, actor, actionId);
        await this.assertMayAdd(tx, actor, action);
        await this.files.recordStored(tx, actor, {
          id: fileId,
          storageKey,
          scanStatus,
          file: inspected,
        });
        const row = await tx.capaEvidence.create({
          data: {
            id,
            tenantId: actor.tenantId,
            capaActionId: actionId,
            fileId,
            caption: fields.caption ?? null,
            originalSizeBytes: fields.originalSize ?? null,
            createdBy: actor.userId,
          },
          include: INCLUDE,
        });
        await this.audit.record(tx, {
          action: 'capa.evidence_added',
          resource: { type: 'capa', id: actionId },
          metadata: {
            number: action.number,
            evidenceId: id,
            fileId,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
            sizeBytes: inspected.content.byteLength,
            originalSizeBytes: fields.originalSize ?? null,
          },
        });
        return this.toView(actor, action, row);
      });
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && isUniqueViolation(error)) {
        // A concurrent attempt with the same identifier won: give its result back.
        const replay = await this.findReplay(actor, actionId, fields.id, inspected.sha256);
        if (replay) return replay;
        throw idTaken();
      }
      throw error;
    }
  }

  remove(actor: Actor, actionId: string, evidenceId: string): Promise<CapaEvidenceView> {
    return this.db.run(async (tx) => {
      const action = await this.requireVisible(tx, actor, actionId);
      const row = await this.requireEvidence(tx, actionId, evidenceId);
      if (row.archivedAt !== null) throw failure('already_removed', 'Already removed');
      if (!editable(action.status)) throw frozen();
      if (!this.mayRemove(actor, action, row)) {
        throw forbidden('Only the owner, or whoever manages actions here, removes evidence');
      }
      const { count } = await tx.capaEvidence.updateMany({
        where: { id: evidenceId, archivedAt: null },
        data: { archivedAt: this.clock.now(), archivedBy: actor.userId },
      });
      if (count === 0) throw failure('already_removed', 'Already removed');
      await this.audit.record(tx, {
        action: 'capa.evidence_removed',
        resource: { type: 'capa', id: actionId },
        transition: { from: 'ACTIVE', to: 'ARCHIVED' },
        metadata: { number: action.number, evidenceId, fileId: row.file.id },
      });
      return this.toView(actor, action, await this.requireEvidence(tx, actionId, evidenceId));
    });
  }

  /** Any evidence, removed or not, for whoever sees the action. Traced. */
  issueDownloadLink(actor: Actor, actionId: string, evidenceId: string): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const action = await this.requireVisible(tx, actor, actionId);
      const row = await this.requireEvidence(tx, actionId, evidenceId);
      const link = this.files.signLink(actor, row.file.id);
      await this.audit.record(tx, {
        action: 'capa.evidence_download_link_issued',
        resource: { type: 'capa', id: actionId },
        metadata: {
          number: action.number,
          evidenceId,
          fileId: row.file.id,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  // ---------------------------------------------------------------- rules

  /** The owner, or a manager of the site's actions, while the action is still to do. */
  private mayAdd(actor: Actor, action: ActionRef): boolean {
    return (
      editable(action.status) &&
      (action.ownerId === actor.userId ||
        actor.scopeOf(MANAGE).coversSite({ id: action.siteId, companyId: action.site.companyId }))
    );
  }

  private mayRemove(actor: Actor, action: ActionRef, row: EvidenceRow): boolean {
    return row.archivedAt === null && this.mayAdd(actor, action);
  }

  private async assertMayAdd(
    tx: TenantTransaction,
    actor: Actor,
    action: ActionRef,
  ): Promise<void> {
    if (!editable(action.status)) throw frozen();
    if (!this.mayAdd(actor, action)) {
      throw forbidden('Only the owner, or whoever manages actions here, adds evidence');
    }
    const active = await tx.capaEvidence.count({
      where: { capaActionId: action.id, archivedAt: null },
    });
    if (active >= CAPA_EVIDENCE_LIMIT) {
      throw failure('too_many_evidence', 'This action carries the maximum of evidence');
    }
  }

  // -------------------------------------------------------------- reading

  private async requireVisible(
    tx: TenantTransaction,
    actor: Actor,
    id: string,
  ): Promise<ActionRef> {
    const row = await tx.capaAction.findFirst({
      where: { AND: [{ id }, capaVisibleTo(actor)] },
      select: {
        id: true,
        number: true,
        status: true,
        siteId: true,
        ownerId: true,
        site: { select: { companyId: true } },
      },
    });
    if (!row) throw notFound('Action');
    return row;
  }

  private async requireEvidence(
    tx: TenantTransaction,
    actionId: string,
    evidenceId: string,
  ): Promise<EvidenceRow> {
    const row = await tx.capaEvidence.findFirst({
      where: { id: evidenceId, capaActionId: actionId },
      include: INCLUDE,
    });
    if (!row) throw notFound('Evidence');
    return row;
  }

  /** Same identifier on the same action with the same content: the client's retry. */
  private findReplay(
    actor: Actor,
    actionId: string,
    id: string,
    sha256: string,
  ): Promise<CapaEvidenceView | null> {
    return this.db.run(async (tx) => {
      const action = await this.requireVisible(tx, actor, actionId);
      const existing = await tx.capaEvidence.findUnique({ where: { id }, include: INCLUDE });
      if (!existing) return null;
      if (existing.capaActionId !== actionId || existing.file.sha256 !== sha256) throw idTaken();
      return this.toView(actor, action, existing);
    });
  }

  private toView(actor: Actor, action: ActionRef, row: EvidenceRow): CapaEvidenceView {
    return {
      id: row.id,
      caption: row.caption,
      originalSizeBytes: row.originalSizeBytes,
      file: { ...row.file, mediaType: row.file.mediaType as FileMediaType },
      createdBy: row.author,
      createdAt: row.createdAt.toISOString(),
      archivedAt: row.archivedAt?.toISOString() ?? null,
      archivedBy: row.remover,
      canRemove: this.mayRemove(actor, action, row),
    };
  }
}
