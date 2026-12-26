import { PERMISSIONS, type PermissionKey } from '@qhse/shared';

/**
 * Isolation review (lot P1-15): every route of the API, who may call it, and the tests
 * that prove its tenant isolation (CC-1, and the scope rule where it applies) and its
 * permission check (CC-2). `endpoint-review.e2e-spec.ts` fails when a route is missing
 * here, when a referenced test no longer exists, and when docs/REVUE-ISOLATION.md is not
 * the table generated from this list.
 */

/** A test, by its spec file (in `test/`) and its exact title. */
export interface TestRef {
  file: string;
  test: string;
}

export type Access =
  | { kind: 'public' }
  /**
   * Any signed-in user: acting on their own account, or on a record the service shows
   * them only (the team of an investigation).
   */
  | { kind: 'session' }
  | { kind: 'permission'; permission: PermissionKey; scoped: boolean };

export interface EndpointReview {
  access: Access;
  /** Tests proving that nothing of another tenant (or another scope) is reached. */
  isolation: readonly TestRef[] | { none: string };
  /** Tests proving the refusal without a session (401) and without the permission (403). */
  permission: readonly TestRef[];
}

const ref = (file: string, test: string): TestRef => ({ file, test });

const PUBLIC: Access = { kind: 'public' };
const SESSION: Access = { kind: 'session' };
const tenantWide = (permission: PermissionKey): Access => ({
  kind: 'permission',
  permission,
  scoped: false,
});
const scoped = (permission: PermissionKey): Access => ({
  kind: 'permission',
  permission,
  scoped: true,
});

// --------------------------------------------------------------- shared refs

const PUBLIC_LIST = ref(
  'auth.e2e-spec.ts',
  'answers 401 without a token on every other registered route',
);
const SESSION_ONLY = ref(
  'rbac.e2e-spec.ts',
  'every registered route either is public, or needs a permission, or is explicitly open to any signed-in user',
);
const SAME_ADDRESS_LOGIN = ref(
  'phase1-exit.e2e-spec.ts',
  'login: the organisation code decides; the password of B never opens A',
);
const SAME_ADDRESS_RESET = ref(
  'phase1-exit.e2e-spec.ts',
  '"forgot password" for A sends one link, which resets A only',
);
const E2E_HIDDEN = ref(
  'phase1-exit.e2e-spec.ts',
  'a record of S2, of the company above, or of tenant B answers as if it did not exist',
);
const E2E_LISTS = ref(
  'phase1-exit.e2e-spec.ts',
  'no list of tenant A mentions S2 or tenant B, whatever the filter asked',
);
const E2E_WRITES = ref('phase1-exit.e2e-spec.ts', 'writes stay inside S1');
const DEVICES = 'devices.e2e-spec.ts';
const DEVICES_CC1 = ref(
  DEVICES,
  'CC-1: a device of tenant A does not exist for a device manager of tenant B',
);
const DEVICES_CC2 = ref(
  DEVICES,
  'CC-2: the device routes refuse an anonymous caller and a caller without device:manage',
);
const DEVICES_MINE = ref(
  DEVICES,
  "my devices: the owner lists and revokes their own; another account's device is 404",
);
const OFFLINE = 'offline-packs.e2e-spec.ts';
const SYNC = 'sync-receipts.e2e-spec.ts';
const SYNC_CC1 = ref(
  SYNC,
  'CC-1: tenant B sees none of the receipts of tenant A, in its list or its export',
);
const SYNC_CC2 = ref(
  SYNC,
  'CC-2: the log routes refuse an anonymous caller and a caller without the permission',
);
const SYNC_SCOPE = ref(SYNC, 'scope: sync-log permissions held on one company only open nothing');
const EXIT2 = 'phase2-exit.e2e-spec.ts';
/** Phase 2 exit: the finished chain replayed from another tenant and another site. */
const EXIT2_REPLAY = [
  ref(EXIT2, 'replayed by a user of another tenant holding every permission, reaches nothing'),
  ref(
    EXIT2,
    'replayed by a user of another site of the same tenant holding every permission, reaches nothing',
  ),
];
/** Phase 2 exit: each step refused to a role that does not allow it. */
const EXIT2_CHAIN = ref(
  EXIT2,
  'runs incident → investigation → critical action → evidence → verification → closures',
);

const RBAC_CC2 = ref(
  'rbac.e2e-spec.ts',
  'CC-2: each endpoint refuses an anonymous caller (401) and a caller without the permission (403)',
);
const RBAC_LISTS = ref(
  'rbac.e2e-spec.ts',
  'CC-1: lists and totals of tenant B contain nothing of tenant A',
);
const RBAC_ROLE = ref(
  'rbac.e2e-spec.ts',
  'CC-1: a role of tenant A does not exist for an administrator of tenant B',
);
const RBAC_COMBINE = ref(
  'rbac.e2e-spec.ts',
  'CC-1: roles and users cannot be combined across tenants',
);

const USERS_CC1 = ref(
  'users.e2e-spec.ts',
  'CC-1: a user of tenant A does not exist for an administrator of tenant B',
);
const USERS_CC2 = ref(
  'users.e2e-spec.ts',
  'CC-2: 401 without a token, 403 without the permission, on every administration endpoint',
);

const FILES_CC1_ONE = ref(
  'files.e2e-spec.ts',
  'metadata and download link: same answer as an unknown file',
);
const FILES_CC1_LIST = ref('files.e2e-spec.ts', 'list: none of the files of A');
const FILES_CC2 = ref('files.e2e-spec.ts', 'CC-2: every file route needs its permission');

const ORG_CC2 = ref(
  'organization.e2e-spec.ts',
  'CC-2: 401 without a token, 403 without the permission, on all 18 endpoints',
);
const ORG_CC1_ONE = ref(
  'organization.e2e-spec.ts',
  'CC-1: for another tenant each record is indistinguishable from one that does not exist',
);
const ORG_CC1_LIST = ref(
  'organization.e2e-spec.ts',
  'CC-1: lists, filters and totals of another tenant contain nothing of A',
);
const ORG_CC1_PARENT = ref(
  'organization.e2e-spec.ts',
  'CC-1: a child cannot be attached to a parent of another tenant — refused by the API',
);
const ORG_CODE = ref(
  'organization.e2e-spec.ts',
  'a code is unique within a tenant, and free in another tenant',
);
const SCOPE_LIST = ref(
  'access-scope.e2e-spec.ts',
  'lists only S1 and its departments; no company; nothing of S2',
);
const SCOPE_ONE = ref(
  'access-scope.e2e-spec.ts',
  'a department of S2 — same tenant — does not exist for them: read, update, archive, restore',
);
const SCOPE_CREATE = ref(
  'access-scope.e2e-spec.ts',
  'cannot create outside the scope: a department in S2 (404), a site in C1 (404), a company (403)',
);
const SCOPE_ABOVE = ref(
  'access-scope.e2e-spec.ts',
  'a scope never gives access to what contains it',
);

const DOCS_CC1 = ref(
  'documents.e2e-spec.ts',
  'CC-1: a user of another tenant gets the answer of an unknown document',
);
const DOCS_CC2 = ref('documents.e2e-spec.ts', 'CC-2: every route needs its permission');
const DOCS_SCOPE = ref(
  'documents.e2e-spec.ts',
  'a role limited to site S1 sees and manages S1 only, not the company-wide documents',
);
const CIRCUIT = 'document-circuit.e2e-spec.ts';
const CIRCUIT_CC1 = ref(
  CIRCUIT,
  'CC-1: a user of another tenant gets the answer of an unknown document',
);
const CIRCUIT_CC2 = ref(CIRCUIT, 'CC-2: circuit and distribution routes need their permission');
const CIRCUIT_SCOPE = ref(CIRCUIT, 'scope: a role on site S2 reaches nothing of a document of S1');
const DOCS_CREATE = ref(
  'documents.e2e-spec.ts',
  'refuses a site of another company, an unknown place and an invalid body',
);

// ---------------------------------------------------------- organisation

function organizationRoutes(
  resource: 'companies' | 'sites' | 'departments',
): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.ORGANIZATION_READ);
  const manage = scoped(PERMISSIONS.ORGANIZATION_MANAGE);
  const scopeOne = resource === 'companies' ? SCOPE_ABOVE : SCOPE_ONE;
  const one = [ORG_CC1_ONE, scopeOne, E2E_HIDDEN];
  const base = `/api/v1/${resource}`;
  return {
    [`GET ${base}`]: {
      access: read,
      isolation: [ORG_CC1_LIST, SCOPE_LIST, E2E_LISTS],
      permission: [ORG_CC2],
    },
    [`GET ${base}/{id}`]: { access: read, isolation: one, permission: [ORG_CC2] },
    [`POST ${base}`]: {
      access: manage,
      isolation: [resource === 'companies' ? ORG_CODE : ORG_CC1_PARENT, SCOPE_CREATE],
      permission: [ORG_CC2],
    },
    [`PATCH ${base}/{id}`]: {
      access: manage,
      isolation: [ORG_CC1_ONE, scopeOne],
      permission: [ORG_CC2],
    },
    [`POST ${base}/{id}/archive`]: {
      access: manage,
      isolation: [ORG_CC1_ONE, scopeOne, ...(resource === 'sites' ? [E2E_WRITES] : [])],
      permission: [ORG_CC2],
    },
    [`POST ${base}/{id}/restore`]: {
      access: manage,
      isolation: [ORG_CC1_ONE, scopeOne],
      permission: [ORG_CC2],
    },
  };
}

// ------------------------------------------------ incident classification

const CLASS = 'incident-classification.e2e-spec.ts';
const CLASS_CC1 = ref(CLASS, 'CC-1: a user of another tenant gets the answer of an unknown value');
const CLASS_CC2 = ref(CLASS, 'CC-2: every route needs its permission');
const CLASS_READ_SCOPE = ref(
  CLASS,
  'scope: a reader of S1 sees the tenant values and S1, nothing of S2',
);
const CLASS_MANAGE_SCOPE = ref(
  CLASS,
  'scope: a manager of S1 manages S1 only — not S2, not the tenant values',
);
const CLASS_COMPANY_SCOPE = ref(
  CLASS,
  'scope: a manager of company C1 manages the values of its sites, not of C2',
);

function incidentClassificationRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.INCIDENT_CLASSIFICATION_READ);
  const manage = scoped(PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE);
  const base = '/api/v1/incident-classification';
  const managed = {
    access: manage,
    isolation: [CLASS_CC1, CLASS_MANAGE_SCOPE],
    permission: [CLASS_CC2],
  };
  return {
    [`GET ${base}/values`]: {
      access: read,
      isolation: [CLASS_CC1, CLASS_READ_SCOPE],
      permission: [CLASS_CC2],
    },
    [`GET ${base}/values/{id}`]: {
      access: read,
      isolation: [CLASS_CC1, CLASS_READ_SCOPE],
      permission: [CLASS_CC2],
    },
    [`POST ${base}/values`]: {
      access: manage,
      isolation: [CLASS_CC1, CLASS_MANAGE_SCOPE, CLASS_COMPANY_SCOPE],
      permission: [CLASS_CC2],
    },
    [`PATCH ${base}/values/{id}`]: managed,
    [`POST ${base}/values/{id}/deactivate`]: managed,
    [`POST ${base}/values/{id}/activate`]: managed,
    [`GET ${base}/resolved`]: {
      access: read,
      isolation: [CLASS_CC1, CLASS_READ_SCOPE],
      permission: [CLASS_CC2],
    },
  };
}

const INC = 'incidents.e2e-spec.ts';
const INC_CC1 = ref(INC, 'CC-1: a user of another tenant gets the answer of an unknown incident');
const INC_CC2 = ref(INC, 'CC-2: every route needs its permission');
const INC_READ_SCOPE = ref(
  INC,
  'scope: a reader of S1 sees the submitted incidents of S1, nothing of S2',
);
const INC_COMPANY_SCOPE = ref(INC, 'scope: a reader of company C1 sees S1 and S2, not S3');
const INC_REPORT_SCOPE = ref(INC, 'scope: a reporter of S1 reports on S1 only');
const INC_DRAFT_PRIVATE = ref(
  INC,
  'is visible to its author alone, not even to a tenant administrator',
);

const IR = 'incident-review.e2e-spec.ts';
const IR_CC1 = ref(IR, 'CC-1: a user of another tenant gets the answer of an unknown incident');
const IR_CC2 = ref(IR, 'CC-2: the history needs incident:read, the qualification incident:qualify');
const IR_SCOPE = ref(IR, 'scope: a qualifier of S1 neither sees nor qualifies an incident of S2');

const IA = 'incident-attachments.e2e-spec.ts';
const IA_CC1 = ref(IA, 'CC-1: a user of another tenant gets the answer of an unknown incident');
const IA_CC2 = ref(IA, 'CC-2: reading needs incident:read, adding incident:report');
const IA_SCOPE = ref(IA, 'scope: a reporter of S1 neither sees nor adds to an incident of S2');
const IA_DRAFT = ref(IA, 'lets the reporter attach to their draft, which nobody else sees');

const INV = 'investigations.e2e-spec.ts';
const INV_CC1 = ref(
  INV,
  'CC-1: a user of another tenant gets the answer of an unknown investigation',
);
const INV_CC2 = ref(
  INV,
  'CC-2: opening and composing need investigation:manage; the rest a session and a place on the investigation',
);
const INV_SCOPE = ref(INV, 'scope: a manager of S2 neither sees nor opens an investigation of S1');
const INV_TEAM = ref(
  INV,
  'the team works outside its scope while the investigation lasts, and no longer',
);
const INV_REMOVED = ref(INV, 'a member removed from the team loses access at once');

function investigationRoutes(): Record<string, EndpointReview> {
  const manage = scoped(PERMISSIONS.INVESTIGATION_MANAGE);
  const base = '/api/v1/investigations';
  const managed = { access: manage, isolation: [INV_CC1, INV_SCOPE], permission: [INV_CC2] };
  const team = {
    access: SESSION,
    isolation: [INV_CC1, INV_SCOPE, INV_TEAM, INV_REMOVED],
    permission: [INV_CC2, SESSION_ONLY],
  };
  return {
    [`GET ${base}`]: team,
    [`GET ${base}/team-candidates`]: managed,
    [`GET ${base}/{id}`]: { ...team, isolation: [...team.isolation, ...EXIT2_REPLAY] },
    [`GET ${base}/{id}/history`]: { ...team, isolation: [...team.isolation, ...EXIT2_REPLAY] },
    [`POST ${base}`]: { ...managed, permission: [...managed.permission, EXIT2_CHAIN] },
    [`PUT ${base}/{id}/team`]: managed,
    [`PATCH ${base}/{id}`]: team,
    [`POST ${base}/{id}/transitions`]: {
      ...team,
      isolation: [...team.isolation, ...EXIT2_REPLAY],
      permission: [...team.permission, EXIT2_CHAIN],
    },
  };
}

const CAPA = 'capa.e2e-spec.ts';
const CAPA_CC1 = ref(CAPA, 'CC-1: a user of another tenant gets the answer of an unknown action');
const CAPA_CC2 = ref(CAPA, 'CC-2: every CAPA route needs its permission');
const CAPA_SCOPE = ref(CAPA, 'scope: a holder of S2 neither sees nor changes an action of S1');
const CAPA_SOURCE = ref(
  CAPA,
  'source: an incident the caller does not see is the answer of an unknown incident',
);
const CAPA_RISK_SOURCE = ref(
  'risks.e2e-spec.ts',
  'source: a risk the caller does not see is the answer of an unknown risk',
);

const CW = 'capa-workflow.e2e-spec.ts';
const CW_CC1 = ref(CW, 'CC-1: a user of another tenant gets the answer of an unknown action');
const CW_CC2 = ref(CW, 'CC-2: evidence routes need capa:read');
const CW_SCOPE = ref(CW, 'scope: a holder of S1 neither sees nor adds evidence to an action of S2');

const RM = 'risk-matrices.e2e-spec.ts';
const RM_CC1 = ref(RM, 'CC-1: a user of another tenant gets the answer of an unknown matrix');
const RM_CC2 = ref(RM, 'CC-2: risk matrix routes need risk-matrix:read or risk-matrix:manage');
const RM_SCOPE = ref(RM, 'scope: a holder of S1 neither sees nor changes the matrix of S2');
const RM_READERS = ref(RM, 'a reader of S1 sees the tenant matrix and S1’s, edits nothing');
const RM_TENANT = ref(RM, 'the tenant matrix needs the permission on the whole tenant');
const RM_PLACES = ref(RM, 'offers the places still without a matrix, within the caller’s scope');

function riskMatrixRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.RISK_MATRIX_READ);
  const manage = scoped(PERMISSIONS.RISK_MATRIX_MANAGE);
  const base = '/api/v1/risk-matrices';
  const one = { isolation: [RM_CC1, RM_SCOPE], permission: [RM_CC2] };
  return {
    [`GET ${base}`]: {
      access: read,
      isolation: [RM_CC1, RM_SCOPE, RM_READERS],
      permission: [RM_CC2],
    },
    [`GET ${base}/places`]: { access: manage, isolation: [RM_PLACES], permission: [RM_CC2] },
    [`GET ${base}/resolved`]: { access: read, ...one },
    [`GET ${base}/{id}`]: { access: read, ...one },
    [`GET ${base}/{id}/history`]: { access: read, ...one },
    [`POST ${base}`]: {
      access: manage,
      isolation: [RM_CC1, RM_SCOPE, RM_TENANT],
      permission: [RM_CC2],
    },
    [`POST ${base}/{id}/versions`]: { access: manage, ...one },
    [`GET ${base}/{id}/versions/{versionId}`]: { access: read, ...one },
    [`PATCH ${base}/{id}/versions/{versionId}`]: { access: manage, ...one },
    [`POST ${base}/{id}/versions/{versionId}/transitions`]: { access: manage, ...one },
  };
}

const CK = 'checklists.e2e-spec.ts';
const CK_CC1 = ref(CK, 'CC-1: a user of another tenant gets the answer of an unknown template');
const CK_CC2 = ref(CK, 'CC-2: checklist routes need checklist:read or checklist:manage');
const CK_SCOPE = ref(CK, 'scope: a holder of S1 neither sees nor changes a template of S2');
const CK_READERS = ref(CK, 'a reader of S1 sees the tenant templates and S1’s, changes nothing');
const CK_TENANT = ref(CK, 'a tenant template needs the permission on the whole tenant');
const CK_SITES = ref(CK, 'a manager of S1 creates a template of S1, not of S2');
const CK_PLACES = ref(CK, 'offers the tenant and the active sites of the caller’s scope');

function checklistRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.CHECKLIST_READ);
  const manage = scoped(PERMISSIONS.CHECKLIST_MANAGE);
  const base = '/api/v1/checklists';
  const one = { isolation: [CK_CC1, CK_SCOPE], permission: [CK_CC2] };
  return {
    [`GET ${base}`]: {
      access: read,
      isolation: [CK_CC1, CK_SCOPE, CK_READERS],
      permission: [CK_CC2],
    },
    [`GET ${base}/places`]: { access: manage, isolation: [CK_PLACES], permission: [CK_CC2] },
    [`POST ${base}`]: {
      access: manage,
      isolation: [CK_CC1, CK_SITES, CK_TENANT],
      permission: [CK_CC2],
    },
    [`GET ${base}/{id}`]: { access: read, ...one },
    [`PATCH ${base}/{id}`]: { access: manage, ...one },
    [`POST ${base}/{id}/transitions`]: { access: manage, ...one },
    [`GET ${base}/{id}/history`]: { access: read, ...one },
    [`POST ${base}/{id}/versions`]: { access: manage, ...one },
    [`GET ${base}/{id}/versions/{versionId}`]: { access: read, ...one },
    [`PATCH ${base}/{id}/versions/{versionId}`]: { access: manage, ...one },
    [`POST ${base}/{id}/versions/{versionId}/transitions`]: { access: manage, ...one },
  };
}

const PT = 'permit-types.e2e-spec.ts';
const PT_CC1 = ref(PT, 'CC-1: a user of another tenant gets the answer of an unknown permit type');
const PT_CC2 = ref(PT, 'CC-2: permit type routes need permit-type:read or permit-type:manage');
const PT_SCOPE = ref(PT, 'scope: a holder of S1 neither sees nor changes a permit type of S2');
const PT_READERS = ref(PT, 'a reader of S1 sees the tenant’s types and S1’s, changes nothing');
const PT_PLACES = ref(
  PT,
  'offers the tenant and the sites of the caller’s scope, and what a draft may require there',
);
const PT_CREATE = ref(
  PT,
  'a tenant type needs the permission on the whole tenant; a site type, on the site',
);
const PT_RESOLVED = ref(
  PT,
  'on a site, the site’s type of a code replaces the tenant’s, state included',
);

function permitTypeRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.PERMIT_TYPE_READ);
  const manage = scoped(PERMISSIONS.PERMIT_TYPE_MANAGE);
  const base = '/api/v1/permit-types';
  const one = { isolation: [PT_CC1, PT_SCOPE], permission: [PT_CC2] };
  return {
    [`GET ${base}`]: {
      access: read,
      isolation: [PT_CC1, PT_SCOPE, PT_READERS],
      permission: [PT_CC2],
    },
    [`GET ${base}/places`]: { access: manage, isolation: [PT_PLACES], permission: [PT_CC2] },
    [`GET ${base}/options`]: {
      access: manage,
      isolation: [PT_PLACES, PT_CC1],
      permission: [PT_CC2],
    },
    [`GET ${base}/resolved`]: {
      access: read,
      isolation: [PT_RESOLVED, PT_CC1],
      permission: [PT_CC2],
    },
    [`POST ${base}`]: { access: manage, isolation: [PT_CC1, PT_CREATE], permission: [PT_CC2] },
    [`GET ${base}/{id}`]: { access: read, ...one },
    [`PATCH ${base}/{id}`]: { access: manage, ...one },
    [`POST ${base}/{id}/transitions`]: { access: manage, ...one },
    [`GET ${base}/{id}/history`]: { access: read, ...one },
    [`POST ${base}/{id}/versions`]: { access: manage, ...one },
    [`GET ${base}/{id}/versions/{versionId}`]: { access: read, ...one },
    [`PATCH ${base}/{id}/versions/{versionId}`]: { access: manage, ...one },
    [`POST ${base}/{id}/versions/{versionId}/transitions`]: { access: manage, ...one },
  };
}

const PW = 'permits.e2e-spec.ts';
const PW_CC1 = ref(PW, 'CC-1: a user of another tenant gets the answer of an unknown permit');
const PW_CC2 = ref(PW, 'CC-2: permit routes need permit:read or permit:manage');
const PW_SCOPE = ref(PW, 'scope: a holder of S1 neither sees nor changes a permit of S2');
const PW_OPTIONS = ref(PW, 'offers the sites, the types of the site and its people');
const PW_PDF = ref(
  PW,
  'prints the permit in the language asked, audited; outside the scope it does not exist',
);

const EXIT3 = 'phase3-exit.e2e-spec.ts';
/** Phase 3 exit: the finished permit replayed from another tenant and another site. */
const EXIT3_REPLAY = [
  ref(EXIT3, 'replayed by a user of another tenant holding every permission, reaches nothing'),
  ref(
    EXIT3,
    'replayed by a user of another site of the same tenant holding every permission, reaches nothing',
  ),
];

const EXIT4 = 'phase4-exit.e2e-spec.ts';
/** Phase 4 exit: the equipment, manifest and reading replayed from another tenant and site. */
const EXIT4_REPLAY = [
  ref(EXIT4, 'replayed by a user of another tenant holding every permission, reaches nothing'),
  ref(
    EXIT4,
    'replayed by a user of another site of the same tenant holding every permission, reaches nothing',
  ),
];
/** The same review, with the Phase 4 exit replay as further isolation evidence. */
function exit4(review: EndpointReview): EndpointReview {
  if ('none' in review.isolation) return review;
  return { ...review, isolation: [...review.isolation, ...EXIT4_REPLAY] };
}

function permitRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.PERMIT_READ);
  const manage = scoped(PERMISSIONS.PERMIT_MANAGE);
  const base = '/api/v1/permits';
  const one = { isolation: [PW_CC1, PW_SCOPE], permission: [PW_CC2] };
  // Routes the Phase 3 exit scenario replays on its finished permit.
  const replayed = { ...one, isolation: [...one.isolation, ...EXIT3_REPLAY] };
  return {
    [`GET ${base}`]: { access: read, ...replayed },
    [`GET ${base}/sites`]: { access: manage, isolation: [PW_OPTIONS], permission: [PW_CC2] },
    [`GET ${base}/options`]: {
      access: manage,
      isolation: [PW_OPTIONS, PW_CC1],
      permission: [PW_CC2],
    },
    [`POST ${base}`]: { access: manage, ...one },
    [`GET ${base}/{id}`]: { access: read, ...replayed },
    [`PATCH ${base}/{id}`]: { access: manage, ...replayed },
    [`POST ${base}/{id}/transitions`]: { access: read, ...replayed },
    [`GET ${base}/{id}/history`]: { access: read, ...replayed },
    [`POST ${base}/{id}/isolation-points`]: { access: manage, ...replayed },
    [`PATCH ${base}/{id}/isolation-points/{pointId}`]: { access: manage, ...one },
    [`POST ${base}/{id}/isolation-points/{pointId}/transitions`]: { access: read, ...replayed },
    [`GET ${base}/{id}/pdf`]: {
      access: read,
      isolation: [PW_CC1, PW_PDF, ...EXIT3_REPLAY],
      permission: [PW_CC2],
    },
    [`POST ${base}/{id}/simops-decisions`]: {
      access: scoped(PERMISSIONS.PERMIT_SIMOPS),
      isolation: [PZ_CC1, PZ_SCOPE, ...EXIT3_REPLAY],
      permission: [PZ_CC2],
    },
  };
}

const PZ_CC1 = ref(
  PW,
  'CC-1: a user of another tenant gets the answer of an unknown zone or permit',
);
const PZ_CC2 = ref(PW, 'CC-2: zone routes need permit-zone:manage, decisions permit:simops');
const PZ_SCOPE = ref(
  PW,
  'scope: a manager of the zones of S1 neither sees nor changes those of S3',
);

function permitZoneRoutes(): Record<string, EndpointReview> {
  const manage = scoped(PERMISSIONS.PERMIT_ZONE_MANAGE);
  const base = '/api/v1/permit-zones';
  const one = { access: manage, isolation: [PZ_CC1, PZ_SCOPE], permission: [PZ_CC2] };
  return {
    [`GET ${base}`]: one,
    [`GET ${base}/sites`]: { ...one, isolation: [PZ_SCOPE] },
    [`POST ${base}`]: one,
    [`PATCH ${base}/{id}`]: one,
    [`POST ${base}/{id}/archive`]: one,
    [`POST ${base}/{id}/restore`]: one,
  };
}

const INS = 'inspections.e2e-spec.ts';
const INS_CC1 = ref(INS, 'CC-1: a user of another tenant gets the answer of an unknown inspection');
const INS_CC2 = ref(
  INS,
  'CC-2: inspection routes need inspection:read, inspection:manage or inspection:perform',
);
const INS_SCOPE = ref(INS, 'scope: a holder of S2 neither sees nor changes an inspection of S1');
const INS_PLANNING = ref(
  INS,
  'offers the sites, published templates and eligible inspectors of the caller’s scope',
);
const INS_CREATE = ref(
  INS,
  'refuses a past day, a template that does not apply and an ineligible inspector',
);
const INS_SOURCE = ref(
  INS,
  'source: a finding the caller does not see is the answer of an unknown finding',
);

function inspectionRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.INSPECTION_READ);
  const manage = scoped(PERMISSIONS.INSPECTION_MANAGE);
  const perform = scoped(PERMISSIONS.INSPECTION_PERFORM);
  const base = '/api/v1/inspections';
  const one = { isolation: [INS_CC1, INS_SCOPE], permission: [INS_CC2] };
  return {
    [`GET ${base}`]: { access: read, ...one },
    [`GET ${base}/planning-sites`]: {
      access: manage,
      isolation: [INS_PLANNING],
      permission: [INS_CC2],
    },
    [`GET ${base}/planning-options`]: {
      access: manage,
      isolation: [INS_CC1, INS_PLANNING],
      permission: [INS_CC2],
    },
    [`POST ${base}`]: {
      access: manage,
      isolation: [INS_CC1, INS_CREATE],
      permission: [INS_CC2],
    },
    [`GET ${base}/{id}`]: { access: read, ...one },
    [`GET ${base}/{id}/history`]: { access: read, ...one },
    [`PATCH ${base}/{id}`]: { access: manage, ...one },
    [`POST ${base}/{id}/transitions`]: { access: read, ...one },
    [`PUT ${base}/{id}/answers/{pointId}`]: { access: perform, ...one },
    [`GET ${base}/{id}/photos`]: { access: read, ...one },
    [`POST ${base}/{id}/photos`]: { access: perform, ...one },
    [`POST ${base}/{id}/photos/{photoId}/archive`]: { access: perform, ...one },
    [`POST ${base}/{id}/photos/{photoId}/download-link`]: { access: read, ...one },
  };
}

const AUD = 'audits.e2e-spec.ts';
const AUD_CC1 = ref(AUD, 'CC-1: a user of another tenant gets the answer of an unknown audit');
const AUD_CC2 = ref(AUD, 'CC-2: audit routes need audit:read, audit:manage or audit:perform');
const AUD_SCOPE = ref(AUD, 'scope: a holder of S2 neither sees nor changes an audit of S1');
const AUD_PLANNING = ref(
  AUD,
  'offers the published grids and the auditors of the site, independent or not',
);
const AUD_CREATE = ref(
  AUD,
  'refuses a past day, a grid of another site and an auditor who does not audit here',
);
const AUD_SOURCE = ref(AUD, 'a finding still being audited, or withdrawn, takes no action');

function auditRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.AUDIT_READ);
  const manage = scoped(PERMISSIONS.AUDIT_MANAGE);
  const perform = scoped(PERMISSIONS.AUDIT_PERFORM);
  const base = '/api/v1/audits';
  const one = { isolation: [AUD_CC1, AUD_SCOPE], permission: [AUD_CC2] };
  return {
    [`GET ${base}`]: { access: read, ...one },
    [`GET ${base}/planning-sites`]: {
      access: manage,
      isolation: [AUD_PLANNING],
      permission: [AUD_CC2],
    },
    [`GET ${base}/planning-options`]: {
      access: manage,
      isolation: [AUD_CC1, AUD_PLANNING, AUD_SCOPE],
      permission: [AUD_CC2],
    },
    [`POST ${base}`]: {
      access: manage,
      isolation: [AUD_CC1, AUD_CREATE],
      permission: [AUD_CC2],
    },
    [`GET ${base}/{id}`]: { access: read, ...one },
    [`GET ${base}/{id}/history`]: { access: read, ...one },
    [`GET ${base}/{id}/pdf`]: { access: read, ...one },
    [`PATCH ${base}/{id}`]: { access: manage, ...one },
    [`POST ${base}/{id}/transitions`]: { access: read, ...one },
    [`PUT ${base}/{id}/conclusion`]: { access: perform, ...one },
    [`POST ${base}/{id}/findings`]: { access: perform, ...one },
    [`PATCH ${base}/{id}/findings/{findingId}`]: { access: perform, ...one },
    [`POST ${base}/{id}/findings/{findingId}/withdraw`]: { access: perform, ...one },
  };
}

const CO = 'compliance.e2e-spec.ts';
const CO_CC1 = ref(
  CO,
  'CC-1: a user of another tenant gets the answer of an unknown framework or site',
);
const CO_CC2 = ref(
  CO,
  'CC-2: compliance routes need compliance:read, compliance:assess or compliance-framework:manage',
);
const CO_SCOPE = ref(CO, 'scope: a holder of S2 neither sees nor changes the register of S1');
const CO_TENANT = ref(CO, 'frameworks need compliance-framework:manage on the whole tenant');

// Frameworks are configuration of the whole tenant; the register is located on a site.
function complianceRoutes(): Record<string, EndpointReview> {
  const manage = tenantWide(PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE);
  const read = scoped(PERMISSIONS.COMPLIANCE_READ);
  const assess = scoped(PERMISSIONS.COMPLIANCE_ASSESS);
  const fw = '/api/v1/compliance-frameworks';
  const reg = '/api/v1/compliance/sites';
  const framework = { access: manage, isolation: [CO_CC1, CO_TENANT], permission: [CO_CC2] };
  const site = { isolation: [CO_CC1, CO_SCOPE], permission: [CO_CC2] };
  return {
    [`GET ${fw}`]: framework,
    [`POST ${fw}`]: framework,
    [`GET ${fw}/{id}`]: framework,
    [`PATCH ${fw}/{id}`]: framework,
    [`POST ${fw}/{id}/transitions`]: framework,
    [`GET ${fw}/{id}/history`]: framework,
    [`POST ${fw}/{id}/versions`]: framework,
    [`GET ${fw}/{id}/versions/{versionId}`]: framework,
    [`PATCH ${fw}/{id}/versions/{versionId}`]: framework,
    [`POST ${fw}/{id}/versions/{versionId}/transitions`]: framework,
    [`GET ${reg}`]: { access: read, ...site },
    [`GET ${reg}/{siteId}`]: { access: read, ...site },
    [`POST ${reg}/{siteId}/frameworks`]: { access: assess, ...site },
    [`POST ${reg}/{siteId}/frameworks/{frameworkId}/withdraw`]: { access: assess, ...site },
    [`POST ${reg}/{siteId}/assessments`]: { access: assess, ...site },
    [`GET ${reg}/{siteId}/assessments`]: { access: read, ...site },
  };
}

const EX = 'exports.e2e-spec.ts';
const EX_CC1 = ref(EX, 'CC-1: the export of another tenant holds none of the rows of tenant A');
const EX_CC2 = ref(
  EX,
  'CC-2: export routes need the export permission of their list, reading is not enough',
);
const EX_SCOPE = ref(
  EX,
  'scope: a holder of the export on S1 only exports the rows of S1, while reading all',
);

function exportRoutes(): Record<string, EndpointReview> {
  const route = (permission: PermissionKey): EndpointReview => ({
    access: scoped(permission),
    isolation: [EX_CC1, EX_SCOPE],
    permission: [EX_CC2],
  });
  return {
    'GET /api/v1/incidents/export': route(PERMISSIONS.INCIDENT_EXPORT),
    'GET /api/v1/capa/export': route(PERMISSIONS.CAPA_EXPORT),
    'GET /api/v1/risks/export': route(PERMISSIONS.RISK_EXPORT),
    'GET /api/v1/inspections/export': route(PERMISSIONS.INSPECTION_EXPORT),
  };
}

const PDF = 'pdf.e2e-spec.ts';
const PDF_CC1 = ref(PDF, 'CC-1: a user of another tenant gets the answer of an unknown record');
const PDF_CC2 = ref(
  PDF,
  'CC-2: the PDF of a record needs a session, then the right to read the record',
);
const PDF_SCOPE = ref(PDF, 'scope: a reader of S2 only gets the answer of an unknown record on S1');

function pdfRoutes(): Record<string, EndpointReview> {
  const pdf = { isolation: [PDF_CC1, PDF_SCOPE], permission: [PDF_CC2] };
  return {
    'GET /api/v1/incidents/{id}/pdf': {
      access: scoped(PERMISSIONS.INCIDENT_READ),
      ...pdf,
      isolation: [...pdf.isolation, ...EXIT2_REPLAY],
    },
    'GET /api/v1/capa/{id}/pdf': { access: scoped(PERMISSIONS.CAPA_READ), ...pdf },
    'GET /api/v1/investigations/{id}/pdf': {
      access: SESSION,
      isolation: pdf.isolation,
      permission: [PDF_CC2, SESSION_ONLY],
    },
  };
}

const WH = 'worked-hours.e2e-spec.ts';
const WH_CC1 = ref(
  WH,
  'CC-1: a user of another tenant neither sees nor changes the hours of tenant A',
);
const WH_CC2 = ref(WH, 'CC-2: worked hours routes need worked-hours:read, :manage or :validate');
const WH_SCOPE = ref(
  WH,
  'scope: a holder of S1 neither sees nor enters nor imports the hours of S2',
);

function workedHoursRoutes(): Record<string, EndpointReview> {
  const route = (permission: PermissionKey): EndpointReview => ({
    access: scoped(permission),
    isolation: [WH_CC1, WH_SCOPE],
    permission: [WH_CC2],
  });
  return {
    'GET /api/v1/worked-hours': route(PERMISSIONS.WORKED_HOURS_READ),
    'PUT /api/v1/worked-hours/entries': route(PERMISSIONS.WORKED_HOURS_MANAGE),
    'POST /api/v1/worked-hours/import': route(PERMISSIONS.WORKED_HOURS_MANAGE),
    'POST /api/v1/worked-hours/validations': route(PERMISSIONS.WORKED_HOURS_VALIDATE),
  };
}

const KPI = 'kpi.e2e-spec.ts';
const KPI_CC1 = ref(KPI, 'CC-1: a user of another tenant gets the answer of an unknown indicator');
const KPI_CC2 = ref(
  KPI,
  'CC-2: indicator routes need kpi:read, and kpi:manage to change a definition',
);
const KPI_SCOPE = ref(KPI, 'scope: a holder of S1 gets results measured on S1 only, never on S2');

// Definitions are configuration of the whole tenant (read with kpi:read wherever held,
// changed with kpi:manage on the whole tenant); results are measured on the caller's sites.
function kpiRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.KPI_READ);
  const manage = tenantWide(PERMISSIONS.KPI_MANAGE);
  const base = '/api/v1/kpi';
  const one = { isolation: [KPI_CC1, KPI_SCOPE], permission: [KPI_CC2] };
  return {
    [`GET ${base}/definitions`]: { access: read, ...one },
    [`GET ${base}/definitions/{id}`]: { access: read, ...one },
    [`POST ${base}/definitions`]: { access: manage, ...one },
    [`POST ${base}/definitions/{id}/versions`]: { access: manage, ...one },
    [`POST ${base}/definitions/{id}/archive`]: { access: manage, ...one },
    [`POST ${base}/definitions/{id}/restore`]: { access: manage, ...one },
    [`GET ${base}/results`]: { access: read, ...one },
    [`GET ${base}/records`]: { access: read, ...one },
  };
}

const DB = 'dashboard.e2e-spec.ts';
const DB_CC1 = ref(
  DB,
  'CC-1: a user of another tenant sees none of tenant A on the dashboard, and its sites answer as unknown',
);
const DB_CC2 = ref(DB, 'CC-2: a widget whose permission is not held is neither sent nor computed');
const DB_SCOPE = ref(
  DB,
  'scope: a holder of S1 sees only S1 in every widget, and S2 answers as an unknown site',
);

function dashboardRoutes(): Record<string, EndpointReview> {
  return {
    'GET /api/v1/dashboard': {
      access: SESSION,
      isolation: [DB_CC1, DB_SCOPE],
      permission: [DB_CC2, SESSION_ONLY],
    },
  };
}

const RK = 'risks.e2e-spec.ts';
const RK_CC1 = ref(RK, 'CC-1: a user of another tenant gets the answer of an unknown risk');
const RK_CC2 = ref(RK, 'CC-2: risk routes need risk:read, risk:manage or risk:validate');
const RK_SCOPE = ref(RK, 'scope: a holder of S1 neither sees nor changes a risk of S2');
const RK_SITES = ref(RK, 'a manager of S1 records a risk, numbered by the server, on S1 only');

function riskRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.RISK_READ);
  const manage = scoped(PERMISSIONS.RISK_MANAGE);
  const base = '/api/v1/risks';
  const one = { isolation: [RK_CC1, RK_SCOPE], permission: [RK_CC2] };
  return {
    [`GET ${base}`]: { access: read, ...one },
    [`GET ${base}/creation-sites`]: {
      access: manage,
      isolation: [RK_SITES],
      permission: [RK_CC2],
    },
    [`POST ${base}`]: { access: manage, isolation: [RK_CC1, RK_SITES], permission: [RK_CC2] },
    [`GET ${base}/{id}`]: { access: read, ...one },
    [`PATCH ${base}/{id}`]: { access: manage, ...one },
    [`POST ${base}/{id}/transitions`]: { access: manage, ...one },
    [`GET ${base}/{id}/history`]: { access: read, ...one },
    [`POST ${base}/{id}/assessments`]: { access: manage, ...one },
    [`GET ${base}/{id}/assessments/{assessmentId}`]: { access: read, ...one },
    [`PATCH ${base}/{id}/assessments/{assessmentId}`]: { access: manage, ...one },
    [`POST ${base}/{id}/assessments/{assessmentId}/transitions`]: { access: read, ...one },
  };
}

function capaRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.CAPA_READ);
  const manage = scoped(PERMISSIONS.CAPA_MANAGE);
  const base = '/api/v1/capa';
  const one = { isolation: [CAPA_CC1, CAPA_SCOPE], permission: [CAPA_CC2] };
  const evidence = { isolation: [CW_CC1, CW_SCOPE], permission: [CW_CC2] };
  const replayed = { ...one, isolation: [...one.isolation, ...EXIT2_REPLAY] };
  return {
    [`GET ${base}`]: { access: read, ...one },
    [`GET ${base}/creation-sites`]: { access: manage, ...one },
    [`GET ${base}/owner-candidates`]: { access: manage, ...one },
    [`GET ${base}/{id}`]: { access: read, ...replayed },
    [`GET ${base}/{id}/history`]: { access: read, ...replayed },
    [`POST ${base}`]: {
      access: manage,
      isolation: [
        CAPA_CC1,
        CAPA_SCOPE,
        CAPA_SOURCE,
        CAPA_RISK_SOURCE,
        INS_SOURCE,
        AUD_SOURCE,
        ...EXIT2_REPLAY,
      ],
      permission: [CAPA_CC2, EXIT2_CHAIN],
    },
    [`PATCH ${base}/{id}`]: { access: manage, ...one },
    [`PUT ${base}/{id}/assignment`]: { access: manage, ...one },
    [`POST ${base}/{id}/transitions`]: {
      access: read,
      isolation: [CAPA_CC1, CAPA_SCOPE, CW_SCOPE, ...EXIT2_REPLAY],
      permission: [CAPA_CC2, EXIT2_CHAIN],
    },
    [`GET ${base}/{id}/evidence`]: {
      access: read,
      ...evidence,
      isolation: [...evidence.isolation, ...EXIT2_REPLAY],
    },
    [`POST ${base}/{id}/evidence`]: {
      access: read,
      ...evidence,
      permission: [...evidence.permission, EXIT2_CHAIN],
    },
    [`POST ${base}/{id}/evidence/{evidenceId}/archive`]: { access: read, ...evidence },
    [`POST ${base}/{id}/evidence/{evidenceId}/download-link`]: { access: read, ...evidence },
  };
}

function incidentRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.INCIDENT_READ);
  const report = scoped(PERMISSIONS.INCIDENT_REPORT);
  const base = '/api/v1/incidents';
  const readIsolation = [INC_CC1, INC_READ_SCOPE, INC_COMPANY_SCOPE, INC_DRAFT_PRIVATE];
  return {
    [`GET ${base}`]: { access: read, isolation: readIsolation, permission: [INC_CC2] },
    [`GET ${base}/{id}`]: {
      access: read,
      isolation: [...readIsolation, ...EXIT2_REPLAY],
      permission: [INC_CC2],
    },
    [`GET ${base}/reporting-sites`]: {
      access: report,
      isolation: [INC_CC1, INC_REPORT_SCOPE],
      permission: [INC_CC2],
    },
    [`GET ${base}/reporting-sites/{siteId}/classification`]: {
      access: report,
      isolation: [INC_CC1, INC_REPORT_SCOPE],
      permission: [INC_CC2],
    },
    [`POST ${base}`]: {
      access: report,
      isolation: [INC_CC1, INC_REPORT_SCOPE],
      permission: [INC_CC2, EXIT2_CHAIN],
    },
    [`PATCH ${base}/{id}`]: {
      access: report,
      isolation: [INC_CC1, INC_REPORT_SCOPE, INC_DRAFT_PRIVATE],
      permission: [INC_CC2],
    },
    [`POST ${base}/{id}/transitions`]: {
      access: read,
      isolation: [INC_CC1, INC_DRAFT_PRIVATE, IR_CC1, IR_SCOPE, ...EXIT2_REPLAY],
      permission: [INC_CC2, IR_CC2, EXIT2_CHAIN],
    },
    [`GET ${base}/{id}/history`]: {
      access: read,
      isolation: [IR_CC1, IR_SCOPE, INC_READ_SCOPE, ...EXIT2_REPLAY],
      permission: [IR_CC2],
    },
    [`GET ${base}/{id}/applicable-classification`]: {
      access: read,
      isolation: [IR_CC1, IR_SCOPE],
      permission: [IR_CC2],
    },
    [`PUT ${base}/{id}/qualification`]: {
      access: scoped(PERMISSIONS.INCIDENT_QUALIFY),
      isolation: [IR_CC1, IR_SCOPE, ...EXIT2_REPLAY],
      permission: [IR_CC2, EXIT2_CHAIN],
    },
    [`GET ${base}/{id}/attachments`]: {
      access: read,
      isolation: [IA_CC1, IA_SCOPE, IA_DRAFT],
      permission: [IA_CC2],
    },
    [`POST ${base}/{id}/attachments`]: {
      access: report,
      isolation: [IA_CC1, IA_SCOPE, IA_DRAFT],
      permission: [IA_CC2],
    },
    [`POST ${base}/{id}/attachments/{attachmentId}/archive`]: {
      access: read,
      isolation: [IA_CC1, IA_SCOPE],
      permission: [IA_CC2],
    },
    [`POST ${base}/{id}/attachments/{attachmentId}/download-link`]: {
      access: read,
      isolation: [IA_CC1, IA_SCOPE, IA_DRAFT],
      permission: [IA_CC2],
    },
  };
}

// -------------------------------------------------------------- the list

const PE = 'people.e2e-spec.ts';
const PE_CC1 = ref(PE, 'CC-1: a user of another tenant gets the answer of an unknown person');
const PE_CC2 = ref(PE, 'CC-2: people routes need people:read or people:manage');
const PE_SCOPE = ref(PE, 'scope: a holder of S1 neither sees nor changes a person of S2');
const PE_SITES = ref(
  PE,
  'a manager of S1 registers a person on S1, numbered by the server, and nowhere else',
);
const PE_OPTIONS = ref(PE, 'the form options follow the scope of people:manage');
const PE_MANAGE_SCOPE = ref(
  PE,
  'a person seen but outside the scope of people:manage cannot be changed',
);

function peopleRoutes(): Record<string, EndpointReview> {
  const read = scoped(PERMISSIONS.PEOPLE_READ);
  const manage = scoped(PERMISSIONS.PEOPLE_MANAGE);
  const base = '/api/v1/people';
  const one = { isolation: [PE_CC1, PE_SCOPE], permission: [PE_CC2] };
  const managed = { ...one, isolation: [...one.isolation, PE_MANAGE_SCOPE] };
  return {
    [`GET ${base}`]: { access: read, ...one },
    [`GET ${base}/options`]: {
      access: manage,
      isolation: [PE_CC1, PE_OPTIONS],
      permission: [PE_CC2],
    },
    [`POST ${base}`]: { access: manage, isolation: [PE_CC1, PE_SITES], permission: [PE_CC2] },
    [`GET ${base}/{id}`]: { access: read, ...one },
    [`PATCH ${base}/{id}`]: { access: manage, ...managed },
    [`POST ${base}/{id}/archive`]: { access: manage, ...managed },
    [`POST ${base}/{id}/restore`]: { access: manage, ...managed },
  };
}

const QU = 'qualifications.e2e-spec.ts';
const QU_CC1 = ref(
  QU,
  'CC-1: a user of another tenant gets the answer of an unknown person or type',
);
const QU_CC2 = ref(
  QU,
  'CC-2: qualification routes need qualification, type or fitness permissions',
);
const QU_SCOPE = ref(
  QU,
  'scope: a holder of S1 neither sees nor changes the qualifications of a person of S2',
);
const QU_TYPES = ref(QU, 'a type code is unique and immutable; an archived type grants nothing');

function qualificationRoutes(): Record<string, EndpointReview> {
  const types = '/api/v1/qualification-types';
  const base = '/api/v1/people/{personId}';
  const typeManaged = {
    access: tenantWide(PERMISSIONS.QUALIFICATION_TYPE_MANAGE),
    isolation: [QU_CC1, QU_TYPES],
    permission: [QU_CC2],
  };
  const person = { isolation: [QU_CC1, QU_SCOPE], permission: [QU_CC2] };
  return {
    [`GET ${types}`]: {
      access: SESSION,
      isolation: [QU_CC1],
      permission: [QU_CC2, SESSION_ONLY],
    },
    [`POST ${types}`]: { ...typeManaged, isolation: [QU_TYPES] },
    [`PATCH ${types}/{id}`]: typeManaged,
    [`POST ${types}/{id}/archive`]: typeManaged,
    [`POST ${types}/{id}/restore`]: typeManaged,
    [`GET ${base}/qualifications`]: { access: scoped(PERMISSIONS.QUALIFICATION_READ), ...person },
    [`POST ${base}/qualifications`]: {
      access: scoped(PERMISSIONS.QUALIFICATION_MANAGE),
      ...person,
    },
    [`POST ${base}/qualifications/{id}/transitions`]: {
      access: scoped(PERMISSIONS.QUALIFICATION_READ),
      ...person,
    },
    [`POST ${base}/qualifications/{id}/proofs`]: {
      access: scoped(PERMISSIONS.QUALIFICATION_MANAGE),
      ...person,
    },
    [`POST ${base}/qualifications/{id}/proofs/{proofId}/download-link`]: {
      access: scoped(PERMISSIONS.QUALIFICATION_READ),
      isolation: [QU_CC1],
      permission: [QU_CC2],
    },
    [`GET ${base}/fitness`]: { access: scoped(PERMISSIONS.FITNESS_READ), ...person },
    [`POST ${base}/fitness`]: { access: scoped(PERMISSIONS.FITNESS_MANAGE), ...person },
  };
}

const TR = 'trainings.e2e-spec.ts';
const TR_CC1 = ref(
  TR,
  'CC-1: a user of another tenant gets the answer of an unknown session or course',
);
const TR_CC2 = ref(TR, 'CC-2: training routes need training or course permissions');
const TR_SCOPE = ref(TR, 'scope: a holder of S1 neither sees nor changes the sessions of S2');
const TR_COURSES = ref(
  TR,
  'a course code is unique and immutable; an archived course is not planned',
);

function trainingRoutes(): Record<string, EndpointReview> {
  const courses = '/api/v1/training-courses';
  const sessions = '/api/v1/training-sessions';
  const courseManaged = {
    access: tenantWide(PERMISSIONS.TRAINING_COURSE_MANAGE),
    isolation: [TR_CC1, TR_COURSES],
    permission: [TR_CC2],
  };
  const session = { isolation: [TR_CC1, TR_SCOPE], permission: [TR_CC2] };
  return {
    [`GET ${courses}`]: {
      access: SESSION,
      isolation: [TR_CC1],
      permission: [TR_CC2, SESSION_ONLY],
    },
    [`POST ${courses}`]: { ...courseManaged, isolation: [TR_CC1, TR_COURSES] },
    [`PATCH ${courses}/{id}`]: courseManaged,
    [`POST ${courses}/{id}/archive`]: courseManaged,
    [`POST ${courses}/{id}/restore`]: courseManaged,
    [`GET ${sessions}`]: { access: scoped(PERMISSIONS.TRAINING_READ), ...session },
    [`GET ${sessions}/options`]: { access: scoped(PERMISSIONS.TRAINING_MANAGE), ...session },
    [`POST ${sessions}`]: { access: scoped(PERMISSIONS.TRAINING_MANAGE), ...session },
    [`GET ${sessions}/{id}`]: { access: scoped(PERMISSIONS.TRAINING_READ), ...session },
    [`PATCH ${sessions}/{id}`]: { access: scoped(PERMISSIONS.TRAINING_MANAGE), ...session },
    [`POST ${sessions}/{id}/transitions`]: {
      access: scoped(PERMISSIONS.TRAINING_READ),
      ...session,
    },
    [`POST ${sessions}/{id}/participants`]: {
      access: scoped(PERMISSIONS.TRAINING_MANAGE),
      ...session,
    },
    [`PATCH ${sessions}/{id}/participants/{participantId}`]: {
      access: scoped(PERMISSIONS.TRAINING_MANAGE),
      ...session,
    },
    [`POST ${sessions}/{id}/participants/{participantId}/remove`]: {
      access: scoped(PERMISSIONS.TRAINING_MANAGE),
      ...session,
    },
    [`GET ${sessions}/{id}/participants/{participantId}/attestation`]: {
      access: scoped(PERMISSIONS.TRAINING_READ),
      ...session,
    },
  };
}

const JSA = 'task-analyses.e2e-spec.ts';
const JSA_CC1 = ref(JSA, 'CC-1: a user of another tenant gets the answer of an unknown analysis');
const JSA_CC2 = ref(
  JSA,
  'CC-2: task analysis routes need task-analysis:read, :manage or :validate',
);
const JSA_SCOPE = ref(JSA, 'scope: a holder of S1 neither sees nor changes an analysis of S2');

function taskAnalysisRoutes(): Record<string, EndpointReview> {
  const base = '/api/v1/task-analyses';
  const review = { isolation: [JSA_CC1, JSA_SCOPE], permission: [JSA_CC2] };
  const read = { access: scoped(PERMISSIONS.TASK_ANALYSIS_READ), ...review };
  const manage = { access: scoped(PERMISSIONS.TASK_ANALYSIS_MANAGE), ...review };
  return {
    [`GET ${base}`]: read,
    [`GET ${base}/options`]: manage,
    [`POST ${base}`]: manage,
    [`GET ${base}/{id}`]: read,
    [`GET ${base}/{id}/history`]: read,
    [`PATCH ${base}/{id}`]: manage,
    [`POST ${base}/{id}/transitions`]: read,
  };
}

const PPE = 'ppe.e2e-spec.ts';
const PPE_CC1 = ref(
  PPE,
  'CC-1: a user of another tenant gets the answer of an unknown issue or article',
);
const PPE_CC2 = ref(PPE, 'CC-2: PPE routes need PPE or catalogue permissions');
const PPE_SCOPE = ref(PPE, 'scope: a holder of S1 neither sees nor changes the issues of S2');
const PPE_ITEMS = ref(
  PPE,
  'an article code is unique and immutable; an archived article is not issued',
);

function ppeRoutes(): Record<string, EndpointReview> {
  const items = '/api/v1/ppe-items';
  const issues = '/api/v1/ppe-issues';
  const itemManaged = {
    access: tenantWide(PERMISSIONS.PPE_ITEM_MANAGE),
    isolation: [PPE_CC1, PPE_ITEMS],
    permission: [PPE_CC2],
  };
  const review = { isolation: [PPE_CC1, PPE_SCOPE], permission: [PPE_CC2] };
  const read = { access: scoped(PERMISSIONS.PPE_READ), ...review };
  const manage = { access: scoped(PERMISSIONS.PPE_MANAGE), ...review };
  return {
    [`GET ${items}`]: {
      access: SESSION,
      isolation: [PPE_CC1],
      permission: [PPE_CC2, SESSION_ONLY],
    },
    [`POST ${items}`]: itemManaged,
    [`PATCH ${items}/{id}`]: itemManaged,
    [`POST ${items}/{id}/archive`]: itemManaged,
    [`POST ${items}/{id}/restore`]: itemManaged,
    [`GET ${issues}`]: read,
    [`GET ${issues}/options`]: manage,
    [`POST ${issues}`]: manage,
    [`GET ${issues}/{id}`]: read,
    [`GET ${issues}/{id}/history`]: read,
    [`POST ${issues}/{id}/transitions`]: read,
  };
}

const EQUIPMENT = 'equipment.e2e-spec.ts';
const EQUIPMENT_CC1 = ref(
  EQUIPMENT,
  'CC-1: a user of another tenant gets the answer of unknown equipment or category',
);
const EQUIPMENT_CC2 = ref(
  EQUIPMENT,
  'CC-2: equipment routes need equipment or category permissions',
);
const EQUIPMENT_SCOPE = ref(
  EQUIPMENT,
  'scope: a holder of S1 neither sees nor changes the equipment of S2',
);
const EQUIPMENT_CATEGORIES = ref(
  EQUIPMENT,
  'a category code is unique; code and kind never change; an archived category registers nothing',
);

const EQUIPMENT_CHECKS = 'equipment-checks.e2e-spec.ts';
const CHECK_CC1 = ref(
  EQUIPMENT_CHECKS,
  'CC-1: a user of another tenant gets the answer of an unknown equipment, plan, check or type',
);
const CHECK_CC2 = ref(
  EQUIPMENT_CHECKS,
  'CC-2: check routes need equipment or check type permissions',
);
const CHECK_SCOPE = ref(
  EQUIPMENT_CHECKS,
  'scope: a holder of S1 neither sees nor changes the checks of S2',
);
const CHECK_TYPES = ref(
  EQUIPMENT_CHECKS,
  'a type code is unique; code and kind never change; an archived type is planned no more',
);
const CHECK_DUE = ref(
  EQUIPMENT_CHECKS,
  'the due list shows overdue checks, or those due within 30 days, mandatory or all',
);

/** Periodic checks of equipment (lot P4-02). */
const EQUIPMENT_CALIBRATIONS = 'equipment-calibrations.e2e-spec.ts';
const CALIBRATION_CC1 = ref(
  EQUIPMENT_CALIBRATIONS,
  'CC-1: a user of another tenant gets the answer of an unknown instrument or calibration',
);
const CALIBRATION_CC2 = ref(
  EQUIPMENT_CALIBRATIONS,
  'CC-2: calibration routes need equipment read or calibrate permissions',
);
const CALIBRATION_SCOPE = ref(
  EQUIPMENT_CALIBRATIONS,
  'scope: a holder of S1 neither sees nor calibrates the instruments of S2',
);
const CALIBRATION_DUE = ref(
  EQUIPMENT_CALIBRATIONS,
  'the due list shows instruments never calibrated, out of tolerance, overdue or due within 30 days',
);

/** Labels of equipment (lot P4-04). */
const EQUIPMENT_LABELS = 'equipment-labels.e2e-spec.ts';
const LABEL_CC1 = ref(
  EQUIPMENT_LABELS,
  'CC-1: a label or equipment of another tenant answers like an unknown one',
);
const LABEL_CC2 = ref(
  EQUIPMENT_LABELS,
  'CC-2: label routes need equipment read or manage permissions',
);
const LABEL_SCOPE = ref(
  EQUIPMENT_LABELS,
  'scope: a holder of S1 neither reads, prints nor regenerates the labels of S2',
);

/** Labels of equipment (lot P4-04): read after signing in only (D-19, option A). */
function equipmentLabelRoutes(): Record<string, EndpointReview> {
  const review = { isolation: [LABEL_CC1, LABEL_SCOPE], permission: [LABEL_CC2] };
  return {
    ['GET /api/v1/equipment-labels/sheet']: {
      access: scoped(PERMISSIONS.EQUIPMENT_READ),
      ...review,
    },
    ['GET /api/v1/equipment-labels/{label}']: exit4({
      access: scoped(PERMISSIONS.EQUIPMENT_READ),
      ...review,
    }),
    ['POST /api/v1/equipment/{id}/label']: exit4({
      access: scoped(PERMISSIONS.EQUIPMENT_MANAGE),
      ...review,
    }),
  };
}

/** Calibrations of measuring instruments (lot P4-03). */
function equipmentCalibrationRoutes(): Record<string, EndpointReview> {
  const base = '/api/v1/equipment';
  const review = {
    isolation: [CALIBRATION_CC1, CALIBRATION_SCOPE],
    permission: [CALIBRATION_CC2],
  };
  const read = { access: scoped(PERMISSIONS.EQUIPMENT_READ), ...review };
  return {
    [`GET ${base}/{id}/calibrations`]: exit4(read),
    [`POST ${base}/{id}/calibrations`]: {
      access: scoped(PERMISSIONS.EQUIPMENT_CALIBRATE),
      ...review,
    },
    [`POST ${base}/{id}/calibrations/{calibrationId}/report/download-link`]: read,
    ['GET /api/v1/equipment-calibrations/due']: {
      access: scoped(PERMISSIONS.EQUIPMENT_READ),
      isolation: [CALIBRATION_CC1, CALIBRATION_SCOPE, CALIBRATION_DUE],
      permission: [CALIBRATION_CC2],
    },
  };
}

function equipmentCheckRoutes(): Record<string, EndpointReview> {
  const types = '/api/v1/equipment-check-types';
  const base = '/api/v1/equipment';
  const typeManaged = {
    access: tenantWide(PERMISSIONS.EQUIPMENT_CHECK_TYPE_MANAGE),
    isolation: [CHECK_CC1, CHECK_TYPES],
    permission: [CHECK_CC2],
  };
  const review = { isolation: [CHECK_CC1, CHECK_SCOPE], permission: [CHECK_CC2] };
  const read = { access: scoped(PERMISSIONS.EQUIPMENT_READ), ...review };
  const manage = { access: scoped(PERMISSIONS.EQUIPMENT_MANAGE), ...review };
  return {
    [`GET ${types}`]: {
      access: SESSION,
      isolation: [CHECK_CC1],
      permission: [CHECK_CC2, SESSION_ONLY],
    },
    [`POST ${types}`]: typeManaged,
    [`PATCH ${types}/{id}`]: typeManaged,
    [`POST ${types}/{id}/archive`]: typeManaged,
    [`POST ${types}/{id}/restore`]: typeManaged,
    [`GET ${base}/{id}/checks`]: exit4(read),
    [`POST ${base}/{id}/check-plans`]: manage,
    [`PATCH ${base}/{id}/check-plans/{planId}`]: manage,
    [`POST ${base}/{id}/check-plans/{planId}/end`]: manage,
    [`POST ${base}/{id}/checks`]: { access: scoped(PERMISSIONS.EQUIPMENT_CHECK), ...review },
    [`POST ${base}/{id}/checks/{checkId}/report/download-link`]: read,
    ['GET /api/v1/equipment-checks/due']: exit4({
      access: scoped(PERMISSIONS.EQUIPMENT_READ),
      isolation: [CHECK_CC1, CHECK_SCOPE, CHECK_DUE],
      permission: [CHECK_CC2],
    }),
  };
}

/** Critical equipment register (lot P4-01). */
function equipmentRoutes(): Record<string, EndpointReview> {
  const categories = '/api/v1/equipment-categories';
  const base = '/api/v1/equipment';
  const categoryManaged = {
    access: tenantWide(PERMISSIONS.EQUIPMENT_CATEGORY_MANAGE),
    isolation: [EQUIPMENT_CC1, EQUIPMENT_CATEGORIES],
    permission: [EQUIPMENT_CC2],
  };
  const review = { isolation: [EQUIPMENT_CC1, EQUIPMENT_SCOPE], permission: [EQUIPMENT_CC2] };
  const read = { access: scoped(PERMISSIONS.EQUIPMENT_READ), ...review };
  const manage = { access: scoped(PERMISSIONS.EQUIPMENT_MANAGE), ...review };
  return {
    [`GET ${categories}`]: {
      access: SESSION,
      isolation: [EQUIPMENT_CC1],
      permission: [EQUIPMENT_CC2, SESSION_ONLY],
    },
    [`POST ${categories}`]: categoryManaged,
    [`PATCH ${categories}/{id}`]: categoryManaged,
    [`POST ${categories}/{id}/archive`]: categoryManaged,
    [`POST ${categories}/{id}/restore`]: categoryManaged,
    [`GET ${base}`]: exit4(read),
    [`GET ${base}/options`]: manage,
    [`POST ${base}`]: manage,
    [`GET ${base}/{id}`]: exit4(read),
    [`PATCH ${base}/{id}`]: exit4(manage),
    [`GET ${base}/{id}/history`]: exit4(read),
    [`POST ${base}/{id}/transitions`]: exit4(read),
  };
}

const WASTE = 'waste.e2e-spec.ts';
const WASTE_CC1 = ref(
  WASTE,
  'CC-1: a user of another tenant gets the answer of an unknown lot or type',
);
const WASTE_CC2 = ref(WASTE, 'CC-2: waste routes need waste or waste type permissions');
const WASTE_SCOPE = ref(
  WASTE,
  'scope: a holder of S1 neither sees, changes nor counts the waste of S2',
);
const WASTE_TYPES = ref(
  WASTE,
  'a type code is unique; code, unit and hazard never change; routes are edited; an archived type takes no lot',
);

/** Waste types and register of produced lots (lot P4-05). */
function wasteRoutes(): Record<string, EndpointReview> {
  const types = '/api/v1/waste-types';
  const base = '/api/v1/waste-lots';
  const typeManaged = {
    access: tenantWide(PERMISSIONS.WASTE_TYPE_MANAGE),
    isolation: [WASTE_CC1, WASTE_TYPES],
    permission: [WASTE_CC2],
  };
  const review = { isolation: [WASTE_CC1, WASTE_SCOPE], permission: [WASTE_CC2] };
  const read = { access: scoped(PERMISSIONS.WASTE_READ), ...review };
  const manage = { access: scoped(PERMISSIONS.WASTE_MANAGE), ...review };
  return {
    [`GET ${types}`]: {
      access: SESSION,
      isolation: [WASTE_CC1],
      permission: [WASTE_CC2, SESSION_ONLY],
    },
    [`POST ${types}`]: typeManaged,
    [`PATCH ${types}/{id}`]: typeManaged,
    [`POST ${types}/{id}/archive`]: typeManaged,
    [`POST ${types}/{id}/restore`]: typeManaged,
    [`GET ${base}`]: exit4(read),
    [`GET ${base}/options`]: manage,
    [`GET ${base}/stock`]: read,
    [`POST ${base}`]: manage,
    [`GET ${base}/{id}`]: exit4(read),
    [`PATCH ${base}/{id}`]: manage,
    [`GET ${base}/{id}/history`]: read,
    [`POST ${base}/{id}/transitions`]: read,
    ...wasteManifestRoutes(),
  };
}

const WASTE_MANIFESTS = 'waste-manifests.e2e-spec.ts';
const MANIFEST_CC1 = ref(
  WASTE_MANIFESTS,
  'CC-1: a user of another tenant gets the answer of an unknown manifest',
);
const MANIFEST_CC2 = ref(
  WASTE_MANIFESTS,
  'CC-2: manifest routes need waste permissions; a reader changes nothing',
);
const MANIFEST_SCOPE = ref(
  WASTE_MANIFESTS,
  'scope: a holder of S1 neither sees nor changes the manifests of S2',
);

/** Waste removals and their manifests (lot P4-06). */
function wasteManifestRoutes(): Record<string, EndpointReview> {
  const base = '/api/v1/waste-manifests';
  const review = { isolation: [MANIFEST_CC1, MANIFEST_SCOPE], permission: [MANIFEST_CC2] };
  const read = { access: scoped(PERMISSIONS.WASTE_READ), ...review };
  const manage = { access: scoped(PERMISSIONS.WASTE_MANAGE), ...review };
  return {
    [`GET ${base}`]: exit4(read),
    [`GET ${base}/options`]: manage,
    [`POST ${base}`]: manage,
    [`GET ${base}/{id}`]: exit4(read),
    [`GET ${base}/{id}/history`]: exit4(read),
    [`GET ${base}/{id}/pdf`]: exit4(read),
    [`PATCH ${base}/{id}`]: manage,
    [`PUT ${base}/{id}/lots`]: manage,
    [`PUT ${base}/{id}/receipt`]: manage,
    [`POST ${base}/{id}/transitions`]: exit4(read),
    [`POST ${base}/{id}/receipt-files`]: manage,
    [`POST ${base}/{id}/receipt-files/{fileId}/download-link`]: exit4(read),
  };
}

const SPILLS = 'spills.e2e-spec.ts';
const SPILL_CC1 = ref(SPILLS, 'CC-1: a user of another tenant gets the answer of an unknown spill');
const SPILL_CC2 = ref(SPILLS, 'CC-2: spill routes need spill permissions');
const SPILL_SCOPE = ref(SPILLS, 'scope: a holder of S1 neither sees nor changes the spills of S2');

/** Spills, their response steps and photos (lot P4-07). */
function spillRoutes(): Record<string, EndpointReview> {
  const base = '/api/v1/spills';
  const review = { isolation: [SPILL_CC1, SPILL_SCOPE], permission: [SPILL_CC2] };
  const read = { access: scoped(PERMISSIONS.SPILL_READ), ...review };
  const report = { access: scoped(PERMISSIONS.SPILL_REPORT), ...review };
  const manage = { access: scoped(PERMISSIONS.SPILL_MANAGE), ...review };
  return {
    [`GET ${base}`]: read,
    [`GET ${base}/options`]: report,
    [`POST ${base}`]: report,
    [`GET ${base}/{id}`]: read,
    [`GET ${base}/{id}/history`]: read,
    [`GET ${base}/{id}/pdf`]: read,
    [`PATCH ${base}/{id}`]: manage,
    [`POST ${base}/{id}/transitions`]: read,
    [`GET ${base}/{id}/photos`]: read,
    [`POST ${base}/{id}/photos`]: read,
    [`POST ${base}/{id}/photos/{photoId}/archive`]: read,
    [`POST ${base}/{id}/photos/{photoId}/download-link`]: read,
  };
}

const EMISSIONS = 'emissions.e2e-spec.ts';
const EMISSION_CC1 = ref(
  EMISSIONS,
  'CC-1: a user of another tenant gets the answer of an unknown emission record',
);
const EMISSION_CC2 = ref(EMISSIONS, 'CC-2: emission routes need emission permissions');
const EMISSION_SCOPE = ref(
  EMISSIONS,
  'scope: a holder of S1 neither sees nor changes the emissions of S2',
);
const EMISSION_PARAMETERS = ref(
  EMISSIONS,
  'a parameter code is unique; code and unit never change; an archived parameter takes nothing',
);

/** Emission parameters, points, dated limits and readings (lot P4-08). */
function emissionRoutes(): Record<string, EndpointReview> {
  const parameters = '/api/v1/emission-parameters';
  const points = '/api/v1/emission-points';
  const readings = '/api/v1/emission-readings';
  const parameterManaged = {
    access: tenantWide(PERMISSIONS.EMISSION_PARAMETER_MANAGE),
    isolation: [EMISSION_CC1, EMISSION_PARAMETERS],
    permission: [EMISSION_CC2],
  };
  const review = { isolation: [EMISSION_CC1, EMISSION_SCOPE], permission: [EMISSION_CC2] };
  const read = { access: scoped(PERMISSIONS.EMISSION_READ), ...review };
  const record = { access: scoped(PERMISSIONS.EMISSION_RECORD), ...review };
  const manage = { access: scoped(PERMISSIONS.EMISSION_MANAGE), ...review };
  return {
    [`GET ${parameters}`]: {
      access: SESSION,
      isolation: [EMISSION_CC1],
      permission: [EMISSION_CC2, SESSION_ONLY],
    },
    [`POST ${parameters}`]: parameterManaged,
    [`PATCH ${parameters}/{id}`]: parameterManaged,
    [`POST ${parameters}/{id}/archive`]: parameterManaged,
    [`POST ${parameters}/{id}/restore`]: parameterManaged,
    [`GET ${points}`]: exit4(read),
    [`GET ${points}/options`]: manage,
    [`POST ${points}`]: manage,
    [`GET ${points}/{id}`]: exit4(read),
    [`GET ${points}/{id}/history`]: read,
    [`PATCH ${points}/{id}`]: manage,
    [`POST ${points}/{id}/archive`]: manage,
    [`POST ${points}/{id}/restore`]: manage,
    [`POST ${points}/{id}/limits`]: exit4(manage),
    [`GET ${readings}`]: exit4(read),
    [`GET ${readings}/options`]: record,
    [`POST ${readings}`]: record,
    [`GET ${readings}/{id}`]: exit4(read),
    [`POST ${readings}/{id}/report/download-link`]: read,
  };
}

const CONSUMPTIONS = 'consumptions.e2e-spec.ts';
const CONSUMPTION_CC1 = ref(
  CONSUMPTIONS,
  'CC-1: a user of another tenant neither sees nor changes the consumptions of tenant A',
);
const CONSUMPTION_CC2 = ref(CONSUMPTIONS, 'CC-2: consumption routes need consumption permissions');
const CONSUMPTION_SCOPE = ref(
  CONSUMPTIONS,
  'scope: a holder of S1 neither sees nor enters nor imports the consumptions of S2',
);
const CONSUMPTION_ITEMS = ref(
  CONSUMPTIONS,
  'an item code is unique; code and unit never change; an archived item takes no new cell',
);

/** Consumption items and monthly cells per site (lot P4-09). */
function consumptionRoutes(): Record<string, EndpointReview> {
  const items = '/api/v1/consumption-items';
  const cells = '/api/v1/consumptions';
  const itemManaged = {
    access: tenantWide(PERMISSIONS.CONSUMPTION_ITEM_MANAGE),
    isolation: [CONSUMPTION_CC1, CONSUMPTION_ITEMS],
    permission: [CONSUMPTION_CC2],
  };
  const review = { isolation: [CONSUMPTION_CC1, CONSUMPTION_SCOPE], permission: [CONSUMPTION_CC2] };
  return {
    [`GET ${items}`]: {
      access: SESSION,
      isolation: [CONSUMPTION_CC1],
      permission: [CONSUMPTION_CC2, SESSION_ONLY],
    },
    [`POST ${items}`]: itemManaged,
    [`PATCH ${items}/{id}`]: itemManaged,
    [`POST ${items}/{id}/archive`]: itemManaged,
    [`POST ${items}/{id}/restore`]: itemManaged,
    [`GET ${cells}`]: { access: scoped(PERMISSIONS.CONSUMPTION_READ), ...review },
    [`PUT ${cells}/entries`]: { access: scoped(PERMISSIONS.CONSUMPTION_MANAGE), ...review },
    [`POST ${cells}/import`]: { access: scoped(PERMISSIONS.CONSUMPTION_MANAGE), ...review },
    [`POST ${cells}/validations`]: { access: scoped(PERMISSIONS.CONSUMPTION_VALIDATE), ...review },
  };
}

const CONTRACTORS = 'contractors.e2e-spec.ts';
const CONTRACTOR_CC1 = ref(
  CONTRACTORS,
  'CC-1: a user of another tenant gets the answer of an unknown contractor',
);
const CONTRACTOR_CC2 = ref(
  CONTRACTORS,
  'CC-2: contractor routes need contractor permissions on the whole tenant',
);
const CONTRACTOR_SCOPE = ref(
  CONTRACTORS,
  'scope: the register is managed on the whole tenant only; a site role opens nothing',
);
const CONTRACTOR_HOURS_SCOPE = ref(
  CONTRACTORS,
  'a month still to come, a contractor rejected, and the scope of the site',
);

/** Circuit and distribution of documents (lot P3-13). */
function documentCircuitRoutes(): Record<string, EndpointReview> {
  const base = '/api/v1/documents';
  const review = { isolation: [CIRCUIT_CC1, CIRCUIT_SCOPE], permission: [CIRCUIT_CC2] };
  const read = { access: scoped(PERMISSIONS.DOCUMENT_READ), ...review };
  const manage = { access: scoped(PERMISSIONS.DOCUMENT_MANAGE), ...review };
  return {
    [`GET ${base}/reading-list`]: read,
    [`POST ${base}/{id}/versions/{versionId}/transitions`]: read,
    [`GET ${base}/{id}/history`]: read,
    [`POST ${base}/{id}/acknowledgements`]: read,
    [`GET ${base}/{id}/candidates`]: manage,
    [`GET ${base}/{id}/recipients`]: manage,
    [`POST ${base}/{id}/recipients`]: manage,
    [`POST ${base}/{id}/recipients/{userId}/remove`]: manage,
  };
}

function contractorRoutes(): Record<string, EndpointReview> {
  const base = '/api/v1/contractors';
  const review = {
    isolation: [CONTRACTOR_CC1, CONTRACTOR_SCOPE],
    permission: [CONTRACTOR_CC2],
  };
  const read = { access: tenantWide(PERMISSIONS.CONTRACTOR_READ), ...review };
  const manage = { access: tenantWide(PERMISSIONS.CONTRACTOR_MANAGE), ...review };
  const hours = {
    isolation: [CONTRACTOR_CC1, CONTRACTOR_HOURS_SCOPE],
    permission: [CONTRACTOR_CC2],
  };
  return {
    [`GET ${base}`]: read,
    [`GET ${base}/options`]: {
      access: SESSION,
      isolation: [CONTRACTOR_CC1],
      permission: [
        ref(
          CONTRACTORS,
          'options: the contractors for whoever attaches workers or enters hours, nothing otherwise',
        ),
        SESSION_ONLY,
      ],
    },
    [`POST ${base}`]: manage,
    [`GET ${base}/{id}`]: read,
    [`PATCH ${base}/{id}`]: manage,
    [`POST ${base}/{id}/transitions`]: read,
    [`GET ${base}/{id}/history`]: read,
    [`POST ${base}/{id}/documents`]: manage,
    [`PATCH ${base}/{id}/documents/{documentId}`]: manage,
    [`POST ${base}/{id}/documents/{documentId}/withdraw`]: manage,
    [`POST ${base}/{id}/documents/{documentId}/files`]: manage,
    [`POST ${base}/{id}/documents/{documentId}/files/{fileId}/download-link`]: read,
    'GET /api/v1/worked-hours/contractors': {
      access: scoped(PERMISSIONS.WORKED_HOURS_READ),
      ...hours,
    },
    'PUT /api/v1/worked-hours/contractor-entries': {
      access: scoped(PERMISSIONS.WORKED_HOURS_MANAGE),
      ...hours,
    },
  };
}

export const ENDPOINT_REVIEW: Readonly<Record<string, EndpointReview>> = {
  'GET /api/v1/health/live': {
    access: PUBLIC,
    isolation: { none: 'aucune donnée de tenant' },
    permission: [PUBLIC_LIST],
  },
  'GET /api/v1/health/ready': {
    access: PUBLIC,
    isolation: { none: 'aucune donnée de tenant' },
    permission: [PUBLIC_LIST],
  },

  // Authentication and own account.
  'POST /api/v1/auth/login': {
    access: PUBLIC,
    isolation: [
      SAME_ADDRESS_LOGIN,
      ref(
        'auth.e2e-spec.ts',
        'answers identically for an unknown organisation, an unknown account and a wrong password',
      ),
    ],
    permission: [PUBLIC_LIST],
  },
  'POST /api/v1/auth/refresh': {
    access: PUBLIC,
    isolation: [
      ref(
        'auth.e2e-spec.ts',
        'CC-1: a refresh token of tenant A presented as tenant B is refused, and A is unaffected',
      ),
    ],
    permission: [PUBLIC_LIST],
  },
  'POST /api/v1/auth/logout': {
    access: PUBLIC,
    isolation: [
      ref(
        'auth.e2e-spec.ts',
        'ends the session: cookie cleared, refresh and access token refused, event recorded',
      ),
      ref('auth.e2e-spec.ts', 'does not end the other sessions of the user'),
    ],
    permission: [PUBLIC_LIST],
  },
  'GET /api/v1/auth/me': {
    access: SESSION,
    isolation: [ref('auth.e2e-spec.ts', 'CC-1: a token of tenant B only ever yields data of B')],
    permission: [PUBLIC_LIST, SESSION_ONLY],
  },
  'PATCH /api/v1/auth/me': {
    access: SESSION,
    isolation: [
      ref(
        'profile.e2e-spec.ts',
        'CC-1: only ever changes the caller — never a user of the same tenant, nor of another tenant',
      ),
    ],
    permission: [ref('profile.e2e-spec.ts', 'CC-2: refused without a valid session'), SESSION_ONLY],
  },
  'POST /api/v1/auth/password': {
    access: SESSION,
    isolation: [
      ref(
        'phase1-exit.e2e-spec.ts',
        "changing one's password changes the caller only, not the same address in B",
      ),
    ],
    permission: [USERS_CC2, SESSION_ONLY],
  },
  'POST /api/v1/auth/activate': {
    access: PUBLIC,
    isolation: [
      ref('users.e2e-spec.ts', 'every unusable link gets the same answer'),
      SAME_ADDRESS_RESET,
    ],
    permission: [PUBLIC_LIST],
  },
  'POST /api/v1/auth/password/forgot': {
    access: PUBLIC,
    isolation: [SAME_ADDRESS_RESET],
    permission: [PUBLIC_LIST],
  },
  'POST /api/v1/auth/password/reset': {
    access: PUBLIC,
    isolation: [
      SAME_ADDRESS_RESET,
      ref('users.e2e-spec.ts', 'every unusable link gets the same answer'),
    ],
    permission: [PUBLIC_LIST],
  },

  // Field devices (lot P5-01, ADR 0011).
  'POST /api/v1/auth/device/login': {
    access: PUBLIC,
    isolation: [
      ref(
        DEVICES,
        'device login answers identically for an unknown organisation, an unknown account and a wrong password',
      ),
      ref(
        DEVICES,
        'the same device id under another account or another tenant gives the same device_conflict',
      ),
    ],
    permission: [PUBLIC_LIST],
  },
  'POST /api/v1/auth/device/refresh': {
    access: PUBLIC,
    isolation: [
      ref(
        DEVICES,
        'a device refresh rotates the token; replaying a used token later revokes the session and is audited',
      ),
      ref(
        DEVICES,
        'a browser token is refused by the device refresh, and a device token by the browser refresh',
      ),
    ],
    permission: [PUBLIC_LIST],
  },
  'POST /api/v1/auth/device/logout': {
    access: PUBLIC,
    isolation: [
      ref(DEVICES, 'a device logout ends that session only; the device stays registered'),
      ref(
        DEVICES,
        'a browser token is refused by the device refresh, and a device token by the browser refresh',
      ),
    ],
    permission: [PUBLIC_LIST],
  },
  'GET /api/v1/devices/mine': {
    access: SESSION,
    isolation: [DEVICES_MINE, DEVICES_CC1],
    permission: [DEVICES_CC2, SESSION_ONLY],
  },
  'POST /api/v1/devices/mine/{id}/revoke': {
    access: SESSION,
    isolation: [DEVICES_MINE],
    permission: [DEVICES_CC2, SESSION_ONLY],
  },
  'GET /api/v1/devices': {
    access: tenantWide(PERMISSIONS.DEVICE_MANAGE),
    isolation: [DEVICES_CC1],
    permission: [DEVICES_CC2],
  },
  'GET /api/v1/devices/{id}': {
    access: tenantWide(PERMISSIONS.DEVICE_MANAGE),
    isolation: [DEVICES_CC1],
    permission: [DEVICES_CC2],
  },
  'POST /api/v1/devices/{id}/revoke': {
    access: tenantWide(PERMISSIONS.DEVICE_MANAGE),
    isolation: [DEVICES_CC1],
    permission: [DEVICES_CC2],
  },
  'GET /api/v1/sync-receipts': {
    access: tenantWide(PERMISSIONS.SYNC_LOG_READ),
    isolation: [SYNC_CC1],
    permission: [SYNC_CC2, SYNC_SCOPE],
  },
  'GET /api/v1/sync-receipts/export': {
    access: tenantWide(PERMISSIONS.SYNC_LOG_EXPORT),
    isolation: [SYNC_CC1],
    permission: [
      SYNC_CC2,
      SYNC_SCOPE,
      ref(SYNC, 'the export holds the rows of the list, is audited, and needs sync-log:export'),
    ],
  },

  // Offline packs per site (lot P5-03, ADR 0012 § 3).
  'GET /api/v1/offline/sites': {
    access: SESSION,
    isolation: [
      ref(OFFLINE, 'CC-1: a user of tenant B is offered the sites of tenant B only'),
      ref(
        OFFLINE,
        'scope: a holder on one site is offered that site only; a tenant-wide holder every active site',
      ),
    ],
    permission: [
      ref(
        OFFLINE,
        'CC-2: without any permission of the pack the list is empty; without a session, 401',
      ),
    ],
  },
  'GET /api/v1/offline/sites/{siteId}/pack': {
    access: SESSION,
    isolation: [
      ref(OFFLINE, 'CC-1: a site of tenant A answers tenant B as an unknown site'),
      ref(
        OFFLINE,
        'scope: a holder of S2 gets the pack of S2 only, and S1 answers as an unknown site',
      ),
    ],
    permission: [
      ref(
        OFFLINE,
        'CC-2: a section whose permission is not held on the site is null; with none, the site answers 404',
      ),
      SESSION_ONLY,
    ],
  },

  // Users and roles.
  'GET /api/v1/users': {
    access: tenantWide(PERMISSIONS.USER_READ),
    isolation: [RBAC_LISTS],
    permission: [RBAC_CC2],
  },
  'GET /api/v1/users/{userId}': {
    access: tenantWide(PERMISSIONS.USER_READ),
    isolation: [USERS_CC1],
    permission: [USERS_CC2],
  },
  'POST /api/v1/users/invitations': {
    access: tenantWide(PERMISSIONS.USER_MANAGE),
    isolation: [
      ref(
        'users.e2e-spec.ts',
        'the same e-mail is refused twice in a tenant, accepted in another tenant',
      ),
    ],
    permission: [USERS_CC2],
  },
  'POST /api/v1/users/{userId}/invitation': {
    access: tenantWide(PERMISSIONS.USER_MANAGE),
    isolation: [USERS_CC1],
    permission: [USERS_CC2],
  },
  'POST /api/v1/users/{userId}/password-reset': {
    access: tenantWide(PERMISSIONS.USER_MANAGE),
    isolation: [USERS_CC1],
    permission: [USERS_CC2],
  },
  'POST /api/v1/users/{userId}/disable': {
    access: tenantWide(PERMISSIONS.USER_MANAGE),
    isolation: [USERS_CC1],
    permission: [USERS_CC2],
  },
  'POST /api/v1/users/{userId}/enable': {
    access: tenantWide(PERMISSIONS.USER_MANAGE),
    isolation: [USERS_CC1],
    permission: [USERS_CC2],
  },
  'POST /api/v1/users/{userId}/role-assignments': {
    access: scoped(PERMISSIONS.ROLE_ASSIGN),
    isolation: [
      RBAC_COMBINE,
      ref(
        'access-scope.e2e-spec.ts',
        'cannot assign outside their scope: another site, the company above, the whole tenant',
      ),
    ],
    permission: [RBAC_CC2],
  },
  'DELETE /api/v1/users/{userId}/role-assignments/{assignmentId}': {
    access: scoped(PERMISSIONS.ROLE_ASSIGN),
    isolation: [
      RBAC_COMBINE,
      ref(
        'access-scope.e2e-spec.ts',
        'cannot assign to themselves, and cannot withdraw an assignment made outside their scope',
      ),
    ],
    permission: [RBAC_CC2],
  },
  'GET /api/v1/roles': {
    access: tenantWide(PERMISSIONS.ROLE_READ),
    isolation: [RBAC_LISTS],
    permission: [RBAC_CC2],
  },
  'GET /api/v1/roles/{id}': {
    access: tenantWide(PERMISSIONS.ROLE_READ),
    isolation: [RBAC_ROLE],
    permission: [RBAC_CC2],
  },
  'POST /api/v1/roles': {
    access: tenantWide(PERMISSIONS.ROLE_MANAGE),
    isolation: [
      ref(
        'rbac.e2e-spec.ts',
        'refuses two roles with the same name in a tenant, but allows the same name in another tenant',
      ),
    ],
    permission: [RBAC_CC2],
  },
  'PATCH /api/v1/roles/{id}': {
    access: tenantWide(PERMISSIONS.ROLE_MANAGE),
    isolation: [RBAC_ROLE],
    permission: [RBAC_CC2],
  },
  'DELETE /api/v1/roles/{id}': {
    access: tenantWide(PERMISSIONS.ROLE_MANAGE),
    isolation: [RBAC_ROLE],
    permission: [RBAC_CC2],
  },
  'GET /api/v1/audit-events': {
    access: tenantWide(PERMISSIONS.AUDIT_LOG_READ),
    isolation: [
      RBAC_LISTS,
      ref(
        'rbac.e2e-spec.ts',
        'returns the most recent events first, with the actor, and never another tenant',
      ),
    ],
    permission: [RBAC_CC2],
  },

  // Files.
  'GET /api/v1/files/policy': {
    access: tenantWide(PERMISSIONS.FILE_UPLOAD),
    isolation: { none: 'configuration du serveur, identique pour tous les tenants' },
    permission: [FILES_CC2],
  },
  'POST /api/v1/files': {
    access: tenantWide(PERMISSIONS.FILE_UPLOAD),
    isolation: [
      ref(
        'files.e2e-spec.ts',
        'stores a PDF: type recognised from the content, hash, server-chosen key',
      ),
      FILES_CC1_LIST,
    ],
    permission: [FILES_CC2],
  },
  'GET /api/v1/files': {
    access: tenantWide(PERMISSIONS.FILE_READ),
    isolation: [FILES_CC1_LIST],
    permission: [FILES_CC2],
  },
  'GET /api/v1/files/{id}': {
    access: tenantWide(PERMISSIONS.FILE_READ),
    isolation: [FILES_CC1_ONE],
    permission: [FILES_CC2],
  },
  'POST /api/v1/files/{id}/download-link': {
    access: tenantWide(PERMISSIONS.FILE_READ),
    isolation: [FILES_CC1_ONE],
    permission: [FILES_CC2],
  },
  'GET /api/v1/files/content/{token}': {
    access: PUBLIC,
    isolation: [
      ref(
        'files.e2e-spec.ts',
        'refuses a forged or altered link with the answer given to an unknown one',
      ),
    ],
    permission: [
      PUBLIC_LIST,
      ref(
        'files.e2e-spec.ts',
        'goes through a short-lived signed link, issued after the permission check',
      ),
    ],
  },

  // Organisation.
  ...organizationRoutes('companies'),
  ...organizationRoutes('sites'),
  ...organizationRoutes('departments'),

  // Documents.
  'GET /api/v1/documents': {
    access: scoped(PERMISSIONS.DOCUMENT_READ),
    isolation: [DOCS_CC1, DOCS_SCOPE, E2E_LISTS],
    permission: [DOCS_CC2],
  },
  'GET /api/v1/documents/{id}': {
    access: scoped(PERMISSIONS.DOCUMENT_READ),
    isolation: [DOCS_CC1, DOCS_SCOPE, E2E_HIDDEN],
    permission: [DOCS_CC2],
  },
  'POST /api/v1/documents': {
    access: scoped(PERMISSIONS.DOCUMENT_MANAGE),
    isolation: [DOCS_CREATE, DOCS_SCOPE, E2E_WRITES],
    permission: [DOCS_CC2],
  },
  'GET /api/v1/documents/{id}/versions': {
    access: scoped(PERMISSIONS.DOCUMENT_READ),
    isolation: [DOCS_CC1, DOCS_SCOPE],
    permission: [DOCS_CC2],
  },
  'POST /api/v1/documents/{id}/versions': {
    access: scoped(PERMISSIONS.DOCUMENT_MANAGE),
    isolation: [DOCS_CC1, DOCS_SCOPE],
    permission: [DOCS_CC2],
  },
  'POST /api/v1/documents/{id}/versions/{versionId}/download-link': {
    access: scoped(PERMISSIONS.DOCUMENT_READ),
    isolation: [DOCS_CC1, DOCS_SCOPE],
    permission: [DOCS_CC2],
  },
  'POST /api/v1/documents/{id}/archive': {
    access: scoped(PERMISSIONS.DOCUMENT_MANAGE),
    isolation: [DOCS_CC1, DOCS_SCOPE, E2E_WRITES],
    permission: [DOCS_CC2],
  },
  'POST /api/v1/documents/{id}/restore': {
    access: scoped(PERMISSIONS.DOCUMENT_MANAGE),
    isolation: [DOCS_CC1, DOCS_SCOPE],
    permission: [DOCS_CC2],
  },
  ...documentCircuitRoutes(),

  // Incident classification (P2-01).
  ...incidentClassificationRoutes(),
  ...incidentRoutes(),
  ...investigationRoutes(),
  ...capaRoutes(),
  ...riskMatrixRoutes(),
  ...riskRoutes(),
  ...checklistRoutes(),
  ...inspectionRoutes(),
  ...exportRoutes(),
  ...pdfRoutes(),
  ...workedHoursRoutes(),
  ...kpiRoutes(),
  ...dashboardRoutes(),
  ...peopleRoutes(),
  ...qualificationRoutes(),
  ...trainingRoutes(),
  ...taskAnalysisRoutes(),
  ...ppeRoutes(),
  ...contractorRoutes(),
  ...permitTypeRoutes(),
  ...permitRoutes(),
  ...permitZoneRoutes(),
  ...auditRoutes(),
  ...complianceRoutes(),
  ...equipmentRoutes(),
  ...equipmentCheckRoutes(),
  ...equipmentCalibrationRoutes(),
  ...equipmentLabelRoutes(),
  ...wasteRoutes(),
  ...spillRoutes(),
  ...emissionRoutes(),
  ...consumptionRoutes(),
};

const ACCESS_LABEL: Record<Access['kind'], string> = {
  public: 'publique',
  session: 'session (filtré par le service)',
  permission: '',
};

function accessLabel(access: Access): string {
  if (access.kind !== 'permission') return ACCESS_LABEL[access.kind];
  return `\`${access.permission}\`${access.scoped ? ' (périmètre)' : ' (tout le tenant)'}`;
}

const cell = (refs: readonly TestRef[]) =>
  refs.map((item) => `\`${item.file.replace('.e2e-spec.ts', '')}\` › ${item.test}`).join('<br>');

/** Markdown table of the review, as written in docs/REVUE-ISOLATION.md. */
export function renderReviewTable(): string {
  const rows = Object.entries(ENDPOINT_REVIEW).map(([route, review]) => {
    const isolation =
      'none' in review.isolation ? `sans objet : ${review.isolation.none}` : cell(review.isolation);
    return `| \`${route.replace('/api/v1', '')}\` | ${accessLabel(review.access)} | ${isolation} | ${cell(review.permission)} |`;
  });
  return [
    '| Route | Accès | Isolation (CC-1, périmètre) | Permission (CC-2) |',
    '| --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}
