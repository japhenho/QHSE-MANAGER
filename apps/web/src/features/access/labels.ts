import type { AccessErrorReason, PermissionKey } from '@qhse/shared';
import type { TFunction } from 'i18next';
import { isApiRequestError } from '../../lib/api';
import { describeError } from '../../lib/errors';

/** Translation key of every permission. Adding a permission without a label is a compile error. */
export const PERMISSION_LABELS = {
  'role:read': 'access.permissions.role_read',
  'role:manage': 'access.permissions.role_manage',
  'role:assign': 'access.permissions.role_assign',
  'user:read': 'access.permissions.user_read',
  'user:manage': 'access.permissions.user_manage',
  'audit-log:read': 'access.permissions.audit_log_read',
  'device:manage': 'access.permissions.device_manage',
  'sync-log:read': 'access.permissions.sync_log_read',
  'sync-log:export': 'access.permissions.sync_log_export',
  'organization:read': 'access.permissions.organization_read',
  'organization:manage': 'access.permissions.organization_manage',
  'file:read': 'access.permissions.file_read',
  'file:upload': 'access.permissions.file_upload',
  'document:read': 'access.permissions.document_read',
  'document:manage': 'access.permissions.document_manage',
  'document:approve': 'access.permissions.document_approve',
  'incident-classification:read': 'access.permissions.incident_classification_read',
  'incident-classification:manage': 'access.permissions.incident_classification_manage',
  'incident:read': 'access.permissions.incident_read',
  'incident:report': 'access.permissions.incident_report',
  'incident:qualify': 'access.permissions.incident_qualify',
  'incident:close': 'access.permissions.incident_close',
  'incident:reopen': 'access.permissions.incident_reopen',
  'incident:export': 'access.permissions.incident_export',
  'investigation:manage': 'access.permissions.investigation_manage',
  'investigation:approve': 'access.permissions.investigation_approve',
  'capa:read': 'access.permissions.capa_read',
  'capa:manage': 'access.permissions.capa_manage',
  'capa:verify': 'access.permissions.capa_verify',
  'capa:close': 'access.permissions.capa_close',
  'capa:reopen': 'access.permissions.capa_reopen',
  'capa:export': 'access.permissions.capa_export',
  'risk-matrix:read': 'access.permissions.risk_matrix_read',
  'risk-matrix:manage': 'access.permissions.risk_matrix_manage',
  'risk:read': 'access.permissions.risk_read',
  'risk:manage': 'access.permissions.risk_manage',
  'risk:validate': 'access.permissions.risk_validate',
  'risk:export': 'access.permissions.risk_export',
  'checklist:read': 'access.permissions.checklist_read',
  'checklist:manage': 'access.permissions.checklist_manage',
  'inspection:read': 'access.permissions.inspection_read',
  'inspection:manage': 'access.permissions.inspection_manage',
  'inspection:perform': 'access.permissions.inspection_perform',
  'inspection:export': 'access.permissions.inspection_export',
  'audit:read': 'access.permissions.audit_read',
  'audit:manage': 'access.permissions.audit_manage',
  'audit:perform': 'access.permissions.audit_perform',
  'compliance:read': 'access.permissions.compliance_read',
  'compliance:assess': 'access.permissions.compliance_assess',
  'compliance-framework:manage': 'access.permissions.compliance_framework_manage',
  'kpi:read': 'access.permissions.kpi_read',
  'kpi:manage': 'access.permissions.kpi_manage',
  'worked-hours:read': 'access.permissions.worked_hours_read',
  'worked-hours:manage': 'access.permissions.worked_hours_manage',
  'worked-hours:validate': 'access.permissions.worked_hours_validate',
  'people:read': 'access.permissions.people_read',
  'people:manage': 'access.permissions.people_manage',
  'qualification:read': 'access.permissions.qualification_read',
  'qualification:manage': 'access.permissions.qualification_manage',
  'qualification-type:manage': 'access.permissions.qualification_type_manage',
  'fitness:read': 'access.permissions.fitness_read',
  'fitness:manage': 'access.permissions.fitness_manage',
  'training:read': 'access.permissions.training_read',
  'training:manage': 'access.permissions.training_manage',
  'training:validate': 'access.permissions.training_validate',
  'training-course:manage': 'access.permissions.training_course_manage',
  'task-analysis:read': 'access.permissions.task_analysis_read',
  'task-analysis:manage': 'access.permissions.task_analysis_manage',
  'task-analysis:validate': 'access.permissions.task_analysis_validate',
  'ppe:read': 'access.permissions.ppe_read',
  'ppe:manage': 'access.permissions.ppe_manage',
  'ppe-item:manage': 'access.permissions.ppe_item_manage',
  'equipment:read': 'access.permissions.equipment_read',
  'equipment:manage': 'access.permissions.equipment_manage',
  'equipment:check': 'access.permissions.equipment_check',
  'equipment-category:manage': 'access.permissions.equipment_category_manage',
  'equipment-check-type:manage': 'access.permissions.equipment_check_type_manage',
  'equipment:calibrate': 'access.permissions.equipment_calibrate',
  'waste:read': 'access.permissions.waste_read',
  'waste:manage': 'access.permissions.waste_manage',
  'waste-type:manage': 'access.permissions.waste_type_manage',
  'spill:read': 'access.permissions.spill_read',
  'spill:report': 'access.permissions.spill_report',
  'spill:manage': 'access.permissions.spill_manage',
  'emission:read': 'access.permissions.emission_read',
  'emission:record': 'access.permissions.emission_record',
  'emission:manage': 'access.permissions.emission_manage',
  'emission-parameter:manage': 'access.permissions.emission_parameter_manage',
  'consumption:read': 'access.permissions.consumption_read',
  'consumption:manage': 'access.permissions.consumption_manage',
  'consumption:validate': 'access.permissions.consumption_validate',
  'consumption-item:manage': 'access.permissions.consumption_item_manage',
  'contractor:read': 'access.permissions.contractor_read',
  'contractor:manage': 'access.permissions.contractor_manage',
  'contractor:qualify': 'access.permissions.contractor_qualify',
  'permit-type:read': 'access.permissions.permit_type_read',
  'permit-type:manage': 'access.permissions.permit_type_manage',
  'permit:approve': 'access.permissions.permit_approve',
  'permit:read': 'access.permissions.permit_read',
  'permit:manage': 'access.permissions.permit_manage',
  'permit:lockout': 'access.permissions.permit_lockout',
  'permit:simops': 'access.permissions.permit_simops',
  'permit-zone:manage': 'access.permissions.permit_zone_manage',
} as const satisfies Record<PermissionKey, string>;

export const GROUP_LABELS = {
  role: 'access.groups.role',
  user: 'access.groups.user',
  'audit-log': 'access.groups.audit_log',
  device: 'access.groups.device',
  'sync-log': 'access.groups.sync_log',
  organization: 'access.groups.organization',
  file: 'access.groups.file',
  document: 'access.groups.document',
  'incident-classification': 'access.groups.incident_classification',
  incident: 'access.groups.incident',
  investigation: 'access.groups.investigation',
  capa: 'access.groups.capa',
  'risk-matrix': 'access.groups.risk_matrix',
  risk: 'access.groups.risk',
  checklist: 'access.groups.checklist',
  inspection: 'access.groups.inspection',
  audit: 'access.groups.audit',
  compliance: 'access.groups.compliance',
  kpi: 'access.groups.kpi',
  'worked-hours': 'access.groups.worked_hours',
  people: 'access.groups.people',
  qualification: 'access.groups.qualification',
  fitness: 'access.groups.fitness',
  training: 'access.groups.training',
  'task-analysis': 'access.groups.task_analysis',
  ppe: 'access.groups.ppe',
  equipment: 'access.groups.equipment',
  waste: 'access.groups.waste',
  spill: 'access.groups.spill',
  emission: 'access.groups.emission',
  consumption: 'access.groups.consumption',
  contractors: 'access.groups.contractors',
  permits: 'access.groups.permits',
} as const;

const REFERENCE_ROLE_LABELS = {
  administrator: 'access.referenceRoles.administrator',
  'qhse-manager': 'access.referenceRoles.qhse_manager',
  auditor: 'access.referenceRoles.auditor',
} as const;

const REASON_LABELS = {
  missing_permissions: 'access.errors.missing_permissions',
  system_role: 'access.errors.system_role',
  stale_version: 'access.errors.stale_version',
  role_in_use: 'access.errors.role_in_use',
  self_assignment: 'access.errors.self_assignment',
  last_administrator: 'access.errors.last_administrator',
  role_name_taken: 'access.errors.role_name_taken',
  outside_scope: 'access.errors.outside_scope',
} as const satisfies Record<AccessErrorReason, string>;

/** Reference roles are shown in the user's language; roles created by the tenant keep their name. */
export function roleLabel(
  role: { name: string; referenceKey: string | null },
  t: TFunction,
): string {
  const key = role.referenceKey as keyof typeof REFERENCE_ROLE_LABELS | null;
  return key && key in REFERENCE_ROLE_LABELS ? t(REFERENCE_ROLE_LABELS[key]) : role.name;
}

/** Translated explanation of a failed access-management request. */
export function describeAccessError(error: unknown, t: TFunction): string {
  if (isApiRequestError(error) && error.kind === 'http') {
    const reason = (error.apiError?.details as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === 'string' && reason in REASON_LABELS) {
      return t(REASON_LABELS[reason as AccessErrorReason]);
    }
    if (error.status === 403) return t('access.errors.forbidden');
    if (error.status === 404) return t('access.errors.notFound');
    if (error.status !== undefined && error.status >= 500) return t('errors.server');
    return t('errors.client');
  }
  return describeError(error, t);
}
