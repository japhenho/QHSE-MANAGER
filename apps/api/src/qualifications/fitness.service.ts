import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type FitnessRecordView,
  type FitnessStatus,
  fitnessOn,
  fitOn,
  type PermissionKey,
  PERMISSIONS,
  type PersonFitness,
  type QualificationErrorReason,
  type RecordFitnessRequest,
  todayIn,
} from '@qhse/shared';
import { AuditService } from '../audit/index.js';
import type { Actor } from '../auth/access.decorators.js';
import { Clock } from '../common/clock.js';
import { AppException } from '../common/errors/app.exception.js';
import { type PersonPlacement, PeopleService } from '../people/people.service.js';
import { TenantDatabase, type TenantTransaction, uuidv7 } from '../tenancy/index.js';
import { fromDay, toDay, toQualificationPerson } from './qualifications.service.js';

const READ = PERMISSIONS.FITNESS_READ;
const MANAGE = PERMISSIONS.FITNESS_MANAGE;
const UNIQUE_VIOLATION = 'P2002';
/** Statuses listed for one person at most. */
const HISTORY_LIMIT = 500;

const notFound = () => new AppException(ERROR_CODES.NOT_FOUND, 'Person not found');
const conflict = (reason: QualificationErrorReason, message: string) =>
  new AppException(ERROR_CODES.CONFLICT, message, {
    status: HttpStatus.CONFLICT,
    details: { reason },
  });

/**
 * Fitness of people (lot P3-02, decision D-14 option A, provisional): a history of
 * statuses (fit, fit with restrictions, unfit) with the day assessed and the last day a
 * fit status holds — never a medical detail, which stays outside the platform.
 *
 * Its own permissions, on the person's site: `fitness:read` sees the statuses,
 * `fitness:manage` appends one. Without them the person does not exist here (404), even
 * for a reader of qualifications, who sees only "fit today". The history is appended
 * only (database trigger); the audit names the record, never the status.
 */
@Injectable()
export class FitnessService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly people: PeopleService,
  ) {}

  get(actor: Actor, personId: string): Promise<PersonFitness> {
    return this.db.run(async (tx) => {
      const person = await this.requirePerson(actor, personId);
      return this.view(tx, actor, person);
    });
  }

  record(actor: Actor, personId: string, input: RecordFitnessRequest): Promise<PersonFitness> {
    return this.db.run(async (tx) => {
      const person = await this.requirePerson(actor, personId);
      if (!this.holds(actor, person, MANAGE)) {
        throw new AppException(ERROR_CODES.FORBIDDEN, 'Recording fitness is not for you here', {
          details: { reason: 'outside_scope' },
        });
      }
      if (input.id) {
        const existing = await tx.personFitness.findUnique({ where: { id: input.id } });
        if (existing) {
          // A retried record (lost answer) gives the same history back to its author.
          if (existing.recordedBy !== actor.userId || existing.personId !== personId) {
            throw conflict('id_taken', 'This identifier is already used');
          }
          return this.view(tx, actor, person);
        }
      }
      if (person.archived) {
        throw conflict('person_archived', 'The fitness of an archived person is not recorded');
      }
      if (input.assessedOn > todayIn(person.site.timeZone, this.clock.now())) {
        throw conflict('future_date', 'A fitness status is recorded once assessed');
      }
      const id = input.id ?? uuidv7();
      const validUntil = input.validUntil ?? null;
      try {
        await tx.personFitness.create({
          data: {
            id,
            tenantId: actor.tenantId,
            personId,
            status: input.status,
            assessedOn: fromDay(input.assessedOn),
            validUntil: validUntil === null ? null : fromDay(validUntil),
            recordedBy: actor.userId,
          },
        });
      } catch (error) {
        if (input.id && (error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw conflict('id_taken', 'This identifier is already used');
        }
        throw error;
      }
      // The record is named; its status and dates are not health data to spread.
      await this.audit.record(tx, {
        action: 'fitness.recorded',
        resource: { type: 'person', id: personId },
        metadata: { personNumber: person.number, recordId: id },
      });
      return this.view(tx, actor, person);
    });
  }

  private async view(
    tx: TenantTransaction,
    actor: Actor,
    person: PersonPlacement,
  ): Promise<PersonFitness> {
    const today = todayIn(person.site.timeZone, this.clock.now());
    const rows = await tx.personFitness.findMany({
      where: { personId: person.id },
      include: { recorder: { select: { id: true, email: true } } },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      take: HISTORY_LIMIT,
    });
    const history: FitnessRecordView[] = rows.map((row) => ({
      id: row.id,
      status: row.status as FitnessStatus,
      assessedOn: toDay(row.assessedOn),
      validUntil: row.validUntil ? toDay(row.validUntil) : null,
      recordedAt: row.recordedAt.toISOString(),
      recordedBy: row.recorder,
    }));
    // A record of the history is an entry of the shared rules as it stands.
    return {
      person: toQualificationPerson(person),
      today,
      current: fitnessOn(history, today),
      fitToday: fitOn(history, today),
      history,
      canRecord: !person.archived && this.holds(actor, person, MANAGE),
    };
  }

  private async requirePerson(actor: Actor, personId: string): Promise<PersonPlacement> {
    const person = await this.people.placeOf(personId);
    if (!this.holds(actor, person, READ) && !this.holds(actor, person, MANAGE)) {
      throw notFound();
    }
    return person;
  }

  private holds(actor: Actor, person: PersonPlacement, permission: PermissionKey): boolean {
    return actor.scopeOf(permission).coversSite({
      id: person.site.id,
      companyId: person.site.companyId,
    });
  }
}
