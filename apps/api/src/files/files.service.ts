import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  ERROR_CODES,
  type FileDownloadLink,
  type FileErrorReason,
  type FileListQuery,
  type FileMediaType,
  type FilePolicy,
  type FileView,
  type Paginated,
  type UploadFileFields,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { ENV, type Env } from '../config/index.js';
import {
  type RequestOrigin,
  runInTenantContext,
  TenantDatabase,
  type TenantTransaction,
  uuidv7,
} from '../tenancy/index.js';
import { signDownloadToken, verifyDownloadToken } from './download-token.js';
import { sanitizeFileName } from './file-name.js';
import { FILE_SCANNER, type FileScanner } from './file-scanner.js';
import { detectMediaType, extensionOf } from './media-type.js';
import { OBJECT_STORAGE, type ObjectStorage, storageNotConfigured } from './object-storage.js';

const UNIQUE_VIOLATION = 'P2002';

/** The part of an uploaded file the service needs (filled by multer). */
export interface ReceivedFile {
  originalname: string;
  buffer: Buffer;
  size: number;
}

/** An uploaded content that passed the checks, ready to be stored. */
export interface InspectedFile {
  content: Buffer;
  mediaType: FileMediaType;
  sha256: string;
  originalName: string;
}

export type ScanStatus = 'NOT_SCANNED' | 'CLEAN';

/** A verified file content, ready to be sent. */
export interface FileContent {
  name: string;
  mediaType: FileMediaType;
  content: Uint8Array;
}

export const fileError = (
  reason: FileErrorReason,
  message: string,
  status: HttpStatus = HttpStatus.BAD_REQUEST,
) =>
  new AppException(
    reason === 'id_taken' ? ERROR_CODES.CONFLICT : ERROR_CODES.BAD_REQUEST,
    message,
    {
      status,
      details: { reason },
    },
  );
const notFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'File not found');

const FILE_SELECT = {
  id: true,
  originalName: true,
  mediaType: true,
  sizeBytes: true,
  sha256: true,
  scanStatus: true,
  createdAt: true,
  uploader: { select: { id: true, email: true } },
} as const;

/**
 * Files reached through `/files`. A file a record carries (document version, incident
 * attachment, lot P2-04, CAPA evidence, lot P2-07) is excluded: it is reached only
 * through its record, under that record's access scope — `file:read`,
 * a tenant-wide right, must not bypass it.
 */
const STANDALONE = {
  documentVersion: { is: null },
  incidentAttachment: { is: null },
  capaEvidence: { is: null },
  inspectionPhoto: { is: null },
  qualificationProof: { is: null },
  contractorDocumentFile: { is: null },
  equipmentCheck: { is: null },
  equipmentCalibration: { is: null },
  wasteManifestFile: { is: null },
  spillPhoto: { is: null },
  emissionReading: { is: null },
} as const;

interface FileRow {
  id: string;
  originalName: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  scanStatus: 'NOT_SCANNED' | 'CLEAN';
  createdAt: Date;
  uploader: { id: string; email: string };
}

function toFileView(row: FileRow): FileView {
  return {
    id: row.id,
    originalName: row.originalName,
    mediaType: row.mediaType as FileMediaType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    scanStatus: row.scanStatus,
    uploadedBy: row.uploader,
    createdAt: row.createdAt.toISOString(),
  };
}

function sha256Of(content: Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Files (lot P1-13): the content goes to the object storage under a key chosen by the
 * server; the database keeps the metadata. Nothing is ever served by the storage: a
 * download goes through a short-lived link signed by the API, checked, then the content
 * is verified against its SHA-256 before a single byte is sent.
 */
@Injectable()
export class FilesService implements OnModuleInit {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(FILE_SCANNER) private readonly scanner: FileScanner,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.storage.configured) return;
    try {
      await this.storage.ensureReady();
    } catch (error) {
      // The API still starts; uploads fail until the storage is reachable.
      this.logger.warn({ err: error }, 'The object storage is not reachable');
    }
  }

  policy(): FilePolicy {
    return {
      maxBytes: this.env.FILE_MAX_BYTES,
      allowedTypes: [...this.env.FILE_ALLOWED_TYPES],
      scanEnabled: this.scanner.enabled,
    };
  }

  async upload(
    actor: Actor,
    file: ReceivedFile | undefined,
    fields: UploadFileFields,
  ): Promise<FileView> {
    const inspected = await this.inspect(file);

    // A retried upload (lost answer, unstable network) carries the same identifier: the
    // same content gives the stored file back, a different one is a conflict.
    if (fields.id) {
      const existing = await this.db.run((tx) => this.find(tx, fields.id as string));
      if (existing) return this.replayOrConflict(existing, inspected.sha256);
    }

    const scanStatus = await this.scan(inspected);
    const id = fields.id ?? uuidv7();
    const storageKey = await this.putContent(actor.tenantId, id, inspected);

    try {
      return await this.db.run(async (tx) => {
        await this.recordStored(tx, actor, { id, storageKey, scanStatus, file: inspected });
        return toFileView(await this.require(tx, id));
      });
    } catch (error) {
      await this.discard(storageKey);
      if ((error as { code?: string }).code !== UNIQUE_VIOLATION) throw error;
      // Concurrent upload with the same identifier, or an identifier used in another
      // tenant (invisible here): the same answer as an ordinary replay or conflict.
      const existing = await this.db.run((tx) => this.find(tx, id));
      if (existing) return this.replayOrConflict(existing, inspected.sha256);
      throw fileError('id_taken', 'This identifier is already used', HttpStatus.CONFLICT);
    }
  }

  // ------------------------------------------------------------------------------
  // Building blocks, also used by modules whose records carry a file (documents): they
  // store the content first, then write the file row in THEIR unit of work.

  /**
   * Checks a received upload: presence, size, announced fingerprint (`X-Content-SHA256`,
   * when given: ADR 0012, § 4), type recognised from the content. Nothing is stored nor
   * recorded before it returns, so a refused upload leaves no file, no row and no audit.
   */
  async inspect(file: ReceivedFile | undefined, expectedSha256?: string): Promise<InspectedFile> {
    if (!this.storage.configured) throw storageNotConfigured();
    if (!file) throw fileError('file_missing', 'A file is required in the "file" field');
    if (file.size === 0) throw fileError('file_empty', 'The file is empty');
    if (file.size > this.env.FILE_MAX_BYTES) throw tooLarge();

    const content = file.buffer;
    const sha256 = sha256Of(content);
    // Before the type: a damaged photo is reported as damaged, not as an unknown type.
    if (expectedSha256 !== undefined && expectedSha256.toLowerCase() !== sha256) {
      throw fileError(
        'content_hash_mismatch',
        'The content received does not match the announced SHA-256',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const mediaType = await detectMediaType(content);
    if (!mediaType || !this.env.FILE_ALLOWED_TYPES.includes(mediaType)) {
      throw fileError(
        'file_type_not_allowed',
        'This type of file is not accepted',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }
    return {
      content,
      mediaType,
      sha256,
      originalName: sanitizeFileName(file.originalname, extensionOf(mediaType)),
    };
  }

  /** Antivirus analysis, when one is configured. An infected file is refused. */
  async scan(file: InspectedFile): Promise<ScanStatus> {
    if (!this.scanner.enabled) return 'NOT_SCANNED';
    if ((await this.scanner.scan(file.content)) === 'infected') {
      throw fileError(
        'file_infected',
        'The antivirus refused this file',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return 'CLEAN';
  }

  /**
   * Sends the content to the storage, outside any unit of work (slow call), and returns
   * its key. A fresh suffix for every attempt: two concurrent uploads under the same
   * identifier can never overwrite each other's content.
   */
  async putContent(tenantId: string, fileId: string, file: InspectedFile): Promise<string> {
    const storageKey = `tenants/${tenantId}/files/${fileId}/${uuidv7()}`;
    await this.storage.put(storageKey, file.content, file.mediaType);
    return storageKey;
  }

  /** Writes the file row and its audit event in the caller's unit of work. */
  async recordStored(
    tx: TenantTransaction,
    actor: Actor,
    stored: { id: string; storageKey: string; scanStatus: ScanStatus; file: InspectedFile },
  ): Promise<void> {
    const { id, storageKey, scanStatus, file } = stored;
    await tx.storedFile.create({
      data: {
        id,
        tenantId: actor.tenantId,
        storageKey,
        originalName: file.originalName,
        mediaType: file.mediaType,
        sizeBytes: file.content.byteLength,
        sha256: file.sha256,
        scanStatus,
        uploadedBy: actor.userId,
      },
    });
    await this.audit.record(tx, {
      action: 'file.uploaded',
      resource: { type: 'file', id },
      metadata: {
        mediaType: file.mediaType,
        sizeBytes: file.content.byteLength,
        sha256: file.sha256,
        scanStatus,
      },
    });
  }

  /** Removes content whose row was never written (the unit of work failed). */
  async discard(storageKey: string): Promise<void> {
    await this.storage.delete(storageKey).catch(() => undefined);
  }

  /**
   * Signs a download link. The CALLER has checked the permission and recorded why the
   * link is issued; the content route checks the link, the file and its integrity.
   */
  signLink(actor: Actor, fileId: string): FileDownloadLink {
    if (!this.storage.configured) throw storageNotConfigured();
    const expiresAt =
      Math.floor(this.clock.now().getTime() / 1000) + this.env.FILE_DOWNLOAD_URL_TTL_SECONDS;
    const token = signDownloadToken(
      { tenantId: actor.tenantId, fileId, userId: actor.userId, expiresAt },
      this.env.AUTH_JWT_SECRET,
    );
    return {
      url: `${this.env.API_PUBLIC_URL}/api/v1/files/content/${token}`,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    };
  }

  async list(query: FileListQuery): Promise<Paginated<FileView>> {
    return this.db.run(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.storedFile.findMany({
          where: STANDALONE,
          select: FILE_SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.storedFile.count({ where: STANDALONE }),
      ]);
      return { items: rows.map(toFileView), page: query.page, pageSize: query.pageSize, total };
    });
  }

  get(id: string): Promise<FileView> {
    return this.db.run(async (tx) => toFileView(await this.require(tx, id)));
  }

  /** Issues a link valid FILE_DOWNLOAD_URL_TTL_SECONDS, after the permission check. */
  async issueDownloadLink(actor: Actor, id: string): Promise<FileDownloadLink> {
    if (!this.storage.configured) throw storageNotConfigured();
    const link = this.signLink(actor, id);
    await this.db.run(async (tx) => {
      await this.require(tx, id);
      await this.audit.record(tx, {
        action: 'file.download_link_issued',
        resource: { type: 'file', id },
        metadata: { expiresAt: link.expiresAt },
      });
    });
    return link;
  }

  /**
   * Content behind a download link. Every unusable link (forged, expired, of a file
   * that does not exist) gets the same 404. The content is read whole and checked
   * against its SHA-256: a file altered in the storage is never served.
   */
  async readWithLink(token: string, origin: RequestOrigin): Promise<FileContent> {
    const secrets = [this.env.AUTH_JWT_SECRET, this.env.AUTH_JWT_SECRET_PREVIOUS].filter(
      (secret): secret is string => secret !== undefined,
    );
    const claims = verifyDownloadToken(
      token,
      secrets,
      Math.floor(this.clock.now().getTime() / 1000),
    );
    if (!claims) throw notFound();

    return runInTenantContext(
      { tenantId: claims.tenantId, userId: claims.userId, request: origin },
      async () => {
        const row = await this.db.run((tx) =>
          tx.storedFile.findUnique({ where: { id: claims.fileId } }),
        );
        if (!row) throw notFound();

        const content = await this.storage.get(row.storageKey);
        const intact = content.byteLength === row.sizeBytes && sha256Of(content) === row.sha256;
        await this.db.run((tx) =>
          this.audit.record(tx, {
            action: intact ? 'file.downloaded' : 'file.integrity_failed',
            resource: { type: 'file', id: row.id },
            metadata: { sha256: row.sha256 },
          }),
        );
        if (!intact) {
          this.logger.error({ fileId: row.id }, 'Stored file does not match its SHA-256');
          throw new AppException(ERROR_CODES.INTERNAL_ERROR, 'File integrity check failed');
        }
        return { name: row.originalName, mediaType: row.mediaType as FileMediaType, content };
      },
    );
  }

  /** A file of this module: the content of a document version is reached through it. */
  private find(tx: TenantTransaction, id: string): Promise<FileRow | null> {
    return tx.storedFile.findFirst({ where: { AND: [{ id }, STANDALONE] }, select: FILE_SELECT });
  }

  private async require(tx: TenantTransaction, id: string): Promise<FileRow> {
    const row = await this.find(tx, id);
    if (!row) throw notFound();
    return row;
  }

  private replayOrConflict(existing: FileRow, sha256: string): FileView {
    if (existing.sha256 !== sha256) {
      throw fileError('id_taken', 'This identifier is already used', HttpStatus.CONFLICT);
    }
    return toFileView(existing);
  }
}

export const tooLarge = () =>
  fileError('file_too_large', 'The file is too large', HttpStatus.PAYLOAD_TOO_LARGE);
