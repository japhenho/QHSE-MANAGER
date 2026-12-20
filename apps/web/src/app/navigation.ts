import { PERMISSIONS, type PermissionKey } from '@qhse/shared';
import {
  ActivityIcon,
  AlertTriangleIcon,
  BookIcon,
  BuildingIcon,
  CalendarIcon,
  ClipboardCheckIcon,
  ChartIcon,
  ClockIcon,
  GraduationCapIcon,
  GridIcon,
  TargetIcon,
  FileIcon,
  HomeIcon,
  type IconComponent,
  KeyIcon,
  ListChecksIcon,
  ScanCheckIcon,
  ScrollIcon,
  SearchIcon,
  TagIcon,
  UsersIcon,
  IdCardIcon,
  ShieldCheckIcon,
  StepsIcon,
  HardHatIcon,
  PermitIcon,
  RecycleIcon,
  RefreshIcon,
  WrenchIcon,
} from '../components/ui';
import type { Translation } from '../i18n/locales';

/**
 * Route paths of the application. Always reference these constants instead of
 * writing a path string in a component.
 */
export const ROUTES = {
  home: '/',
  login: '/login',
  activate: '/activate',
  resetPassword: '/reset-password',
  forgotPassword: '/forgot-password',
  account: '/account',
  systemStatus: '/system-status',
  /** Development builds only (component catalogue). */
  designSystem: '/design-system',
  organization: '/organization',
  companies: '/organization/companies',
  companyNew: '/organization/companies/new',
  company: '/organization/companies/:id',
  sites: '/organization/sites',
  siteNew: '/organization/sites/new',
  site: '/organization/sites/:id',
  departments: '/organization/departments',
  departmentNew: '/organization/departments/new',
  department: '/organization/departments/:id',
  roles: '/roles',
  roleNew: '/roles/new',
  role: '/roles/:id',
  users: '/users',
  auditLog: '/audit-log',
  devices: '/devices',
  syncLog: '/sync-log',
  files: '/files',
  documents: '/documents',
  documentNew: '/documents/new',
  documentReading: '/documents/reading',
  document: '/documents/:id',
  incidents: '/incidents',
  incidentNew: '/incidents/new',
  incident: '/incidents/:id',
  investigations: '/investigations',
  investigation: '/investigations/:id',
  capa: '/capa',
  capaNew: '/capa/new',
  capaAction: '/capa/:id',
  risks: '/risks',
  riskNew: '/risks/new',
  risk: '/risks/:id',
  riskAssessment: '/risks/:id/assessments/:assessmentId',
  riskMatrices: '/risk-matrices',
  riskMatrix: '/risk-matrices/:id',
  riskMatrixVersion: '/risk-matrices/:id/versions/:versionId',
  checklists: '/checklists',
  checklist: '/checklists/:id',
  checklistVersion: '/checklists/:id/versions/:versionId',
  inspections: '/inspections',
  inspection: '/inspections/:id',
  audits: '/audits',
  audit: '/audits/:id',
  compliance: '/compliance',
  complianceFrameworks: '/compliance-frameworks',
  complianceFramework: '/compliance-frameworks/:id',
  complianceVersion: '/compliance-frameworks/:id/versions/:versionId',
  workedHours: '/worked-hours',
  people: '/people',
  personNew: '/people/new',
  person: '/people/:id',
  qualificationTypes: '/qualification-types',
  trainingCourses: '/training-courses',
  trainingSessions: '/training-sessions',
  trainingSession: '/training-sessions/:id',
  taskAnalyses: '/task-analyses',
  taskAnalysis: '/task-analyses/:id',
  ppeItems: '/ppe-items',
  ppeIssues: '/ppe-issues',
  ppeIssue: '/ppe-issues/:id',
  equipment: '/equipment',
  equipmentItem: '/equipment/:id',
  equipmentCategories: '/equipment-categories',
  equipmentChecksDue: '/equipment-checks',
  equipmentCheckTypes: '/equipment-check-types',
  equipmentCalibrationsDue: '/equipment-calibrations',
  /** Where the QR code of an equipment label leads (`EQUIPMENT_LABEL_ROUTE`). */
  equipmentLabel: '/e/:label',
  waste: '/waste',
  wasteLot: '/waste/:id',
  wasteTypes: '/waste-types',
  wasteManifests: '/waste-manifests',
  wasteManifest: '/waste-manifests/:id',
  spills: '/spills',
  spill: '/spills/:id',
  emissionParameters: '/emission-parameters',
  consumptions: '/consumptions',
  consumptionItems: '/consumption-items',
  emissionPoints: '/emission-points',
  emissionPoint: '/emission-points/:id',
  emissionReadings: '/emission-readings',
  emissionReading: '/emission-readings/:id',
  contractors: '/contractors',
  contractor: '/contractors/:id',
  permitTypes: '/permit-types',
  permitZones: '/permit-zones',
  permitType: '/permit-types/:id',
  permitTypeVersion: '/permit-types/:id/versions/:versionId',
  permits: '/permits',
  permit: '/permits/:id',
  kpi: '/kpi',
  kpiDefinitions: '/kpi/definitions',
  kpiDefinitionNew: '/kpi/definitions/new',
  kpiDefinition: '/kpi/definitions/:id',
  kpiRecords: '/kpi/records',
  incidentClassification: '/incident-classification',
  incidentClassificationNew: '/incident-classification/new',
  incidentClassificationValue: '/incident-classification/:id',
} as const;

export type RoutePath = (typeof ROUTES)[keyof typeof ROUTES];

/** Navigation labels live under the `nav.*` translation keys, minus the chrome strings. */
type NavLabelKey = `nav.${Exclude<keyof Translation['nav'], 'label' | 'openMenu' | 'closeMenu'>}`;

export interface NavItem {
  /** Stable identifier (analytics, tests, future permission checks). */
  readonly id: string;
  readonly path: RoutePath;
  /** Translation key of the label — never a literal string. */
  readonly labelKey: NavLabelKey;
  readonly icon: IconComponent;
  /** Match the path exactly (needed for `/`, which prefixes every other path). */
  readonly end?: boolean;
  /**
   * Permission needed to see the entry. Hiding a menu is a courtesy to the user: the
   * server alone decides what is allowed.
   */
  readonly permission?: PermissionKey;
  /** True when holding the permission on any scope (a site, a department…) is enough. */
  readonly anyScope?: boolean;
}

/** Path of one document's page. */
export function documentPath(id: string): string {
  return ROUTES.document.replace(':id', id);
}

/** Path of one incident's page. */
export function incidentPath(id: string): string {
  return ROUTES.incident.replace(':id', id);
}

/** Path of one investigation's page. */
export function investigationPath(id: string): string {
  return ROUTES.investigation.replace(':id', id);
}

/** Path of a person's page in the register of people. */
export function personPath(id: string): string {
  return ROUTES.person.replace(':id', id);
}

/** Path of a training session's page. */
export function trainingSessionPath(id: string): string {
  return ROUTES.trainingSession.replace(':id', id);
}

/** Path of a task analysis' page. */
export function taskAnalysisPath(id: string): string {
  return ROUTES.taskAnalysis.replace(':id', id);
}

/** Path of a waste lot's page. */
export function wasteLotPath(id: string): string {
  return ROUTES.wasteLot.replace(':id', id);
}

/** Path of a spill's page. */
export function spillPath(id: string): string {
  return ROUTES.spill.replace(':id', id);
}

/** Path of the creation of an action from a spill. */
export function capaFromSpillPath(spillId: string): string {
  return `${ROUTES.capaNew}?${new URLSearchParams({ spillId }).toString()}`;
}

/** Path of an emission point's page. */
export function emissionPointPath(id: string): string {
  return ROUTES.emissionPoint.replace(':id', id);
}

/** Path of an emission reading's page. */
export function emissionReadingPath(id: string): string {
  return ROUTES.emissionReading.replace(':id', id);
}

/** Path of the readings of one emission point. */
export function emissionReadingsOfPointPath(pointId: string): string {
  return `${ROUTES.emissionReadings}?${new URLSearchParams({ pointId }).toString()}`;
}

/** Path of the creation of an action from an emission reading that exceeded its limit. */
export function capaFromEmissionReadingPath(emissionReadingId: string): string {
  return `${ROUTES.capaNew}?${new URLSearchParams({ emissionReadingId }).toString()}`;
}

/** Path of a waste removal manifest's page. */
export function wasteManifestPath(id: string): string {
  return ROUTES.wasteManifest.replace(':id', id);
}

/** Path of a piece of equipment's page. */
export function equipmentPath(id: string): string {
  return ROUTES.equipmentItem.replace(':id', id);
}

/** Path of a PPE issue's page. */
export function ppeIssuePath(id: string): string {
  return ROUTES.ppeIssue.replace(':id', id);
}

/** Path of a contractor's page. */
export function contractorPath(id: string): string {
  return ROUTES.contractor.replace(':id', id);
}

/** Path of a permit type's page. */
export function permitTypePath(id: string): string {
  return ROUTES.permitType.replace(':id', id);
}

/** Path of a version of a permit type. */
export function permitTypeVersionPath(typeId: string, versionId: string): string {
  return ROUTES.permitTypeVersion.replace(':id', typeId).replace(':versionId', versionId);
}

/** Path of a work permit's page. */
export function permitPath(id: string): string {
  return ROUTES.permit.replace(':id', id);
}

/** Path of a risk's page. */
export function riskPath(id: string): string {
  return ROUTES.risk.replace(':id', id);
}

/** Path of an assessment of a risk. */
export function riskAssessmentPath(riskId: string, assessmentId: string): string {
  return ROUTES.riskAssessment.replace(':id', riskId).replace(':assessmentId', assessmentId);
}

/** Path of the creation of an action from a risk. */
export function capaFromRiskPath(riskId: string): string {
  return `${ROUTES.capaNew}?${new URLSearchParams({ riskId }).toString()}`;
}

/** Path of a risk matrix's page. */
export function riskMatrixPath(id: string): string {
  return ROUTES.riskMatrix.replace(':id', id);
}

/** Path of a version of a risk matrix. */
export function riskMatrixVersionPath(matrixId: string, versionId: string): string {
  return ROUTES.riskMatrixVersion.replace(':id', matrixId).replace(':versionId', versionId);
}

/** Path of a checklist template's page. */
export function checklistPath(id: string): string {
  return ROUTES.checklist.replace(':id', id);
}

/** Path of a version of a checklist template. */
export function checklistVersionPath(checklistId: string, versionId: string): string {
  return ROUTES.checklistVersion.replace(':id', checklistId).replace(':versionId', versionId);
}

/** Path of an indicator's definition page. */
export function kpiDefinitionPath(id: string): string {
  return ROUTES.kpiDefinition.replace(':id', id);
}

/** Path of the records counted by a measure of an indicator over a period. */
export function kpiRecordsPath(filters: {
  definitionId: string;
  from: string;
  to: string;
  siteId?: string;
  measure?: 'numerator' | 'denominator';
}): string {
  const query = new URLSearchParams({
    definitionId: filters.definitionId,
    from: filters.from,
    to: filters.to,
  });
  if (filters.siteId) query.set('siteId', filters.siteId);
  if (filters.measure && filters.measure !== 'numerator') query.set('measure', filters.measure);
  return `${ROUTES.kpiRecords}?${query.toString()}`;
}

/** Path of one inspection's page. */
export function inspectionPath(id: string): string {
  return ROUTES.inspection.replace(':id', id);
}

/** Path of a compliance framework's page. */
export function complianceFrameworkPath(id: string): string {
  return ROUTES.complianceFramework.replace(':id', id);
}

/** Path of a version of a compliance framework. */
export function complianceVersionPath(frameworkId: string, versionId: string): string {
  return ROUTES.complianceVersion.replace(':id', frameworkId).replace(':versionId', versionId);
}

/** Path of one audit's page. */
export function auditPath(id: string): string {
  return ROUTES.audit.replace(':id', id);
}

/** Path of the creation of an action from a finding of an audit. */
export function capaFromAuditFindingPath(auditId: string, findingId: string): string {
  return `${ROUTES.capaNew}?${new URLSearchParams({ auditId, auditFindingId: findingId }).toString()}`;
}

/** Path of the creation of an action from a check of a piece of equipment. */
export function capaFromEquipmentCheckPath(equipmentId: string, checkId: string): string {
  return `${ROUTES.capaNew}?${new URLSearchParams({ equipmentId, equipmentCheckId: checkId }).toString()}`;
}

/** Path of the creation of an action from a finding of an inspection. */
export function capaFromFindingPath(inspectionId: string, findingId: string): string {
  return `${ROUTES.capaNew}?${new URLSearchParams({ inspectionId, findingId }).toString()}`;
}

/** Path of one CAPA action's page. */
export function capaPath(id: string): string {
  return ROUTES.capaAction.replace(':id', id);
}

/** Path of the creation of an action from an incident. */
export function capaFromIncidentPath(incidentId: string): string {
  return `${ROUTES.capaNew}?${new URLSearchParams({ incidentId }).toString()}`;
}

/** Path of one incident classification value's page. */
export function classificationValuePath(id: string): string {
  return ROUTES.incidentClassificationValue.replace(':id', id);
}

/** Path of one role's page. */
export function rolePath(id: string): string {
  return ROUTES.role.replace(':id', id);
}

/**
 * Single source of truth for the main navigation.
 *
 * A module appears here only once its route really exists: add the route in
 * `routes.tsx`, the label under `nav.*` in every locale file, then one entry below.
 * Never list a module that is not built yet.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'home', path: ROUTES.home, labelKey: 'nav.home', icon: HomeIcon, end: true },
  {
    id: 'system-status',
    path: ROUTES.systemStatus,
    labelKey: 'nav.systemStatus',
    icon: ActivityIcon,
  },
  {
    id: 'organization',
    path: ROUTES.organization,
    labelKey: 'nav.organization',
    icon: BuildingIcon,
    permission: PERMISSIONS.ORGANIZATION_READ,
    anyScope: true,
  },
  {
    id: 'roles',
    path: ROUTES.roles,
    labelKey: 'nav.roles',
    icon: KeyIcon,
    permission: PERMISSIONS.ROLE_READ,
  },
  {
    id: 'users',
    path: ROUTES.users,
    labelKey: 'nav.users',
    icon: UsersIcon,
    permission: PERMISSIONS.USER_READ,
  },
  {
    id: 'audit-log',
    path: ROUTES.auditLog,
    labelKey: 'nav.auditLog',
    icon: ScrollIcon,
    permission: PERMISSIONS.AUDIT_LOG_READ,
  },
  {
    id: 'devices',
    path: ROUTES.devices,
    labelKey: 'nav.devices',
    icon: KeyIcon,
    permission: PERMISSIONS.DEVICE_MANAGE,
  },
  {
    id: 'sync-log',
    path: ROUTES.syncLog,
    labelKey: 'nav.syncLog',
    icon: RefreshIcon,
    permission: PERMISSIONS.SYNC_LOG_READ,
  },
  {
    id: 'documents',
    path: ROUTES.documents,
    labelKey: 'nav.documents',
    icon: BookIcon,
    permission: PERMISSIONS.DOCUMENT_READ,
    anyScope: true,
  },
  {
    id: 'document-reading',
    path: ROUTES.documentReading,
    labelKey: 'nav.documentReading',
    icon: BookIcon,
    permission: PERMISSIONS.DOCUMENT_READ,
    anyScope: true,
  },
  {
    id: 'incidents',
    path: ROUTES.incidents,
    labelKey: 'nav.incidents',
    icon: AlertTriangleIcon,
    permission: PERMISSIONS.INCIDENT_READ,
    anyScope: true,
  },
  // No permission: the team of an investigation works on it outside its scope, whatever
  // its role; the server shows each one only what it may see.
  {
    id: 'investigations',
    path: ROUTES.investigations,
    labelKey: 'nav.investigations',
    icon: SearchIcon,
  },
  {
    id: 'capa',
    path: ROUTES.capa,
    labelKey: 'nav.capa',
    icon: ClipboardCheckIcon,
    permission: PERMISSIONS.CAPA_READ,
    anyScope: true,
  },
  {
    id: 'risks',
    path: ROUTES.risks,
    labelKey: 'nav.risks',
    icon: TargetIcon,
    permission: PERMISSIONS.RISK_READ,
    anyScope: true,
  },
  {
    id: 'risk-matrices',
    path: ROUTES.riskMatrices,
    labelKey: 'nav.riskMatrices',
    icon: GridIcon,
    permission: PERMISSIONS.RISK_MATRIX_READ,
    anyScope: true,
  },
  {
    id: 'checklists',
    path: ROUTES.checklists,
    labelKey: 'nav.checklists',
    icon: ListChecksIcon,
    permission: PERMISSIONS.CHECKLIST_READ,
    anyScope: true,
  },
  {
    id: 'inspections',
    path: ROUTES.inspections,
    labelKey: 'nav.inspections',
    icon: ScanCheckIcon,
    permission: PERMISSIONS.INSPECTION_READ,
    anyScope: true,
  },
  {
    id: 'audits',
    path: ROUTES.audits,
    labelKey: 'nav.audits',
    icon: ClipboardCheckIcon,
    permission: PERMISSIONS.AUDIT_READ,
    anyScope: true,
  },
  {
    id: 'compliance',
    path: ROUTES.compliance,
    labelKey: 'nav.compliance',
    icon: ScrollIcon,
    permission: PERMISSIONS.COMPLIANCE_READ,
    anyScope: true,
  },
  {
    id: 'compliance-frameworks',
    path: ROUTES.complianceFrameworks,
    labelKey: 'nav.complianceFrameworks',
    icon: BookIcon,
    permission: PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE,
  },
  {
    id: 'people',
    path: ROUTES.people,
    labelKey: 'nav.people',
    icon: IdCardIcon,
    permission: PERMISSIONS.PEOPLE_READ,
    anyScope: true,
  },
  {
    id: 'qualification-types',
    path: ROUTES.qualificationTypes,
    labelKey: 'nav.qualificationTypes',
    icon: ShieldCheckIcon,
    permission: PERMISSIONS.QUALIFICATION_TYPE_MANAGE,
  },
  {
    id: 'training-sessions',
    path: ROUTES.trainingSessions,
    labelKey: 'nav.trainingSessions',
    icon: CalendarIcon,
    permission: PERMISSIONS.TRAINING_READ,
    anyScope: true,
  },
  {
    id: 'training-courses',
    path: ROUTES.trainingCourses,
    labelKey: 'nav.trainingCourses',
    icon: GraduationCapIcon,
    permission: PERMISSIONS.TRAINING_COURSE_MANAGE,
  },
  {
    id: 'task-analyses',
    path: ROUTES.taskAnalyses,
    labelKey: 'nav.taskAnalyses',
    icon: StepsIcon,
    permission: PERMISSIONS.TASK_ANALYSIS_READ,
    anyScope: true,
  },
  {
    id: 'ppe-issues',
    path: ROUTES.ppeIssues,
    labelKey: 'nav.ppeIssues',
    icon: HardHatIcon,
    permission: PERMISSIONS.PPE_READ,
    anyScope: true,
  },
  {
    id: 'ppe-items',
    path: ROUTES.ppeItems,
    labelKey: 'nav.ppeItems',
    icon: HardHatIcon,
    permission: PERMISSIONS.PPE_ITEM_MANAGE,
  },
  {
    id: 'equipment',
    path: ROUTES.equipment,
    labelKey: 'nav.equipment',
    icon: WrenchIcon,
    permission: PERMISSIONS.EQUIPMENT_READ,
    anyScope: true,
  },
  {
    id: 'equipment-categories',
    path: ROUTES.equipmentCategories,
    labelKey: 'nav.equipmentCategories',
    icon: WrenchIcon,
    permission: PERMISSIONS.EQUIPMENT_CATEGORY_MANAGE,
  },
  {
    id: 'equipment-checks',
    path: ROUTES.equipmentChecksDue,
    labelKey: 'nav.equipmentChecks',
    icon: WrenchIcon,
    permission: PERMISSIONS.EQUIPMENT_READ,
    anyScope: true,
  },
  {
    id: 'equipment-calibrations',
    path: ROUTES.equipmentCalibrationsDue,
    labelKey: 'nav.equipmentCalibrations',
    icon: WrenchIcon,
    permission: PERMISSIONS.EQUIPMENT_READ,
    anyScope: true,
  },
  {
    id: 'equipment-check-types',
    path: ROUTES.equipmentCheckTypes,
    labelKey: 'nav.equipmentCheckTypes',
    icon: WrenchIcon,
    permission: PERMISSIONS.EQUIPMENT_CHECK_TYPE_MANAGE,
  },
  {
    id: 'waste',
    path: ROUTES.waste,
    labelKey: 'nav.waste',
    icon: RecycleIcon,
    permission: PERMISSIONS.WASTE_READ,
    anyScope: true,
  },
  {
    id: 'waste-manifests',
    path: ROUTES.wasteManifests,
    labelKey: 'nav.wasteManifests',
    icon: RecycleIcon,
    permission: PERMISSIONS.WASTE_READ,
    anyScope: true,
  },
  {
    id: 'spills',
    path: ROUTES.spills,
    labelKey: 'nav.spills',
    icon: AlertTriangleIcon,
    permission: PERMISSIONS.SPILL_READ,
    anyScope: true,
  },
  {
    id: 'emissions',
    path: ROUTES.emissionPoints,
    labelKey: 'nav.emissions',
    icon: ActivityIcon,
    permission: PERMISSIONS.EMISSION_READ,
    anyScope: true,
  },
  {
    id: 'emission-parameters',
    path: ROUTES.emissionParameters,
    labelKey: 'nav.emissionParameters',
    icon: ActivityIcon,
    permission: PERMISSIONS.EMISSION_PARAMETER_MANAGE,
  },
  {
    id: 'consumptions',
    path: ROUTES.consumptions,
    labelKey: 'nav.consumptions',
    icon: ActivityIcon,
    permission: PERMISSIONS.CONSUMPTION_READ,
    anyScope: true,
  },
  {
    id: 'consumption-items',
    path: ROUTES.consumptionItems,
    labelKey: 'nav.consumptionItems',
    icon: ActivityIcon,
    permission: PERMISSIONS.CONSUMPTION_ITEM_MANAGE,
  },
  {
    id: 'waste-types',
    path: ROUTES.wasteTypes,
    labelKey: 'nav.wasteTypes',
    icon: RecycleIcon,
    permission: PERMISSIONS.WASTE_TYPE_MANAGE,
  },
  {
    id: 'contractors',
    path: ROUTES.contractors,
    labelKey: 'nav.contractors',
    icon: BuildingIcon,
    permission: PERMISSIONS.CONTRACTOR_READ,
  },
  {
    id: 'permits',
    path: ROUTES.permits,
    labelKey: 'nav.permits',
    icon: PermitIcon,
    permission: PERMISSIONS.PERMIT_READ,
    anyScope: true,
  },
  {
    id: 'permit-types',
    path: ROUTES.permitTypes,
    labelKey: 'nav.permitTypes',
    icon: PermitIcon,
    permission: PERMISSIONS.PERMIT_TYPE_READ,
    anyScope: true,
  },
  {
    id: 'permit-zones',
    path: ROUTES.permitZones,
    labelKey: 'nav.permitZones',
    icon: PermitIcon,
    permission: PERMISSIONS.PERMIT_ZONE_MANAGE,
    anyScope: true,
  },
  {
    id: 'worked-hours',
    path: ROUTES.workedHours,
    labelKey: 'nav.workedHours',
    icon: ClockIcon,
    permission: PERMISSIONS.WORKED_HOURS_READ,
    anyScope: true,
  },
  {
    id: 'kpi',
    path: ROUTES.kpi,
    labelKey: 'nav.kpi',
    icon: ChartIcon,
    permission: PERMISSIONS.KPI_READ,
    anyScope: true,
  },
  {
    id: 'incident-classification',
    path: ROUTES.incidentClassification,
    labelKey: 'nav.incidentClassification',
    icon: TagIcon,
    permission: PERMISSIONS.INCIDENT_CLASSIFICATION_READ,
    anyScope: true,
  },
  {
    id: 'files',
    path: ROUTES.files,
    labelKey: 'nav.files',
    icon: FileIcon,
    permission: PERMISSIONS.FILE_READ,
  },
];
