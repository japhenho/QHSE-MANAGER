import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CONTRACTOR_DOCUMENTS_MAX,
  CONTRACTOR_NUMBER_DEFAULTS,
  type ContractorAction,
  type ContractorDocumentFileFields,
  type ContractorDocumentFileView,
  contractorDocumentState,
  type ContractorDocumentView,
  type ContractorFlag,
  type ContractorHistoryEntry,
  type ContractorListQuery,
  type ContractorOption,
  contractorQualificationBlockers,
  type ContractorRef,
  contractorStanding,
  type ContractorStatus,
  type ContractorSummary,
  type ContractorTransitionRequest,
  type ContractorView,
  type CreateContractorDocumentRequest,
  type CreateContractorRequest,
  createContractorSchema,
  type FileDownloadLink,
  type Paginated,
  PERMISSIONS,
  todayIn,
  type UpdateContractorDocumentRequest,
  type UpdateContractorRequest,
  type WithdrawContractorDocumentRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import { NumberingService } from '../numbering/numbering.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { CONTRACTOR_WORKFLOW } from './contractor.workflow.js';
import { failure, idTaken, isUniqueViolation, notFound, stale } from './contractors.errors.js';

const MANAGE = PERMISSIONS.CONTRACTOR_MANAGE;
export const RESOURCE = 'contractor';
/** Contractors read at once to filter the register by standing: a tenant has far fewer. */
const REGISTER_LIMIT = 2000;
const OPTIONS_LIMIT = 500;
const HISTORY_LIMIT = 500;

/** Who may attach a person or hours to a contractor: they need its list. */
const OPTION_READERS = [
  PERMISSIONS.CONTRACTOR_READ,
  PERMISSIONS.PEOPLE_MANAGE,
  PERMISSIONS.WORKED_HOURS_MANAGE,
] as const;

const FILE_SELECT = {
  id: true,
  validUntil: true,
  createdAt: true,
  author: { select: { email: true } },
  file: { select: { originalName: true, sizeBytes: true, sha256: true } },
} as const;
/** The last file received first: the one in force. Same order as the database check. */
const FILE_ORDER: { createdAt?: 'desc'; id?: 'desc' }[] = [{ createdAt: 'desc' }, { id: 'desc' }];

const DOCUMENTS = {
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] as { createdAt?: 'asc'; id?: 'asc' }[],
  include: { files: { select: FILE_SELECT, orderBy: FILE_ORDER } },
} as const;
/** For the register: the file in force of each document is enough. */
const STANDING_DOCUMENTS = {
  select: {
    required: true,
    withdrawnAt: true,
    files: { select: { validUntil: true }, orderBy: FILE_ORDER, take: 1 },
  },
} as const;

interface FileRow {
  id: string;
  validUntil: Date | null;
  createdAt: Date;
  author: { email: string };
  file: { originalName: string; sizeBytes: number; sha256: string };
}

interface DocumentRow {
  id: string;
  title: string;
  required: boolean;
  withdrawnAt: Date | null;
  withdrawalReason: string | null;
  version: number;
  files: FileRow[];
}

interface ContractorBase {
  id: string;
  number: string;
  name: string;
  activity: string;
  status: ContractorStatus;
  updatedAt: Date;
}

interface StandingDocument {
  required: boolean;
  withdrawnAt: Date | null;
  files: { validUntil: Date | null }[];
}

interface ContractorRow extends ContractorBase {
  qualifiedOn: Date | null;
  statusChangedAt: Date | null;
  statusReason: string | null;
  version: number;
  createdAt: Date;
  documents: DocumentRow[];
}

/** A day of the calendar stored as a `date`, read back as `YYYY-MM-DD`. */
export const dayOf = (value: Date): string => value.toISOString().slice(0, 10);
const dateOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

function standingInput(documents: readonly StandingDocument[]) {
  return documents.map((document) => ({
    required: document.required,
    withdrawn: document.withdrawnAt !== null,
    current: document.files[0]
      ? { validUntil: document.files[0].validUntil ? dayOf(document.files[0].validUntil) : null }
      : null,
  }));
}

function standingOf(
  status: ContractorStatus,
  documents: readonly StandingDocument[],
  today: string,
) {
  return contractorStanding({ status, documents: standingInput(documents) }, today);
}

function summaryOf(
  row: ContractorBase,
  standing: { cleared: boolean; flags: ContractorFlag[] },
): ContractorSummary {
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    activity: row.activity,
    status: row.status,
    cleared: standing.cleared,
    flags: standing.flags,
    updatedAt: row.updatedAt.toISOString(),
  };
}

const fileView = (row: FileRow): ContractorDocumentFileView => ({
  id: row.id,
  fileName: row.file.originalName,
  sizeBytes: row.file.sizeBytes,
  validUntil: row.validUntil ? dayOf(row.validUntil) : null,
  receivedAt: row.createdAt.toISOString(),
  receivedByEmail: row.author.email,
});

/**
 * The contractors of the tenant (lot P3-12, D-17 provisional: no contractor account, the
 * tenant enters everything). A contractor belongs to the tenant: reading needs
 * `contractor:read`, managing `contractor:manage` and deciding the prequalification
 * `contractor:qualify`, all three on the whole tenant. Other modules read contractors
 * through the public methods at the end, never through the tables.
 */
@Injectable()
export class ContractorsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly files: FilesService,
    private readonly numbering: NumberingService,
  ) {}

  async list(query: ContractorListQuery): Promise<Paginated<ContractorSummary>> {
    const where = {
      AND: [
        query.search
          ? {
              OR: [
                { name: { contains: query.search, mode: 'insensitive' as const } },
                { number: { contains: query.search, mode: 'insensitive' as const } },
                { activity: { contains: query.search, mode: 'insensitive' as const } },
              ],
            }
          : {},
        query.status ? { status: query.status } : {},
      ],
    };
    return this.db.run(async (tx) => {
      const today = await this.today(tx);
      const rows = await tx.contractor.findMany({
        where,
        select: {
          id: true,
          number: true,
          name: true,
          activity: true,
          status: true,
          updatedAt: true,
          documents: STANDING_DOCUMENTS,
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: REGISTER_LIMIT,
      });
      const items = rows
        .map((row) => summaryOf(row, standingOf(row.status, row.documents, today)))
        .filter((item) =>
          query.standing === 'flagged'
            ? !item.cleared
            : query.standing === 'cleared'
              ? item.cleared
              : true,
        );
      const start = (query.page - 1) * query.pageSize;
      return {
        items: items.slice(start, start + query.pageSize),
        page: query.page,
        pageSize: query.pageSize,
        total: items.length,
      };
    });
  }

  get(actor: Actor, id: string): Promise<ContractorView> {
    return this.db.run(async (tx) => this.toView(tx, actor, await this.require(tx, id)));
  }

  history(id: string): Promise<ContractorHistoryEntry[]> {
    return this.db.run(async (tx) => {
      await this.require(tx, id);
      const events = await tx.auditEvent.findMany({
        where: { resourceType: RESOURCE, resourceId: id },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        include: { actor: { select: { email: true } } },
        take: HISTORY_LIMIT,
      });
      return events.map((event) => {
        const metadata = (event.metadata ?? {}) as Record<string, unknown>;
        return {
          id: event.id,
          occurredAt: event.occurredAt.toISOString(),
          action: event.action,
          actorEmail: event.actor?.email ?? null,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          reason: event.reason,
          documentTitle: typeof metadata.documentTitle === 'string' ? metadata.documentTitle : null,
        };
      });
    });
  }

  /** A new contractor, pending, numbered by the server. A replayed identifier gives it back. */
  create(actor: Actor, input: CreateContractorRequest): Promise<ContractorView> {
    const body = createContractorSchema.parse(input);
    return this.db.run(async (tx) => {
      if (body.id) {
        const existing = await tx.contractor.findUnique({ where: { id: body.id } });
        if (existing) {
          if (existing.createdBy !== actor.userId || existing.name !== body.name) throw idTaken();
          return this.toView(tx, actor, await this.require(tx, existing.id));
        }
      }
      const id = body.id ?? uuidv7();
      const number = await this.numbering.next(tx, RESOURCE, CONTRACTOR_NUMBER_DEFAULTS);
      try {
        await tx.contractor.create({
          data: {
            id,
            tenantId: actor.tenantId,
            number,
            name: body.name,
            activity: body.activity,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'contractor.created',
        resource: { type: RESOURCE, id },
        metadata: { number },
      });
      return this.toView(tx, actor, await this.require(tx, id));
    });
  }

  update(actor: Actor, id: string, input: UpdateContractorRequest): Promise<ContractorView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.version !== input.version) throw stale();
      const changes = {
        ...(input.name !== undefined && input.name !== row.name ? { name: input.name } : {}),
        ...(input.activity !== undefined && input.activity !== row.activity
          ? { activity: input.activity }
          : {}),
      };
      if (Object.keys(changes).length === 0) return this.toView(tx, actor, row);
      const { count } = await tx.contractor.updateMany({
        where: { id, version: row.version },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count !== 1) throw stale();
      await this.audit.record(tx, {
        action: 'contractor.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          fields: Object.keys(changes).join(','),
          ...(changes.name ? { previousName: row.name, name: changes.name } : {}),
        },
      });
      return this.toView(tx, actor, await this.require(tx, id));
    });
  }

  /**
   * A decision of the prequalification. Qualifying (and reinstating) needs every required
   * document valid today: the day is written as `qualified_on`, which the database checks.
   */
  transition(
    actor: Actor,
    id: string,
    input: ContractorTransitionRequest,
  ): Promise<ContractorView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      const rule = CONTRACTOR_WORKFLOW.authorize({
        from: row.status,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => actor.scopeOf(permission).tenantWide,
      });
      if (row.version !== input.version) throw stale();
      const today = await this.today(tx);
      const qualifying = rule.to === 'QUALIFIED';
      if (qualifying) {
        const blockers = contractorQualificationBlockers(
          { documents: standingInput(row.documents) },
          today,
        );
        if (blockers.length > 0) {
          throw failure(
            'documents_incomplete',
            'A required document is missing or expired',
            HttpStatus.CONFLICT,
            { flags: blockers },
          );
        }
      }
      const reason = input.reason?.trim() || null;
      const { count } = await tx.contractor.updateMany({
        where: { id, version: row.version },
        data: {
          status: rule.to,
          statusChangedAt: this.clock.now(),
          statusReason: reason,
          ...(qualifying ? { qualifiedOn: dateOf(today) } : {}),
          version: { increment: 1 },
        },
      });
      if (count !== 1) throw stale();
      await this.audit.record(
        tx,
        CONTRACTOR_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          number: row.number,
          ...(qualifying ? { qualifiedOn: today } : {}),
        }),
      );
      return this.toView(tx, actor, await this.require(tx, id));
    });
  }

  // ---------------------------------------------------------------- documents

  addDocument(
    actor: Actor,
    id: string,
    input: CreateContractorDocumentRequest,
  ): Promise<ContractorView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (input.id) {
        const existing = await tx.contractorDocument.findUnique({ where: { id: input.id } });
        if (existing) {
          if (existing.contractorId !== id || existing.title !== input.title) throw idTaken();
          return this.toView(tx, actor, row);
        }
      }
      if (row.documents.length >= CONTRACTOR_DOCUMENTS_MAX) {
        throw failure('too_many_documents', 'This contractor has too many documents');
      }
      const documentId = input.id ?? uuidv7();
      try {
        await tx.contractorDocument.create({
          data: {
            id: documentId,
            tenantId: actor.tenantId,
            contractorId: id,
            title: input.title,
            required: input.required,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'contractor.document_added',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          documentId,
          documentTitle: input.title,
          required: input.required,
        },
      });
      return this.toView(tx, actor, await this.require(tx, id));
    });
  }

  updateDocument(
    actor: Actor,
    id: string,
    documentId: string,
    input: UpdateContractorDocumentRequest,
  ): Promise<ContractorView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      const document = this.documentOf(row, documentId);
      if (document.withdrawnAt) throw failure('document_withdrawn', 'This document is withdrawn');
      if (document.version !== input.version) throw stale();
      const changes = {
        ...(input.title !== undefined && input.title !== document.title
          ? { title: input.title }
          : {}),
        ...(input.required !== undefined && input.required !== document.required
          ? { required: input.required }
          : {}),
      };
      if (Object.keys(changes).length === 0) return this.toView(tx, actor, row);
      const { count } = await tx.contractorDocument.updateMany({
        where: { id: documentId, version: document.version },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count !== 1) throw stale();
      await this.audit.record(tx, {
        action: 'contractor.document_updated',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          documentId,
          documentTitle: changes.title ?? document.title,
          ...(changes.title ? { previousTitle: document.title } : {}),
          ...(changes.required !== undefined ? { required: changes.required } : {}),
        },
      });
      return this.toView(tx, actor, await this.require(tx, id));
    });
  }

  withdrawDocument(
    actor: Actor,
    id: string,
    documentId: string,
    input: WithdrawContractorDocumentRequest,
  ): Promise<ContractorView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      const document = this.documentOf(row, documentId);
      if (document.withdrawnAt) throw failure('document_withdrawn', 'This document is withdrawn');
      if (document.version !== input.version) throw stale();
      const { count } = await tx.contractorDocument.updateMany({
        where: { id: documentId, version: document.version },
        data: {
          withdrawnAt: this.clock.now(),
          withdrawnBy: actor.userId,
          withdrawalReason: input.reason,
          version: { increment: 1 },
        },
      });
      if (count !== 1) throw stale();
      await this.audit.record(tx, {
        action: 'contractor.document_withdrawn',
        resource: { type: RESOURCE, id },
        transition: { from: 'ASKED', to: 'WITHDRAWN', reason: input.reason },
        metadata: { number: row.number, documentId, documentTitle: document.title },
      });
      return this.toView(tx, actor, await this.require(tx, id));
    });
  }

  /**
   * A file received for a document, with its last valid day. Checked before the content
   * is sent, so that a refused file stores nothing; a retried upload under the same
   * identifier gives the contractor back, without a second file.
   */
  async addDocumentFile(
    actor: Actor,
    id: string,
    documentId: string,
    file: ReceivedFile | undefined,
    fields: ContractorDocumentFileFields,
  ): Promise<ContractorView> {
    await this.db.run(async (tx) => this.fileTarget(tx, id, documentId));
    const inspected = await this.files.inspect(file);
    if (fields.id) {
      const replay = await this.findFileReplay(actor, id, documentId, fields.id, inspected.sha256);
      if (replay) return replay;
    }
    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const receivedId = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);
    try {
      return await this.db.run(async (tx) => {
        const { row, document } = await this.fileTarget(tx, id, documentId);
        await this.files.recordStored(tx, actor, {
          id: fileId,
          storageKey,
          scanStatus,
          file: inspected,
        });
        await tx.contractorDocumentFile.create({
          data: {
            id: receivedId,
            tenantId: actor.tenantId,
            documentId,
            fileId,
            validUntil: fields.validUntil ? dateOf(fields.validUntil) : null,
            createdBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'contractor.document_file_added',
          resource: { type: RESOURCE, id },
          metadata: {
            number: row.number,
            documentId,
            documentTitle: document.title,
            fileId,
            validUntil: fields.validUntil ?? null,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
            sizeBytes: inspected.content.byteLength,
          },
        });
        return this.toView(tx, actor, await this.require(tx, id));
      });
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && isUniqueViolation(error)) {
        const replay = await this.findFileReplay(
          actor,
          id,
          documentId,
          fields.id,
          inspected.sha256,
        );
        if (replay) return replay;
        throw idTaken();
      }
      throw error;
    }
  }

  /** Any file received for a document, current or earlier, for a reader. Traced. */
  issueFileLink(
    actor: Actor,
    id: string,
    documentId: string,
    fileReceivedId: string,
  ): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      const document = this.documentOf(row, documentId);
      const received = await tx.contractorDocumentFile.findFirst({
        where: { id: fileReceivedId, documentId },
        select: { fileId: true },
      });
      if (!received) throw notFound('File');
      const link = this.files.signLink(actor, received.fileId);
      await this.audit.record(tx, {
        action: 'contractor.document_download_link_issued',
        resource: { type: RESOURCE, id },
        metadata: {
          number: row.number,
          documentId,
          documentTitle: document.title,
          fileId: received.fileId,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  /**
   * `GET /contractors/options`: the contractors a person or hours may be attached to, for
   * a reader of contractors or a manager of people or hours anywhere; an empty list for
   * anyone else (never a 403: the screens that use it are not the register).
   */
  options(actor: Actor): Promise<ContractorOption[]> {
    if (OPTION_READERS.every((permission) => actor.scopeOf(permission).isEmpty)) {
      return Promise.resolve([]);
    }
    return this.available();
  }

  // ---------------------------------------------------------------- for other modules

  /** Contractors that may receive people or hours: every one but the rejected. */
  available(): Promise<ContractorOption[]> {
    return this.db.run((tx) =>
      tx.contractor.findMany({
        where: { status: { not: 'REJECTED' } },
        select: { id: true, number: true, name: true, status: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: OPTIONS_LIMIT,
      }),
    );
  }

  /** Number and name of contractors, for the views of other modules. */
  async describe(ids: readonly string[]): Promise<Map<string, ContractorOption>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.db.run((tx) =>
      tx.contractor.findMany({
        where: { id: { in: unique } },
        select: { id: true, number: true, name: true, status: true },
      }),
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Whether a contractor may receive a person or hours: it exists and is not rejected. */
  async attachable(id: string): Promise<ContractorRef | null> {
    const found = (await this.describe([id])).get(id);
    return found && found.status !== 'REJECTED'
      ? { id: found.id, number: found.number, name: found.name }
      : null;
  }

  /** The standing of contractors on a day of a site's calendar (permits, P3-12). */
  async standingOn(
    ids: readonly string[],
    day: string,
  ): Promise<Map<string, { cleared: boolean; flags: ContractorFlag[] }>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.db.run((tx) =>
      tx.contractor.findMany({
        where: { id: { in: unique } },
        select: { id: true, status: true, documents: STANDING_DOCUMENTS },
      }),
    );
    return new Map(rows.map((row) => [row.id, standingOf(row.status, row.documents, day)]));
  }

  // ---------------------------------------------------------------- helpers

  /**
   * The day the register is computed on: the latest day in force on the tenant's active
   * sites, so that a document is flagged as soon as it has expired on one of them.
   */
  private async today(tx: TenantTransaction): Promise<string> {
    const zones = await tx.site.findMany({
      where: { archivedAt: null },
      select: { timeZone: true },
      distinct: ['timeZone'],
    });
    const now = this.clock.now();
    const days = (zones.length > 0 ? zones.map((zone) => zone.timeZone) : ['UTC']).map((zone) =>
      todayIn(zone, now),
    );
    return days.sort().at(-1) ?? todayIn('UTC', now);
  }

  private async require(tx: TenantTransaction, id: string): Promise<ContractorRow> {
    const row = await tx.contractor.findUnique({
      where: { id },
      select: {
        id: true,
        number: true,
        name: true,
        activity: true,
        status: true,
        qualifiedOn: true,
        statusChangedAt: true,
        statusReason: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        documents: DOCUMENTS,
      },
    });
    if (!row) throw notFound('Contractor');
    return row;
  }

  private documentOf(row: ContractorRow, documentId: string): DocumentRow {
    const document = row.documents.find((item) => item.id === documentId);
    if (!document) throw notFound('Document');
    return document;
  }

  private async fileTarget(tx: TenantTransaction, id: string, documentId: string) {
    const row = await this.require(tx, id);
    const document = this.documentOf(row, documentId);
    if (document.withdrawnAt) throw failure('document_withdrawn', 'This document is withdrawn');
    return { row, document };
  }

  private findFileReplay(
    actor: Actor,
    id: string,
    documentId: string,
    receivedId: string,
    sha256: string,
  ): Promise<ContractorView | null> {
    return this.db.run(async (tx) => {
      const existing = await tx.contractorDocumentFile.findUnique({
        where: { id: receivedId },
        select: { documentId: true, file: { select: { sha256: true } } },
      });
      if (!existing) return null;
      if (existing.documentId !== documentId || existing.file.sha256 !== sha256) throw idTaken();
      return this.toView(tx, actor, await this.require(tx, id));
    });
  }

  private async toView(
    tx: TenantTransaction,
    actor: Actor,
    row: ContractorRow,
  ): Promise<ContractorView> {
    const today = await this.today(tx);
    const standing = standingOf(row.status, row.documents, today);
    const holds = (permission: Parameters<Actor['scopeOf']>[0]) =>
      actor.scopeOf(permission).tenantWide;
    const actions: ContractorAction[] = CONTRACTOR_WORKFLOW.available(row.status, {}, holds);
    const blockers = contractorQualificationBlockers(
      { documents: standingInput(row.documents) },
      today,
    );
    return {
      ...summaryOf(row, standing),
      today,
      statusChangedAt: row.statusChangedAt?.toISOString() ?? null,
      statusReason: row.statusReason,
      qualifiedOn: row.qualifiedOn ? dayOf(row.qualifiedOn) : null,
      documents: row.documents.map((document): ContractorDocumentView => {
        const [current, ...earlier] = document.files;
        return {
          id: document.id,
          title: document.title,
          required: document.required,
          state: contractorDocumentState(
            current ? { validUntil: current.validUntil ? dayOf(current.validUntil) : null } : null,
            today,
          ),
          current: current ? fileView(current) : null,
          earlier: earlier.map(fileView),
          withdrawnAt: document.withdrawnAt?.toISOString() ?? null,
          withdrawalReason: document.withdrawalReason,
          version: document.version,
        };
      }),
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      // Qualifying waits for the documents: the action is offered once they are valid.
      availableActions: actions.filter(
        (action) => !['qualify', 'reinstate'].includes(action) || blockers.length === 0,
      ),
      canManage: holds(MANAGE),
    };
  }
}
