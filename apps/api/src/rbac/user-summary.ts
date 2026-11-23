import type { UserSummary } from '@qhse/shared';

const SCOPE_FROM_DB = {
  TENANT: 'tenant',
  COMPANY: 'company',
  SITE: 'site',
  DEPARTMENT: 'department',
} as const;

/** Prisma `select` giving everything a {@link UserSummary} shows. */
export const USER_SUMMARY_SELECT = {
  id: true as const,
  email: true as const,
  status: true as const,
  roleAssignments: {
    select: {
      id: true as const,
      scopeType: true as const,
      companyId: true as const,
      siteId: true as const,
      departmentId: true as const,
      role: {
        select: {
          id: true as const,
          name: true as const,
          referenceKey: true as const,
          isSystem: true as const,
        },
      },
      company: { select: { name: true as const } },
      site: { select: { name: true as const } },
      department: { select: { name: true as const } },
    },
    orderBy: [{ role: { name: 'asc' as const } }, { scopeKey: 'asc' as const }],
  },
};

interface UserSummaryRow {
  id: string;
  email: string;
  status: UserSummary['status'];
  roleAssignments: {
    id: string;
    scopeType: keyof typeof SCOPE_FROM_DB;
    companyId: string | null;
    siteId: string | null;
    departmentId: string | null;
    role: { id: string; name: string; referenceKey: string | null; isSystem: boolean };
    company: { name: string } | null;
    site: { name: string } | null;
    department: { name: string } | null;
  }[];
}

/** Never any credential material: only what the user list shows. */
export function toUserSummary(user: UserSummaryRow): UserSummary {
  return {
    id: user.id,
    email: user.email,
    status: user.status,
    assignments: user.roleAssignments.map((assignment) => ({
      id: assignment.id,
      role: assignment.role,
      scopeType: SCOPE_FROM_DB[assignment.scopeType],
      scopeId: assignment.companyId ?? assignment.siteId ?? assignment.departmentId,
      scopeName:
        assignment.company?.name ?? assignment.site?.name ?? assignment.department?.name ?? null,
    })),
  };
}
