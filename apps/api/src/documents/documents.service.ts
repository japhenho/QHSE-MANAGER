import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AddDocumentVersionFields,
  type ArchiveFilter,
  type CreateDocumentRequest,
  DOCUMENT_NUMBER_DEFAULTS,
  type DocumentErrorReason,
  type DocumentListQuery,
  type DocumentType,
  type DocumentVersionListQuery,
  type DocumentVersionView,
  type DocumentView,
  ERROR_CODES,
  type FileDownloadLink,
  type FileMediaType,
  type Paginated,
  PERMISSIONS,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { AccessScope } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const UNIQUE_VIOLATION = 'P2002';
const READ = PERMISSIONS.DOCUMENT_READ;
const MANAGE = PERMISSIONS.DOCUMENT_MANAGE;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: DocumentErrorReason,
  message: string,
  code: typeof ERROR_CODES.CONFLICT | typeof ERROR_CODES.BAD_REQUEST = ERROR_CODES.CONFLICT,
) =>
  new AppException(code, message, {
    status: code === ERROR_CODES.CONFLICT ? HttpStatus.CONFLICT : HttpStatus.BAD_REQUEST,
    details: { reason },
  });
const idTaken = () => failure('id_taken', 'This identifier is already used');
const stale = () =>
  failure('stale_version', 'The document was modified by someone else; reload it');

function archiveFilter(status: ArchiveFilter): { archivedAt?: null | { not: null } } {
  if (status === 'active') return { archivedAt: null };
  if (status === 'archived') return { archivedAt: { not: null } };
  return {};
}

const VERSION_INCLUDE = {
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
  creator: { select: { id: true, email: true } },
} as const;

const DOCUMENT_INCLUDE = {
  company: { select: { name: true, archivedAt: true } },
  site: { select: { name: true, timeZone: true, archivedAt: true } },
  creator: { select: { id: true, email: true } },
  versions: { where: { isCurrent: true }, include: VERSION_INCLUDE, take: 1 },
} as const;

interface VersionRow {
  id: string;
  documentId: string;
  versionNumber: number;
  isCurrent: boolean;
  changeNote: string | null;
  createdAt: Date;
  file: {
    id: string;
    originalName: string;
    mediaType: string;
    sizeBytes: number;
    sha256: string;
    scanStatus: 'NOT_SCANNED' | 'CLEAN';
  };
  creator: { id: string; email: string };
}

interface DocumentRow {
  id: string;
  number: string;
  type: DocumentType;
  title: string;
  companyId: string;
  siteId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
  company: { name: string; archivedAt: Date | null };
  site: { name: string; timeZone: string; archivedAt: Date | null } | null;
  creator: { id: string; email: string };
  versions: VersionRow[];
}

function toVersion(row: VersionRow): DocumentVersionView {
  return {
    id: row.id,
    versionNumber: row.versionNumber,
    isCurrent: row.isCurrent,
    changeNote: row.changeNote,
    file: { ...row.file, mediaType: row.file.mediaType as FileMediaType },
    createdBy: row.creator,
    createdAt: row.createdAt.toISOString(),
  };
}

function toDocument(row: DocumentRow): DocumentView {
  const current = row.versions[0];
  return {
    id: row.id,
    number: row.number,
    type: row.type,
    title: row.title,
    companyId: row.companyId,
    companyName: row.company.name,
    siteId: row.siteId,
    siteName: row.site?.name ?? null,
    siteTimeZone: row.site?.timeZone ?? null,
    version: row.version,
    currentVersion: current ? toVersion(current) : null,
    createdBy: row.creator,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

/**
 * Controlled documents (lot P1-14).
 *
 * A document is located in a company and optionally one of its sites; who may see or
 * change it follows from that location (`AccessScope.placeFilter`). Outside the scope,
 * a document gets the answer of an unknown identifier.
 *
 * Its number comes from the tenant's sequence of its type, drawn in the transaction
 * that creates it. Adding a version publishes it at once and makes it current: older
 * versions stay, unchanged and downloadable (the database refuses any other change).
 * Versions are serialised by the document's `version` (optimistic concurrency). The
 * content of a version is a stored file reached only through its document.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly numbering: NumberingService,
    private readonly files: FilesService,
  ) {}

  list(actor: Actor, query: DocumentListQuery): Promise<Paginated<DocumentView>> {
    const where = {
      AND: [
        actor.scopeOf(READ).placeFilter(),
        archiveFilter(query.status),
        query.search
          ? {
              OR: [
                { number: { contains: query.search, mode: 'insensitive' } },
                { title: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {},
        query.type ? { type: query.type } : {},
        query.companyId ? { companyId: query.companyId } : {},
        query.siteId ? { siteId: query.siteId } : {},
      ],
    };
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.document.findMany({
          where,
          include: DOCUMENT_INCLUDE,
          orderBy: [{ [query.sort]: query.order }, { id: 'asc' as const }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.document.count({ where }),
      ]);
      return {
        items: rows.map(toDocument),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  get(actor: Actor, id: string): Promise<DocumentView> {
    return this.db.run(async (tx) =>
      toDocument(await this.requireDocument(tx, id, actor.scopeOf(READ))),
    );
  }

  create(actor: Actor, input: CreateDocumentRequest): Promise<DocumentView> {
    const { id: clientId, ...fields } = input;
    return this.db.run(async (tx) => {
      if (clientId) {
        const existing = await tx.document.findUnique({
          where: { id: clientId },
          include: DOCUMENT_INCLUDE,
        });
        if (existing) return toDocument(this.replayOrConflict(existing, fields));
      }

      // A company or a site of another tenant, or outside the caller's scope, is
      // invisible: the answer of an unknown identifier.
      const company = await tx.company.findFirst({ where: { id: fields.companyId } });
      const site = fields.siteId ? await tx.site.findFirst({ where: { id: fields.siteId } }) : null;
      if (!company || (fields.siteId && !site)) throw notFound('Company or site');
      if (site && site.companyId !== company.id) {
        throw failure(
          'site_not_in_company',
          'The site does not belong to this company',
          ERROR_CODES.BAD_REQUEST,
        );
      }
      const place = { companyId: company.id, siteId: site?.id ?? null };
      if (!actor.scopeOf(MANAGE).coversPlace(place)) throw notFound('Company or site');
      if (company.archivedAt !== null || site?.archivedAt) {
        throw failure('parent_archived', 'The company or the site is archived');
      }

      const number = await this.numbering.next(
        tx,
        `document.${fields.type}`,
        DOCUMENT_NUMBER_DEFAULTS[fields.type],
      );
      const id = clientId ?? uuidv7();
      try {
        await tx.document.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            type: fields.type,
            title: fields.title,
            companyId: place.companyId,
            siteId: place.siteId,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        // Identifier already used in ANOTHER tenant (invisible here) or by a concurrent
        // creation: the same answer as an ordinary conflict. The transaction is rolled
        // back, number included.
        if (clientId && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'document.created',
        resource: { type: 'document', id },
        metadata: {
          number,
          type: fields.type,
          title: fields.title,
          companyId: place.companyId,
          siteId: place.siteId,
        },
      });
      return toDocument(await this.requireDocument(tx, id));
    });
  }

  async addVersion(
    actor: Actor,
    documentId: string,
    file: ReceivedFile | undefined,
    fields: AddDocumentVersionFields,
  ): Promise<DocumentVersionView> {
    const inspected = await this.files.inspect(file);
    const scope = actor.scopeOf(MANAGE);

    // A retried upload (lost answer) carries the same identifier: the same content on the
    // same document gives the version back; anything else is a conflict.
    if (fields.id) {
      const replay = await this.findReplay(documentId, fields.id, inspected.sha256, scope);
      if (replay) return replay;
    }

    // Checked before the content is sent, so that a refused version stores nothing.
    await this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, documentId, scope);
      this.assertEditable(document);
      if (document.version !== fields.version) throw stale();
    });

    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const versionId = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);

    try {
      return await this.db.run(async (tx) => {
        this.assertEditable(await this.requireDocument(tx, documentId, scope));
        // Locks the document row until the end of the transaction: versions of one
        // document are added one at a time, each against the version its author read.
        const { count } = await tx.document.updateMany({
          where: { id: documentId, version: fields.version },
          data: { version: { increment: 1 } },
        });
        if (count === 0) throw stale();

        const latest = await tx.documentVersion.aggregate({
          where: { documentId },
          _max: { versionNumber: true },
        });
        const versionNumber = (latest._max.versionNumber ?? 0) + 1;

        await this.files.recordStored(tx, actor, {
          id: fileId,
          storageKey,
          scanStatus,
          file: inspected,
        });
        const previous = await tx.documentVersion.updateMany({
          where: { documentId, isCurrent: true },
          data: { isCurrent: false },
        });
        await tx.documentVersion.create({
          data: {
            id: versionId,
            tenantId: actor.tenantId,
            documentId,
            versionNumber,
            fileId,
            changeNote: fields.changeNote ? fields.changeNote : null,
            isCurrent: true,
            createdBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'document.version_added',
          resource: { type: 'document', id: documentId },
          transition:
            previous.count > 0
              ? { from: `v${versionNumber - 1}`, to: `v${versionNumber}` }
              : { from: 'NO_VERSION', to: `v${versionNumber}` },
          metadata: {
            versionId,
            versionNumber,
            fileId,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
          },
        });
        return toVersion(await this.requireVersion(tx, documentId, versionId));
      });
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && (isUniqueViolation(error) || isStale(error))) {
        // A concurrent attempt with the same identifier won: give its result back.
        const replay = await this.findReplay(documentId, fields.id, inspected.sha256, scope);
        if (replay) return replay;
        if (isUniqueViolation(error)) throw idTaken();
      }
      throw error;
    }
  }

  listVersions(
    actor: Actor,
    documentId: string,
    query: DocumentVersionListQuery,
  ): Promise<Paginated<DocumentVersionView>> {
    return this.db.run(async (tx) => {
      await this.requireDocument(tx, documentId, actor.scopeOf(READ));
      const [rows, total] = await Promise.all([
        tx.documentVersion.findMany({
          where: { documentId },
          include: VERSION_INCLUDE,
          orderBy: { versionNumber: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.documentVersion.count({ where: { documentId } }),
      ]);
      return { items: rows.map(toVersion), page: query.page, pageSize: query.pageSize, total };
    });
  }

  /** Any version, current or not, for whoever may read the document. Traced. */
  async issueDownloadLink(
    actor: Actor,
    documentId: string,
    versionId: string,
  ): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      await this.requireDocument(tx, documentId, actor.scopeOf(READ));
      const version = await this.requireVersion(tx, documentId, versionId);
      const link = this.files.signLink(actor, version.file.id);
      await this.audit.record(tx, {
        action: 'document.download_link_issued',
        resource: { type: 'document', id: documentId },
        metadata: {
          versionId,
          versionNumber: version.versionNumber,
          fileId: version.file.id,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  archive(actor: Actor, id: string): Promise<DocumentView> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, id, actor.scopeOf(MANAGE));
      if (document.archivedAt === null) {
        await tx.document.update({
          where: { id },
          data: {
            archivedAt: this.clock.now(),
            archivedBy: actor.userId,
            version: { increment: 1 },
          },
        });
        await this.recordArchival(tx, id, true);
      }
      return toDocument(await this.requireDocument(tx, id));
    });
  }

  restore(actor: Actor, id: string): Promise<DocumentView> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, id, actor.scopeOf(MANAGE));
      if (document.archivedAt !== null) {
        if (document.company.archivedAt !== null || document.site?.archivedAt) {
          throw failure('parent_archived', 'Restore the company or the site first');
        }
        await tx.document.update({
          where: { id },
          data: { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.recordArchival(tx, id, false);
      }
      return toDocument(await this.requireDocument(tx, id));
    });
  }

  // ---------------------------------------------------------------- helpers

  /**
   * Loads a document, or answers "not found". With a `scope`, a document outside of it
   * is treated exactly like one that does not exist.
   */
  private async requireDocument(
    tx: TenantTransaction,
    id: string,
    scope: AccessScope = AccessScope.TENANT,
  ): Promise<DocumentRow> {
    const row = await tx.document.findFirst({
      where: { AND: [{ id }, scope.placeFilter()] },
      include: DOCUMENT_INCLUDE,
    });
    if (!row) throw notFound('Document');
    return row;
  }

  private async requireVersion(
    tx: TenantTransaction,
    documentId: string,
    versionId: string,
  ): Promise<VersionRow> {
    const row = await tx.documentVersion.findFirst({
      where: { id: versionId, documentId },
      include: VERSION_INCLUDE,
    });
    if (!row) throw notFound('Document version');
    return row;
  }

  /**
   * The version created earlier under `versionId`, when this request replays it. Its
   * document must be within the scope (else "not found"); another document or another
   * content is a conflict. Null when no version has this identifier in the tenant.
   */
  private findReplay(
    documentId: string,
    versionId: string,
    sha256: string,
    scope: AccessScope,
  ): Promise<DocumentVersionView | null> {
    return this.db.run(async (tx) => {
      await this.requireDocument(tx, documentId, scope);
      const existing = await tx.documentVersion.findUnique({
        where: { id: versionId },
        include: VERSION_INCLUDE,
      });
      if (!existing) return null;
      if (existing.documentId !== documentId || existing.file.sha256 !== sha256) {
        throw idTaken();
      }
      return toVersion(existing);
    });
  }

  private assertEditable(document: { archivedAt: Date | null }): void {
    if (document.archivedAt !== null) {
      throw failure('archived', 'An archived document cannot receive a new version');
    }
  }

  /** Same identifier, same content: the client is replaying its own creation. */
  private replayOrConflict(
    existing: DocumentRow,
    fields: Omit<CreateDocumentRequest, 'id'>,
  ): DocumentRow {
    const same =
      existing.type === fields.type &&
      existing.title === fields.title &&
      existing.companyId === fields.companyId &&
      existing.siteId === (fields.siteId ?? null);
    if (!same) throw idTaken();
    return existing;
  }

  private recordArchival(tx: TenantTransaction, id: string, archived: boolean): Promise<void> {
    return this.audit.record(tx, {
      action: archived ? 'document.archived' : 'document.restored',
      resource: { type: 'document', id },
      transition: archived
        ? { from: 'ACTIVE', to: 'ARCHIVED' }
        : { from: 'ARCHIVED', to: 'ACTIVE' },
    });
  }
}

function isStale(error: unknown): boolean {
  return (
    error instanceof AppException &&
    (error.details as { reason?: unknown } | undefined)?.reason === 'stale_version'
  );
}
