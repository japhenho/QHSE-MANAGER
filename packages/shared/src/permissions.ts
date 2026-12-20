import { z } from 'zod';

/**
 * Permission catalogue: the complete list of what a role can allow, as `resource:action`.
 *
 * A permission exists here only when a delivered feature checks it. Roles are data
 * (each tenant composes its own, one per job position); permissions are code.
 */
export const PERMISSIONS = {
  ROLE_READ: 'role:read',
  ROLE_MANAGE: 'role:manage',
  ROLE_ASSIGN: 'role:assign',
  USER_READ: 'user:read',
  USER_MANAGE: 'user:manage',
  AUDIT_LOG_READ: 'audit-log:read',
  DEVICE_MANAGE: 'device:manage',
  SYNC_LOG_READ: 'sync-log:read',
  SYNC_LOG_EXPORT: 'sync-log:export',
  ORGANIZATION_READ: 'organization:read',
  ORGANIZATION_MANAGE: 'organization:manage',
  FILE_READ: 'file:read',
  FILE_UPLOAD: 'file:upload',
  DOCUMENT_READ: 'document:read',
  DOCUMENT_MANAGE: 'document:manage',
  DOCUMENT_APPROVE: 'document:approve',
  INCIDENT_CLASSIFICATION_READ: 'incident-classification:read',
  INCIDENT_CLASSIFICATION_MANAGE: 'incident-classification:manage',
  INCIDENT_READ: 'incident:read',
  INCIDENT_REPORT: 'incident:report',
  INCIDENT_QUALIFY: 'incident:qualify',
  INCIDENT_CLOSE: 'incident:close',
  INCIDENT_REOPEN: 'incident:reopen',
  INCIDENT_EXPORT: 'incident:export',
  INVESTIGATION_MANAGE: 'investigation:manage',
  INVESTIGATION_APPROVE: 'investigation:approve',
  CAPA_READ: 'capa:read',
  CAPA_MANAGE: 'capa:manage',
  CAPA_VERIFY: 'capa:verify',
  CAPA_CLOSE: 'capa:close',
  CAPA_REOPEN: 'capa:reopen',
  CAPA_EXPORT: 'capa:export',
  RISK_MATRIX_READ: 'risk-matrix:read',
  RISK_MATRIX_MANAGE: 'risk-matrix:manage',
  RISK_READ: 'risk:read',
  RISK_MANAGE: 'risk:manage',
  RISK_VALIDATE: 'risk:validate',
  RISK_EXPORT: 'risk:export',
  CHECKLIST_READ: 'checklist:read',
  CHECKLIST_MANAGE: 'checklist:manage',
  INSPECTION_READ: 'inspection:read',
  INSPECTION_MANAGE: 'inspection:manage',
  INSPECTION_PERFORM: 'inspection:perform',
  INSPECTION_EXPORT: 'inspection:export',
  WORKED_HOURS_READ: 'worked-hours:read',
  WORKED_HOURS_MANAGE: 'worked-hours:manage',
  WORKED_HOURS_VALIDATE: 'worked-hours:validate',
  KPI_READ: 'kpi:read',
  KPI_MANAGE: 'kpi:manage',
  PEOPLE_READ: 'people:read',
  PEOPLE_MANAGE: 'people:manage',
  QUALIFICATION_READ: 'qualification:read',
  QUALIFICATION_MANAGE: 'qualification:manage',
  QUALIFICATION_TYPE_MANAGE: 'qualification-type:manage',
  FITNESS_READ: 'fitness:read',
  FITNESS_MANAGE: 'fitness:manage',
  TRAINING_READ: 'training:read',
  TRAINING_MANAGE: 'training:manage',
  TRAINING_VALIDATE: 'training:validate',
  TRAINING_COURSE_MANAGE: 'training-course:manage',
  TASK_ANALYSIS_READ: 'task-analysis:read',
  TASK_ANALYSIS_MANAGE: 'task-analysis:manage',
  TASK_ANALYSIS_VALIDATE: 'task-analysis:validate',
  PPE_READ: 'ppe:read',
  PPE_MANAGE: 'ppe:manage',
  PPE_ITEM_MANAGE: 'ppe-item:manage',
  PERMIT_TYPE_READ: 'permit-type:read',
  PERMIT_TYPE_MANAGE: 'permit-type:manage',
  PERMIT_APPROVE: 'permit:approve',
  PERMIT_READ: 'permit:read',
  PERMIT_MANAGE: 'permit:manage',
  PERMIT_LOCKOUT: 'permit:lockout',
  PERMIT_SIMOPS: 'permit:simops',
  PERMIT_ZONE_MANAGE: 'permit-zone:manage',
  AUDIT_READ: 'audit:read',
  AUDIT_MANAGE: 'audit:manage',
  AUDIT_PERFORM: 'audit:perform',
  COMPLIANCE_READ: 'compliance:read',
  COMPLIANCE_ASSESS: 'compliance:assess',
  COMPLIANCE_FRAMEWORK_MANAGE: 'compliance-framework:manage',
  CONTRACTOR_READ: 'contractor:read',
  CONTRACTOR_MANAGE: 'contractor:manage',
  CONTRACTOR_QUALIFY: 'contractor:qualify',
  EQUIPMENT_READ: 'equipment:read',
  EQUIPMENT_MANAGE: 'equipment:manage',
  EQUIPMENT_CATEGORY_MANAGE: 'equipment-category:manage',
  EQUIPMENT_CHECK: 'equipment:check',
  EQUIPMENT_CHECK_TYPE_MANAGE: 'equipment-check-type:manage',
  EQUIPMENT_CALIBRATE: 'equipment:calibrate',
  WASTE_READ: 'waste:read',
  WASTE_MANAGE: 'waste:manage',
  WASTE_TYPE_MANAGE: 'waste-type:manage',
  SPILL_READ: 'spill:read',
  SPILL_REPORT: 'spill:report',
  SPILL_MANAGE: 'spill:manage',
  EMISSION_READ: 'emission:read',
  EMISSION_RECORD: 'emission:record',
  EMISSION_MANAGE: 'emission:manage',
  EMISSION_PARAMETER_MANAGE: 'emission-parameter:manage',
  CONSUMPTION_READ: 'consumption:read',
  CONSUMPTION_MANAGE: 'consumption:manage',
  CONSUMPTION_VALIDATE: 'consumption:validate',
  CONSUMPTION_ITEM_MANAGE: 'consumption-item:manage',
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const PERMISSION_KEYS = Object.freeze(
  Object.values(PERMISSIONS),
) as readonly PermissionKey[];

export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === 'string' && (PERMISSION_KEYS as readonly string[]).includes(value);
}

export const permissionKeySchema = z.enum(
  PERMISSION_KEYS as unknown as [PermissionKey, ...PermissionKey[]],
);

/** Permissions grouped by resource, in display order (role editor). */
export const PERMISSION_GROUPS: readonly {
  resource: string;
  permissions: readonly PermissionKey[];
}[] = [
  {
    resource: 'role',
    permissions: [PERMISSIONS.ROLE_READ, PERMISSIONS.ROLE_MANAGE, PERMISSIONS.ROLE_ASSIGN],
  },
  { resource: 'user', permissions: [PERMISSIONS.USER_READ, PERMISSIONS.USER_MANAGE] },
  { resource: 'audit-log', permissions: [PERMISSIONS.AUDIT_LOG_READ] },
  { resource: 'device', permissions: [PERMISSIONS.DEVICE_MANAGE] },
  { resource: 'sync-log', permissions: [PERMISSIONS.SYNC_LOG_READ, PERMISSIONS.SYNC_LOG_EXPORT] },
  {
    resource: 'organization',
    permissions: [PERMISSIONS.ORGANIZATION_READ, PERMISSIONS.ORGANIZATION_MANAGE],
  },
  { resource: 'file', permissions: [PERMISSIONS.FILE_READ, PERMISSIONS.FILE_UPLOAD] },
  {
    resource: 'document',
    permissions: [
      PERMISSIONS.DOCUMENT_READ,
      PERMISSIONS.DOCUMENT_MANAGE,
      PERMISSIONS.DOCUMENT_APPROVE,
    ],
  },
  {
    resource: 'incident-classification',
    permissions: [
      PERMISSIONS.INCIDENT_CLASSIFICATION_READ,
      PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE,
    ],
  },
  {
    resource: 'incident',
    permissions: [
      PERMISSIONS.INCIDENT_READ,
      PERMISSIONS.INCIDENT_REPORT,
      PERMISSIONS.INCIDENT_QUALIFY,
      PERMISSIONS.INCIDENT_CLOSE,
      PERMISSIONS.INCIDENT_REOPEN,
      PERMISSIONS.INCIDENT_EXPORT,
    ],
  },
  {
    resource: 'investigation',
    permissions: [PERMISSIONS.INVESTIGATION_MANAGE, PERMISSIONS.INVESTIGATION_APPROVE],
  },
  {
    resource: 'capa',
    permissions: [
      PERMISSIONS.CAPA_READ,
      PERMISSIONS.CAPA_MANAGE,
      PERMISSIONS.CAPA_VERIFY,
      PERMISSIONS.CAPA_CLOSE,
      PERMISSIONS.CAPA_REOPEN,
      PERMISSIONS.CAPA_EXPORT,
    ],
  },
  {
    resource: 'risk-matrix',
    permissions: [PERMISSIONS.RISK_MATRIX_READ, PERMISSIONS.RISK_MATRIX_MANAGE],
  },
  {
    resource: 'risk',
    permissions: [
      PERMISSIONS.RISK_READ,
      PERMISSIONS.RISK_MANAGE,
      PERMISSIONS.RISK_VALIDATE,
      PERMISSIONS.RISK_EXPORT,
    ],
  },
  {
    resource: 'checklist',
    permissions: [PERMISSIONS.CHECKLIST_READ, PERMISSIONS.CHECKLIST_MANAGE],
  },
  {
    resource: 'inspection',
    permissions: [
      PERMISSIONS.INSPECTION_READ,
      PERMISSIONS.INSPECTION_MANAGE,
      PERMISSIONS.INSPECTION_PERFORM,
      PERMISSIONS.INSPECTION_EXPORT,
    ],
  },
  {
    resource: 'worked-hours',
    permissions: [
      PERMISSIONS.WORKED_HOURS_READ,
      PERMISSIONS.WORKED_HOURS_MANAGE,
      PERMISSIONS.WORKED_HOURS_VALIDATE,
    ],
  },
  {
    resource: 'kpi',
    permissions: [PERMISSIONS.KPI_READ, PERMISSIONS.KPI_MANAGE],
  },
  {
    resource: 'people',
    permissions: [PERMISSIONS.PEOPLE_READ, PERMISSIONS.PEOPLE_MANAGE],
  },
  {
    resource: 'qualification',
    permissions: [
      PERMISSIONS.QUALIFICATION_READ,
      PERMISSIONS.QUALIFICATION_MANAGE,
      PERMISSIONS.QUALIFICATION_TYPE_MANAGE,
    ],
  },
  { resource: 'fitness', permissions: [PERMISSIONS.FITNESS_READ, PERMISSIONS.FITNESS_MANAGE] },
  {
    resource: 'training',
    permissions: [
      PERMISSIONS.TRAINING_READ,
      PERMISSIONS.TRAINING_MANAGE,
      PERMISSIONS.TRAINING_VALIDATE,
      PERMISSIONS.TRAINING_COURSE_MANAGE,
    ],
  },
  {
    resource: 'task-analysis',
    permissions: [
      PERMISSIONS.TASK_ANALYSIS_READ,
      PERMISSIONS.TASK_ANALYSIS_MANAGE,
      PERMISSIONS.TASK_ANALYSIS_VALIDATE,
    ],
  },
  {
    resource: 'ppe',
    permissions: [PERMISSIONS.PPE_READ, PERMISSIONS.PPE_MANAGE, PERMISSIONS.PPE_ITEM_MANAGE],
  },
  {
    resource: 'permits',
    permissions: [
      PERMISSIONS.PERMIT_TYPE_READ,
      PERMISSIONS.PERMIT_TYPE_MANAGE,
      PERMISSIONS.PERMIT_APPROVE,
      PERMISSIONS.PERMIT_READ,
      PERMISSIONS.PERMIT_MANAGE,
      PERMISSIONS.PERMIT_LOCKOUT,
      PERMISSIONS.PERMIT_SIMOPS,
      PERMISSIONS.PERMIT_ZONE_MANAGE,
    ],
  },
  {
    resource: 'audit',
    permissions: [PERMISSIONS.AUDIT_READ, PERMISSIONS.AUDIT_MANAGE, PERMISSIONS.AUDIT_PERFORM],
  },
  {
    resource: 'compliance',
    permissions: [
      PERMISSIONS.COMPLIANCE_READ,
      PERMISSIONS.COMPLIANCE_ASSESS,
      PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE,
    ],
  },
  {
    resource: 'contractors',
    permissions: [
      PERMISSIONS.CONTRACTOR_READ,
      PERMISSIONS.CONTRACTOR_MANAGE,
      PERMISSIONS.CONTRACTOR_QUALIFY,
    ],
  },
  {
    resource: 'equipment',
    permissions: [
      PERMISSIONS.EQUIPMENT_READ,
      PERMISSIONS.EQUIPMENT_MANAGE,
      PERMISSIONS.EQUIPMENT_CATEGORY_MANAGE,
      PERMISSIONS.EQUIPMENT_CHECK,
      PERMISSIONS.EQUIPMENT_CHECK_TYPE_MANAGE,
      PERMISSIONS.EQUIPMENT_CALIBRATE,
    ],
  },
  {
    resource: 'waste',
    permissions: [PERMISSIONS.WASTE_READ, PERMISSIONS.WASTE_MANAGE, PERMISSIONS.WASTE_TYPE_MANAGE],
  },
  {
    resource: 'spill',
    permissions: [PERMISSIONS.SPILL_READ, PERMISSIONS.SPILL_REPORT, PERMISSIONS.SPILL_MANAGE],
  },
  {
    resource: 'emission',
    permissions: [
      PERMISSIONS.EMISSION_READ,
      PERMISSIONS.EMISSION_RECORD,
      PERMISSIONS.EMISSION_MANAGE,
      PERMISSIONS.EMISSION_PARAMETER_MANAGE,
    ],
  },
  {
    resource: 'consumption',
    permissions: [
      PERMISSIONS.CONSUMPTION_READ,
      PERMISSIONS.CONSUMPTION_MANAGE,
      PERMISSIONS.CONSUMPTION_VALIDATE,
      PERMISSIONS.CONSUMPTION_ITEM_MANAGE,
    ],
  },
];

/** Stable keys of the roles installed with every tenant. */
export const REFERENCE_ROLE_KEYS = ['administrator', 'qhse-manager', 'auditor'] as const;
export type ReferenceRoleKey = (typeof REFERENCE_ROLE_KEYS)[number];

/**
 * Roles installed when a tenant is created. The administrator holds every permission,
 * present and future, and cannot be modified. The others are ordinary roles the tenant
 * may edit or delete. Names are in French (default language); the web application
 * translates them from `key`.
 */
export const REFERENCE_ROLES: readonly {
  key: ReferenceRoleKey;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: readonly PermissionKey[];
}[] = [
  {
    key: 'administrator',
    name: 'Administrateur',
    description: 'Tous les droits. Crée les rôles de chaque poste et les attribue.',
    isSystem: true,
    permissions: PERMISSION_KEYS,
  },
  {
    key: 'qhse-manager',
    name: 'Responsable QHSE',
    description:
      'Consulte l’organisation, les utilisateurs, les rôles, les documents et le journal d’audit ; vérifie et approuve les versions de documents qui lui sont soumises ; configure la classification des incidents ; consulte, déclare, qualifie et clôture les incidents ; ouvre et approuve les enquêtes ; crée, affecte et suit les actions correctives et préventives, vérifie leur efficacité et les clôture ; configure les matrices de risques ; tient le registre des risques et valide leurs évaluations ; conçoit et publie les modèles de checklists ; planifie, réalise et clôture les inspections ; exporte les listes d’incidents, d’actions, de risques et d’inspections ; saisit, importe et valide les heures travaillées ; configure les indicateurs et consulte leurs résultats ; tient le registre des intervenants ; configure les types d’habilitation, attribue et retire les habilitations (sans accès au statut d’aptitude) ; tient le catalogue des formations, planifie et valide les sessions ; rédige et valide les analyses de tâche ; tient le catalogue des EPI, enregistre les dotations, les retours et les pertes ; configure les types de permis de travail ; demande, approuve, active, suspend, prolonge et clôture les permis de travail ; pose, vérifie et retire les points de consignation ; tient les zones de travail et décide de la coactivité des permis ; programme, réalise et clôture les audits internes ; configure les référentiels de conformité et tient le registre de conformité des sites ; tient le registre des sous-traitants et leur préqualification ; configure les catégories d’équipement et tient le registre des équipements critiques, configure les types de contrôle, planifie et enregistre les contrôles, étalonne les instruments de mesure ; configure les types de déchets et tient le registre des déchets produits.',
    isSystem: false,
    permissions: [
      PERMISSIONS.ROLE_READ,
      PERMISSIONS.USER_READ,
      PERMISSIONS.AUDIT_LOG_READ,
      PERMISSIONS.ORGANIZATION_READ,
      PERMISSIONS.DOCUMENT_READ,
      PERMISSIONS.DOCUMENT_APPROVE,
      PERMISSIONS.INCIDENT_CLASSIFICATION_READ,
      PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE,
      PERMISSIONS.INCIDENT_READ,
      PERMISSIONS.INCIDENT_REPORT,
      PERMISSIONS.INCIDENT_QUALIFY,
      PERMISSIONS.INCIDENT_CLOSE,
      PERMISSIONS.INCIDENT_EXPORT,
      PERMISSIONS.INVESTIGATION_MANAGE,
      PERMISSIONS.INVESTIGATION_APPROVE,
      PERMISSIONS.CAPA_READ,
      PERMISSIONS.CAPA_MANAGE,
      PERMISSIONS.CAPA_VERIFY,
      PERMISSIONS.CAPA_CLOSE,
      PERMISSIONS.CAPA_EXPORT,
      PERMISSIONS.RISK_MATRIX_READ,
      PERMISSIONS.RISK_MATRIX_MANAGE,
      PERMISSIONS.RISK_READ,
      PERMISSIONS.RISK_MANAGE,
      PERMISSIONS.RISK_VALIDATE,
      PERMISSIONS.RISK_EXPORT,
      PERMISSIONS.CHECKLIST_READ,
      PERMISSIONS.CHECKLIST_MANAGE,
      PERMISSIONS.INSPECTION_READ,
      PERMISSIONS.INSPECTION_MANAGE,
      PERMISSIONS.INSPECTION_PERFORM,
      PERMISSIONS.INSPECTION_EXPORT,
      PERMISSIONS.WORKED_HOURS_READ,
      PERMISSIONS.WORKED_HOURS_MANAGE,
      PERMISSIONS.WORKED_HOURS_VALIDATE,
      PERMISSIONS.KPI_READ,
      PERMISSIONS.KPI_MANAGE,
      PERMISSIONS.PEOPLE_READ,
      PERMISSIONS.PEOPLE_MANAGE,
      PERMISSIONS.QUALIFICATION_READ,
      PERMISSIONS.QUALIFICATION_MANAGE,
      PERMISSIONS.QUALIFICATION_TYPE_MANAGE,
      PERMISSIONS.TRAINING_READ,
      PERMISSIONS.TRAINING_MANAGE,
      PERMISSIONS.TRAINING_VALIDATE,
      PERMISSIONS.TRAINING_COURSE_MANAGE,
      PERMISSIONS.TASK_ANALYSIS_READ,
      PERMISSIONS.TASK_ANALYSIS_MANAGE,
      PERMISSIONS.TASK_ANALYSIS_VALIDATE,
      PERMISSIONS.PPE_READ,
      PERMISSIONS.PPE_MANAGE,
      PERMISSIONS.PPE_ITEM_MANAGE,
      PERMISSIONS.PERMIT_TYPE_READ,
      PERMISSIONS.PERMIT_TYPE_MANAGE,
      PERMISSIONS.PERMIT_APPROVE,
      PERMISSIONS.PERMIT_READ,
      PERMISSIONS.PERMIT_MANAGE,
      PERMISSIONS.PERMIT_LOCKOUT,
      PERMISSIONS.PERMIT_SIMOPS,
      PERMISSIONS.PERMIT_ZONE_MANAGE,
      PERMISSIONS.AUDIT_READ,
      PERMISSIONS.AUDIT_MANAGE,
      PERMISSIONS.AUDIT_PERFORM,
      PERMISSIONS.COMPLIANCE_READ,
      PERMISSIONS.COMPLIANCE_ASSESS,
      PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE,
      PERMISSIONS.CONTRACTOR_READ,
      PERMISSIONS.CONTRACTOR_MANAGE,
      PERMISSIONS.CONTRACTOR_QUALIFY,
      PERMISSIONS.EQUIPMENT_READ,
      PERMISSIONS.EQUIPMENT_MANAGE,
      PERMISSIONS.EQUIPMENT_CATEGORY_MANAGE,
      PERMISSIONS.EQUIPMENT_CHECK,
      PERMISSIONS.EQUIPMENT_CHECK_TYPE_MANAGE,
      PERMISSIONS.EQUIPMENT_CALIBRATE,
      PERMISSIONS.WASTE_READ,
      PERMISSIONS.WASTE_MANAGE,
      PERMISSIONS.WASTE_TYPE_MANAGE,
      PERMISSIONS.SPILL_READ,
      PERMISSIONS.SPILL_REPORT,
      PERMISSIONS.SPILL_MANAGE,
      PERMISSIONS.EMISSION_READ,
      PERMISSIONS.EMISSION_RECORD,
      PERMISSIONS.EMISSION_MANAGE,
      PERMISSIONS.EMISSION_PARAMETER_MANAGE,
      PERMISSIONS.CONSUMPTION_READ,
      PERMISSIONS.CONSUMPTION_MANAGE,
      PERMISSIONS.CONSUMPTION_VALIDATE,
      PERMISSIONS.CONSUMPTION_ITEM_MANAGE,
    ],
  },
  {
    key: 'auditor',
    name: 'Auditeur',
    description: 'Consulte le journal d’audit.',
    isSystem: false,
    permissions: [PERMISSIONS.AUDIT_LOG_READ],
  },
];
