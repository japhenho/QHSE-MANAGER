import { z } from 'zod';
import { ARCHIVE_FILTERS, clientIdSchema } from './organization';
import { paginationQuerySchema } from './pagination';

/**
 * Register of people working on the sites (lot P3-01, decision D-14 provisional): the
 * persons qualifications, trainings, protective equipment and permit teams attach to,
 * whether or not they hold an account. Professional identity only: no medical data, no
 * identity document.
 *
 * A person is assigned to a site: `people:read` and `people:manage` follow the scope of
 * that site. A user account may be linked to one person of its tenant, never two; the
 * link grants no right.
 */
export const PERSON_NUMBER_DEFAULTS = { prefix: 'PER', padding: 4 } as const;
export const PERSON_NAME_MAX_LENGTH = 100;
export const EMPLOYEE_NUMBER_MAX_LENGTH = 30;

const name = z.string().trim().min(1).max(PERSON_NAME_MAX_LENGTH);
/** Staff number of the employer: letters, digits, hyphens, dots and slashes, upper case. */
const employeeNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9./-]*$/, 'must contain only letters, digits, hyphens, dots and slashes')
  .max(EMPLOYEE_NUMBER_MAX_LENGTH);
const version = z.number().int().min(1);

/** `POST /people`. */
export const createPersonSchema = z.strictObject({
  id: clientIdSchema.optional(),
  siteId: z.uuid(),
  employerId: z.uuid(),
  lastName: name,
  firstName: name,
  employeeNumber: employeeNumber.nullable().optional(),
  /** Linking an account needs `user:read` on the whole tenant. */
  userId: z.uuid().nullable().optional(),
  /** The contractor employing the person (P3-12), if any; never a rejected one. */
  contractorId: z.uuid().nullable().optional(),
});
export type CreatePersonRequest = z.infer<typeof createPersonSchema>;

/** `PATCH /people/:id`: `null` clears the staff number or unlinks the account. */
export const updatePersonSchema = z
  .strictObject({
    version,
    siteId: z.uuid().optional(),
    employerId: z.uuid().optional(),
    lastName: name.optional(),
    firstName: name.optional(),
    employeeNumber: employeeNumber.nullable().optional(),
    userId: z.uuid().nullable().optional(),
    contractorId: z.uuid().nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 1, { message: 'Nothing to change' });
export type UpdatePersonRequest = z.infer<typeof updatePersonSchema>;

export const PERSON_SORT_FIELDS = ['lastName', 'number', 'createdAt'] as const;

/** `GET /people`. */
export const personListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  /** Archived people are hidden unless asked for. */
  status: z.enum(ARCHIVE_FILTERS).default('active'),
  siteId: z.uuid().optional(),
  employerId: z.uuid().optional(),
  contractorId: z.uuid().optional(),
  sort: z.enum(PERSON_SORT_FIELDS).default('lastName'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type PersonListQuery = z.infer<typeof personListQuerySchema>;

export interface PersonPlace {
  id: string;
  name: string;
}

/** The account linked to a person, shown only to a holder of `user:read`. */
export interface PersonAccount {
  id: string;
  email: string;
}

export interface PersonView {
  id: string;
  number: string;
  lastName: string;
  firstName: string;
  employeeNumber: string | null;
  site: PersonPlace;
  employer: PersonPlace;
  /** The contractor employing the person (P3-12), if any. */
  contractor: (PersonPlace & { number: string }) | null;
  /** Whether an account is linked, shown to every reader. */
  hasAccount: boolean;
  /** The linked account, null when none or when the caller cannot read users. */
  account: PersonAccount | null;
  version: number;
  /** ISO 8601 UTC, server time. */
  createdAt: string;
  /** ISO 8601 UTC when archived, else null. */
  archivedAt: string | null;
  /** Whether the caller may modify, archive or restore this person. */
  canManage: boolean;
}

/**
 * `GET /people/options`: where the caller may register people. Sites are those where
 * they hold `people:manage`; employers are the active companies owning one of those
 * sites (every active company for a manager of the whole tenant).
 */
export interface PersonFormOptions {
  sites: (PersonPlace & { companyId: string })[];
  employers: PersonPlace[];
  /** Contractors a person may be attached to (not rejected), P3-12. */
  contractors: (PersonPlace & { number: string })[];
  /** Whether the caller may link an account (`user:read` on the whole tenant). */
  canLinkAccount: boolean;
}

/** Stable reasons carried in `details.reason` of people errors. */
export const PEOPLE_ERROR_REASONS = [
  'employee_number_taken',
  'account_linked',
  'stale_version',
  'archived',
  'site_archived',
  'employer_archived',
  'id_taken',
  'outside_scope',
  'contractor_unavailable',
] as const;
export type PeopleErrorReason = (typeof PEOPLE_ERROR_REASONS)[number];
