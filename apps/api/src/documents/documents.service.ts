import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AcknowledgeDocumentRequest,
  type AddDocumentRecipientsRequest,
  type AddDocumentVersionFields,
  type ArchiveFilter,
  type CreateDocumentRequest,
  DOCUMENT_NUMBER_DEFAULTS,
  DOCUMENT_WORKING_STATUSES,
  type DocumentCandidateRole,
  type DocumentErrorReason,
  type DocumentHistoryEntry,
  type DocumentListQuery,
  type DocumentPerson,
  type DocumentReadingItem,
  type DocumentRecipientsView,
  type DocumentType,
  type DocumentVersionAction,
  type DocumentVersionListQuery,
  type DocumentVersionStatus,
  type DocumentVersionTransitionRequest,
  type DocumentVersionView,
  type DocumentView,
  documentReviewDueOn,
  ERROR_CODES,
  type FileDownloadLink,
  type FileMediaType,
  isDocumentReviewDue,
  type Paginated,
  PERMISSIONS,
  todayIn,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { AccessScope, activeHoldersOnPlace, loadGrants } from '../rbac/access-scope.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { DOCUMENT_VERSION_WORKFLOW } from './document-version.workflow.js';

const UNIQUE_VIOLATION = 'P2002';
const READ = PERMISSIONS.DOCUMENT_READ;
const MANAGE = PERMISSIONS.DOCUMENT_MANAGE;
const APPROVE = PERMISSIONS.DOCUMENT_APPROVE;
const WORKING = [...DOCUMENT_WORKING_STATUSES];
const HISTORY_LIMIT = 500;
const CANDIDATE_LIMIT = 200;
const READING_LIMIT = 200;
/** A document without site follows the UTC calendar for its review. */
const NO_SITE_ZONE = 'UTC';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const failure = (
  reason: DocumentErrorReason,
  message: string,
  code: typeof ERROR_CODES.CONFLICT | typeof ERROR_CODES.BAD_REQUEST = ERROR_CODES.CONFLICT,
  extra: Record<string, unknown> = {},
) =>
  new AppException(code, message, {
    status: code === ERROR_CODES.CONFLICT ? HttpStatus.CONFLICT : HttpStatus.BAD_REQUEST,
    details: { reason, ...extra },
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
  reviewer: { select: { id: true, email: true } },
  approver: { select: { id: true, email: true } },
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
  createdBy: string;
  status: DocumentVersionStatus;
  reviewerId: string | null;
  approverId: string | null;
  reviewIntervalMonths: number | null;
  publishedAt: Date | null;
  reviewDueOn: Date | null;
  reviewer: DocumentPerson | null;
  approver: DocumentPerson | null;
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

const dayOf = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

type Place = { companyId: string; siteId: string | null };

/** What the caller may do with a version, on a document located at `place`. */
function actionsOn(actor: Actor, place: Place, row: VersionRow): DocumentVersionAction[] {
  return DOCUMENT_VERSION_WORKFLOW.available(
    row.status,
    { isReviewer: row.reviewerId === actor.userId, isApprover: row.approverId === actor.userId },
    (permission) => actor.scopeOf(permission).coversPlace(place),
  );
}

function toVersion(row: VersionRow, actions: DocumentVersionAction[] = []): DocumentVersionView {
  return {
    id: row.id,
    versionNumber: row.versionNumber,
    status: row.status,
    reviewer: row.reviewer,
    approver: row.approver,
    reviewIntervalMonths: row.reviewIntervalMonths,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    reviewDueOn: dayOf(row.reviewDueOn),
    availableActions: actions,
    isCurrent: row.isCurrent,
    changeNote: row.changeNote,
    file: { ...row.file, mediaType: row.file.mediaType as FileMediaType },
    createdBy: row.creator,
    createdAt: row.createdAt.toISOString(),
  };
}

interface DocumentExtras {
  workingVersion: DocumentVersionView | null;
  reviewDue: boolean;
  isRecipient: boolean;
  acknowledgedAt: string | null;
  canManage: boolean;
}

function toDocument(row: DocumentRow, extras: DocumentExtras): DocumentView {
  const current = row.versions[0];
  return {
    ...extras,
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
 * Controlled documents (lots P1-14 and P3-13).
 *
 * A document is located in a company and optionally one of its sites; who may see or
 * change it follows from that location (`AccessScope.placeFilter`). Outside the scope,
 * a document gets the answer of an unknown identifier.
 *
 * Its number comes from the tenant's sequence of its type, drawn in the transaction
 * that creates it. A new version is a draft that goes through review and approval
 * (`DOCUMENT_VERSION_WORKFLOW`); only its publication makes it current. Older versions
 * stay, unchanged and downloadable. Versions are serialised by the document's `version`
 * (optimistic concurrency). The content of a version is a stored file reached only
 * through its document. A version in its circuit is seen only by those who may manage or
 * approve the document.
 *
 * A document is distributed to recipients, who acknowledge each published version.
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
    return this.db.run(async (tx) => {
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
          // A version in its circuit, where the caller may see it.
          query.workflow === 'in_progress'
            ? {
                AND: [workFilter(actor), { versions: { some: { status: { in: WORKING } } } }],
              }
            : {},
          query.review === 'due' ? await this.reviewDueFilter(tx) : {},
        ],
      };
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
        items: await this.views(tx, actor, rows),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  get(actor: Actor, id: string): Promise<DocumentView> {
    return this.db.run(async (tx) =>
      this.view(tx, actor, await this.requireDocument(tx, id, actor.scopeOf(READ))),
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
        if (existing) return this.view(tx, actor, this.replayOrConflict(existing, fields));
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
      return this.view(tx, actor, await this.requireDocument(tx, id));
    });
  }

  /** A new draft version; it becomes current only once approved (lot P3-13). */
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
      const replay = await this.findReplay(actor, documentId, fields.id, inspected.sha256, scope);
      if (replay) return replay;
    }

    // Checked before the content is sent, so that a refused version stores nothing.
    await this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, documentId, scope);
      this.assertEditable(document);
      if (document.version !== fields.version) throw stale();
      await this.assertNoWork(tx, documentId);
    });

    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const versionId = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);

    try {
      return await this.db.run(async (tx) => {
        const document = await this.requireDocument(tx, documentId, scope);
        this.assertEditable(document);
        // Locks the document row until the end of the transaction: versions of one
        // document are added one at a time, each against the version its author read.
        const { count } = await tx.document.updateMany({
          where: { id: documentId, version: fields.version },
          data: { version: { increment: 1 } },
        });
        if (count === 0) throw stale();
        await this.assertNoWork(tx, documentId);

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
        await tx.documentVersion.create({
          data: {
            id: versionId,
            tenantId: actor.tenantId,
            documentId,
            versionNumber,
            fileId,
            changeNote: fields.changeNote ? fields.changeNote : null,
            isCurrent: false,
            status: 'DRAFT',
            createdBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'document.version_added',
          resource: { type: 'document', id: documentId },
          metadata: {
            versionId,
            versionNumber,
            fileId,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
          },
        });
        const row = await this.requireVersion(tx, documentId, versionId);
        return toVersion(row, actionsOn(actor, placeOf(document), row));
      });
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && (isUniqueViolation(error) || isStale(error))) {
        // A concurrent attempt with the same identifier won: give its result back.
        const replay = await this.findReplay(actor, documentId, fields.id, inspected.sha256, scope);
        if (replay) return replay;
        if (isUniqueViolation(error)) throw idTaken();
      }
      throw error;
    }
  }

  /**
   * A step of a version's circuit. The caller must see the document; the rule says which
   * permission on its place the step needs, and whether the caller must be the person
   * named for it.
   */
  transition(
    actor: Actor,
    documentId: string,
    versionId: string,
    input: DocumentVersionTransitionRequest,
  ): Promise<DocumentView> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, documentId, actor.scopeOf(READ));
      const place = placeOf(document);
      const version = await this.requireVersion(tx, documentId, versionId);
      if (!this.canSeeWork(actor, place) && version.status !== 'PUBLISHED') {
        throw notFound('Document version');
      }
      const rule = DOCUMENT_VERSION_WORKFLOW.authorize({
        from: version.status,
        action: input.action,
        reason: input.reason,
        context: {
          isReviewer: version.reviewerId === actor.userId,
          isApprover: version.approverId === actor.userId,
        },
        holds: (permission) => actor.scopeOf(permission).coversPlace(place),
      });
      this.assertEditable(document);
      if (document.version !== input.version) throw stale();

      const now = this.clock.now();
      let data: Record<string, unknown> = { status: rule.to, statusChangedAt: now };
      const metadata: Record<string, string | number | boolean | null> = {
        versionId,
        versionNumber: version.versionNumber,
      };
      if (input.action === 'submit') {
        const reviewerId = input.reviewerId ?? '';
        const approverId = input.approverId ?? '';
        await this.assertAssignees(tx, place, version.createdBy, reviewerId, approverId);
        const interval = input.reviewIntervalMonths ?? null;
        data = { ...data, reviewerId, approverId, reviewIntervalMonths: interval };
        Object.assign(metadata, { reviewerId, approverId, reviewIntervalMonths: interval });
      }
      if (rule.to === 'PUBLISHED') {
        const today = todayIn(document.site?.timeZone ?? NO_SITE_ZONE, now);
        const due = documentReviewDueOn(today, version.reviewIntervalMonths);
        data = {
          ...data,
          isCurrent: true,
          publishedAt: now,
          reviewDueOn: due === null ? null : fromDay(due),
        };
        metadata.reviewDueOn = due;
        const previous = await tx.documentVersion.findFirst({
          where: { documentId, isCurrent: true },
          select: { versionNumber: true },
        });
        metadata.previousVersionNumber = previous?.versionNumber ?? null;
        await tx.documentVersion.updateMany({
          where: { documentId, isCurrent: true },
          data: { isCurrent: false },
        });
      }

      const { count } = await tx.document.updateMany({
        where: { id: documentId, version: input.version },
        data: { version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      const moved = await tx.documentVersion.updateMany({
        where: { id: versionId, documentId, status: version.status },
        data,
      });
      if (moved.count !== 1) throw stale();
      await this.audit.record(
        tx,
        DOCUMENT_VERSION_WORKFLOW.auditEntry(
          rule,
          { type: 'document', id: documentId },
          input.reason,
          metadata,
        ),
      );
      return this.view(tx, actor, await this.requireDocument(tx, documentId));
    });
  }

  listVersions(
    actor: Actor,
    documentId: string,
    query: DocumentVersionListQuery,
  ): Promise<Paginated<DocumentVersionView>> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, documentId, actor.scopeOf(READ));
      const place = placeOf(document);
      // A reader sees the published versions only; the circuit is for those who work on it.
      const where = this.canSeeWork(actor, place)
        ? { documentId }
        : { documentId, status: 'PUBLISHED' as const };
      const [rows, total] = await Promise.all([
        tx.documentVersion.findMany({
          where,
          include: VERSION_INCLUDE,
          orderBy: { versionNumber: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        tx.documentVersion.count({ where }),
      ]);
      return {
        items: rows.map((row) => toVersion(row, actionsOn(actor, place, row))),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  }

  /** Any version the caller may see, current or not. Traced. */
  async issueDownloadLink(
    actor: Actor,
    documentId: string,
    versionId: string,
  ): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, documentId, actor.scopeOf(READ));
      const version = await this.requireVersion(tx, documentId, versionId);
      if (version.status !== 'PUBLISHED' && !this.canSeeWork(actor, placeOf(document))) {
        throw notFound('Document version');
      }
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
      return this.view(tx, actor, await this.requireDocument(tx, id));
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
      return this.view(tx, actor, await this.requireDocument(tx, id));
    });
  }

  // ---------------------------------------------------------------- history

  history(actor: Actor, id: string): Promise<DocumentHistoryEntry[]> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, id, actor.scopeOf(READ));
      const events = await tx.auditEvent.findMany({
        where: { resourceType: 'document', resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      const userIds = [
        ...new Set(
          events.flatMap((event) => {
            const userId = (event.metadata as Record<string, unknown> | null)?.userId;
            return typeof userId === 'string' ? [userId] : [];
          }),
        ),
      ];
      const users = userIds.length
        ? await tx.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, email: true },
          })
        : [];
      const emails = new Map(users.map((user) => [user.id, user.email]));
      const seesWork = this.canSeeWork(actor, placeOf(document));
      return events
        .filter(
          // A reader does not follow the circuit; downloads are journal matters.
          (event) =>
            event.action !== 'document.download_link_issued' &&
            (seesWork || !CIRCUIT_EVENTS.has(event.action)),
        )
        .map((event) => {
          const metadata = (event.metadata ?? {}) as Record<string, unknown>;
          return {
            id: event.id,
            occurredAt: event.occurredAt.toISOString(),
            action: event.action,
            actorEmail: event.actor?.email ?? null,
            fromStatus: event.fromStatus,
            toStatus: event.toStatus,
            reason: event.reason,
            versionNumber:
              typeof metadata.versionNumber === 'number' ? metadata.versionNumber : null,
            userEmail:
              typeof metadata.userId === 'string' ? (emails.get(metadata.userId) ?? null) : null,
          };
        });
    });
  }

  // ---------------------------------------------------------------- distribution

  /**
   * Who may be named on the document: reviewers and approvers hold `document:approve`
   * and `document:read` on its place; recipients hold `document:read` there.
   */
  candidates(actor: Actor, id: string, role: DocumentCandidateRole): Promise<DocumentPerson[]> {
    return this.db.run(async (tx) => {
      const place = placeOf(await this.requireDocument(tx, id, actor.scopeOf(MANAGE)));
      const readers = await activeHoldersOnPlace(tx, READ, place, CANDIDATE_LIMIT);
      if (role === 'recipient') return readers;
      const approvers = new Set(
        (await activeHoldersOnPlace(tx, APPROVE, place, CANDIDATE_LIMIT)).map((user) => user.id),
      );
      return readers.filter((user) => approvers.has(user.id));
    });
  }

  recipients(actor: Actor, id: string): Promise<DocumentRecipientsView> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, id, actor.scopeOf(MANAGE));
      return this.recipientsView(tx, document);
    });
  }

  /** Distributes the document to accounts that may read it; an active recipient stays. */
  addRecipients(
    actor: Actor,
    id: string,
    input: AddDocumentRecipientsRequest,
  ): Promise<DocumentRecipientsView> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, id, actor.scopeOf(MANAGE));
      this.assertEditable(document);
      const place = placeOf(document);
      const userIds = [...new Set(input.userIds)];
      const invalid: string[] = [];
      for (const userId of userIds) {
        if (!(await this.holdsOn(tx, userId, [READ], place))) invalid.push(userId);
      }
      if (invalid.length > 0) {
        throw failure(
          'invalid_recipient',
          'A recipient must be an active account that may read the document',
          ERROR_CODES.BAD_REQUEST,
          { userIds: invalid },
        );
      }
      const active = await tx.documentRecipient.findMany({
        where: { documentId: id, removedAt: null, userId: { in: userIds } },
        select: { userId: true },
      });
      const already = new Set(active.map((row) => row.userId));
      for (const userId of userIds) {
        if (already.has(userId)) continue;
        await tx.documentRecipient.create({
          data: {
            id: uuidv7(),
            tenantId: actor.tenantId,
            documentId: id,
            userId,
            addedBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'document.recipient_added',
          resource: { type: 'document', id },
          metadata: { userId },
        });
      }
      return this.recipientsView(tx, document);
    });
  }

  removeRecipient(actor: Actor, id: string, userId: string): Promise<DocumentRecipientsView> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, id, actor.scopeOf(MANAGE));
      const row = await tx.documentRecipient.findFirst({
        where: { documentId: id, userId, removedAt: null },
      });
      if (!row) throw notFound('Recipient');
      await tx.documentRecipient.update({
        where: { id: row.id },
        data: { removedAt: this.clock.now(), removedBy: actor.userId },
      });
      await this.audit.record(tx, {
        action: 'document.recipient_removed',
        resource: { type: 'document', id },
        metadata: { userId },
      });
      return this.recipientsView(tx, document);
    });
  }

  /** The caller, a recipient, has read the current version. Once per version. */
  acknowledge(actor: Actor, id: string, input: AcknowledgeDocumentRequest): Promise<DocumentView> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, id, actor.scopeOf(READ));
      const current = document.versions[0];
      if (!current || current.id !== input.versionId) {
        throw failure('not_current', 'Only the current version is acknowledged');
      }
      const recipient = await tx.documentRecipient.findFirst({
        where: { documentId: id, userId: actor.userId, removedAt: null },
      });
      if (!recipient) throw failure('not_recipient', 'The document is not distributed to you');
      const existing = await tx.documentAcknowledgement.findFirst({
        where: { versionId: current.id, userId: actor.userId },
      });
      if (!existing) {
        await tx.documentAcknowledgement.create({
          data: {
            id: uuidv7(),
            tenantId: actor.tenantId,
            documentId: id,
            versionId: current.id,
            userId: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'document.acknowledged',
          resource: { type: 'document', id },
          metadata: { versionId: current.id, versionNumber: current.versionNumber },
        });
      }
      return this.view(tx, actor, document);
    });
  }

  /** The current versions distributed to the caller that they have still to acknowledge. */
  readingList(actor: Actor): Promise<DocumentReadingItem[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.documentRecipient.findMany({
        where: {
          userId: actor.userId,
          removedAt: null,
          document: { AND: [actor.scopeOf(READ).placeFilter(), { archivedAt: null }] },
        },
        include: {
          document: {
            select: {
              id: true,
              number: true,
              title: true,
              versions: {
                where: { isCurrent: true },
                select: { id: true, versionNumber: true, publishedAt: true },
                take: 1,
              },
            },
          },
        },
        orderBy: { addedAt: 'asc' },
        take: READING_LIMIT,
      });
      const currentIds = rows.flatMap((row) => row.document.versions.map((version) => version.id));
      const read = new Set(
        (
          await tx.documentAcknowledgement.findMany({
            where: { userId: actor.userId, versionId: { in: currentIds } },
            select: { versionId: true },
          })
        ).map((row) => row.versionId),
      );
      return rows
        .flatMap((row) => {
          const current = row.document.versions[0];
          if (!current || read.has(current.id) || !current.publishedAt) return [];
          return [
            {
              documentId: row.document.id,
              number: row.document.number,
              title: row.document.title,
              versionId: current.id,
              versionNumber: current.versionNumber,
              publishedAt: current.publishedAt.toISOString(),
            },
          ];
        })
        .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
    });
  }

  // ---------------------------------------------------------------- helpers

  /** Those who may manage or approve the document follow its circuit. */
  private canSeeWork(actor: Actor, place: Place): boolean {
    return actor.scopeOf(MANAGE).coversPlace(place) || actor.scopeOf(APPROVE).coversPlace(place);
  }

  private view(tx: TenantTransaction, actor: Actor, row: DocumentRow): Promise<DocumentView> {
    return this.views(tx, actor, [row]).then((views) => views[0] as DocumentView);
  }

  /** Documents as the caller sees them, read in a few queries for the whole page. */
  private async views(
    tx: TenantTransaction,
    actor: Actor,
    rows: DocumentRow[],
  ): Promise<DocumentView[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const currentIds = rows.flatMap((row) => row.versions.map((version) => version.id));
    const [working, receptions, acknowledgements] = await Promise.all([
      tx.documentVersion.findMany({
        where: { documentId: { in: ids }, status: { in: WORKING } },
        include: VERSION_INCLUDE,
      }),
      tx.documentRecipient.findMany({
        where: { documentId: { in: ids }, userId: actor.userId, removedAt: null },
        select: { documentId: true },
      }),
      tx.documentAcknowledgement.findMany({
        where: { versionId: { in: currentIds }, userId: actor.userId },
        select: { versionId: true, acknowledgedAt: true },
      }),
    ]);
    const workOf = new Map(working.map((version) => [version.documentId, version]));
    const received = new Set(receptions.map((row) => row.documentId));
    const readAt = new Map(acknowledgements.map((row) => [row.versionId, row.acknowledgedAt]));
    const now = this.clock.now();
    return rows.map((row) => {
      const place = placeOf(row);
      const work = workOf.get(row.id);
      const current = row.versions[0];
      const today = todayIn(row.site?.timeZone ?? NO_SITE_ZONE, now);
      return toDocument(row, {
        workingVersion:
          work && this.canSeeWork(actor, place)
            ? toVersion(work, actionsOn(actor, place, work))
            : null,
        reviewDue: current ? isDocumentReviewDue(dayOf(current.reviewDueOn), today) : false,
        isRecipient: received.has(row.id),
        acknowledgedAt: current ? (readAt.get(current.id)?.toISOString() ?? null) : null,
        canManage: actor.scopeOf(MANAGE).coversPlace(place),
      });
    });
  }

  private async recipientsView(
    tx: TenantTransaction,
    document: DocumentRow,
  ): Promise<DocumentRecipientsView> {
    const current = document.versions[0] ?? null;
    const rows = await tx.documentRecipient.findMany({
      where: { documentId: document.id, removedAt: null },
      include: {
        user: { select: { id: true, email: true } },
        adder: { select: { id: true, email: true } },
      },
      orderBy: { addedAt: 'asc' },
    });
    const acknowledgements = current
      ? await tx.documentAcknowledgement.findMany({
          where: { versionId: current.id },
          select: { userId: true, acknowledgedAt: true },
        })
      : [];
    const readAt = new Map(acknowledgements.map((row) => [row.userId, row.acknowledgedAt]));
    const recipients = rows
      .map((row) => ({
        user: row.user,
        addedAt: row.addedAt.toISOString(),
        addedBy: row.adder,
        acknowledgedAt: readAt.get(row.userId)?.toISOString() ?? null,
      }))
      .sort((a, b) => a.user.email.localeCompare(b.user.email));
    return {
      currentVersionId: current?.id ?? null,
      currentVersionNumber: current?.versionNumber ?? null,
      recipients,
      acknowledged: recipients.filter((row) => row.acknowledgedAt !== null).length,
    };
  }

  /** Documents whose current version's review day is reached, zone by zone. */
  private async reviewDueFilter(tx: TenantTransaction): Promise<object> {
    const now = this.clock.now();
    const zones = await tx.site.findMany({ distinct: ['timeZone'], select: { timeZone: true } });
    const dueBy = (zone: string) => ({
      versions: {
        some: { isCurrent: true, reviewDueOn: { lte: fromDay(todayIn(zone, now)) } },
      },
    });
    return {
      OR: [
        { siteId: null, ...dueBy(NO_SITE_ZONE) },
        ...zones.map(({ timeZone }) => ({ site: { timeZone }, ...dueBy(timeZone) })),
      ],
    };
  }

  /**
   * The reviewer and the approver: two active accounts, neither the author, each allowed
   * to read and approve the document.
   */
  private async assertAssignees(
    tx: TenantTransaction,
    place: Place,
    authorId: string,
    reviewerId: string,
    approverId: string,
  ): Promise<void> {
    const refused: string[] = [];
    for (const [field, userId] of [
      ['reviewerId', reviewerId],
      ['approverId', approverId],
    ] as const) {
      if (userId === authorId || !(await this.holdsOn(tx, userId, [READ, APPROVE], place))) {
        refused.push(field);
      }
    }
    if (reviewerId === approverId) refused.push('approverId');
    if (refused.length > 0) {
      throw failure(
        'invalid_assignee',
        'The reviewer and the approver are two people allowed to approve, neither the author',
        ERROR_CODES.BAD_REQUEST,
        { fields: [...new Set(refused)] },
      );
    }
  }

  /** An active account of the tenant that holds every permission on the place. */
  private async holdsOn(
    tx: TenantTransaction,
    userId: string,
    permissions: readonly (typeof READ | typeof APPROVE)[],
    place: Place,
  ): Promise<boolean> {
    const user = await tx.user.findFirst({
      where: { id: userId, status: 'ACTIVE', archivedAt: null },
      select: { id: true },
    });
    if (!user) return false;
    const grants = await loadGrants(tx, userId);
    return permissions.every((permission) => grants.scopeOf(permission).coversPlace(place));
  }

  private async assertNoWork(tx: TenantTransaction, documentId: string): Promise<void> {
    const working = await tx.documentVersion.findFirst({
      where: { documentId, status: { in: WORKING } },
      select: { versionNumber: true },
    });
    if (working) {
      throw failure(
        'version_in_progress',
        'A version of this document is already in progress',
        ERROR_CODES.CONFLICT,
        {
          versionNumber: working.versionNumber,
        },
      );
    }
  }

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
    actor: Actor,
    documentId: string,
    versionId: string,
    sha256: string,
    scope: AccessScope,
  ): Promise<DocumentVersionView | null> {
    return this.db.run(async (tx) => {
      const document = await this.requireDocument(tx, documentId, scope);
      const existing = await tx.documentVersion.findUnique({
        where: { id: versionId },
        include: VERSION_INCLUDE,
      });
      if (!existing) return null;
      if (existing.documentId !== documentId || existing.file.sha256 !== sha256) {
        throw idTaken();
      }
      return toVersion(existing, actionsOn(actor, placeOf(document), existing));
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

const placeOf = (row: { companyId: string; siteId: string | null }): Place => ({
  companyId: row.companyId,
  siteId: row.siteId,
});

/** Events of the circuit, which only those who work on it follow. */
const CIRCUIT_EVENTS = new Set([
  'document.version_added',
  'document.version_submitted',
  'document.version_reviewed',
  'document.version_returned',
  'document.version_abandoned',
]);

/** Documents whose circuit the caller may follow: managed or approved by them. */
function workFilter(actor: Actor): object {
  const manage = actor.scopeOf(MANAGE);
  const approve = actor.scopeOf(APPROVE);
  // An empty filter in an `OR` does not mean "everything" to Prisma.
  if (manage.tenantWide || approve.tenantWide) return {};
  return { OR: [manage.placeFilter(), approve.placeFilter()] };
}

function isStale(error: unknown): boolean {
  return (
    error instanceof AppException &&
    (error.details as { reason?: unknown } | undefined)?.reason === 'stale_version'
  );
}
