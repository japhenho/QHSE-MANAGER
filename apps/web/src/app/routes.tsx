import { PERMISSIONS } from '@qhse/shared';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, type RouteObject } from 'react-router-dom';
import { LoadingState } from '../components/ui';
import { AppShell } from './AppShell';
import { RequireAuth } from './RequireAuth';
import { RequirePermission } from './RequirePermission';
import { ROUTES } from './navigation';
import { RouteError } from './RouteError';

function PageLoading() {
  const { t } = useTranslation();
  return <LoadingState label={t('app.loading')} />;
}

/**
 * Declares a lazily loaded page: its code is only downloaded when the route is visited.
 * The page module must `export default` its component.
 */
function lazyPage(load: () => Promise<{ default: ComponentType }>) {
  return {
    lazy: async () => ({ Component: (await load()).default }),
    HydrateFallback: PageLoading,
  } satisfies Partial<RouteObject>;
}

type AccountPages = typeof import('../features/account/LinkPasswordPage');

function accountPage(name: keyof AccountPages) {
  return lazyPage(async () => ({
    default: (await import('../features/account/LinkPasswordPage'))[name],
  }));
}

type OrganizationPages = typeof import('../features/organization/pages');

/** A page of the organisation module, loaded with the module on first visit. */
function organizationPage(name: keyof OrganizationPages) {
  return lazyPage(async () => ({
    default: (await import('../features/organization/pages'))[name],
  }));
}

/** Route table shared by the browser router and the tests (memory router). */
export const routes: RouteObject[] = [
  {
    path: ROUTES.login,
    ErrorBoundary: RouteError,
    ...lazyPage(() => import('../features/login/LoginPage')),
  },
  // Reached from a link, without a session.
  { path: ROUTES.activate, ErrorBoundary: RouteError, ...accountPage('ActivatePage') },
  { path: ROUTES.resetPassword, ErrorBoundary: RouteError, ...accountPage('ResetPasswordPage') },
  {
    path: ROUTES.forgotPassword,
    ErrorBoundary: RouteError,
    ...lazyPage(() => import('../features/account/ForgotPasswordPage')),
  },
  {
    // Everything below requires a session.
    element: <RequireAuth />,
    ErrorBoundary: RouteError,
    HydrateFallback: PageLoading,
    children: [
      {
        element: <AppShell />,
        ErrorBoundary: RouteError,
        children: [
          {
            // Page-level boundary: a failing page keeps the shell and its navigation usable.
            ErrorBoundary: RouteError,
            children: [
              {
                path: ROUTES.home,
                ...lazyPage(() => import('../features/dashboard/DashboardPage')),
              },
              {
                path: ROUTES.account,
                ...lazyPage(() => import('../features/account/AccountPage')),
              },
              // Internal component catalogue: absent from production builds.
              // The build mode, not `DEV`: the shared root .env sets NODE_ENV=development.
              ...(import.meta.env.MODE !== 'production'
                ? [
                    {
                      path: ROUTES.designSystem,
                      ...lazyPage(() => import('../features/design-system/DesignSystemPage')),
                    },
                  ]
                : []),
              {
                path: ROUTES.systemStatus,
                ...lazyPage(() => import('../features/system-status/SystemStatusPage')),
              },
              {
                element: <RequirePermission permission={PERMISSIONS.ORGANIZATION_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.organization,
                    element: <Navigate to={ROUTES.companies} replace />,
                  },
                  { path: ROUTES.companies, ...organizationPage('CompaniesPage') },
                  { path: ROUTES.company, ...organizationPage('CompanyFormPage') },
                  { path: ROUTES.sites, ...organizationPage('SitesPage') },
                  { path: ROUTES.site, ...organizationPage('SiteFormPage') },
                  { path: ROUTES.departments, ...organizationPage('DepartmentsPage') },
                  { path: ROUTES.department, ...organizationPage('DepartmentFormPage') },
                ],
              },
              {
                element: (
                  <RequirePermission permission={PERMISSIONS.ORGANIZATION_MANAGE} anyScope />
                ),
                children: [
                  { path: ROUTES.companyNew, ...organizationPage('CompanyFormPage') },
                  { path: ROUTES.siteNew, ...organizationPage('SiteFormPage') },
                  { path: ROUTES.departmentNew, ...organizationPage('DepartmentFormPage') },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.ROLE_READ} />,
                children: [
                  { path: ROUTES.roles, ...lazyPage(() => import('../features/access/RolesPage')) },
                  {
                    path: ROUTES.role,
                    ...lazyPage(() => import('../features/access/RoleEditorPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.ROLE_MANAGE} />,
                children: [
                  {
                    path: ROUTES.roleNew,
                    ...lazyPage(() => import('../features/access/RoleEditorPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.USER_READ} />,
                children: [
                  { path: ROUTES.users, ...lazyPage(() => import('../features/access/UsersPage')) },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.AUDIT_LOG_READ} />,
                children: [
                  {
                    path: ROUTES.auditLog,
                    ...lazyPage(() => import('../features/access/AuditLogPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.DEVICE_MANAGE} />,
                children: [
                  {
                    path: ROUTES.devices,
                    ...lazyPage(() => import('../features/devices/DevicesPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.SYNC_LOG_READ} />,
                children: [
                  {
                    path: ROUTES.syncLog,
                    ...lazyPage(() => import('../features/sync-log/SyncLogPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.FILE_READ} />,
                children: [
                  { path: ROUTES.files, ...lazyPage(() => import('../features/files/FilesPage')) },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.DOCUMENT_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.documents,
                    ...lazyPage(() => import('../features/documents/DocumentsPage')),
                  },
                  {
                    path: ROUTES.documentReading,
                    ...lazyPage(() => import('../features/documents/DocumentReadingPage')),
                  },
                  {
                    path: ROUTES.document,
                    ...lazyPage(() => import('../features/documents/DocumentDetailPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.DOCUMENT_MANAGE} anyScope />,
                children: [
                  {
                    path: ROUTES.documentNew,
                    ...lazyPage(() => import('../features/documents/DocumentNewPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.INCIDENT_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.incidents,
                    ...lazyPage(() => import('../features/incidents/IncidentsPage')),
                  },
                  {
                    path: ROUTES.incident,
                    ...lazyPage(() => import('../features/incidents/IncidentPage')),
                  },
                ],
              },
              // Any signed-in user: the team of an investigation may hold no role at all.
              {
                path: ROUTES.investigations,
                ...lazyPage(() => import('../features/investigations/InvestigationsPage')),
              },
              {
                path: ROUTES.investigation,
                ...lazyPage(() => import('../features/investigations/InvestigationPage')),
              },
              {
                element: <RequirePermission permission={PERMISSIONS.CAPA_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.capa,
                    ...lazyPage(() => import('../features/capa/CapaListPage')),
                  },
                  {
                    path: ROUTES.capaAction,
                    ...lazyPage(() => import('../features/capa/CapaActionPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.RISK_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.risks,
                    ...lazyPage(() => import('../features/risks/RisksPage')),
                  },
                  {
                    path: ROUTES.risk,
                    ...lazyPage(() => import('../features/risks/RiskPage')),
                  },
                  {
                    path: ROUTES.riskAssessment,
                    ...lazyPage(() => import('../features/risks/RiskAssessmentPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.RISK_MANAGE} anyScope />,
                children: [
                  {
                    path: ROUTES.riskNew,
                    ...lazyPage(() => import('../features/risks/RiskNewPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.PEOPLE_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.people,
                    ...lazyPage(() => import('../features/people/PeoplePage')),
                  },
                  {
                    path: ROUTES.person,
                    ...lazyPage(() => import('../features/people/PersonPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.QUALIFICATION_TYPE_MANAGE} />,
                children: [
                  {
                    path: ROUTES.qualificationTypes,
                    ...lazyPage(() => import('../features/qualifications/QualificationTypesPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.TRAINING_COURSE_MANAGE} />,
                children: [
                  {
                    path: ROUTES.trainingCourses,
                    ...lazyPage(() => import('../features/trainings/TrainingCoursesPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.TRAINING_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.trainingSessions,
                    ...lazyPage(() => import('../features/trainings/TrainingSessionsPage')),
                  },
                  {
                    path: ROUTES.trainingSession,
                    ...lazyPage(() => import('../features/trainings/TrainingSessionPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.TASK_ANALYSIS_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.taskAnalyses,
                    ...lazyPage(() => import('../features/task-analyses/TaskAnalysesPage')),
                  },
                  {
                    path: ROUTES.taskAnalysis,
                    ...lazyPage(() => import('../features/task-analyses/TaskAnalysisPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.PPE_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.ppeIssues,
                    ...lazyPage(() => import('../features/ppe/PpeIssuesPage')),
                  },
                  {
                    path: ROUTES.ppeIssue,
                    ...lazyPage(() => import('../features/ppe/PpeIssuePage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.EQUIPMENT_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.equipment,
                    ...lazyPage(() => import('../features/equipment/EquipmentListPage')),
                  },
                  {
                    path: ROUTES.equipmentItem,
                    ...lazyPage(() => import('../features/equipment/EquipmentPage')),
                  },
                  {
                    path: ROUTES.equipmentChecksDue,
                    ...lazyPage(() => import('../features/equipment/EquipmentChecksDuePage')),
                  },
                  {
                    path: ROUTES.equipmentCalibrationsDue,
                    ...lazyPage(() => import('../features/equipment/EquipmentCalibrationsDuePage')),
                  },
                  {
                    path: ROUTES.equipmentLabel,
                    ...lazyPage(() => import('../features/equipment/EquipmentLabelPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.EQUIPMENT_CATEGORY_MANAGE} />,
                children: [
                  {
                    path: ROUTES.equipmentCategories,
                    ...lazyPage(() => import('../features/equipment/EquipmentCategoriesPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.EQUIPMENT_CHECK_TYPE_MANAGE} />,
                children: [
                  {
                    path: ROUTES.equipmentCheckTypes,
                    ...lazyPage(() => import('../features/equipment/EquipmentCheckTypesPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.WASTE_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.waste,
                    ...lazyPage(() => import('../features/waste/WasteLotsPage')),
                  },
                  {
                    path: ROUTES.wasteLot,
                    ...lazyPage(() => import('../features/waste/WasteLotPage')),
                  },
                  {
                    path: ROUTES.wasteManifests,
                    ...lazyPage(() => import('../features/waste/WasteManifestsPage')),
                  },
                  {
                    path: ROUTES.wasteManifest,
                    ...lazyPage(() => import('../features/waste/WasteManifestPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.SPILL_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.spills,
                    ...lazyPage(() => import('../features/spills/SpillsPage')),
                  },
                  {
                    path: ROUTES.spill,
                    ...lazyPage(() => import('../features/spills/SpillPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.EMISSION_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.emissionPoints,
                    ...lazyPage(() => import('../features/emissions/EmissionPointsPage')),
                  },
                  {
                    path: ROUTES.emissionPoint,
                    ...lazyPage(() => import('../features/emissions/EmissionPointPage')),
                  },
                  {
                    path: ROUTES.emissionReadings,
                    ...lazyPage(() => import('../features/emissions/EmissionReadingsPage')),
                  },
                  {
                    path: ROUTES.emissionReading,
                    ...lazyPage(() => import('../features/emissions/EmissionReadingPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.EMISSION_PARAMETER_MANAGE} />,
                children: [
                  {
                    path: ROUTES.emissionParameters,
                    ...lazyPage(() => import('../features/emissions/EmissionParametersPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.CONSUMPTION_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.consumptions,
                    ...lazyPage(() => import('../features/consumptions/ConsumptionsPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.CONSUMPTION_ITEM_MANAGE} />,
                children: [
                  {
                    path: ROUTES.consumptionItems,
                    ...lazyPage(() => import('../features/consumptions/ConsumptionItemsPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.WASTE_TYPE_MANAGE} />,
                children: [
                  {
                    path: ROUTES.wasteTypes,
                    ...lazyPage(() => import('../features/waste/WasteTypesPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.CONTRACTOR_READ} />,
                children: [
                  {
                    path: ROUTES.contractors,
                    ...lazyPage(() => import('../features/contractors/ContractorsPage')),
                  },
                  {
                    path: ROUTES.contractor,
                    ...lazyPage(() => import('../features/contractors/ContractorPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.PERMIT_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.permits,
                    ...lazyPage(() => import('../features/permits/PermitsPage')),
                  },
                  {
                    path: ROUTES.permit,
                    ...lazyPage(() => import('../features/permits/PermitPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.PERMIT_TYPE_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.permitTypes,
                    ...lazyPage(() => import('../features/permits/PermitTypesPage')),
                  },
                  {
                    path: ROUTES.permitType,
                    ...lazyPage(() => import('../features/permits/PermitTypePage')),
                  },
                  {
                    path: ROUTES.permitTypeVersion,
                    ...lazyPage(() => import('../features/permits/PermitTypeVersionPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.PERMIT_ZONE_MANAGE} anyScope />,
                children: [
                  {
                    path: ROUTES.permitZones,
                    ...lazyPage(() => import('../features/permits/PermitZonesPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.PPE_ITEM_MANAGE} />,
                children: [
                  {
                    path: ROUTES.ppeItems,
                    ...lazyPage(() => import('../features/ppe/PpeItemsPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.PEOPLE_MANAGE} anyScope />,
                children: [
                  {
                    path: ROUTES.personNew,
                    ...lazyPage(() => import('../features/people/PersonPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.RISK_MATRIX_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.riskMatrices,
                    ...lazyPage(() => import('../features/risk-matrices/RiskMatricesPage')),
                  },
                  {
                    path: ROUTES.riskMatrix,
                    ...lazyPage(() => import('../features/risk-matrices/RiskMatrixPage')),
                  },
                  {
                    path: ROUTES.riskMatrixVersion,
                    ...lazyPage(() => import('../features/risk-matrices/RiskMatrixVersionPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.CHECKLIST_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.checklists,
                    ...lazyPage(() => import('../features/checklists/ChecklistsPage')),
                  },
                  {
                    path: ROUTES.checklist,
                    ...lazyPage(() => import('../features/checklists/ChecklistPage')),
                  },
                  {
                    path: ROUTES.checklistVersion,
                    ...lazyPage(() => import('../features/checklists/ChecklistVersionPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.INSPECTION_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.inspections,
                    ...lazyPage(() => import('../features/inspections/InspectionsPage')),
                  },
                  {
                    path: ROUTES.inspection,
                    ...lazyPage(() => import('../features/inspections/InspectionPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.AUDIT_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.audits,
                    ...lazyPage(() => import('../features/audits/AuditsPage')),
                  },
                  {
                    path: ROUTES.audit,
                    ...lazyPage(() => import('../features/audits/AuditPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.COMPLIANCE_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.compliance,
                    ...lazyPage(() => import('../features/compliance/RegisterPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.COMPLIANCE_FRAMEWORK_MANAGE} />,
                children: [
                  {
                    path: ROUTES.complianceFrameworks,
                    ...lazyPage(() => import('../features/compliance/FrameworksPage')),
                  },
                  {
                    path: ROUTES.complianceFramework,
                    ...lazyPage(() => import('../features/compliance/FrameworkPage')),
                  },
                  {
                    path: ROUTES.complianceVersion,
                    ...lazyPage(() => import('../features/compliance/FrameworkVersionPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.KPI_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.kpi,
                    ...lazyPage(() => import('../features/kpi/KpiPage')),
                  },
                  {
                    path: ROUTES.kpiDefinitions,
                    ...lazyPage(() => import('../features/kpi/KpiDefinitionsPage')),
                  },
                  {
                    path: ROUTES.kpiDefinition,
                    ...lazyPage(() => import('../features/kpi/KpiDefinitionPage')),
                  },
                  {
                    path: ROUTES.kpiRecords,
                    ...lazyPage(() => import('../features/kpi/KpiRecordsPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.KPI_MANAGE} />,
                children: [
                  {
                    path: ROUTES.kpiDefinitionNew,
                    ...lazyPage(() => import('../features/kpi/KpiDefinitionNewPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.WORKED_HOURS_READ} anyScope />,
                children: [
                  {
                    path: ROUTES.workedHours,
                    ...lazyPage(() => import('../features/worked-hours/WorkedHoursPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.CAPA_MANAGE} anyScope />,
                children: [
                  {
                    path: ROUTES.capaNew,
                    ...lazyPage(() => import('../features/capa/CapaNewPage')),
                  },
                ],
              },
              {
                element: <RequirePermission permission={PERMISSIONS.INCIDENT_REPORT} anyScope />,
                children: [
                  {
                    path: ROUTES.incidentNew,
                    ...lazyPage(() => import('../features/incidents/IncidentPage')),
                  },
                ],
              },
              {
                element: (
                  <RequirePermission
                    permission={PERMISSIONS.INCIDENT_CLASSIFICATION_READ}
                    anyScope
                  />
                ),
                children: [
                  {
                    path: ROUTES.incidentClassification,
                    ...lazyPage(
                      () =>
                        import('../features/incident-classification/IncidentClassificationPage'),
                    ),
                  },
                  {
                    path: ROUTES.incidentClassificationValue,
                    ...lazyPage(() => import('../features/incident-classification/ValueFormPage')),
                  },
                ],
              },
              {
                element: (
                  <RequirePermission
                    permission={PERMISSIONS.INCIDENT_CLASSIFICATION_MANAGE}
                    anyScope
                  />
                ),
                children: [
                  {
                    path: ROUTES.incidentClassificationNew,
                    ...lazyPage(() => import('../features/incident-classification/ValueFormPage')),
                  },
                ],
              },
              { path: '*', ...lazyPage(() => import('../features/not-found/NotFoundPage')) },
            ],
          },
        ],
      },
    ],
  },
];
