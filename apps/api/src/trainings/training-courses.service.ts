import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type CreateTrainingCourseRequest,
  ERROR_CODES,
  type LocalizedLabels,
  PERMISSIONS,
  TRAINING_COURSES_LIMIT,
  type TrainingCourseList,
  type TrainingCourseListQuery,
  type TrainingCourseView,
  type TrainingErrorReason,
  type UpdateTrainingCourseRequest,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import {
  type DeliverableType,
  QualificationTypesService,
} from '../qualifications/qualification-types.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';

const MANAGE_COURSES = PERMISSIONS.TRAINING_COURSE_MANAGE;
const TRAINING_PERMISSIONS = [
  PERMISSIONS.TRAINING_READ,
  PERMISSIONS.TRAINING_MANAGE,
  PERMISSIONS.TRAINING_VALIDATE,
] as const;
const UNIQUE_VIOLATION = 'P2002';
const RESOURCE = 'training_course';

const notFound = (what: string) => new AppException(ERROR_CODES.NOT_FOUND, `${what} not found`);
export const trainingConflict = (reason: TrainingErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

export interface CourseRow {
  id: string;
  code: string;
  labels: unknown;
  qualificationTypeId: string | null;
  validityMonths: number | null;
  createdBy: string;
  version: number;
  createdAt: Date;
  archivedAt: Date | null;
}

export function toCourseView(
  row: CourseRow,
  types: ReadonlyMap<string, DeliverableType>,
): TrainingCourseView {
  return {
    id: row.id,
    code: row.code,
    labels: row.labels as Partial<LocalizedLabels>,
    qualificationType: row.qualificationTypeId
      ? (types.get(row.qualificationTypeId) ?? null)
      : null,
    validityMonths: row.validityMonths,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

/**
 * Catalogue of training courses (lot P3-03): data of the tenant, configured with
 * `training-course:manage` on the whole tenant. Whoever deals with trainings somewhere
 * reads it; anyone else gets an empty list. The code never changes and a course is never
 * deleted (database trigger). A course may deliver a qualification type, read through
 * `QualificationTypesService`; a change of the course never touches what was delivered.
 */
@Injectable()
export class TrainingCoursesService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly types: QualificationTypesService,
  ) {}

  list(actor: Actor, query: TrainingCourseListQuery): Promise<TrainingCourseList> {
    const canManage = actor.permissions.has(MANAGE_COURSES);
    const reads = TRAINING_PERMISSIONS.some((permission) => !actor.scopeOf(permission).isEmpty);
    // Filtered, not refused: whoever has nothing to do with trainings sees none.
    if (!canManage && !reads) return Promise.resolve({ items: [], canManage: false });
    const where =
      query.status === 'active'
        ? { archivedAt: null }
        : query.status === 'archived'
          ? { archivedAt: { not: null } }
          : {};
    return this.db.run(async (tx) => {
      const rows = await tx.trainingCourse.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: TRAINING_COURSES_LIMIT,
      });
      return { items: await this.views(rows), canManage };
    });
  }

  /** Active courses, for planning a session. */
  active(): Promise<TrainingCourseView[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.trainingCourse.findMany({
        where: { archivedAt: null },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: TRAINING_COURSES_LIMIT,
      });
      return this.views(rows);
    });
  }

  /** Views of courses, with the qualification types they deliver. */
  async views(rows: readonly CourseRow[]): Promise<TrainingCourseView[]> {
    const types = await this.types.describe(
      rows.flatMap((row) => (row.qualificationTypeId ? [row.qualificationTypeId] : [])),
    );
    return rows.map((row) => toCourseView(row, types));
  }

  create(actor: Actor, input: CreateTrainingCourseRequest): Promise<TrainingCourseView> {
    return this.db.run(async (tx) => {
      if (input.id) {
        const existing = await tx.trainingCourse.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried creation (lost answer) gives the same course back to its author.
          if (existing.createdBy !== actor.userId || existing.code !== input.code) {
            throw trainingConflict('id_taken', 'This identifier is already used');
          }
          return this.view(tx, existing.id);
        }
      }
      if (await tx.trainingCourse.findFirst({ where: { code: input.code } })) {
        throw trainingConflict('course_code_taken', 'Another course has this code');
      }
      const type = await this.deliverable(input.qualificationTypeId);
      const id = input.id ?? uuidv7();
      try {
        await tx.trainingCourse.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            qualificationTypeId: type?.id ?? null,
            validityMonths: input.validityMonths,
            createdBy: actor.userId,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw trainingConflict('course_code_taken', 'Another course has this code');
        }
        throw error;
      }
      await this.audit.record(tx, {
        action: 'training_course.created',
        resource: { type: RESOURCE, id },
        metadata: {
          code: input.code,
          qualificationTypeCode: type?.code ?? null,
          validityMonths: input.validityMonths,
        },
      });
      return this.view(tx, id);
    });
  }

  update(
    actor: Actor,
    id: string,
    input: UpdateTrainingCourseRequest,
  ): Promise<TrainingCourseView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if (row.archivedAt !== null) {
        throw trainingConflict('archived', 'An archived course cannot be modified');
      }
      if (row.version !== input.version) throw this.stale();
      const changes: {
        labels?: LocalizedLabels;
        qualificationTypeId?: string | null;
        validityMonths?: number | null;
      } = {};
      if (
        input.labels !== undefined &&
        JSON.stringify(input.labels) !== JSON.stringify(row.labels)
      ) {
        changes.labels = input.labels;
      }
      let typeCode: string | null | undefined;
      if (
        input.qualificationTypeId !== undefined &&
        input.qualificationTypeId !== row.qualificationTypeId
      ) {
        const type = await this.deliverable(input.qualificationTypeId);
        changes.qualificationTypeId = type?.id ?? null;
        typeCode = type?.code ?? null;
      }
      if (input.validityMonths !== undefined && input.validityMonths !== row.validityMonths) {
        changes.validityMonths = input.validityMonths;
      }
      // Without a delivered qualification, there is no validity to keep.
      const typeAfter =
        changes.qualificationTypeId !== undefined
          ? changes.qualificationTypeId
          : row.qualificationTypeId;
      const validityAfter =
        changes.validityMonths !== undefined ? changes.validityMonths : row.validityMonths;
      if (typeAfter === null && validityAfter !== null) changes.validityMonths = null;
      if (Object.keys(changes).length === 0) return this.view(tx, id);
      const { count } = await tx.trainingCourse.updateMany({
        where: { id, version: input.version, archivedAt: null },
        data: { ...changes, version: { increment: 1 } },
      });
      if (count === 0) throw this.stale();
      await this.audit.record(tx, {
        action: 'training_course.updated',
        resource: { type: RESOURCE, id },
        metadata: {
          code: row.code,
          fields: Object.keys(changes).join(','),
          ...(typeCode !== undefined ? { qualificationTypeCode: typeCode } : {}),
          ...(changes.validityMonths !== undefined
            ? { validityMonths: changes.validityMonths }
            : {}),
        },
      });
      return this.view(tx, id);
    });
  }

  archive(actor: Actor, id: string): Promise<TrainingCourseView> {
    return this.setArchived(actor, id, true);
  }

  restore(actor: Actor, id: string): Promise<TrainingCourseView> {
    return this.setArchived(actor, id, false);
  }

  private setArchived(actor: Actor, id: string, archived: boolean): Promise<TrainingCourseView> {
    return this.db.run(async (tx) => {
      const row = await this.require(tx, id);
      if ((row.archivedAt !== null) !== archived) {
        await tx.trainingCourse.update({
          where: { id },
          data: archived
            ? { archivedAt: this.clock.now(), archivedBy: actor.userId, version: { increment: 1 } }
            : { archivedAt: null, archivedBy: null, version: { increment: 1 } },
        });
        await this.audit.record(tx, {
          action: archived ? 'training_course.archived' : 'training_course.restored',
          resource: { type: RESOURCE, id },
          transition: archived
            ? { from: 'ACTIVE', to: 'ARCHIVED' }
            : { from: 'ARCHIVED', to: 'ACTIVE' },
          metadata: { code: row.code },
        });
      }
      return this.view(tx, id);
    });
  }

  /** The type a course may deliver: known (else 404) and active (else 409). */
  private async deliverable(typeId: string | null): Promise<DeliverableType | null> {
    if (typeId === null) return null;
    const type = (await this.types.describe([typeId])).get(typeId);
    if (!type) throw notFound('Qualification type');
    if (type.archived) throw trainingConflict('type_archived', 'This type is archived');
    return type;
  }

  private async view(tx: TenantTransaction, id: string): Promise<TrainingCourseView> {
    const [view] = await this.views([await this.require(tx, id)]);
    return view as TrainingCourseView;
  }

  private async require(tx: TenantTransaction, id: string): Promise<CourseRow> {
    const row = await tx.trainingCourse.findUnique({ where: { id } });
    if (!row) throw notFound('Training course');
    return row;
  }

  private stale(): AppException {
    return trainingConflict('stale_version', 'The course changed since it was read');
  }
}
