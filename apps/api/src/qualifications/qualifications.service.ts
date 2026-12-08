import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type FileDownloadLink,
  type FileMediaType,
  type FileScanStatus,
  type Eligibility,
  type FitnessEntry,
  type FitnessStatus,
  fitOn,
  type GrantQualificationRequest,
  type LocalizedLabels,
  type PermissionKey,
  PERMISSIONS,
  personEligibility,
  type PersonQualifications,
  type QualificationErrorReason,
  type QualificationPerson,
  type QualificationProofFields,
  type QualificationStatus,
  type QualificationTransitionRequest,
  type QualificationView,
  qualificationEnd,
  qualificationState,
  todayIn,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { FilesService, type ReceivedFile } from '../files/files.service.js';
import { type PersonPlacement, PeopleService } from '../people/people.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { QUALIFICATION_WORKFLOW } from './qualification.workflow.js';

const READ = PERMISSIONS.QUALIFICATION_READ;
const MANAGE = PERMISSIONS.QUALIFICATION_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'qualification';
/** Qualifications listed for one person at most. */
const LIST_LIMIT = 500;

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
const conflict = (reason: QualificationErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });
const outsideScope = () =>
  new AppException(ERROR_CODES.FORBIDDEN, 'This action is outside the scope of your role', {
    details: { reason: 'outside_scope' },
  });
const idTaken = () => conflict('id_taken', 'This identifier is already used');
const isUniqueViolation = (error: unknown) =>
  (error as { code?: string }).code === UNIQUE_VIOLATION;

export interface DeliveredQualification {
  type: { code: string; labels: Partial<LocalizedLabels> };
  obtainedOn: string;
  expiresOn: string | null;
}

export const toDay = (date: Date) => date.toISOString().slice(0, 10);
export const fromDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

const USER = { select: { id: true, email: true } } as const;
const FILE = {
  select: { id: true, originalName: true, mediaType: true, sizeBytes: true, scanStatus: true },
} as const;
const PROOF_INCLUDE = { file: FILE, author: USER } as const;
const INCLUDE = {
  type: { select: { id: true, code: true, labels: true } },
  creator: USER,
  withdrawer: USER,
  proofs: {
    include: PROOF_INCLUDE,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] as { createdAt?: 'desc'; id?: 'desc' }[],
    take: 1,
  },
};

interface ProofRow {
  id: string;
  qualificationId: string;
  createdAt: Date;
  file: {
    id: string;
    originalName: string;
    mediaType: string;
    sizeBytes: number;
    scanStatus: FileScanStatus;
  };
  author: { id: string; email: string };
}

interface QualificationRow {
  id: string;
  personId: string;
  obtainedOn: Date;
  expiresOn: Date | null;
  status: string;
  withdrawnAt: Date | null;
  withdrawalReason: string | null;
  trainingSessionId: string | null;
  createdBy: string;
  createdAt: Date;
  version: number;
  type: { id: string; code: string; labels: unknown };
  creator: { id: string; email: string };
  withdrawer: { id: string; email: string } | null;
  proofs: ProofRow[];
}

const siteOf = (person: PersonPlacement) => ({
  id: person.site.id,
  companyId: person.site.companyId,
});

export function toQualificationPerson(person: PersonPlacement): QualificationPerson {
  return {
    id: person.id,
    number: person.number,
    lastName: person.lastName,
    firstName: person.firstName,
    site: { id: person.site.id, name: person.site.name, timeZone: person.site.timeZone },
    archived: person.archived,
  };
}

/** The fitness history in the form the shared rules read. */
export function fitnessEntries(
  rows: { status: string; assessedOn: Date; validUntil: Date | null; recordedAt: Date }[],
): FitnessEntry[] {
  return rows.map((row) => ({
    status: row.status as FitnessEntry['status'],
    assessedOn: toDay(row.assessedOn),
    validUntil: row.validUntil ? toDay(row.validUntil) : null,
    recordedAt: row.recordedAt.toISOString(),
  }));
}

/**
 * Qualifications of people (lot P3-02).
 *
 * A qualification follows the person's site: whoever holds `qualification:read` or
 * `qualification:manage` there sees it, elsewhere the person does not exist (404).
 * `qualification:manage` on the site grants, withdraws (with a reason) and adds proofs.
 * What was granted never changes (database trigger): a mistake is withdrawn and granted
 * again. Validity is computed on the calendar of the site. Of fitness, a reader of
 * qualifications sees only whether the person is fit today, never the status itself.
 *
 * The person and their site are read through `PeopleService`, never the `people` table.
 */
@Injectable()
export class QualificationsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly people: PeopleService,
    private readonly files: FilesService,
  ) {}

  list(actor: Actor, personId: string): Promise<PersonQualifications> {
    return this.db.run(async (tx) => {
      const person = await this.requirePerson(actor, personId, [READ, MANAGE]);
      const today = this.today(person);
      const [rows, fitness] = await Promise.all([
        tx.qualification.findMany({
          where: { personId },
          include: INCLUDE,
          orderBy: [{ obtainedOn: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
          take: LIST_LIMIT,
        }),
        tx.personFitness.findMany({
          where: { personId },
          select: { status: true, assessedOn: true, validUntil: true, recordedAt: true },
        }),
      ]);
      return {
        person: toQualificationPerson(person),
        today,
        fitToday: fitOn(fitnessEntries(fitness), today),
        items: rows.map((row) => this.toView(actor, person, row)),
        canGrant: !person.archived && this.manages(actor, person),
      };
    });
  }

  grant(
    actor: Actor,
    personId: string,
    input: GrantQualificationRequest,
  ): Promise<QualificationView> {
    return this.db.run(async (tx) => {
      const person = await this.requireManagedPerson(actor, personId);
      if (input.id) {
        const existing = await tx.qualification.findUnique({
          where: { id: input.id },
          include: INCLUDE,
        });
        if (existing) {
          // A retried grant (lost answer) gives the same qualification back to its author.
          if (existing.createdBy !== actor.userId || existing.personId !== personId) {
            throw idTaken();
          }
          return this.toView(actor, person, existing);
        }
      }
      if (person.archived) {
        throw conflict('person_archived', 'An archived person receives no qualification');
      }
      const type = await tx.qualificationType.findUnique({ where: { id: input.typeId } });
      if (!type) throw notFound('Qualification type');
      if (type.archivedAt !== null) throw conflict('type_archived', 'This type is archived');
      if (input.obtainedOn > this.today(person)) {
        throw conflict('future_date', 'A qualification is recorded once obtained');
      }
      const expiresOn = qualificationEnd(
        input.obtainedOn,
        input.expiresOn,
        type.defaultValidityMonths,
      );
      const id = input.id ?? uuidv7();
      try {
        await tx.qualification.create({
          data: {
            id,
            tenantId: actor.tenantId,
            personId,
            typeId: type.id,
            obtainedOn: fromDay(input.obtainedOn),
            expiresOn: expiresOn === null ? null : fromDay(expiresOn),
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if (input.id && isUniqueViolation(error)) throw idTaken();
        throw error;
      }
      await this.audit.record(tx, {
        action: 'qualification.granted',
        resource: { type: RESOURCE, id },
        metadata: {
          personId,
          personNumber: person.number,
          typeCode: type.code,
          obtainedOn: input.obtainedOn,
          expiresOn,
        },
      });
      return this.toView(actor, person, await this.require(tx, personId, id));
    });
  }

  /**
   * A qualification delivered by a validated training session (lot P3-03), within the
   * caller's unit of work: the session checked the person and the type, and their
   * scope. Returns the new qualification's identifier.
   */
  deliver(
    actor: Actor,
    input: {
      personId: string;
      personNumber: string;
      typeId: string;
      typeCode: string;
      obtainedOn: string;
      expiresOn: string | null;
      trainingSessionId: string;
      sessionNumber: string;
    },
  ): Promise<string> {
    return this.db.run(async (tx) => {
      const id = uuidv7();
      await tx.qualification.create({
        data: {
          id,
          tenantId: actor.tenantId,
          personId: input.personId,
          typeId: input.typeId,
          obtainedOn: fromDay(input.obtainedOn),
          expiresOn: input.expiresOn === null ? null : fromDay(input.expiresOn),
          trainingSessionId: input.trainingSessionId,
          createdBy: actor.userId,
        },
      });
      await this.audit.record(tx, {
        action: 'qualification.granted',
        resource: { type: RESOURCE, id },
        metadata: {
          personId: input.personId,
          personNumber: input.personNumber,
          typeCode: input.typeCode,
          obtainedOn: input.obtainedOn,
          expiresOn: input.expiresOn,
          trainingSessionId: input.trainingSessionId,
          sessionNumber: input.sessionNumber,
        },
      });
      return id;
    });
  }

  /**
   * "Qualified and fit on day D" for several people at once (lot P3-06), as
   * `personEligibility` says; `day` is a day of the site's calendar, `timeZone` the site's
   * (a withdrawal counts from its day there). No visibility check: the caller (a work
   * permit) checked its own scope. Within the caller's unit of work.
   */
  eligibilityOn(
    personIds: readonly string[],
    requiredTypeIds: readonly string[],
    day: string,
    timeZone: string,
  ): Promise<Map<string, Eligibility>> {
    if (personIds.length === 0) return Promise.resolve(new Map());
    return this.db.run(async (tx) => {
      const ids = [...new Set(personIds)];
      const [qualifications, fitness] = await Promise.all([
        requiredTypeIds.length === 0
          ? Promise.resolve([])
          : tx.qualification.findMany({
              where: { personId: { in: ids }, typeId: { in: [...requiredTypeIds] } },
              select: {
                personId: true,
                typeId: true,
                obtainedOn: true,
                expiresOn: true,
                withdrawnAt: true,
              },
            }),
        tx.personFitness.findMany({
          where: { personId: { in: ids } },
          select: {
            personId: true,
            status: true,
            assessedOn: true,
            validUntil: true,
            recordedAt: true,
          },
        }),
      ]);
      return new Map(
        ids.map((personId) => [
          personId,
          personEligibility({
            qualifications: qualifications
              .filter((row) => row.personId === personId)
              .map((row) => ({
                typeId: row.typeId,
                obtainedOn: toDay(row.obtainedOn),
                expiresOn: row.expiresOn ? toDay(row.expiresOn) : null,
                withdrawnOn: row.withdrawnAt ? todayIn(timeZone, row.withdrawnAt) : null,
              })),
            fitness: fitness
              .filter((row) => row.personId === personId)
              .map((row) => ({
                status: row.status as FitnessStatus,
                assessedOn: toDay(row.assessedOn),
                validUntil: row.validUntil ? toDay(row.validUntil) : null,
                recordedAt: row.recordedAt.toISOString(),
              })),
            requiredTypeIds,
            day,
          }),
        ]),
      );
    });
  }

  /** A delivered qualification as a certificate prints it (lot P3-03); null if unknown. */
  delivered(id: string): Promise<DeliveredQualification | null> {
    return this.db.run(async (tx) => {
      const row = await tx.qualification.findUnique({
        where: { id },
        select: {
          obtainedOn: true,
          expiresOn: true,
          type: { select: { code: true, labels: true } },
        },
      });
      return row
        ? {
            type: { code: row.type.code, labels: row.type.labels as Partial<LocalizedLabels> },
            obtainedOn: toDay(row.obtainedOn),
            expiresOn: row.expiresOn ? toDay(row.expiresOn) : null,
          }
        : null;
    });
  }

  transition(
    actor: Actor,
    personId: string,
    id: string,
    input: QualificationTransitionRequest,
  ): Promise<QualificationView> {
    return this.db.run(async (tx) => {
      const person = await this.requirePerson(actor, personId, [READ, MANAGE]);
      const row = await this.require(tx, personId, id);
      const rule = QUALIFICATION_WORKFLOW.authorize({
        from: row.status as QualificationStatus,
        action: input.action,
        reason: input.reason,
        context: {},
        holds: (permission) => this.holds(actor, person, permission),
      });
      if (row.version !== input.version) throw this.stale();
      const reason = input.reason?.trim() ?? null;
      const { count } = await tx.qualification.updateMany({
        where: { id, version: input.version, status: rule.from },
        data: {
          status: rule.to,
          withdrawnAt: this.clock.now(),
          withdrawnBy: actor.userId,
          withdrawalReason: reason,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(
        tx,
        QUALIFICATION_WORKFLOW.auditEntry(rule, { type: RESOURCE, id }, input.reason, {
          personId,
          personNumber: person.number,
          typeCode: row.type.code,
        }),
      );
      return this.toView(actor, person, await this.require(tx, personId, id));
    });
  }

  /**
   * A proof (certificate...) of an active qualification. Checked before the content is
   * sent, so that a refused proof stores nothing; a retried upload under the same
   * identifier gives the qualification back, without a second proof.
   */
  async addProof(
    actor: Actor,
    personId: string,
    id: string,
    file: ReceivedFile | undefined,
    fields: QualificationProofFields,
  ): Promise<QualificationView> {
    // Outside the caller's scope, the qualification does not exist, whatever was sent.
    await this.db.run(async (tx) => {
      await this.requirePerson(actor, personId, [READ, MANAGE]);
      await this.require(tx, personId, id);
    });
    const inspected = await this.files.inspect(file);
    if (fields.id) {
      const replay = await this.findProofReplay(actor, personId, id, fields.id, inspected.sha256);
      if (replay) return replay;
    }
    await this.db.run(async (tx) => {
      await this.requireProofTarget(tx, actor, personId, id);
    });

    const scanStatus = await this.files.scan(inspected);
    const fileId = uuidv7();
    const proofId = fields.id ?? uuidv7();
    const storageKey = await this.files.putContent(actor.tenantId, fileId, inspected);
    try {
      return await this.db.run(async (tx) => {
        const { person, row } = await this.requireProofTarget(tx, actor, personId, id);
        await this.files.recordStored(tx, actor, {
          id: fileId,
          storageKey,
          scanStatus,
          file: inspected,
        });
        await tx.qualificationProof.create({
          data: {
            id: proofId,
            tenantId: actor.tenantId,
            qualificationId: id,
            fileId,
            createdBy: actor.userId,
          },
        });
        await this.audit.record(tx, {
          action: 'qualification.proof_added',
          resource: { type: RESOURCE, id },
          metadata: {
            personId,
            typeCode: row.type.code,
            proofId,
            fileId,
            sha256: inspected.sha256,
            mediaType: inspected.mediaType,
            sizeBytes: inspected.content.byteLength,
          },
        });
        return this.toView(actor, person, await this.require(tx, personId, id));
      });
    } catch (error) {
      await this.files.discard(storageKey);
      if (fields.id && isUniqueViolation(error)) {
        // A concurrent attempt with the same identifier won: give its result back.
        const replay = await this.findProofReplay(actor, personId, id, fields.id, inspected.sha256);
        if (replay) return replay;
        throw idTaken();
      }
      throw error;
    }
  }

  /** Any proof of the qualification, current or earlier, for whoever sees it. Traced. */
  issueProofLink(
    actor: Actor,
    personId: string,
    id: string,
    proofId: string,
  ): Promise<FileDownloadLink> {
    return this.db.run(async (tx) => {
      await this.requirePerson(actor, personId, [READ, MANAGE]);
      const row = await this.require(tx, personId, id);
      const proof = await tx.qualificationProof.findFirst({
        where: { id: proofId, qualificationId: id },
        select: { fileId: true },
      });
      if (!proof) throw notFound('Proof');
      const link = this.files.signLink(actor, proof.fileId);
      await this.audit.record(tx, {
        action: 'qualification.proof_download_link_issued',
        resource: { type: RESOURCE, id },
        metadata: {
          personId,
          typeCode: row.type.code,
          proofId,
          fileId: proof.fileId,
          expiresAt: link.expiresAt,
        },
      });
      return link;
    });
  }

  // ---------------------------------------------------------------- helpers

  /** The person, if one of `permissions` covers their site; else the answer of an unknown one. */
  private async requirePerson(
    actor: Actor,
    personId: string,
    permissions: readonly PermissionKey[],
  ): Promise<PersonPlacement> {
    const person = await this.people.placeOf(personId);
    if (!permissions.some((permission) => this.holds(actor, person, permission))) {
      throw notFound('Person');
    }
    return person;
  }

  /** Seen but not managed: forbidden. Not seen: 404. */
  private async requireManagedPerson(actor: Actor, personId: string): Promise<PersonPlacement> {
    const person = await this.requirePerson(actor, personId, [READ, MANAGE]);
    if (!this.manages(actor, person)) throw outsideScope();
    return person;
  }

  private async requireProofTarget(
    tx: TenantTransaction,
    actor: Actor,
    personId: string,
    id: string,
  ): Promise<{ person: PersonPlacement; row: QualificationRow }> {
    const person = await this.requirePerson(actor, personId, [READ, MANAGE]);
    const row = await this.require(tx, personId, id);
    if (!this.manages(actor, person)) throw outsideScope();
    if (row.status !== 'ACTIVE') {
      throw conflict('withdrawn', 'A withdrawn qualification takes no proof');
    }
    return { person, row };
  }

  private findProofReplay(
    actor: Actor,
    personId: string,
    id: string,
    proofId: string,
    sha256: string,
  ): Promise<QualificationView | null> {
    return this.db.run(async (tx) => {
      const person = await this.requirePerson(actor, personId, [READ, MANAGE]);
      const existing = await tx.qualificationProof.findUnique({
        where: { id: proofId },
        include: { file: { select: { sha256: true } } },
      });
      if (!existing) return null;
      if (existing.qualificationId !== id || existing.file.sha256 !== sha256) throw idTaken();
      return this.toView(actor, person, await this.require(tx, personId, id));
    });
  }

  private async require(
    tx: TenantTransaction,
    personId: string,
    id: string,
  ): Promise<QualificationRow> {
    const row = await tx.qualification.findFirst({ where: { id, personId }, include: INCLUDE });
    if (!row) throw notFound('Qualification');
    return row;
  }

  private holds(actor: Actor, person: PersonPlacement, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite(siteOf(person));
  }

  private manages(actor: Actor, person: PersonPlacement): boolean {
    return this.holds(actor, person, MANAGE);
  }

  private today(person: PersonPlacement): string {
    return todayIn(person.site.timeZone, this.clock.now());
  }

  private stale(): AppException {
    return conflict('stale_version', 'The qualification changed since it was read');
  }

  private toView(actor: Actor, person: PersonPlacement, row: QualificationRow): QualificationView {
    const status = row.status as QualificationStatus;
    const holds = (permission: PermissionKey) => this.holds(actor, person, permission);
    const expiresOn = row.expiresOn ? toDay(row.expiresOn) : null;
    const proof = row.proofs[0] ?? null;
    return {
      id: row.id,
      type: {
        id: row.type.id,
        code: row.type.code,
        labels: row.type.labels as Partial<LocalizedLabels>,
      },
      obtainedOn: toDay(row.obtainedOn),
      expiresOn,
      status,
      state: qualificationState(
        {
          obtainedOn: toDay(row.obtainedOn),
          expiresOn,
          withdrawnOn: row.withdrawnAt ? todayIn(person.site.timeZone, row.withdrawnAt) : null,
        },
        this.today(person),
      ),
      withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
      withdrawnBy: row.withdrawer,
      withdrawalReason: row.withdrawalReason,
      proof: proof
        ? {
            id: proof.id,
            file: { ...proof.file, mediaType: proof.file.mediaType as FileMediaType },
            createdBy: proof.author,
            createdAt: proof.createdAt.toISOString(),
          }
        : null,
      trainingSessionId: row.trainingSessionId,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      createdBy: row.creator,
      availableActions: QUALIFICATION_WORKFLOW.available(status, {}, holds),
      canAttachProof: status === 'ACTIVE' && holds(MANAGE),
    };
  }
}
