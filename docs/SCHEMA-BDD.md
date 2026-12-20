# Schéma de la base de données

Le schéma est défini par les fichiers Prisma de `apps/api/prisma/schema/` (un par domaine)
et **construit par les migrations** de `apps/api/prisma/migrations/`, qui seules ajoutent
ce que Prisma n'exprime pas : sécurité au niveau des lignes (RLS), déclencheurs, index
partiels. La partie « Relations » et « Tables » ci-dessous est **générée depuis le
catalogue de la base migrée** ; le test `apps/api/test/generated-docs.e2e-spec.ts` échoue
si elle ne correspond plus aux migrations. Pour la régénérer :

```bash
pnpm --filter @qhse/api docs:generate
```

## Conventions

- **Clés primaires UUID v7**, générées par l'application (ADR 0004) ; une création peut
  recevoir l'`id` du client (écritures hors ligne).
- **`tenant_id` sur toute donnée métier.** Chaque table qui le porte a la RLS activée
  **et forcée**, avec la politique `tenant_isolation` (le tenant vient de
  `app.tenant_id`, fixé par l'API pour chaque transaction). Les clés étrangères entre
  tables d'un tenant sont **composites** (`tenant_id`, `id`) : une ligne ne peut pas
  pointer vers un autre tenant, même par erreur (ADR 0002).
- **Deux rôles** : le propriétaire possède le schéma et exécute les migrations ; le rôle
  d'exécution de l'API n'a ni DDL ni `BYPASSRLS`.
- **Archivage logique** (`archived_at`), jamais de suppression physique des données
  métier ; **`version`** pour le verrouillage optimiste des modifications.
- **Journal d'audit en ajout seul** : `audit_events` refuse `UPDATE`, `DELETE` et
  `TRUNCATE` par déclencheurs (ADR 0005).
- **Numéros métier** tirés de `number_sequences` dans la transaction de création.
- **Versions de document immuables** (déclencheur) ; une seule version courante par
  document (index unique partiel).
- **Classification des incidents et incidents** (P2-01, P2-02) : ni suppression ni changement d'identité (déclencheurs) ; la déclaration d'un incident soumis ne change plus, et un incident soumis porte tous ses champs obligatoires (contrainte `incidents_submission_check`).
- Table hors tenant : `tenants`, le registre des tenants. Sa RLS est activée sans être forcée (le propriétaire y crée les tenants) ; la politique `tenants_read_own` ne laisse lire à l'API que la ligne du tenant courant.

## Domaines

| Fichier Prisma        | Tables                                                                 |
| --------------------- | ---------------------------------------------------------------------- |
| `tenancy.prisma`      | `tenants`, `users`                                                     |
| `auth.prisma`         | `auth_sessions`, `refresh_tokens`, `login_throttles`, `account_tokens` |
| `rbac.prisma`         | `roles`, `role_permissions`, `role_assignments`                        |
| `organization.prisma` | `companies`, `sites`, `departments`                                    |
| `audit.prisma`        | `audit_events`                                                         |
| `idempotency.prisma`  | `idempotency_keys`                                                     |
| `files.prisma`        | `stored_files`                                                         |
| `numbering.prisma`    | `number_sequences`                                                     |
| `documents.prisma`    | `documents`, `document_versions`                                       |
| `incidents.prisma`    | `incident_classification_values`, `incidents`                          |

<!-- prettier-ignore-start -->
<!-- schema:begin -->

## Relations

```mermaid
erDiagram
  tenants ||--o{ account_tokens : "account_tokens_tenant_id_fkey"
  users ||--o{ account_tokens : "account_tokens_tenant_id_user_id_fkey"
  users ||--o{ audit_events : "audit_events_tenant_id_actor_user_id_fkey"
  tenants ||--o{ audit_events : "audit_events_tenant_id_fkey"
  audits ||--o{ audit_findings : "audit_findings_tenant_id_audit_id_fkey"
  users ||--o{ audit_findings : "audit_findings_tenant_id_created_by_fkey"
  tenants ||--o{ audit_findings : "audit_findings_tenant_id_fkey"
  users ||--o{ audit_findings : "audit_findings_tenant_id_withdrawn_by_fkey"
  users ||--o{ audit_members : "audit_members_tenant_id_added_by_fkey"
  audits ||--o{ audit_members : "audit_members_tenant_id_audit_id_fkey"
  tenants ||--o{ audit_members : "audit_members_tenant_id_fkey"
  users ||--o{ audit_members : "audit_members_tenant_id_removed_by_fkey"
  users ||--o{ audit_members : "audit_members_tenant_id_user_id_fkey"
  checklist_template_versions ||--o{ audits : "audits_tenant_id_checklist_version_id_fkey"
  users ||--o{ audits : "audits_tenant_id_created_by_fkey"
  tenants ||--o{ audits : "audits_tenant_id_fkey"
  users ||--o{ audits : "audits_tenant_id_lead_auditor_id_fkey"
  sites ||--o{ audits : "audits_tenant_id_site_id_fkey"
  checklist_templates ||--o{ audits : "audits_tenant_id_template_id_fkey"
  devices ||--o{ auth_sessions : "auth_sessions_tenant_id_device_id_fkey"
  tenants ||--o{ auth_sessions : "auth_sessions_tenant_id_fkey"
  users ||--o{ auth_sessions : "auth_sessions_tenant_id_user_id_fkey"
  users ||--o{ capa_actions : "capa_actions_tenant_id_created_by_fkey"
  tenants ||--o{ capa_actions : "capa_actions_tenant_id_fkey"
  users ||--o{ capa_actions : "capa_actions_tenant_id_owner_id_fkey"
  sites ||--o{ capa_actions : "capa_actions_tenant_id_site_id_fkey"
  users ||--o{ capa_actions : "capa_actions_tenant_id_verified_by_fkey"
  users ||--o{ capa_evidence : "capa_evidence_tenant_id_archived_by_fkey"
  capa_actions ||--o{ capa_evidence : "capa_evidence_tenant_id_capa_action_id_fkey"
  users ||--o{ capa_evidence : "capa_evidence_tenant_id_created_by_fkey"
  stored_files ||--o{ capa_evidence : "capa_evidence_tenant_id_file_id_fkey"
  tenants ||--o{ capa_evidence : "capa_evidence_tenant_id_fkey"
  users ||--o{ checklist_template_versions : "checklist_template_versions_tenant_id_created_by_fkey"
  tenants ||--o{ checklist_template_versions : "checklist_template_versions_tenant_id_fkey"
  users ||--o{ checklist_template_versions : "checklist_template_versions_tenant_id_published_by_fkey"
  checklist_templates ||--o{ checklist_template_versions : "checklist_template_versions_tenant_id_template_id_fkey"
  users ||--o{ checklist_templates : "checklist_templates_tenant_id_created_by_fkey"
  tenants ||--o{ checklist_templates : "checklist_templates_tenant_id_fkey"
  sites ||--o{ checklist_templates : "checklist_templates_tenant_id_site_id_fkey"
  tenants ||--o{ companies : "companies_tenant_id_fkey"
  users ||--o{ compliance_assessments : "compliance_assessments_tenant_id_created_by_fkey"
  tenants ||--o{ compliance_assessments : "compliance_assessments_tenant_id_fkey"
  compliance_frameworks ||--o{ compliance_assessments : "compliance_assessments_tenant_id_framework_id_fkey"
  sites ||--o{ compliance_assessments : "compliance_assessments_tenant_id_site_id_fkey"
  compliance_framework_versions ||--o{ compliance_assessments : "compliance_assessments_tenant_id_version_id_fkey"
  users ||--o{ compliance_framework_versions : "compliance_framework_versions_tenant_id_created_by_fkey"
  tenants ||--o{ compliance_framework_versions : "compliance_framework_versions_tenant_id_fkey"
  compliance_frameworks ||--o{ compliance_framework_versions : "compliance_framework_versions_tenant_id_framework_id_fkey"
  users ||--o{ compliance_framework_versions : "compliance_framework_versions_tenant_id_published_by_fkey"
  users ||--o{ compliance_frameworks : "compliance_frameworks_tenant_id_created_by_fkey"
  tenants ||--o{ compliance_frameworks : "compliance_frameworks_tenant_id_fkey"
  users ||--o{ compliance_site_frameworks : "compliance_site_frameworks_tenant_id_applied_by_fkey"
  tenants ||--o{ compliance_site_frameworks : "compliance_site_frameworks_tenant_id_fkey"
  compliance_frameworks ||--o{ compliance_site_frameworks : "compliance_site_frameworks_tenant_id_framework_id_fkey"
  sites ||--o{ compliance_site_frameworks : "compliance_site_frameworks_tenant_id_site_id_fkey"
  users ||--o{ compliance_site_frameworks : "compliance_site_frameworks_tenant_id_withdrawn_by_fkey"
  users ||--o{ consumption_items : "consumption_items_tenant_id_created_by_fkey"
  tenants ||--o{ consumption_items : "consumption_items_tenant_id_fkey"
  tenants ||--o{ consumption_periods : "consumption_periods_tenant_id_fkey"
  sites ||--o{ consumption_periods : "consumption_periods_tenant_id_site_id_fkey"
  users ||--o{ consumption_periods : "consumption_periods_tenant_id_validated_by_fkey"
  users ||--o{ consumptions : "consumptions_tenant_id_created_by_fkey"
  tenants ||--o{ consumptions : "consumptions_tenant_id_fkey"
  consumption_items ||--o{ consumptions : "consumptions_tenant_id_item_id_fkey"
  sites ||--o{ consumptions : "consumptions_tenant_id_site_id_fkey"
  users ||--o{ consumptions : "consumptions_tenant_id_updated_by_fkey"
  users ||--o{ contractor_document_files : "contractor_document_files_tenant_id_created_by_fkey"
  contractor_documents ||--o{ contractor_document_files : "contractor_document_files_tenant_id_document_id_fkey"
  stored_files ||--o{ contractor_document_files : "contractor_document_files_tenant_id_file_id_fkey"
  tenants ||--o{ contractor_document_files : "contractor_document_files_tenant_id_fkey"
  contractors ||--o{ contractor_documents : "contractor_documents_tenant_id_contractor_id_fkey"
  users ||--o{ contractor_documents : "contractor_documents_tenant_id_created_by_fkey"
  tenants ||--o{ contractor_documents : "contractor_documents_tenant_id_fkey"
  contractors ||--o{ contractor_worked_hours : "contractor_worked_hours_tenant_id_contractor_id_fkey"
  users ||--o{ contractor_worked_hours : "contractor_worked_hours_tenant_id_created_by_fkey"
  tenants ||--o{ contractor_worked_hours : "contractor_worked_hours_tenant_id_fkey"
  sites ||--o{ contractor_worked_hours : "contractor_worked_hours_tenant_id_site_id_fkey"
  users ||--o{ contractor_worked_hours : "contractor_worked_hours_tenant_id_updated_by_fkey"
  users ||--o{ contractors : "contractors_tenant_id_created_by_fkey"
  tenants ||--o{ contractors : "contractors_tenant_id_fkey"
  tenants ||--o{ departments : "departments_tenant_id_fkey"
  sites ||--o{ departments : "departments_tenant_id_site_id_fkey"
  tenants ||--o{ devices : "devices_tenant_id_fkey"
  users ||--o{ devices : "devices_tenant_id_revoked_by_fkey"
  users ||--o{ devices : "devices_tenant_id_user_id_fkey"
  documents ||--o{ document_acknowledgements : "document_acknowledgements_tenant_id_document_id_fkey"
  document_versions ||--o{ document_acknowledgements : "document_acknowledgements_tenant_id_document_id_version_id_fkey"
  tenants ||--o{ document_acknowledgements : "document_acknowledgements_tenant_id_fkey"
  users ||--o{ document_acknowledgements : "document_acknowledgements_tenant_id_user_id_fkey"
  users ||--o{ document_recipients : "document_recipients_tenant_id_added_by_fkey"
  documents ||--o{ document_recipients : "document_recipients_tenant_id_document_id_fkey"
  tenants ||--o{ document_recipients : "document_recipients_tenant_id_fkey"
  users ||--o{ document_recipients : "document_recipients_tenant_id_removed_by_fkey"
  users ||--o{ document_recipients : "document_recipients_tenant_id_user_id_fkey"
  users ||--o{ document_versions : "document_versions_tenant_id_approver_id_fkey"
  users ||--o{ document_versions : "document_versions_tenant_id_created_by_fkey"
  documents ||--o{ document_versions : "document_versions_tenant_id_document_id_fkey"
  stored_files ||--o{ document_versions : "document_versions_tenant_id_file_id_fkey"
  tenants ||--o{ document_versions : "document_versions_tenant_id_fkey"
  users ||--o{ document_versions : "document_versions_tenant_id_reviewer_id_fkey"
  companies ||--o{ documents : "documents_tenant_id_company_id_fkey"
  sites ||--o{ documents : "documents_tenant_id_company_id_site_id_fkey"
  users ||--o{ documents : "documents_tenant_id_created_by_fkey"
  tenants ||--o{ documents : "documents_tenant_id_fkey"
  users ||--o{ emission_limits : "emission_limits_tenant_id_created_by_fkey"
  tenants ||--o{ emission_limits : "emission_limits_tenant_id_fkey"
  emission_parameters ||--o{ emission_limits : "emission_limits_tenant_id_parameter_id_fkey"
  emission_points ||--o{ emission_limits : "emission_limits_tenant_id_point_id_fkey"
  users ||--o{ emission_parameters : "emission_parameters_tenant_id_created_by_fkey"
  tenants ||--o{ emission_parameters : "emission_parameters_tenant_id_fkey"
  users ||--o{ emission_points : "emission_points_tenant_id_created_by_fkey"
  tenants ||--o{ emission_points : "emission_points_tenant_id_fkey"
  sites ||--o{ emission_points : "emission_points_tenant_id_site_id_fkey"
  emission_readings ||--o{ emission_readings : "emission_readings_tenant_id_corrects_reading_id_fkey"
  users ||--o{ emission_readings : "emission_readings_tenant_id_created_by_fkey"
  equipment ||--o{ emission_readings : "emission_readings_tenant_id_equipment_id_fkey"
  tenants ||--o{ emission_readings : "emission_readings_tenant_id_fkey"
  emission_limits ||--o{ emission_readings : "emission_readings_tenant_id_limit_id_fkey"
  emission_parameters ||--o{ emission_readings : "emission_readings_tenant_id_parameter_id_fkey"
  emission_points ||--o{ emission_readings : "emission_readings_tenant_id_point_id_fkey"
  stored_files ||--o{ emission_readings : "emission_readings_tenant_id_report_file_id_fkey"
  equipment_categories ||--o{ equipment : "equipment_tenant_id_category_id_fkey"
  users ||--o{ equipment : "equipment_tenant_id_created_by_fkey"
  tenants ||--o{ equipment : "equipment_tenant_id_fkey"
  sites ||--o{ equipment : "equipment_tenant_id_site_id_fkey"
  equipment_calibrations ||--o{ equipment_calibrations : "equipment_calibrations_tenant_id_corrects_calibration_id_fkey"
  users ||--o{ equipment_calibrations : "equipment_calibrations_tenant_id_created_by_fkey"
  equipment ||--o{ equipment_calibrations : "equipment_calibrations_tenant_id_equipment_id_fkey"
  tenants ||--o{ equipment_calibrations : "equipment_calibrations_tenant_id_fkey"
  stored_files ||--o{ equipment_calibrations : "equipment_calibrations_tenant_id_report_file_id_fkey"
  users ||--o{ equipment_categories : "equipment_categories_tenant_id_created_by_fkey"
  tenants ||--o{ equipment_categories : "equipment_categories_tenant_id_fkey"
  equipment_check_types ||--o{ equipment_check_plans : "equipment_check_plans_tenant_id_check_type_id_fkey"
  users ||--o{ equipment_check_plans : "equipment_check_plans_tenant_id_created_by_fkey"
  equipment ||--o{ equipment_check_plans : "equipment_check_plans_tenant_id_equipment_id_fkey"
  tenants ||--o{ equipment_check_plans : "equipment_check_plans_tenant_id_fkey"
  users ||--o{ equipment_check_types : "equipment_check_types_tenant_id_created_by_fkey"
  tenants ||--o{ equipment_check_types : "equipment_check_types_tenant_id_fkey"
  equipment_checks ||--o{ equipment_checks : "equipment_checks_tenant_id_corrects_check_id_fkey"
  users ||--o{ equipment_checks : "equipment_checks_tenant_id_created_by_fkey"
  equipment ||--o{ equipment_checks : "equipment_checks_tenant_id_equipment_id_fkey"
  tenants ||--o{ equipment_checks : "equipment_checks_tenant_id_fkey"
  equipment_check_plans ||--o{ equipment_checks : "equipment_checks_tenant_id_plan_id_fkey"
  stored_files ||--o{ equipment_checks : "equipment_checks_tenant_id_report_file_id_fkey"
  tenants ||--o{ idempotency_keys : "idempotency_keys_tenant_id_fkey"
  users ||--o{ incident_attachments : "incident_attachments_tenant_id_archived_by_fkey"
  users ||--o{ incident_attachments : "incident_attachments_tenant_id_created_by_fkey"
  stored_files ||--o{ incident_attachments : "incident_attachments_tenant_id_file_id_fkey"
  tenants ||--o{ incident_attachments : "incident_attachments_tenant_id_fkey"
  incidents ||--o{ incident_attachments : "incident_attachments_tenant_id_incident_id_fkey"
  users ||--o{ incident_classification_values : "incident_classification_values_tenant_id_created_by_fkey"
  tenants ||--o{ incident_classification_values : "incident_classification_values_tenant_id_fkey"
  sites ||--o{ incident_classification_values : "incident_classification_values_tenant_id_site_id_fkey"
  incident_classification_values ||--o{ incidents : "incidents_tenant_id_actual_severity_id_fkey"
  incident_classification_values ||--o{ incidents : "incidents_tenant_id_event_type_id_fkey"
  tenants ||--o{ incidents : "incidents_tenant_id_fkey"
  incident_classification_values ||--o{ incidents : "incidents_tenant_id_potential_severity_id_fkey"
  users ||--o{ incidents : "incidents_tenant_id_qualified_by_fkey"
  incident_classification_values ||--o{ incidents : "incidents_tenant_id_qualified_event_type_id_fkey"
  users ||--o{ incidents : "incidents_tenant_id_reported_by_fkey"
  incident_classification_values ||--o{ incidents : "incidents_tenant_id_severity_id_fkey"
  sites ||--o{ incidents : "incidents_tenant_id_site_id_fkey"
  users ||--o{ inspection_answers : "inspection_answers_tenant_id_answered_by_fkey"
  tenants ||--o{ inspection_answers : "inspection_answers_tenant_id_fkey"
  inspections ||--o{ inspection_answers : "inspection_answers_tenant_id_inspection_id_fkey"
  tenants ||--o{ inspection_findings : "inspection_findings_tenant_id_fkey"
  inspections ||--o{ inspection_findings : "inspection_findings_tenant_id_inspection_id_fkey"
  users ||--o{ inspection_photos : "inspection_photos_tenant_id_archived_by_fkey"
  users ||--o{ inspection_photos : "inspection_photos_tenant_id_created_by_fkey"
  stored_files ||--o{ inspection_photos : "inspection_photos_tenant_id_file_id_fkey"
  tenants ||--o{ inspection_photos : "inspection_photos_tenant_id_fkey"
  inspections ||--o{ inspection_photos : "inspection_photos_tenant_id_inspection_id_fkey"
  checklist_template_versions ||--o{ inspections : "inspections_tenant_id_checklist_version_id_fkey"
  users ||--o{ inspections : "inspections_tenant_id_created_by_fkey"
  tenants ||--o{ inspections : "inspections_tenant_id_fkey"
  users ||--o{ inspections : "inspections_tenant_id_inspector_id_fkey"
  sites ||--o{ inspections : "inspections_tenant_id_site_id_fkey"
  checklist_templates ||--o{ inspections : "inspections_tenant_id_template_id_fkey"
  users ||--o{ investigation_members : "investigation_members_tenant_id_added_by_fkey"
  tenants ||--o{ investigation_members : "investigation_members_tenant_id_fkey"
  investigations ||--o{ investigation_members : "investigation_members_tenant_id_investigation_id_fkey"
  users ||--o{ investigation_members : "investigation_members_tenant_id_removed_by_fkey"
  users ||--o{ investigation_members : "investigation_members_tenant_id_user_id_fkey"
  users ||--o{ investigations : "investigations_tenant_id_approved_by_fkey"
  users ||--o{ investigations : "investigations_tenant_id_created_by_fkey"
  tenants ||--o{ investigations : "investigations_tenant_id_fkey"
  incidents ||--o{ investigations : "investigations_tenant_id_incident_id_fkey"
  users ||--o{ investigations : "investigations_tenant_id_lead_id_fkey"
  users ||--o{ kpi_definition_versions : "kpi_definition_versions_tenant_id_created_by_fkey"
  kpi_definitions ||--o{ kpi_definition_versions : "kpi_definition_versions_tenant_id_definition_id_fkey"
  tenants ||--o{ kpi_definition_versions : "kpi_definition_versions_tenant_id_fkey"
  users ||--o{ kpi_definitions : "kpi_definitions_tenant_id_archived_by_fkey"
  users ||--o{ kpi_definitions : "kpi_definitions_tenant_id_created_by_fkey"
  tenants ||--o{ kpi_definitions : "kpi_definitions_tenant_id_fkey"
  tenants ||--o{ login_throttles : "login_throttles_tenant_id_fkey"
  tenants ||--o{ number_sequences : "number_sequences_tenant_id_fkey"
  contractors ||--o{ people : "people_tenant_id_contractor_id_fkey"
  users ||--o{ people : "people_tenant_id_created_by_fkey"
  companies ||--o{ people : "people_tenant_id_employer_id_fkey"
  tenants ||--o{ people : "people_tenant_id_fkey"
  sites ||--o{ people : "people_tenant_id_site_id_fkey"
  users ||--o{ people : "people_tenant_id_user_id_fkey"
  users ||--o{ permit_approvals : "permit_approvals_tenant_id_approver_id_fkey"
  tenants ||--o{ permit_approvals : "permit_approvals_tenant_id_fkey"
  permits ||--o{ permit_approvals : "permit_approvals_tenant_id_permit_id_fkey"
  users ||--o{ permit_isolation_points : "permit_isolation_points_tenant_id_applied_by_fkey"
  users ||--o{ permit_isolation_points : "permit_isolation_points_tenant_id_cancelled_by_fkey"
  users ||--o{ permit_isolation_points : "permit_isolation_points_tenant_id_created_by_fkey"
  tenants ||--o{ permit_isolation_points : "permit_isolation_points_tenant_id_fkey"
  permits ||--o{ permit_isolation_points : "permit_isolation_points_tenant_id_permit_id_fkey"
  users ||--o{ permit_isolation_points : "permit_isolation_points_tenant_id_removed_by_fkey"
  users ||--o{ permit_isolation_points : "permit_isolation_points_tenant_id_verified_by_fkey"
  users ||--o{ permit_simops_decisions : "permit_simops_decisions_tenant_id_decided_by_fkey"
  permits ||--o{ permit_simops_decisions : "permit_simops_decisions_tenant_id_first_permit_id_fkey"
  tenants ||--o{ permit_simops_decisions : "permit_simops_decisions_tenant_id_fkey"
  permits ||--o{ permit_simops_decisions : "permit_simops_decisions_tenant_id_second_permit_id_fkey"
  users ||--o{ permit_type_versions : "permit_type_versions_tenant_id_created_by_fkey"
  tenants ||--o{ permit_type_versions : "permit_type_versions_tenant_id_fkey"
  users ||--o{ permit_type_versions : "permit_type_versions_tenant_id_published_by_fkey"
  permit_types ||--o{ permit_type_versions : "permit_type_versions_tenant_id_type_id_fkey"
  users ||--o{ permit_types : "permit_types_tenant_id_created_by_fkey"
  tenants ||--o{ permit_types : "permit_types_tenant_id_fkey"
  sites ||--o{ permit_types : "permit_types_tenant_id_site_id_fkey"
  users ||--o{ permit_zones : "permit_zones_tenant_id_archived_by_fkey"
  users ||--o{ permit_zones : "permit_zones_tenant_id_created_by_fkey"
  tenants ||--o{ permit_zones : "permit_zones_tenant_id_fkey"
  sites ||--o{ permit_zones : "permit_zones_tenant_id_site_id_fkey"
  users ||--o{ permits : "permits_tenant_id_activated_by_fkey"
  users ||--o{ permits : "permits_tenant_id_closed_by_fkey"
  users ||--o{ permits : "permits_tenant_id_created_by_fkey"
  tenants ||--o{ permits : "permits_tenant_id_fkey"
  inspections ||--o{ permits : "permits_tenant_id_inspection_id_fkey"
  people ||--o{ permits : "permits_tenant_id_responsible_person_id_fkey"
  sites ||--o{ permits : "permits_tenant_id_site_id_fkey"
  users ||--o{ permits : "permits_tenant_id_submitted_by_fkey"
  task_analyses ||--o{ permits : "permits_tenant_id_task_analysis_id_fkey"
  permit_types ||--o{ permits : "permits_tenant_id_type_id_fkey"
  permit_type_versions ||--o{ permits : "permits_tenant_id_type_version_id_fkey"
  permit_zones ||--o{ permits : "permits_tenant_id_zone_id_fkey"
  tenants ||--o{ person_fitness : "person_fitness_tenant_id_fkey"
  people ||--o{ person_fitness : "person_fitness_tenant_id_person_id_fkey"
  users ||--o{ person_fitness : "person_fitness_tenant_id_recorded_by_fkey"
  users ||--o{ ppe_issues : "ppe_issues_tenant_id_closed_by_fkey"
  users ||--o{ ppe_issues : "ppe_issues_tenant_id_created_by_fkey"
  tenants ||--o{ ppe_issues : "ppe_issues_tenant_id_fkey"
  ppe_items ||--o{ ppe_issues : "ppe_issues_tenant_id_item_id_fkey"
  people ||--o{ ppe_issues : "ppe_issues_tenant_id_person_id_fkey"
  sites ||--o{ ppe_issues : "ppe_issues_tenant_id_site_id_fkey"
  users ||--o{ ppe_items : "ppe_items_tenant_id_created_by_fkey"
  tenants ||--o{ ppe_items : "ppe_items_tenant_id_fkey"
  users ||--o{ qualification_proofs : "qualification_proofs_tenant_id_created_by_fkey"
  stored_files ||--o{ qualification_proofs : "qualification_proofs_tenant_id_file_id_fkey"
  tenants ||--o{ qualification_proofs : "qualification_proofs_tenant_id_fkey"
  qualifications ||--o{ qualification_proofs : "qualification_proofs_tenant_id_qualification_id_fkey"
  users ||--o{ qualification_types : "qualification_types_tenant_id_created_by_fkey"
  tenants ||--o{ qualification_types : "qualification_types_tenant_id_fkey"
  users ||--o{ qualifications : "qualifications_tenant_id_created_by_fkey"
  tenants ||--o{ qualifications : "qualifications_tenant_id_fkey"
  people ||--o{ qualifications : "qualifications_tenant_id_person_id_fkey"
  training_sessions ||--o{ qualifications : "qualifications_tenant_id_training_session_id_fkey"
  qualification_types ||--o{ qualifications : "qualifications_tenant_id_type_id_fkey"
  users ||--o{ qualifications : "qualifications_tenant_id_withdrawn_by_fkey"
  tenants ||--o{ refresh_tokens : "refresh_tokens_tenant_id_fkey"
  auth_sessions ||--o{ refresh_tokens : "refresh_tokens_tenant_id_session_id_fkey"
  users ||--o{ risk_assessments : "risk_assessments_tenant_id_created_by_fkey"
  tenants ||--o{ risk_assessments : "risk_assessments_tenant_id_fkey"
  risk_matrix_versions ||--o{ risk_assessments : "risk_assessments_tenant_id_matrix_version_id_fkey"
  risks ||--o{ risk_assessments : "risk_assessments_tenant_id_risk_id_fkey"
  users ||--o{ risk_assessments : "risk_assessments_tenant_id_validated_by_fkey"
  users ||--o{ risk_matrices : "risk_matrices_tenant_id_created_by_fkey"
  tenants ||--o{ risk_matrices : "risk_matrices_tenant_id_fkey"
  sites ||--o{ risk_matrices : "risk_matrices_tenant_id_site_id_fkey"
  users ||--o{ risk_matrix_versions : "risk_matrix_versions_tenant_id_created_by_fkey"
  tenants ||--o{ risk_matrix_versions : "risk_matrix_versions_tenant_id_fkey"
  risk_matrices ||--o{ risk_matrix_versions : "risk_matrix_versions_tenant_id_matrix_id_fkey"
  users ||--o{ risk_matrix_versions : "risk_matrix_versions_tenant_id_published_by_fkey"
  users ||--o{ risks : "risks_tenant_id_created_by_fkey"
  tenants ||--o{ risks : "risks_tenant_id_fkey"
  sites ||--o{ risks : "risks_tenant_id_site_id_fkey"
  companies ||--o{ role_assignments : "role_assignments_tenant_id_company_id_fkey"
  departments ||--o{ role_assignments : "role_assignments_tenant_id_department_id_fkey"
  tenants ||--o{ role_assignments : "role_assignments_tenant_id_fkey"
  roles ||--o{ role_assignments : "role_assignments_tenant_id_role_id_fkey"
  sites ||--o{ role_assignments : "role_assignments_tenant_id_site_id_fkey"
  users ||--o{ role_assignments : "role_assignments_tenant_id_user_id_fkey"
  tenants ||--o{ role_permissions : "role_permissions_tenant_id_fkey"
  roles ||--o{ role_permissions : "role_permissions_tenant_id_role_id_fkey"
  tenants ||--o{ roles : "roles_tenant_id_fkey"
  companies ||--o{ sites : "sites_tenant_id_company_id_fkey"
  tenants ||--o{ sites : "sites_tenant_id_fkey"
  users ||--o{ spill_photos : "spill_photos_tenant_id_archived_by_fkey"
  users ||--o{ spill_photos : "spill_photos_tenant_id_created_by_fkey"
  stored_files ||--o{ spill_photos : "spill_photos_tenant_id_file_id_fkey"
  tenants ||--o{ spill_photos : "spill_photos_tenant_id_fkey"
  spills ||--o{ spill_photos : "spill_photos_tenant_id_spill_id_fkey"
  users ||--o{ spills : "spills_tenant_id_created_by_fkey"
  tenants ||--o{ spills : "spills_tenant_id_fkey"
  incidents ||--o{ spills : "spills_tenant_id_incident_id_fkey"
  sites ||--o{ spills : "spills_tenant_id_site_id_fkey"
  tenants ||--o{ stored_files : "stored_files_tenant_id_fkey"
  users ||--o{ stored_files : "stored_files_tenant_id_uploaded_by_fkey"
  devices ||--o{ sync_receipts : "sync_receipts_tenant_id_device_id_fkey"
  tenants ||--o{ sync_receipts : "sync_receipts_tenant_id_fkey"
  users ||--o{ sync_receipts : "sync_receipts_tenant_id_user_id_fkey"
  task_analyses ||--o{ task_analyses : "task_analyses_tenant_id_copied_from_id_fkey"
  users ||--o{ task_analyses : "task_analyses_tenant_id_created_by_fkey"
  tenants ||--o{ task_analyses : "task_analyses_tenant_id_fkey"
  risk_matrix_versions ||--o{ task_analyses : "task_analyses_tenant_id_matrix_version_id_fkey"
  users ||--o{ task_analyses : "task_analyses_tenant_id_retired_by_fkey"
  sites ||--o{ task_analyses : "task_analyses_tenant_id_site_id_fkey"
  users ||--o{ task_analyses : "task_analyses_tenant_id_submitted_by_fkey"
  users ||--o{ task_analyses : "task_analyses_tenant_id_validated_by_fkey"
  users ||--o{ training_courses : "training_courses_tenant_id_created_by_fkey"
  tenants ||--o{ training_courses : "training_courses_tenant_id_fkey"
  qualification_types ||--o{ training_courses : "training_courses_tenant_id_qualification_type_id_fkey"
  users ||--o{ training_participants : "training_participants_tenant_id_created_by_fkey"
  tenants ||--o{ training_participants : "training_participants_tenant_id_fkey"
  people ||--o{ training_participants : "training_participants_tenant_id_person_id_fkey"
  qualifications ||--o{ training_participants : "training_participants_tenant_id_qualification_id_fkey"
  users ||--o{ training_participants : "training_participants_tenant_id_removed_by_fkey"
  training_sessions ||--o{ training_participants : "training_participants_tenant_id_session_id_fkey"
  users ||--o{ training_sessions : "training_sessions_tenant_id_cancelled_by_fkey"
  training_courses ||--o{ training_sessions : "training_sessions_tenant_id_course_id_fkey"
  users ||--o{ training_sessions : "training_sessions_tenant_id_created_by_fkey"
  tenants ||--o{ training_sessions : "training_sessions_tenant_id_fkey"
  sites ||--o{ training_sessions : "training_sessions_tenant_id_site_id_fkey"
  users ||--o{ training_sessions : "training_sessions_tenant_id_validated_by_fkey"
  tenants ||--o{ users : "users_tenant_id_fkey"
  users ||--o{ waste_lots : "waste_lots_tenant_id_created_by_fkey"
  tenants ||--o{ waste_lots : "waste_lots_tenant_id_fkey"
  sites ||--o{ waste_lots : "waste_lots_tenant_id_site_id_fkey"
  waste_types ||--o{ waste_lots : "waste_lots_tenant_id_type_id_fkey"
  users ||--o{ waste_manifest_files : "waste_manifest_files_tenant_id_created_by_fkey"
  stored_files ||--o{ waste_manifest_files : "waste_manifest_files_tenant_id_file_id_fkey"
  tenants ||--o{ waste_manifest_files : "waste_manifest_files_tenant_id_fkey"
  waste_manifests ||--o{ waste_manifest_files : "waste_manifest_files_tenant_id_manifest_id_fkey"
  users ||--o{ waste_manifest_lots : "waste_manifest_lots_tenant_id_added_by_fkey"
  tenants ||--o{ waste_manifest_lots : "waste_manifest_lots_tenant_id_fkey"
  waste_lots ||--o{ waste_manifest_lots : "waste_manifest_lots_tenant_id_lot_id_fkey"
  waste_manifests ||--o{ waste_manifest_lots : "waste_manifest_lots_tenant_id_manifest_id_fkey"
  contractors ||--o{ waste_manifests : "waste_manifests_tenant_id_collector_id_fkey"
  users ||--o{ waste_manifests : "waste_manifests_tenant_id_created_by_fkey"
  tenants ||--o{ waste_manifests : "waste_manifests_tenant_id_fkey"
  sites ||--o{ waste_manifests : "waste_manifests_tenant_id_site_id_fkey"
  waste_types ||--o{ waste_manifests : "waste_manifests_tenant_id_type_id_fkey"
  users ||--o{ waste_types : "waste_types_tenant_id_created_by_fkey"
  tenants ||--o{ waste_types : "waste_types_tenant_id_fkey"
  users ||--o{ worked_hours : "worked_hours_tenant_id_created_by_fkey"
  tenants ||--o{ worked_hours : "worked_hours_tenant_id_fkey"
  sites ||--o{ worked_hours : "worked_hours_tenant_id_site_id_fkey"
  users ||--o{ worked_hours : "worked_hours_tenant_id_updated_by_fkey"
  tenants ||--o{ worked_hours_periods : "worked_hours_periods_tenant_id_fkey"
  sites ||--o{ worked_hours_periods : "worked_hours_periods_tenant_id_site_id_fkey"
  users ||--o{ worked_hours_periods : "worked_hours_periods_tenant_id_validated_by_fkey"
```

## Tables

### `account_tokens`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `purpose` | account_token_purpose | non |  |
| `token_hash` | text | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `expires_at` | timestamp(3) with time zone | non |  |
| `used_at` | timestamp(3) with time zone | oui |  |

Contraintes, index uniques et déclencheurs :

- `account_tokens_expiry_check` : `CHECK ((expires_at > created_at))`
- `account_tokens_hash_format_check` : `CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))`
- `account_tokens_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `account_tokens_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `account_tokens_pkey` : `PRIMARY KEY (id)`
- `account_tokens_token_hash_key` : `CREATE UNIQUE INDEX account_tokens_token_hash_key ON public.account_tokens USING btree (token_hash)`

### `audit_events`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `occurred_at` | timestamp(6) with time zone | non | `CURRENT_TIMESTAMP` |
| `actor_type` | audit_actor_type | non |  |
| `actor_user_id` | uuid | oui |  |
| `action` | text | non |  |
| `resource_type` | text | oui |  |
| `resource_id` | uuid | oui |  |
| `from_status` | text | oui |  |
| `to_status` | text | oui |  |
| `reason` | text | oui |  |
| `metadata` | jsonb | non | `'{}'::jsonb` |
| `request_id` | text | oui |  |
| `session_id` | uuid | oui |  |
| `ip_address` | inet | oui |  |
| `user_agent` | text | oui |  |

Contraintes, index uniques et déclencheurs :

- `audit_events_action_format_check` : `CHECK (((action ~ '^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_]*)+$'::text) AND (char_length(action) <= 100)))`
- `audit_events_actor_check` : `CHECK (((actor_type = 'USER'::audit_actor_type) = (actor_user_id IS NOT NULL)))`
- `audit_events_metadata_object_check` : `CHECK ((jsonb_typeof(metadata) = 'object'::text))`
- `audit_events_resource_check` : `CHECK (((resource_id IS NULL) OR (resource_type IS NOT NULL)))`
- `audit_events_transition_check` : `CHECK (((from_status IS NULL) = (to_status IS NULL)))`
- `audit_events_tenant_id_actor_user_id_fkey` : `FOREIGN KEY (tenant_id, actor_user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_events_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_events_pkey` : `PRIMARY KEY (id)`
- déclencheur `audit_events_no_truncate` → `audit_events_refuse_change()`
- déclencheur `audit_events_no_update_delete` → `audit_events_refuse_change()`
- déclencheur `audit_events_server_time` → `audit_events_set_occurred_at()`

### `audit_findings`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `audit_id` | uuid | non |  |
| `rank` | integer | non |  |
| `classification` | audit_finding_class | non |  |
| `point_id` | uuid | oui |  |
| `description` | character varying(2000) | non |  |
| `requirement` | character varying(300) | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `withdrawn_at` | timestamp(3) with time zone | oui |  |
| `withdrawn_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `audit_findings_check` : `CHECK (((rank >= 1) AND (description IS NOT NULL) AND (length(btrim((description)::text)) > 0) AND ((requirement IS NULL) OR (length(btrim((requirement)::text)) > 0)) AND ((withdrawn_at IS NULL) = (withdrawn_by IS NULL))))`
- `audit_findings_tenant_id_audit_id_fkey` : `FOREIGN KEY (tenant_id, audit_id) REFERENCES audits(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_findings_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_findings_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_findings_tenant_id_withdrawn_by_fkey` : `FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_findings_pkey` : `PRIMARY KEY (id)`
- `audit_findings_audit_id_rank_key` : `CREATE UNIQUE INDEX audit_findings_audit_id_rank_key ON public.audit_findings USING btree (audit_id, rank)`
- `audit_findings_tenant_id_id_key` : `CREATE UNIQUE INDEX audit_findings_tenant_id_id_key ON public.audit_findings USING btree (tenant_id, id)`
- déclencheur `audit_findings_guard` → `audit_findings_guard()`

### `audit_members`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `audit_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `added_by` | uuid | non |  |
| `added_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `removed_at` | timestamp(3) with time zone | oui |  |
| `removed_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `audit_members_removed_check` : `CHECK (((removed_at IS NULL) = (removed_by IS NULL)))`
- `audit_members_tenant_id_added_by_fkey` : `FOREIGN KEY (tenant_id, added_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_members_tenant_id_audit_id_fkey` : `FOREIGN KEY (tenant_id, audit_id) REFERENCES audits(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_members_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_members_tenant_id_removed_by_fkey` : `FOREIGN KEY (tenant_id, removed_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_members_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audit_members_pkey` : `PRIMARY KEY (id)`
- `audit_members_active_key` : `CREATE UNIQUE INDEX audit_members_active_key ON public.audit_members USING btree (audit_id, user_id) WHERE (removed_at IS NULL)`
- déclencheur `audit_members_guard` → `audit_members_guard()`

### `audits`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | character varying(32) | non |  |
| `status` | audit_status | non | `'PLANNED'::audit_status` |
| `site_id` | uuid | non |  |
| `template_id` | uuid | non |  |
| `checklist_version_id` | uuid | oui |  |
| `title` | character varying(200) | non |  |
| `scope` | character varying(2000) | non |  |
| `planned_date` | date | non |  |
| `lead_auditor_id` | uuid | non |  |
| `conclusion` | character varying(4000) | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `started_at` | timestamp(3) with time zone | oui |  |
| `completed_at` | timestamp(3) with time zone | oui |  |
| `closed_at` | timestamp(3) with time zone | oui |  |
| `cancelled_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `audits_cancelled_check` : `CHECK (((status = 'CANCELLED'::audit_status) = (cancelled_at IS NOT NULL)))`
- `audits_closed_check` : `CHECK (((status = 'CLOSED'::audit_status) = (closed_at IS NOT NULL)))`
- `audits_completed_check` : `CHECK ((((status = ANY (ARRAY['COMPLETED'::audit_status, 'CLOSED'::audit_status])) = (completed_at IS NOT NULL)) AND ((status <> ALL (ARRAY['COMPLETED'::audit_status, 'CLOSED'::audit_status])) OR (conclusion IS NOT NULL))))`
- `audits_started_check` : `CHECK ((((started_at IS NULL) = (checklist_version_id IS NULL)) AND ((status <> 'PLANNED'::audit_status) OR (started_at IS NULL)) AND ((status <> ALL (ARRAY['IN_PROGRESS'::audit_status, 'COMPLETED'::audit_status, 'CLOSED'::audit_status])) OR (started_at IS NOT NULL))))`
- `audits_text_check` : `CHECK (((title IS NOT NULL) AND (length(btrim((title)::text)) > 0) AND (scope IS NOT NULL) AND (length(btrim((scope)::text)) > 0) AND ((conclusion IS NULL) OR (length(btrim((conclusion)::text)) > 0))))`
- `audits_tenant_id_checklist_version_id_fkey` : `FOREIGN KEY (tenant_id, checklist_version_id) REFERENCES checklist_template_versions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audits_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audits_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audits_tenant_id_lead_auditor_id_fkey` : `FOREIGN KEY (tenant_id, lead_auditor_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audits_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audits_tenant_id_template_id_fkey` : `FOREIGN KEY (tenant_id, template_id) REFERENCES checklist_templates(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `audits_pkey` : `PRIMARY KEY (id)`
- `audits_tenant_id_number_key` : `CREATE UNIQUE INDEX audits_tenant_id_number_key ON public.audits USING btree (tenant_id, number)`
- déclencheur `audits_guard` → `audits_guard()`

### `auth_sessions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `expires_at` | timestamp(3) with time zone | non |  |
| `revoked_at` | timestamp(3) with time zone | oui |  |
| `revoked_reason` | text | oui |  |
| `device_id` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `auth_sessions_tenant_id_device_id_fkey` : `FOREIGN KEY (tenant_id, device_id) REFERENCES devices(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `auth_sessions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `auth_sessions_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `auth_sessions_pkey` : `PRIMARY KEY (id)`
- déclencheur `auth_sessions_device_guard` → `auth_sessions_device_guard()`

### `capa_actions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | character varying(32) | non |  |
| `status` | capa_status | non | `'OPEN'::capa_status` |
| `type` | capa_type | non |  |
| `priority` | capa_priority | non |  |
| `title` | character varying(200) | non |  |
| `description` | text | oui |  |
| `site_id` | uuid | non |  |
| `owner_id` | uuid | non |  |
| `due_date` | date | non |  |
| `source_type` | capa_source_type | oui |  |
| `source_id` | uuid | oui |  |
| `source_reference` | character varying(32) | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `started_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |
| `closed_at` | timestamp(3) with time zone | oui |  |
| `completed_at` | timestamp(3) with time zone | oui |  |
| `verified_at` | timestamp(3) with time zone | oui |  |
| `verified_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `capa_actions_closed_check` : `CHECK ((((status)::text = 'CLOSED'::text) = (closed_at IS NOT NULL)))`
- `capa_actions_completed_check` : `CHECK ( CASE (status)::text WHEN 'OPEN'::text THEN (completed_at IS NULL) WHEN 'IN_PROGRESS'::text THEN (completed_at IS NULL) WHEN 'CANCELLED'::text THEN true ELSE (completed_at IS NOT NULL) END)`
- `capa_actions_source_check` : `CHECK ((num_nulls(source_type, source_id, source_reference) = ANY (ARRAY[0, 3])))`
- `capa_actions_started_check` : `CHECK ( CASE (status)::text WHEN 'OPEN'::text THEN (started_at IS NULL) WHEN 'CANCELLED'::text THEN true ELSE (started_at IS NOT NULL) END)`
- `capa_actions_title_check` : `CHECK ((length(btrim((title)::text)) > 0))`
- `capa_actions_verification_check` : `CHECK (((num_nulls(verified_by, verified_at) = ANY (ARRAY[0, 2])) AND ((verified_by IS NULL) OR ((status)::text = ANY (ARRAY['VERIFIED'::text, 'CLOSED'::text]))) AND (((status)::text <> 'VERIFIED'::text) OR (verified_by IS NOT NULL))))`
- `capa_actions_verifier_check` : `CHECK ((verified_by <> owner_id))`
- `capa_actions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_actions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_actions_tenant_id_owner_id_fkey` : `FOREIGN KEY (tenant_id, owner_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_actions_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_actions_tenant_id_verified_by_fkey` : `FOREIGN KEY (tenant_id, verified_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_actions_pkey` : `PRIMARY KEY (id)`
- `capa_actions_tenant_id_number_key` : `CREATE UNIQUE INDEX capa_actions_tenant_id_number_key ON public.capa_actions USING btree (tenant_id, number)`
- déclencheur `capa_actions_guard` → `capa_actions_guard()`

### `capa_evidence`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `capa_action_id` | uuid | non |  |
| `file_id` | uuid | non |  |
| `caption` | character varying(200) | oui |  |
| `original_size_bytes` | integer | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `capa_evidence_archive_check` : `CHECK ((num_nulls(archived_at, archived_by) = ANY (ARRAY[0, 2])))`
- `capa_evidence_original_size_check` : `CHECK (((original_size_bytes IS NULL) OR (original_size_bytes > 0)))`
- `capa_evidence_tenant_id_archived_by_fkey` : `FOREIGN KEY (tenant_id, archived_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_evidence_tenant_id_capa_action_id_fkey` : `FOREIGN KEY (tenant_id, capa_action_id) REFERENCES capa_actions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_evidence_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_evidence_tenant_id_file_id_fkey` : `FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_evidence_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `capa_evidence_pkey` : `PRIMARY KEY (id)`
- `capa_evidence_tenant_id_file_id_key` : `CREATE UNIQUE INDEX capa_evidence_tenant_id_file_id_key ON public.capa_evidence USING btree (tenant_id, file_id)`
- déclencheur `capa_evidence_guard` → `capa_evidence_guard()`

### `checklist_template_versions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `template_id` | uuid | non |  |
| `number` | integer | non |  |
| `status` | checklist_version_status | non | `'DRAFT'::checklist_version_status` |
| `definition` | jsonb | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `published_by` | uuid | oui |  |
| `published_at` | timestamp(3) with time zone | oui |  |
| `retired_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `checklist_template_versions_definition_check` : `CHECK (((jsonb_typeof(definition) = 'object'::text) AND (jsonb_typeof((definition -> 'sections'::text)) = 'array'::text)))`
- `checklist_template_versions_number_check` : `CHECK ((number >= 1))`
- `checklist_template_versions_published_check` : `CHECK ((((status = 'DRAFT'::checklist_version_status) = (published_at IS NULL)) AND ((published_at IS NULL) = (published_by IS NULL))))`
- `checklist_template_versions_retired_check` : `CHECK (((status = 'RETIRED'::checklist_version_status) = (retired_at IS NOT NULL)))`
- `checklist_template_versions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `checklist_template_versions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `checklist_template_versions_tenant_id_published_by_fkey` : `FOREIGN KEY (tenant_id, published_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `checklist_template_versions_tenant_id_template_id_fkey` : `FOREIGN KEY (tenant_id, template_id) REFERENCES checklist_templates(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `checklist_template_versions_pkey` : `PRIMARY KEY (id)`
- `checklist_template_versions_one_draft_idx` : `CREATE UNIQUE INDEX checklist_template_versions_one_draft_idx ON public.checklist_template_versions USING btree (template_id) WHERE (status = 'DRAFT'::checklist_version_status)`
- `checklist_template_versions_one_published_idx` : `CREATE UNIQUE INDEX checklist_template_versions_one_published_idx ON public.checklist_template_versions USING btree (template_id) WHERE (status = 'PUBLISHED'::checklist_version_status)`
- `checklist_template_versions_template_id_number_key` : `CREATE UNIQUE INDEX checklist_template_versions_template_id_number_key ON public.checklist_template_versions USING btree (template_id, number)`
- déclencheur `checklist_template_versions_guard` → `checklist_template_versions_guard()`

### `checklist_templates`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | character varying(32) | non |  |
| `status` | checklist_status | non | `'ACTIVE'::checklist_status` |
| `site_id` | uuid | oui |  |
| `title` | jsonb | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `checklist_templates_archived_check` : `CHECK (((status = 'ARCHIVED'::checklist_status) = (archived_at IS NOT NULL)))`
- `checklist_templates_title_check` : `CHECK ((jsonb_typeof(title) = 'object'::text))`
- `checklist_templates_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `checklist_templates_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `checklist_templates_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `checklist_templates_pkey` : `PRIMARY KEY (id)`
- `checklist_templates_tenant_id_number_key` : `CREATE UNIQUE INDEX checklist_templates_tenant_id_number_key ON public.checklist_templates USING btree (tenant_id, number)`
- déclencheur `checklist_templates_guard` → `checklist_templates_guard()`

### `companies`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `name` | text | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `companies_archive_check` : `CHECK (((archived_at IS NULL) = (archived_by IS NULL)))`
- `companies_code_format_check` : `CHECK (((code ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$'::text) AND ((char_length(code) >= 2) AND (char_length(code) <= 20))))`
- `companies_name_check` : `CHECK (((char_length(btrim(name)) >= 2) AND (char_length(btrim(name)) <= 120)))`
- `companies_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `companies_pkey` : `PRIMARY KEY (id)`
- `companies_tenant_id_code_key` : `CREATE UNIQUE INDEX companies_tenant_id_code_key ON public.companies USING btree (tenant_id, code)`

### `compliance_assessments`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `framework_id` | uuid | non |  |
| `version_id` | uuid | non |  |
| `requirement_id` | uuid | non |  |
| `clause` | character varying(40) | non |  |
| `status` | compliance_status | non |  |
| `assessed_on` | date | non |  |
| `evidence` | text | non |  |
| `audit_finding_id` | uuid | oui |  |
| `audit_finding_reference` | character varying(40) | oui |  |
| `capa_action_id` | uuid | oui |  |
| `capa_action_number` | character varying(32) | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `compliance_assessments_capa_check` : `CHECK (((capa_action_id IS NULL) = (capa_action_number IS NULL)))`
- `compliance_assessments_evidence_check` : `CHECK (((evidence IS NOT NULL) AND (length(btrim(evidence)) > 0)))`
- `compliance_assessments_finding_check` : `CHECK (((audit_finding_id IS NULL) = (audit_finding_reference IS NULL)))`
- `compliance_assessments_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_assessments_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_assessments_tenant_id_framework_id_fkey` : `FOREIGN KEY (tenant_id, framework_id) REFERENCES compliance_frameworks(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_assessments_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_assessments_tenant_id_version_id_fkey` : `FOREIGN KEY (tenant_id, version_id) REFERENCES compliance_framework_versions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_assessments_pkey` : `PRIMARY KEY (id)`
- `compliance_assessments_tenant_id_id_key` : `CREATE UNIQUE INDEX compliance_assessments_tenant_id_id_key ON public.compliance_assessments USING btree (tenant_id, id)`
- déclencheur `compliance_assessments_guard` → `compliance_assessments_guard()`

### `compliance_framework_versions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `framework_id` | uuid | non |  |
| `number` | integer | non |  |
| `status` | compliance_version_status | non | `'DRAFT'::compliance_version_status` |
| `label` | character varying(60) | non | `''::character varying` |
| `definition` | jsonb | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `published_by` | uuid | oui |  |
| `published_at` | timestamp(3) with time zone | oui |  |
| `retired_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `compliance_framework_versions_definition_check` : `CHECK (((jsonb_typeof(definition) = 'object'::text) AND (jsonb_typeof((definition -> 'requirements'::text)) = 'array'::text)))`
- `compliance_framework_versions_number_check` : `CHECK ((number >= 1))`
- `compliance_framework_versions_published_check` : `CHECK ((((status = 'DRAFT'::compliance_version_status) = (published_at IS NULL)) AND ((published_at IS NULL) = (published_by IS NULL))))`
- `compliance_framework_versions_retired_check` : `CHECK (((status = 'RETIRED'::compliance_version_status) = (retired_at IS NOT NULL)))`
- `compliance_framework_versions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_framework_versions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_framework_versions_tenant_id_framework_id_fkey` : `FOREIGN KEY (tenant_id, framework_id) REFERENCES compliance_frameworks(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_framework_versions_tenant_id_published_by_fkey` : `FOREIGN KEY (tenant_id, published_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_framework_versions_pkey` : `PRIMARY KEY (id)`
- `compliance_framework_versions_framework_id_number_key` : `CREATE UNIQUE INDEX compliance_framework_versions_framework_id_number_key ON public.compliance_framework_versions USING btree (framework_id, number)`
- `compliance_framework_versions_one_draft_idx` : `CREATE UNIQUE INDEX compliance_framework_versions_one_draft_idx ON public.compliance_framework_versions USING btree (framework_id) WHERE (status = 'DRAFT'::compliance_version_status)`
- `compliance_framework_versions_one_published_idx` : `CREATE UNIQUE INDEX compliance_framework_versions_one_published_idx ON public.compliance_framework_versions USING btree (framework_id) WHERE (status = 'PUBLISHED'::compliance_version_status)`
- déclencheur `compliance_framework_versions_guard` → `compliance_framework_versions_guard()`

### `compliance_frameworks`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | character varying(40) | non |  |
| `kind` | compliance_framework_kind | non |  |
| `title` | character varying(200) | non |  |
| `status` | compliance_framework_status | non | `'ACTIVE'::compliance_framework_status` |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `compliance_frameworks_archived_check` : `CHECK (((status = 'ARCHIVED'::compliance_framework_status) = (archived_at IS NOT NULL)))`
- `compliance_frameworks_code_check` : `CHECK (((code)::text ~ '^[A-Z][A-Z0-9_-]*$'::text))`
- `compliance_frameworks_title_check` : `CHECK (((title IS NOT NULL) AND (length(btrim((title)::text)) > 0)))`
- `compliance_frameworks_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_frameworks_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_frameworks_pkey` : `PRIMARY KEY (id)`
- `compliance_frameworks_tenant_id_code_key` : `CREATE UNIQUE INDEX compliance_frameworks_tenant_id_code_key ON public.compliance_frameworks USING btree (tenant_id, code)`
- déclencheur `compliance_frameworks_guard` → `compliance_frameworks_guard()`

### `compliance_site_frameworks`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `framework_id` | uuid | non |  |
| `applied_by` | uuid | non |  |
| `applied_at` | timestamp(3) with time zone | non |  |
| `withdrawn_by` | uuid | oui |  |
| `withdrawn_at` | timestamp(3) with time zone | oui |  |
| `withdrawal_reason` | text | oui |  |

Contraintes, index uniques et déclencheurs :

- `compliance_site_frameworks_withdrawn_check` : `CHECK ((((withdrawn_at IS NULL) = (withdrawn_by IS NULL)) AND ((withdrawn_at IS NULL) = (withdrawal_reason IS NULL)) AND ((withdrawal_reason IS NULL) OR (length(btrim(withdrawal_reason)) > 0))))`
- `compliance_site_frameworks_tenant_id_applied_by_fkey` : `FOREIGN KEY (tenant_id, applied_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_site_frameworks_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_site_frameworks_tenant_id_framework_id_fkey` : `FOREIGN KEY (tenant_id, framework_id) REFERENCES compliance_frameworks(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_site_frameworks_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_site_frameworks_tenant_id_withdrawn_by_fkey` : `FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `compliance_site_frameworks_pkey` : `PRIMARY KEY (id)`
- `compliance_site_frameworks_in_force_idx` : `CREATE UNIQUE INDEX compliance_site_frameworks_in_force_idx ON public.compliance_site_frameworks USING btree (site_id, framework_id) WHERE (withdrawn_at IS NULL)`
- `compliance_site_frameworks_tenant_id_id_key` : `CREATE UNIQUE INDEX compliance_site_frameworks_tenant_id_id_key ON public.compliance_site_frameworks USING btree (tenant_id, id)`
- déclencheur `compliance_site_frameworks_guard` → `compliance_site_frameworks_guard()`

### `consumption_items`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `labels` | jsonb | non |  |
| `unit` | text | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `consumption_items_text_check` : `CHECK (((length(btrim(code)) > 0) AND (length(btrim(unit)) > 0)))`
- `consumption_items_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumption_items_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumption_items_pkey` : `PRIMARY KEY (id)`
- `consumption_items_tenant_id_code_key` : `CREATE UNIQUE INDEX consumption_items_tenant_id_code_key ON public.consumption_items USING btree (tenant_id, code)`
- déclencheur `consumption_items_guard` → `consumption_items_guard()`

### `consumption_periods`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `period` | character varying(7) | non |  |
| `validated_by` | uuid | non |  |
| `validated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `consumption_periods_period_check` : `CHECK (((period)::text ~ '^\d{4}-(0[1-9]\|1[0-2])$'::text))`
- `consumption_periods_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumption_periods_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumption_periods_tenant_id_validated_by_fkey` : `FOREIGN KEY (tenant_id, validated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumption_periods_pkey` : `PRIMARY KEY (id)`
- `consumption_periods_tenant_id_site_id_period_key` : `CREATE UNIQUE INDEX consumption_periods_tenant_id_site_id_period_key ON public.consumption_periods USING btree (tenant_id, site_id, period)`
- déclencheur `consumption_periods_guard` → `consumption_periods_guard()`

### `consumptions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `period` | character varying(7) | non |  |
| `item_id` | uuid | non |  |
| `quantity` | numeric(18,3) | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_by` | uuid | non |  |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `consumptions_period_check` : `CHECK (((period)::text ~ '^\d{4}-(0[1-9]\|1[0-2])$'::text))`
- `consumptions_quantity_check` : `CHECK ((quantity >= (0)::numeric))`
- `consumptions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumptions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumptions_tenant_id_item_id_fkey` : `FOREIGN KEY (tenant_id, item_id) REFERENCES consumption_items(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumptions_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumptions_tenant_id_updated_by_fkey` : `FOREIGN KEY (tenant_id, updated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `consumptions_pkey` : `PRIMARY KEY (id)`
- `consumptions_tenant_id_site_id_period_item_id_key` : `CREATE UNIQUE INDEX consumptions_tenant_id_site_id_period_item_id_key ON public.consumptions USING btree (tenant_id, site_id, period, item_id)`
- déclencheur `consumptions_guard` → `consumptions_guard()`

### `contractor_document_files`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `document_id` | uuid | non |  |
| `file_id` | uuid | non |  |
| `valid_until` | date | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `contractor_document_files_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_document_files_tenant_id_document_id_fkey` : `FOREIGN KEY (tenant_id, document_id) REFERENCES contractor_documents(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_document_files_tenant_id_file_id_fkey` : `FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_document_files_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_document_files_pkey` : `PRIMARY KEY (id)`
- `contractor_document_files_tenant_id_file_id_key` : `CREATE UNIQUE INDEX contractor_document_files_tenant_id_file_id_key ON public.contractor_document_files USING btree (tenant_id, file_id)`
- déclencheur `contractor_document_files_guard` → `contractor_document_files_guard()`

### `contractor_documents`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `contractor_id` | uuid | non |  |
| `title` | character varying(200) | non |  |
| `required` | boolean | non |  |
| `withdrawn_at` | timestamp(3) with time zone | oui |  |
| `withdrawn_by` | uuid | oui |  |
| `withdrawal_reason` | text | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `contractor_documents_title_check` : `CHECK (((title IS NOT NULL) AND (length(btrim((title)::text)) > 0)))`
- `contractor_documents_withdrawal_check` : `CHECK ((((withdrawn_at IS NULL) AND (withdrawn_by IS NULL) AND (withdrawal_reason IS NULL)) OR ((withdrawn_at IS NOT NULL) AND (withdrawn_by IS NOT NULL) AND (withdrawal_reason IS NOT NULL) AND (length(btrim(withdrawal_reason)) > 0))))`
- `contractor_documents_tenant_id_contractor_id_fkey` : `FOREIGN KEY (tenant_id, contractor_id) REFERENCES contractors(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_documents_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_documents_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_documents_pkey` : `PRIMARY KEY (id)`
- déclencheur `contractor_documents_guard` → `contractor_documents_guard()`

### `contractor_worked_hours`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `period` | character varying(7) | non |  |
| `contractor_id` | uuid | non |  |
| `hours` | integer | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_by` | uuid | non |  |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `contractor_worked_hours_hours_check` : `CHECK (((hours >= 0) AND (hours <= 5000000)))`
- `contractor_worked_hours_period_check` : `CHECK (((period)::text ~ '^[0-9]{4}-(0[1-9]\|1[0-2])$'::text))`
- `contractor_worked_hours_tenant_id_contractor_id_fkey` : `FOREIGN KEY (tenant_id, contractor_id) REFERENCES contractors(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_worked_hours_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_worked_hours_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_worked_hours_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_worked_hours_tenant_id_updated_by_fkey` : `FOREIGN KEY (tenant_id, updated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractor_worked_hours_pkey` : `PRIMARY KEY (id)`
- `contractor_worked_hours_tenant_id_site_id_period_contractor_key` : `CREATE UNIQUE INDEX contractor_worked_hours_tenant_id_site_id_period_contractor_key ON public.contractor_worked_hours USING btree (tenant_id, site_id, period, contractor_id)`
- déclencheur `contractor_worked_hours_guard` → `contractor_worked_hours_guard()`
- déclencheur `contractor_worked_hours_sum` → `contractor_hours_sum_check()`

### `contractors`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `name` | character varying(200) | non |  |
| `activity` | character varying(500) | non | `''::character varying` |
| `status` | contractor_status | non | `'PENDING'::contractor_status` |
| `qualified_on` | date | oui |  |
| `status_changed_at` | timestamp(3) with time zone | oui |  |
| `status_reason` | text | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `contractors_name_check` : `CHECK (((name IS NOT NULL) AND (length(btrim((name)::text)) > 0)))`
- `contractors_number_check` : `CHECK ((number ~ '^SST-[0-9]{4,}$'::text))`
- `contractors_qualified_check` : `CHECK (((status <> 'QUALIFIED'::contractor_status) OR (qualified_on IS NOT NULL)))`
- `contractors_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractors_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `contractors_pkey` : `PRIMARY KEY (id)`
- `contractors_tenant_id_number_key` : `CREATE UNIQUE INDEX contractors_tenant_id_number_key ON public.contractors USING btree (tenant_id, number)`
- déclencheur `contractors_guard` → `contractors_guard()`

### `departments`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `name` | text | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `departments_archive_check` : `CHECK (((archived_at IS NULL) = (archived_by IS NULL)))`
- `departments_name_check` : `CHECK (((char_length(btrim(name)) >= 2) AND (char_length(btrim(name)) <= 120)))`
- `departments_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `departments_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `departments_pkey` : `PRIMARY KEY (id)`
- `departments_tenant_id_site_id_name_key` : `CREATE UNIQUE INDEX departments_tenant_id_site_id_name_key ON public.departments USING btree (tenant_id, site_id, name)`

### `devices`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `label` | text | non |  |
| `platform` | "DevicePlatform" | non |  |
| `app_version` | text | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `last_seen_at` | timestamp(3) with time zone | non |  |
| `revoked_at` | timestamp(3) with time zone | oui |  |
| `revoked_by` | uuid | oui |  |
| `revoked_reason` | text | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `devices_app_version_check` : `CHECK (((app_version IS NOT NULL) AND ((length(btrim(app_version)) >= 1) AND (length(btrim(app_version)) <= 40))))`
- `devices_label_check` : `CHECK (((label IS NOT NULL) AND ((length(btrim(label)) >= 1) AND (length(btrim(label)) <= 80))))`
- `devices_revocation_check` : `CHECK ((((revoked_at IS NULL) AND (revoked_by IS NULL) AND (revoked_reason IS NULL)) OR ((revoked_at IS NOT NULL) AND (revoked_by IS NOT NULL) AND (revoked_reason IS NOT NULL) AND (length(btrim(revoked_reason)) > 0))))`
- `devices_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `devices_tenant_id_revoked_by_fkey` : `FOREIGN KEY (tenant_id, revoked_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `devices_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `devices_pkey` : `PRIMARY KEY (id)`
- déclencheur `devices_guard` → `devices_guard()`

### `document_acknowledgements`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `document_id` | uuid | non |  |
| `version_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `acknowledged_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `document_acknowledgements_tenant_id_document_id_fkey` : `FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_acknowledgements_tenant_id_document_id_version_id_fkey` : `FOREIGN KEY (tenant_id, document_id, version_id) REFERENCES document_versions(tenant_id, document_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_acknowledgements_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_acknowledgements_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_acknowledgements_pkey` : `PRIMARY KEY (id)`
- `document_acknowledgements_tenant_id_version_id_user_id_key` : `CREATE UNIQUE INDEX document_acknowledgements_tenant_id_version_id_user_id_key ON public.document_acknowledgements USING btree (tenant_id, version_id, user_id)`
- déclencheur `document_acknowledgements_guard` → `document_acknowledgements_guard()`

### `document_recipients`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `document_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `added_by` | uuid | non |  |
| `added_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `removed_at` | timestamp(3) with time zone | oui |  |
| `removed_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `document_recipients_removal_check` : `CHECK (((removed_at IS NULL) = (removed_by IS NULL)))`
- `document_recipients_tenant_id_added_by_fkey` : `FOREIGN KEY (tenant_id, added_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_recipients_tenant_id_document_id_fkey` : `FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_recipients_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_recipients_tenant_id_removed_by_fkey` : `FOREIGN KEY (tenant_id, removed_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_recipients_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_recipients_pkey` : `PRIMARY KEY (id)`
- `document_recipients_one_active_idx` : `CREATE UNIQUE INDEX document_recipients_one_active_idx ON public.document_recipients USING btree (tenant_id, document_id, user_id) WHERE (removed_at IS NULL)`
- déclencheur `document_recipients_guard` → `document_recipients_guard()`

### `document_versions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `document_id` | uuid | non |  |
| `version_number` | integer | non |  |
| `file_id` | uuid | non |  |
| `change_note` | character varying(500) | oui |  |
| `is_current` | boolean | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `approver_id` | uuid | oui |  |
| `published_at` | timestamp(3) with time zone | oui |  |
| `review_due_on` | date | oui |  |
| `review_interval_months` | integer | oui |  |
| `reviewer_id` | uuid | oui |  |
| `status` | document_version_status | non | `'DRAFT'::document_version_status` |
| `status_changed_at` | timestamp(3) with time zone | oui |  |

Contraintes, index uniques et déclencheurs :

- `document_versions_current_check` : `CHECK (((NOT is_current) OR (status = 'PUBLISHED'::document_version_status)))`
- `document_versions_interval_check` : `CHECK (((review_interval_months IS NULL) OR ((review_interval_months >= 1) AND (review_interval_months <= 60))))`
- `document_versions_number_check` : `CHECK ((version_number >= 1))`
- `document_versions_published_check` : `CHECK (((status <> 'PUBLISHED'::document_version_status) OR (published_at IS NOT NULL)))`
- `document_versions_tenant_id_approver_id_fkey` : `FOREIGN KEY (tenant_id, approver_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_versions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_versions_tenant_id_document_id_fkey` : `FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_versions_tenant_id_file_id_fkey` : `FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_versions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_versions_tenant_id_reviewer_id_fkey` : `FOREIGN KEY (tenant_id, reviewer_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `document_versions_pkey` : `PRIMARY KEY (id)`
- `document_versions_one_current_idx` : `CREATE UNIQUE INDEX document_versions_one_current_idx ON public.document_versions USING btree (tenant_id, document_id) WHERE is_current`
- `document_versions_one_working_idx` : `CREATE UNIQUE INDEX document_versions_one_working_idx ON public.document_versions USING btree (tenant_id, document_id) WHERE (status = ANY (ARRAY['DRAFT'::document_version_status, 'IN_REVIEW'::document_version_status, 'IN_APPROVAL'::document_version_status]))`
- `document_versions_tenant_id_document_id_version_number_key` : `CREATE UNIQUE INDEX document_versions_tenant_id_document_id_version_number_key ON public.document_versions USING btree (tenant_id, document_id, version_number)`
- `document_versions_tenant_id_file_id_key` : `CREATE UNIQUE INDEX document_versions_tenant_id_file_id_key ON public.document_versions USING btree (tenant_id, file_id)`
- déclencheur `document_versions_document_active` → `document_versions_document_active()`
- déclencheur `document_versions_immutable` → `document_versions_refuse_change()`

### `documents`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | character varying(30) | non |  |
| `type` | document_type | non |  |
| `title` | character varying(200) | non |  |
| `company_id` | uuid | non |  |
| `site_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `documents_number_check` : `CHECK ((length(btrim((number)::text)) > 0))`
- `documents_title_check` : `CHECK ((length(btrim((title)::text)) >= 2))`
- `documents_version_check` : `CHECK ((version >= 1))`
- `documents_tenant_id_company_id_fkey` : `FOREIGN KEY (tenant_id, company_id) REFERENCES companies(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `documents_tenant_id_company_id_site_id_fkey` : `FOREIGN KEY (tenant_id, company_id, site_id) REFERENCES sites(tenant_id, company_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `documents_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `documents_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `documents_pkey` : `PRIMARY KEY (id)`
- `documents_tenant_id_number_key` : `CREATE UNIQUE INDEX documents_tenant_id_number_key ON public.documents USING btree (tenant_id, number)`
- déclencheur `documents_identity_immutable` → `documents_refuse_change()`

### `emission_limits`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `point_id` | uuid | non |  |
| `parameter_id` | uuid | non |  |
| `effective_from` | date | non |  |
| `min_value` | numeric(18,6) | oui |  |
| `max_value` | numeric(18,6) | oui |  |
| `origin` | text | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `emission_limits_bound_check` : `CHECK (((min_value IS NOT NULL) OR (max_value IS NOT NULL)))`
- `emission_limits_order_check` : `CHECK (((min_value IS NULL) OR (max_value IS NULL) OR (min_value <= max_value)))`
- `emission_limits_origin_check` : `CHECK (((origin IS NOT NULL) AND (length(btrim(origin)) > 0)))`
- `emission_limits_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_limits_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_limits_tenant_id_parameter_id_fkey` : `FOREIGN KEY (tenant_id, parameter_id) REFERENCES emission_parameters(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_limits_tenant_id_point_id_fkey` : `FOREIGN KEY (tenant_id, point_id) REFERENCES emission_points(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_limits_pkey` : `PRIMARY KEY (id)`
- `emission_limits_tenant_id_point_id_parameter_id_effective_f_key` : `CREATE UNIQUE INDEX emission_limits_tenant_id_point_id_parameter_id_effective_f_key ON public.emission_limits USING btree (tenant_id, point_id, parameter_id, effective_from)`
- déclencheur `emission_limits_guard` → `emission_limits_guard()`

### `emission_parameters`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `labels` | jsonb | non |  |
| `unit` | text | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `emission_parameters_unit_check` : `CHECK (((unit IS NOT NULL) AND (length(btrim(unit)) > 0)))`
- `emission_parameters_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_parameters_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_parameters_pkey` : `PRIMARY KEY (id)`
- `emission_parameters_tenant_id_code_key` : `CREATE UNIQUE INDEX emission_parameters_tenant_id_code_key ON public.emission_parameters USING btree (tenant_id, code)`
- déclencheur `emission_parameters_guard` → `emission_parameters_guard()`

### `emission_points`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `code` | text | non |  |
| `name` | text | non |  |
| `kind` | text | non |  |
| `description` | text | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `emission_points_kind_check` : `CHECK ((kind = ANY (ARRAY['AIR'::text, 'LIQUID'::text, 'GROUNDWATER'::text])))`
- `emission_points_name_check` : `CHECK (((name IS NOT NULL) AND (length(btrim(name)) > 0)))`
- `emission_points_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_points_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_points_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_points_pkey` : `PRIMARY KEY (id)`
- `emission_points_tenant_id_site_id_code_key` : `CREATE UNIQUE INDEX emission_points_tenant_id_site_id_code_key ON public.emission_points USING btree (tenant_id, site_id, code)`
- déclencheur `emission_points_guard` → `emission_points_guard()`

### `emission_readings`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `point_id` | uuid | non |  |
| `parameter_id` | uuid | non |  |
| `sampled_on` | date | non |  |
| `value` | numeric(18,6) | non |  |
| `method` | text | oui |  |
| `laboratory` | text | oui |  |
| `equipment_id` | uuid | oui |  |
| `instrument_state` | text | oui |  |
| `limit_id` | uuid | oui |  |
| `limit_min` | numeric(18,6) | oui |  |
| `limit_max` | numeric(18,6) | oui |  |
| `result` | text | non |  |
| `notes` | text | oui |  |
| `corrects_reading_id` | uuid | oui |  |
| `correction_reason` | text | oui |  |
| `report_file_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `emission_readings_correction_check` : `CHECK ((((corrects_reading_id IS NULL) AND (correction_reason IS NULL)) OR ((corrects_reading_id IS NOT NULL) AND (correction_reason IS NOT NULL) AND (length(btrim(correction_reason)) > 0))))`
- `emission_readings_instrument_state_check` : `CHECK ((((equipment_id IS NULL) AND (instrument_state IS NULL)) OR ((equipment_id IS NOT NULL) AND (instrument_state = ANY (ARRAY['NEVER_CALIBRATED'::text, 'OUT_OF_TOLERANCE'::text, 'OVERDUE'::text, 'UNDER_REVIEW'::text, 'CALIBRATED'::text])))))`
- `emission_readings_result_check` : `CHECK ((result = ANY (ARRAY['WITHIN'::text, 'EXCEEDED'::text, 'NO_LIMIT'::text])))`
- `emission_readings_tenant_id_corrects_reading_id_fkey` : `FOREIGN KEY (tenant_id, corrects_reading_id) REFERENCES emission_readings(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_readings_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_readings_tenant_id_equipment_id_fkey` : `FOREIGN KEY (tenant_id, equipment_id) REFERENCES equipment(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_readings_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_readings_tenant_id_limit_id_fkey` : `FOREIGN KEY (tenant_id, limit_id) REFERENCES emission_limits(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_readings_tenant_id_parameter_id_fkey` : `FOREIGN KEY (tenant_id, parameter_id) REFERENCES emission_parameters(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_readings_tenant_id_point_id_fkey` : `FOREIGN KEY (tenant_id, point_id) REFERENCES emission_points(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_readings_tenant_id_report_file_id_fkey` : `FOREIGN KEY (tenant_id, report_file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `emission_readings_pkey` : `PRIMARY KEY (id)`
- `emission_readings_tenant_id_corrects_reading_id_key` : `CREATE UNIQUE INDEX emission_readings_tenant_id_corrects_reading_id_key ON public.emission_readings USING btree (tenant_id, corrects_reading_id)`
- `emission_readings_tenant_id_number_key` : `CREATE UNIQUE INDEX emission_readings_tenant_id_number_key ON public.emission_readings USING btree (tenant_id, number)`
- `emission_readings_tenant_id_report_file_id_key` : `CREATE UNIQUE INDEX emission_readings_tenant_id_report_file_id_key ON public.emission_readings USING btree (tenant_id, report_file_id)`
- déclencheur `emission_readings_guard` → `emission_readings_guard()`

### `equipment`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `site_id` | uuid | non |  |
| `category_id` | uuid | non |  |
| `name` | text | non |  |
| `criticality` | text | non |  |
| `manufacturer` | text | oui |  |
| `model` | text | oui |  |
| `serial_number` | text | oui |  |
| `location` | text | oui |  |
| `status` | text | non | `'IN_SERVICE'::text` |
| `status_reason` | text | oui |  |
| `status_changed_at` | timestamp(3) with time zone | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `calibration_due_on` | date | oui |  |
| `calibration_result` | text | oui |  |
| `label` | text | non | `translate(encode(decode(replace((gen_random_uuid())::text, '-'::text, ''::text), 'hex'::text), 'base64'::text), '+/='::text, '-_'::text)` |

Contraintes, index uniques et déclencheurs :

- `equipment_calibration_result_check` : `CHECK (((calibration_result IS NULL) OR (calibration_result = ANY (ARRAY['WITHIN_TOLERANCE'::text, 'ADJUSTED'::text, 'OUT_OF_TOLERANCE'::text]))))`
- `equipment_criticality_check` : `CHECK ((criticality = ANY (ARRAY['CRITICAL'::text, 'IMPORTANT'::text, 'STANDARD'::text])))`
- `equipment_label_format` : `CHECK (((label IS NOT NULL) AND (label ~ '^[A-Za-z0-9_-]{22}$'::text)))`
- `equipment_name_check` : `CHECK (((name IS NOT NULL) AND (length(btrim(name)) > 0)))`
- `equipment_status_check` : `CHECK ((status = ANY (ARRAY['IN_SERVICE'::text, 'OUT_OF_SERVICE'::text, 'DECOMMISSIONED'::text])))`
- `equipment_status_reason_check` : `CHECK ((((status_changed_at IS NULL) AND (status_reason IS NULL) AND (status = 'IN_SERVICE'::text)) OR ((status_changed_at IS NOT NULL) AND (status_reason IS NOT NULL) AND (length(btrim(status_reason)) > 0))))`
- `equipment_tenant_id_category_id_fkey` : `FOREIGN KEY (tenant_id, category_id) REFERENCES equipment_categories(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_pkey` : `PRIMARY KEY (id)`
- `equipment_tenant_id_label_key` : `CREATE UNIQUE INDEX equipment_tenant_id_label_key ON public.equipment USING btree (tenant_id, label)`
- `equipment_tenant_id_number_key` : `CREATE UNIQUE INDEX equipment_tenant_id_number_key ON public.equipment USING btree (tenant_id, number)`
- déclencheur `equipment_guard` → `equipment_guard()`

### `equipment_calibrations`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `equipment_id` | uuid | non |  |
| `rank` | integer | non |  |
| `performed_on` | date | non |  |
| `performed_by` | text | non |  |
| `quantity` | text | non |  |
| `unit` | text | non |  |
| `range_min` | numeric(18,6) | oui |  |
| `range_max` | numeric(18,6) | oui |  |
| `tolerance` | numeric(18,6) | non |  |
| `as_found_deviation` | numeric(18,6) | non |  |
| `as_left_deviation` | numeric(18,6) | oui |  |
| `result` | text | non |  |
| `interval_months` | integer | non |  |
| `due_on` | date | non |  |
| `observations` | text | oui |  |
| `corrects_calibration_id` | uuid | oui |  |
| `correction_reason` | text | oui |  |
| `report_file_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `equipment_calibrations_correction_check` : `CHECK ((((corrects_calibration_id IS NULL) AND (correction_reason IS NULL)) OR ((corrects_calibration_id IS NOT NULL) AND (correction_reason IS NOT NULL) AND (length(btrim(correction_reason)) > 0) AND (corrects_calibration_id <> id))))`
- `equipment_calibrations_interval_check` : `CHECK (((interval_months >= 1) AND (interval_months <= 120)))`
- `equipment_calibrations_range_check` : `CHECK (((range_min IS NULL) OR (range_max IS NULL) OR (range_min < range_max)))`
- `equipment_calibrations_rank_check` : `CHECK ((rank > 0))`
- `equipment_calibrations_result_check` : `CHECK ((result = ANY (ARRAY['WITHIN_TOLERANCE'::text, 'ADJUSTED'::text, 'OUT_OF_TOLERANCE'::text])))`
- `equipment_calibrations_text_check` : `CHECK (((performed_by IS NOT NULL) AND (length(btrim(performed_by)) > 0) AND (quantity IS NOT NULL) AND (length(btrim(quantity)) > 0) AND (unit IS NOT NULL) AND (length(btrim(unit)) > 0)))`
- `equipment_calibrations_tolerance_check` : `CHECK ((tolerance > (0)::numeric))`
- `equipment_calibrations_tenant_id_corrects_calibration_id_fkey` : `FOREIGN KEY (tenant_id, corrects_calibration_id) REFERENCES equipment_calibrations(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_calibrations_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_calibrations_tenant_id_equipment_id_fkey` : `FOREIGN KEY (tenant_id, equipment_id) REFERENCES equipment(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_calibrations_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_calibrations_tenant_id_report_file_id_fkey` : `FOREIGN KEY (tenant_id, report_file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_calibrations_pkey` : `PRIMARY KEY (id)`
- `equipment_calibrations_tenant_id_corrects_calibration_id_key` : `CREATE UNIQUE INDEX equipment_calibrations_tenant_id_corrects_calibration_id_key ON public.equipment_calibrations USING btree (tenant_id, corrects_calibration_id)`
- `equipment_calibrations_tenant_id_equipment_id_rank_key` : `CREATE UNIQUE INDEX equipment_calibrations_tenant_id_equipment_id_rank_key ON public.equipment_calibrations USING btree (tenant_id, equipment_id, rank)`
- `equipment_calibrations_tenant_id_report_file_id_key` : `CREATE UNIQUE INDEX equipment_calibrations_tenant_id_report_file_id_key ON public.equipment_calibrations USING btree (tenant_id, report_file_id)`
- déclencheur `equipment_calibrations_guard` → `equipment_calibrations_guard()`
- déclencheur `equipment_calibrations_refresh_equipment` → `equipment_calibrations_refresh_equipment()`

### `equipment_categories`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `labels` | jsonb | non |  |
| `measuring_instrument` | boolean | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `equipment_categories_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_categories_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_categories_pkey` : `PRIMARY KEY (id)`
- `equipment_categories_tenant_id_code_key` : `CREATE UNIQUE INDEX equipment_categories_tenant_id_code_key ON public.equipment_categories USING btree (tenant_id, code)`
- déclencheur `equipment_categories_guard` → `equipment_categories_guard()`

### `equipment_check_plans`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `equipment_id` | uuid | non |  |
| `check_type_id` | uuid | non |  |
| `interval_months` | integer | non |  |
| `mandatory` | boolean | non |  |
| `first_due_on` | date | non |  |
| `next_due_on` | date | non |  |
| `last_result` | text | oui |  |
| `ended_at` | timestamp(3) with time zone | oui |  |
| `ended_by` | uuid | oui |  |
| `end_reason` | text | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `equipment_check_plans_end_check` : `CHECK ((((ended_at IS NULL) AND (ended_by IS NULL) AND (end_reason IS NULL)) OR ((ended_at IS NOT NULL) AND (ended_by IS NOT NULL) AND (end_reason IS NOT NULL) AND (length(btrim(end_reason)) > 0))))`
- `equipment_check_plans_interval_check` : `CHECK (((interval_months >= 1) AND (interval_months <= 120)))`
- `equipment_check_plans_result_check` : `CHECK (((last_result IS NULL) OR (last_result = ANY (ARRAY['CONFORMING'::text, 'RESERVATIONS'::text, 'NONCONFORMING'::text]))))`
- `equipment_check_plans_tenant_id_check_type_id_fkey` : `FOREIGN KEY (tenant_id, check_type_id) REFERENCES equipment_check_types(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_check_plans_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_check_plans_tenant_id_equipment_id_fkey` : `FOREIGN KEY (tenant_id, equipment_id) REFERENCES equipment(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_check_plans_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_check_plans_pkey` : `PRIMARY KEY (id)`
- `equipment_check_plans_one_active_idx` : `CREATE UNIQUE INDEX equipment_check_plans_one_active_idx ON public.equipment_check_plans USING btree (tenant_id, equipment_id, check_type_id) WHERE (ended_at IS NULL)`
- déclencheur `equipment_check_plans_guard` → `equipment_check_plans_guard()`

### `equipment_check_types`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `labels` | jsonb | non |  |
| `kind` | text | non |  |
| `interval_months` | integer | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `equipment_check_types_archive_check` : `CHECK (((archived_at IS NULL) = (archived_by IS NULL)))`
- `equipment_check_types_code_check` : `CHECK (((code IS NOT NULL) AND (length(btrim(code)) > 0)))`
- `equipment_check_types_interval_check` : `CHECK (((interval_months >= 1) AND (interval_months <= 120)))`
- `equipment_check_types_kind_check` : `CHECK ((kind = ANY (ARRAY['INSPECTION'::text, 'MAINTENANCE'::text, 'TEST'::text])))`
- `equipment_check_types_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_check_types_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_check_types_pkey` : `PRIMARY KEY (id)`
- `equipment_check_types_tenant_id_code_key` : `CREATE UNIQUE INDEX equipment_check_types_tenant_id_code_key ON public.equipment_check_types USING btree (tenant_id, code)`
- déclencheur `equipment_check_types_guard` → `equipment_check_types_guard()`

### `equipment_checks`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `equipment_id` | uuid | non |  |
| `plan_id` | uuid | non |  |
| `rank` | integer | non |  |
| `performed_on` | date | non |  |
| `performed_by` | text | non |  |
| `result` | text | non |  |
| `observations` | text | oui |  |
| `corrects_check_id` | uuid | oui |  |
| `correction_reason` | text | oui |  |
| `report_file_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `equipment_checks_correction_check` : `CHECK ((((corrects_check_id IS NULL) AND (correction_reason IS NULL)) OR ((corrects_check_id IS NOT NULL) AND (correction_reason IS NOT NULL) AND (length(btrim(correction_reason)) > 0) AND (corrects_check_id <> id))))`
- `equipment_checks_observations_check` : `CHECK (((result = 'CONFORMING'::text) OR ((observations IS NOT NULL) AND (length(btrim(observations)) > 0))))`
- `equipment_checks_performer_check` : `CHECK (((performed_by IS NOT NULL) AND (length(btrim(performed_by)) > 0)))`
- `equipment_checks_rank_check` : `CHECK ((rank > 0))`
- `equipment_checks_result_check` : `CHECK ((result = ANY (ARRAY['CONFORMING'::text, 'RESERVATIONS'::text, 'NONCONFORMING'::text])))`
- `equipment_checks_tenant_id_corrects_check_id_fkey` : `FOREIGN KEY (tenant_id, corrects_check_id) REFERENCES equipment_checks(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_checks_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_checks_tenant_id_equipment_id_fkey` : `FOREIGN KEY (tenant_id, equipment_id) REFERENCES equipment(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_checks_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_checks_tenant_id_plan_id_fkey` : `FOREIGN KEY (tenant_id, plan_id) REFERENCES equipment_check_plans(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_checks_tenant_id_report_file_id_fkey` : `FOREIGN KEY (tenant_id, report_file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `equipment_checks_pkey` : `PRIMARY KEY (id)`
- `equipment_checks_tenant_id_corrects_check_id_key` : `CREATE UNIQUE INDEX equipment_checks_tenant_id_corrects_check_id_key ON public.equipment_checks USING btree (tenant_id, corrects_check_id)`
- `equipment_checks_tenant_id_equipment_id_rank_key` : `CREATE UNIQUE INDEX equipment_checks_tenant_id_equipment_id_rank_key ON public.equipment_checks USING btree (tenant_id, equipment_id, rank)`
- `equipment_checks_tenant_id_report_file_id_key` : `CREATE UNIQUE INDEX equipment_checks_tenant_id_report_file_id_key ON public.equipment_checks USING btree (tenant_id, report_file_id)`
- déclencheur `equipment_checks_guard` → `equipment_checks_guard()`
- déclencheur `equipment_checks_refresh_plan` → `equipment_checks_refresh_plan()`

### `idempotency_keys`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `key` | text | non |  |
| `request_hash` | text | non |  |
| `status_code` | integer | non |  |
| `response` | jsonb | oui |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `idempotency_keys_hash_format_check` : `CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text))`
- `idempotency_keys_key_format_check` : `CHECK ((key ~ '^[A-Za-z0-9_.:-]{8,100}$'::text))`
- `idempotency_keys_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `idempotency_keys_pkey` : `PRIMARY KEY (id)`
- `idempotency_keys_tenant_id_key_key` : `CREATE UNIQUE INDEX idempotency_keys_tenant_id_key_key ON public.idempotency_keys USING btree (tenant_id, key)`

### `incident_attachments`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `incident_id` | uuid | non |  |
| `file_id` | uuid | non |  |
| `caption` | character varying(200) | oui |  |
| `original_size_bytes` | integer | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `incident_attachments_archive_check` : `CHECK ((num_nulls(archived_at, archived_by) = ANY (ARRAY[0, 2])))`
- `incident_attachments_original_size_check` : `CHECK (((original_size_bytes IS NULL) OR (original_size_bytes > 0)))`
- `incident_attachments_tenant_id_archived_by_fkey` : `FOREIGN KEY (tenant_id, archived_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incident_attachments_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incident_attachments_tenant_id_file_id_fkey` : `FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incident_attachments_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incident_attachments_tenant_id_incident_id_fkey` : `FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incident_attachments_pkey` : `PRIMARY KEY (id)`
- `incident_attachments_tenant_id_file_id_key` : `CREATE UNIQUE INDEX incident_attachments_tenant_id_file_id_key ON public.incident_attachments USING btree (tenant_id, file_id)`
- déclencheur `incident_attachments_guard` → `incident_attachments_guard()`

### `incident_classification_values`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `kind` | incident_classification_kind | non |  |
| `code` | character varying(32) | non |  |
| `labels` | jsonb | non |  |
| `rank` | integer | non |  |
| `site_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `deactivated_at` | timestamp(3) with time zone | oui |  |
| `deactivated_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `incident_classification_values_code_format_check` : `CHECK (((code)::text ~ '^[A-Z][A-Z0-9_]{1,31}$'::text))`
- `incident_classification_values_deactivation_check` : `CHECK (((deactivated_at IS NULL) = (deactivated_by IS NULL)))`
- `incident_classification_values_labels_check` : `CHECK ((jsonb_typeof(labels) = 'object'::text))`
- `incident_classification_values_rank_check` : `CHECK (((rank >= 1) AND (rank <= 999)))`
- `incident_classification_values_version_check` : `CHECK ((version >= 1))`
- `incident_classification_values_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incident_classification_values_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incident_classification_values_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incident_classification_values_pkey` : `PRIMARY KEY (id)`
- `incident_classification_values_site_code_key` : `CREATE UNIQUE INDEX incident_classification_values_site_code_key ON public.incident_classification_values USING btree (tenant_id, site_id, kind, code) WHERE (site_id IS NOT NULL)`
- `incident_classification_values_tenant_code_key` : `CREATE UNIQUE INDEX incident_classification_values_tenant_code_key ON public.incident_classification_values USING btree (tenant_id, kind, code) WHERE (site_id IS NULL)`
- déclencheur `incident_classification_values_identity_immutable` → `incident_classification_values_refuse_change()`

### `incidents`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | character varying(32) | non |  |
| `status` | incident_status | non | `'DRAFT'::incident_status` |
| `site_id` | uuid | non |  |
| `occurred_at` | timestamp(3) with time zone | oui |  |
| `event_type_id` | uuid | oui |  |
| `severity_id` | uuid | oui |  |
| `title` | character varying(200) | oui |  |
| `description` | text | oui |  |
| `location_detail` | character varying(200) | oui |  |
| `reported_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `submitted_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |
| `actual_severity_id` | uuid | oui |  |
| `potential_severity_id` | uuid | oui |  |
| `qualified_at` | timestamp(3) with time zone | oui |  |
| `qualified_by` | uuid | oui |  |
| `qualified_event_type_id` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `incidents_description_check` : `CHECK (((description IS NULL) OR ((btrim(description) <> ''::text) AND (char_length(description) <= 4000))))`
- `incidents_location_detail_check` : `CHECK (((location_detail IS NULL) OR (btrim((location_detail)::text) <> ''::text)))`
- `incidents_qualification_complete_check` : `CHECK ((num_nulls(qualified_event_type_id, actual_severity_id, potential_severity_id, qualified_by, qualified_at) = ANY (ARRAY[0, 5])))`
- `incidents_qualification_status_check` : `CHECK (((((status)::text <> ALL (ARRAY['DRAFT'::text, 'SUBMITTED'::text])) OR (qualified_at IS NULL)) AND (((status)::text <> ALL (ARRAY['INVESTIGATING'::text, 'PENDING_CLOSURE'::text, 'CLOSED'::text])) OR (qualified_at IS NOT NULL))))`
- `incidents_submission_check` : `CHECK ((((status = 'DRAFT'::incident_status) AND (submitted_at IS NULL)) OR ((status <> 'DRAFT'::incident_status) AND (submitted_at IS NOT NULL) AND (occurred_at IS NOT NULL) AND (event_type_id IS NOT NULL) AND (severity_id IS NOT NULL) AND (title IS NOT NULL) AND (description IS NOT NULL))))`
- `incidents_title_check` : `CHECK (((title IS NULL) OR (btrim((title)::text) <> ''::text)))`
- `incidents_version_check` : `CHECK ((version >= 1))`
- `incidents_tenant_id_actual_severity_id_fkey` : `FOREIGN KEY (tenant_id, actual_severity_id) REFERENCES incident_classification_values(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_tenant_id_event_type_id_fkey` : `FOREIGN KEY (tenant_id, event_type_id) REFERENCES incident_classification_values(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_tenant_id_potential_severity_id_fkey` : `FOREIGN KEY (tenant_id, potential_severity_id) REFERENCES incident_classification_values(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_tenant_id_qualified_by_fkey` : `FOREIGN KEY (tenant_id, qualified_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_tenant_id_qualified_event_type_id_fkey` : `FOREIGN KEY (tenant_id, qualified_event_type_id) REFERENCES incident_classification_values(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_tenant_id_reported_by_fkey` : `FOREIGN KEY (tenant_id, reported_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_tenant_id_severity_id_fkey` : `FOREIGN KEY (tenant_id, severity_id) REFERENCES incident_classification_values(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `incidents_pkey` : `PRIMARY KEY (id)`
- `incidents_tenant_id_number_key` : `CREATE UNIQUE INDEX incidents_tenant_id_number_key ON public.incidents USING btree (tenant_id, number)`
- déclencheur `incidents_declaration_immutable` → `incidents_refuse_change()`
- déclencheur `incidents_investigation_guard` → `incidents_investigation_guard()`

### `inspection_answers`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `inspection_id` | uuid | non |  |
| `point_id` | uuid | non |  |
| `answer` | jsonb | non |  |
| `comment` | character varying(1000) | oui |  |
| `answered_by` | uuid | non |  |
| `answered_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `inspection_answers_answer_check` : `CHECK (((jsonb_typeof(answer) = 'object'::text) AND ((answer ->> 'type'::text) = ANY (ARRAY['CONFORMITY'::text, 'NUMBER'::text, 'TEXT'::text]))))`
- `inspection_answers_tenant_id_answered_by_fkey` : `FOREIGN KEY (tenant_id, answered_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_answers_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_answers_tenant_id_inspection_id_fkey` : `FOREIGN KEY (tenant_id, inspection_id) REFERENCES inspections(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_answers_pkey` : `PRIMARY KEY (id)`
- `inspection_answers_inspection_id_point_id_key` : `CREATE UNIQUE INDEX inspection_answers_inspection_id_point_id_key ON public.inspection_answers USING btree (inspection_id, point_id)`
- déclencheur `inspection_answers_guard` → `inspection_answers_guard()`

### `inspection_findings`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `inspection_id` | uuid | non |  |
| `rank` | integer | non |  |
| `point_id` | uuid | non |  |
| `section_rank` | integer | non |  |
| `point_rank` | integer | non |  |
| `labels` | jsonb | non |  |
| `comment` | character varying(1000) | oui |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `inspection_findings_rank_check` : `CHECK (((rank >= 1) AND (section_rank >= 1) AND (point_rank >= 1)))`
- `inspection_findings_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_findings_tenant_id_inspection_id_fkey` : `FOREIGN KEY (tenant_id, inspection_id) REFERENCES inspections(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_findings_pkey` : `PRIMARY KEY (id)`
- `inspection_findings_inspection_id_point_id_key` : `CREATE UNIQUE INDEX inspection_findings_inspection_id_point_id_key ON public.inspection_findings USING btree (inspection_id, point_id)`
- `inspection_findings_inspection_id_rank_key` : `CREATE UNIQUE INDEX inspection_findings_inspection_id_rank_key ON public.inspection_findings USING btree (inspection_id, rank)`
- `inspection_findings_tenant_id_id_key` : `CREATE UNIQUE INDEX inspection_findings_tenant_id_id_key ON public.inspection_findings USING btree (tenant_id, id)`
- déclencheur `inspection_findings_guard` → `inspection_findings_guard()`

### `inspection_photos`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `inspection_id` | uuid | non |  |
| `point_id` | uuid | non |  |
| `file_id` | uuid | non |  |
| `original_size_bytes` | integer | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `inspection_photos_tenant_id_archived_by_fkey` : `FOREIGN KEY (tenant_id, archived_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_photos_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_photos_tenant_id_file_id_fkey` : `FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_photos_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_photos_tenant_id_inspection_id_fkey` : `FOREIGN KEY (tenant_id, inspection_id) REFERENCES inspections(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspection_photos_pkey` : `PRIMARY KEY (id)`
- `inspection_photos_tenant_id_file_id_key` : `CREATE UNIQUE INDEX inspection_photos_tenant_id_file_id_key ON public.inspection_photos USING btree (tenant_id, file_id)`
- déclencheur `inspection_photos_guard` → `inspection_photos_guard()`

### `inspections`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | character varying(32) | non |  |
| `status` | inspection_status | non | `'PLANNED'::inspection_status` |
| `site_id` | uuid | non |  |
| `template_id` | uuid | non |  |
| `checklist_version_id` | uuid | oui |  |
| `inspector_id` | uuid | non |  |
| `planned_date` | date | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `started_at` | timestamp(3) with time zone | oui |  |
| `completed_at` | timestamp(3) with time zone | oui |  |
| `closed_at` | timestamp(3) with time zone | oui |  |
| `cancelled_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `inspections_cancelled_check` : `CHECK (((status = 'CANCELLED'::inspection_status) = (cancelled_at IS NOT NULL)))`
- `inspections_closed_check` : `CHECK (((status = 'CLOSED'::inspection_status) = (closed_at IS NOT NULL)))`
- `inspections_completed_check` : `CHECK (((status = ANY (ARRAY['COMPLETED'::inspection_status, 'CLOSED'::inspection_status])) = (completed_at IS NOT NULL)))`
- `inspections_started_check` : `CHECK ((((started_at IS NULL) = (checklist_version_id IS NULL)) AND ((status <> 'PLANNED'::inspection_status) OR (started_at IS NULL)) AND ((status <> ALL (ARRAY['IN_PROGRESS'::inspection_status, 'COMPLETED'::inspection_status, 'CLOSED'::inspection_status])) OR (started_at IS NOT NULL))))`
- `inspections_tenant_id_checklist_version_id_fkey` : `FOREIGN KEY (tenant_id, checklist_version_id) REFERENCES checklist_template_versions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspections_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspections_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspections_tenant_id_inspector_id_fkey` : `FOREIGN KEY (tenant_id, inspector_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspections_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspections_tenant_id_template_id_fkey` : `FOREIGN KEY (tenant_id, template_id) REFERENCES checklist_templates(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `inspections_pkey` : `PRIMARY KEY (id)`
- `inspections_tenant_id_number_key` : `CREATE UNIQUE INDEX inspections_tenant_id_number_key ON public.inspections USING btree (tenant_id, number)`
- déclencheur `inspections_guard` → `inspections_guard()`

### `investigation_members`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `investigation_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `added_by` | uuid | non |  |
| `added_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `removed_at` | timestamp(3) with time zone | oui |  |
| `removed_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `investigation_members_removal_check` : `CHECK ((num_nulls(removed_at, removed_by) = ANY (ARRAY[0, 2])))`
- `investigation_members_tenant_id_added_by_fkey` : `FOREIGN KEY (tenant_id, added_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigation_members_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigation_members_tenant_id_investigation_id_fkey` : `FOREIGN KEY (tenant_id, investigation_id) REFERENCES investigations(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigation_members_tenant_id_removed_by_fkey` : `FOREIGN KEY (tenant_id, removed_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigation_members_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigation_members_pkey` : `PRIMARY KEY (id)`
- `investigation_members_active_key` : `CREATE UNIQUE INDEX investigation_members_active_key ON public.investigation_members USING btree (tenant_id, investigation_id, user_id) WHERE (removed_at IS NULL)`
- déclencheur `investigation_members_guard` → `investigation_members_guard()`

### `investigations`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | character varying(32) | non |  |
| `status` | investigation_status | non | `'IN_PROGRESS'::investigation_status` |
| `incident_id` | uuid | non |  |
| `lead_id` | uuid | non |  |
| `timeline` | jsonb | non | `'[]'::jsonb` |
| `immediate_causes` | jsonb | non | `'[]'::jsonb` |
| `root_causes` | jsonb | non | `'[]'::jsonb` |
| `conclusions` | text | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `submitted_at` | timestamp(3) with time zone | oui |  |
| `approved_at` | timestamp(3) with time zone | oui |  |
| `approved_by` | uuid | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `investigations_approval_check` : `CHECK ((((status = 'APPROVED'::investigation_status) = (approved_at IS NOT NULL)) AND (num_nulls(approved_at, approved_by) = ANY (ARRAY[0, 2]))))`
- `investigations_content_check` : `CHECK (((jsonb_typeof(timeline) = 'array'::text) AND (jsonb_typeof(immediate_causes) = 'array'::text) AND (jsonb_typeof(root_causes) = 'array'::text)))`
- `investigations_tenant_id_approved_by_fkey` : `FOREIGN KEY (tenant_id, approved_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigations_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigations_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigations_tenant_id_incident_id_fkey` : `FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigations_tenant_id_lead_id_fkey` : `FOREIGN KEY (tenant_id, lead_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `investigations_pkey` : `PRIMARY KEY (id)`
- `investigations_tenant_id_incident_id_key` : `CREATE UNIQUE INDEX investigations_tenant_id_incident_id_key ON public.investigations USING btree (tenant_id, incident_id)`
- `investigations_tenant_id_number_key` : `CREATE UNIQUE INDEX investigations_tenant_id_number_key ON public.investigations USING btree (tenant_id, number)`
- déclencheur `investigations_guard` → `investigations_guard()`

### `kpi_definition_versions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `definition_id` | uuid | non |  |
| `number` | integer | non |  |
| `effective_from` | character varying(7) | non |  |
| `content` | jsonb | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `kpi_definition_versions_effective_from_check` : `CHECK (((effective_from)::text ~ '^\d{4}-(0[1-9]\|1[0-2])$'::text))`
- `kpi_definition_versions_number_check` : `CHECK ((number >= 1))`
- `kpi_definition_versions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `kpi_definition_versions_tenant_id_definition_id_fkey` : `FOREIGN KEY (tenant_id, definition_id) REFERENCES kpi_definitions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `kpi_definition_versions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `kpi_definition_versions_pkey` : `PRIMARY KEY (id)`
- `kpi_definition_versions_tenant_id_definition_id_number_key` : `CREATE UNIQUE INDEX kpi_definition_versions_tenant_id_definition_id_number_key ON public.kpi_definition_versions USING btree (tenant_id, definition_id, number)`
- déclencheur `kpi_definition_versions_guard` → `kpi_definition_versions_guard()`

### `kpi_definitions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | character varying(32) | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `kpi_definitions_code_check` : `CHECK (((code)::text ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'::text))`
- `kpi_definitions_tenant_id_archived_by_fkey` : `FOREIGN KEY (tenant_id, archived_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `kpi_definitions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `kpi_definitions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `kpi_definitions_pkey` : `PRIMARY KEY (id)`
- `kpi_definitions_tenant_id_code_key` : `CREATE UNIQUE INDEX kpi_definitions_tenant_id_code_key ON public.kpi_definitions USING btree (tenant_id, code)`
- déclencheur `kpi_definitions_guard` → `kpi_definitions_guard()`

### `login_throttles`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `email` | text | non |  |
| `failed_count` | integer | non | `0` |
| `last_failed_at` | timestamp(3) with time zone | non |  |
| `locked_until` | timestamp(3) with time zone | oui |  |

Contraintes, index uniques et déclencheurs :

- `login_throttles_email_lowercase_check` : `CHECK ((email = lower(email)))`
- `login_throttles_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `login_throttles_pkey` : `PRIMARY KEY (id)`
- `login_throttles_tenant_id_email_key` : `CREATE UNIQUE INDEX login_throttles_tenant_id_email_key ON public.login_throttles USING btree (tenant_id, email)`

### `number_sequences`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `tenant_id` | uuid | non |  |
| `sequence_key` | character varying(60) | non |  |
| `prefix` | character varying(10) | non |  |
| `padding` | integer | non |  |
| `last_value` | integer | non | `0` |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `number_sequences_key_format_check` : `CHECK (((sequence_key)::text ~ '^[a-z][a-z0-9_-]*(\.[A-Za-z0-9_-]+)*$'::text))`
- `number_sequences_last_value_check` : `CHECK ((last_value >= 0))`
- `number_sequences_padding_check` : `CHECK (((padding >= 1) AND (padding <= 10)))`
- `number_sequences_prefix_format_check` : `CHECK (((prefix)::text ~ '^[A-Z][A-Z0-9]{0,9}$'::text))`
- `number_sequences_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `number_sequences_pkey` : `PRIMARY KEY (tenant_id, sequence_key)`
- déclencheur `number_sequences_monotonic` → `number_sequences_refuse_rewind()`

### `people`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `last_name` | text | non |  |
| `first_name` | text | non |  |
| `employee_number` | text | oui |  |
| `site_id` | uuid | non |  |
| `employer_id` | uuid | non |  |
| `user_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |
| `contractor_id` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `people_archive_check` : `CHECK (((archived_at IS NULL) = (archived_by IS NULL)))`
- `people_employee_number_check` : `CHECK (((employee_number IS NULL) OR (employee_number = upper(btrim(employee_number)))))`
- `people_names_check` : `CHECK (((btrim(last_name) <> ''::text) AND (btrim(first_name) <> ''::text)))`
- `people_tenant_id_contractor_id_fkey` : `FOREIGN KEY (tenant_id, contractor_id) REFERENCES contractors(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `people_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `people_tenant_id_employer_id_fkey` : `FOREIGN KEY (tenant_id, employer_id) REFERENCES companies(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `people_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `people_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `people_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `people_pkey` : `PRIMARY KEY (id)`
- `people_tenant_id_employee_number_key` : `CREATE UNIQUE INDEX people_tenant_id_employee_number_key ON public.people USING btree (tenant_id, employee_number)`
- `people_tenant_id_number_key` : `CREATE UNIQUE INDEX people_tenant_id_number_key ON public.people USING btree (tenant_id, number)`
- `people_tenant_id_user_id_key` : `CREATE UNIQUE INDEX people_tenant_id_user_id_key ON public.people USING btree (tenant_id, user_id)`
- déclencheur `people_contractor_guard` → `people_contractor_guard()`
- déclencheur `people_guard` → `people_guard()`

### `permit_approvals`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `permit_id` | uuid | non |  |
| `step_id` | uuid | non |  |
| `approver_id` | uuid | non |  |
| `approved_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `permit_approvals_tenant_id_approver_id_fkey` : `FOREIGN KEY (tenant_id, approver_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_approvals_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_approvals_tenant_id_permit_id_fkey` : `FOREIGN KEY (tenant_id, permit_id) REFERENCES permits(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_approvals_pkey` : `PRIMARY KEY (id)`
- `permit_approvals_permit_id_step_id_approver_id_key` : `CREATE UNIQUE INDEX permit_approvals_permit_id_step_id_approver_id_key ON public.permit_approvals USING btree (permit_id, step_id, approver_id)`
- déclencheur `permit_approvals_guard` → `permit_approvals_guard()`

### `permit_isolation_points`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `permit_id` | uuid | non |  |
| `equipment` | text | non |  |
| `energy` | text | non |  |
| `method` | text | non |  |
| `lock_number` | text | oui |  |
| `status` | text | non | `'PLANNED'::text` |
| `applied_at` | timestamp(3) with time zone | oui |  |
| `applied_by` | uuid | oui |  |
| `verified_at` | timestamp(3) with time zone | oui |  |
| `verified_by` | uuid | oui |  |
| `removed_at` | timestamp(3) with time zone | oui |  |
| `removed_by` | uuid | oui |  |
| `cancelled_at` | timestamp(3) with time zone | oui |  |
| `cancelled_by` | uuid | oui |  |
| `created_at` | timestamp(3) with time zone | non |  |
| `created_by` | uuid | non |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `permit_isolation_points_actors_check` : `CHECK ((((applied_at IS NULL) = (applied_by IS NULL)) AND ((verified_at IS NULL) = (verified_by IS NULL)) AND ((removed_at IS NULL) = (removed_by IS NULL)) AND ((cancelled_at IS NULL) = (cancelled_by IS NULL))))`
- `permit_isolation_points_energy_check` : `CHECK ((energy = ANY (ARRAY['ELECTRICAL'::text, 'MECHANICAL'::text, 'HYDRAULIC'::text, 'PNEUMATIC'::text, 'THERMAL'::text, 'CHEMICAL'::text, 'GRAVITY'::text, 'OTHER'::text])))`
- `permit_isolation_points_equipment_check` : `CHECK (((equipment IS NOT NULL) AND (length(btrim(equipment)) > 0) AND (char_length(equipment) <= 200)))`
- `permit_isolation_points_lock_number_check` : `CHECK (((lock_number IS NULL) OR ((length(btrim(lock_number)) > 0) AND (char_length(lock_number) <= 50))))`
- `permit_isolation_points_method_check` : `CHECK (((method IS NOT NULL) AND (length(btrim(method)) > 0) AND (char_length(method) <= 200)))`
- `permit_isolation_points_status_check` : `CHECK ((status = ANY (ARRAY['PLANNED'::text, 'APPLIED'::text, 'VERIFIED'::text, 'REMOVED'::text, 'CANCELLED'::text])))`
- `permit_isolation_points_steps_check` : `CHECK ((((applied_at IS NOT NULL) = (status = ANY (ARRAY['APPLIED'::text, 'VERIFIED'::text, 'REMOVED'::text]))) AND ((verified_at IS NOT NULL) <= (status = ANY (ARRAY['VERIFIED'::text, 'REMOVED'::text]))) AND ((verified_at IS NOT NULL) >= (status = 'VERIFIED'::text)) AND ((removed_at IS NOT NULL) = (status = 'REMOVED'::text)) AND ((cancelled_at IS NOT NULL) = (status = 'CANCELLED'::text))))`
- `permit_isolation_points_verifier_check` : `CHECK (((verified_by IS NULL) OR (verified_by <> applied_by)))`
- `permit_isolation_points_tenant_id_applied_by_fkey` : `FOREIGN KEY (tenant_id, applied_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_isolation_points_tenant_id_cancelled_by_fkey` : `FOREIGN KEY (tenant_id, cancelled_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_isolation_points_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_isolation_points_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_isolation_points_tenant_id_permit_id_fkey` : `FOREIGN KEY (tenant_id, permit_id) REFERENCES permits(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_isolation_points_tenant_id_removed_by_fkey` : `FOREIGN KEY (tenant_id, removed_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_isolation_points_tenant_id_verified_by_fkey` : `FOREIGN KEY (tenant_id, verified_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_isolation_points_pkey` : `PRIMARY KEY (id)`
- `permit_isolation_points_tenant_id_id_key` : `CREATE UNIQUE INDEX permit_isolation_points_tenant_id_id_key ON public.permit_isolation_points USING btree (tenant_id, id)`
- déclencheur `permit_isolation_points_guard` → `permit_isolation_points_guard()`

### `permit_simops_decisions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `first_permit_id` | uuid | non |  |
| `second_permit_id` | uuid | non |  |
| `decision` | text | non |  |
| `reason` | text | non |  |
| `decided_by` | uuid | non |  |
| `decided_at` | timestamp(3) with time zone | non |  |

Contraintes, index uniques et déclencheurs :

- `permit_simops_decisions_decision_check` : `CHECK ((decision = ANY (ARRAY['ACCEPTED'::text, 'REFUSED'::text])))`
- `permit_simops_decisions_pair_check` : `CHECK ((first_permit_id < second_permit_id))`
- `permit_simops_decisions_reason_check` : `CHECK (((reason IS NOT NULL) AND (length(btrim(reason)) > 0) AND (char_length(reason) <= 2000)))`
- `permit_simops_decisions_tenant_id_decided_by_fkey` : `FOREIGN KEY (tenant_id, decided_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_simops_decisions_tenant_id_first_permit_id_fkey` : `FOREIGN KEY (tenant_id, first_permit_id) REFERENCES permits(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_simops_decisions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_simops_decisions_tenant_id_second_permit_id_fkey` : `FOREIGN KEY (tenant_id, second_permit_id) REFERENCES permits(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_simops_decisions_pkey` : `PRIMARY KEY (id)`
- `permit_simops_decisions_tenant_id_id_key` : `CREATE UNIQUE INDEX permit_simops_decisions_tenant_id_id_key ON public.permit_simops_decisions USING btree (tenant_id, id)`
- déclencheur `permit_simops_decisions_guard` → `permit_simops_decisions_guard()`

### `permit_type_versions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `type_id` | uuid | non |  |
| `number` | integer | non |  |
| `status` | permit_type_version_status | non | `'DRAFT'::permit_type_version_status` |
| `definition` | jsonb | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `published_by` | uuid | oui |  |
| `published_at` | timestamp(3) with time zone | oui |  |
| `retired_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `permit_type_versions_definition_check` : `CHECK (((jsonb_typeof(definition) = 'object'::text) AND (jsonb_typeof(((definition -> 'approvals'::text) -> 'steps'::text)) = 'array'::text)))`
- `permit_type_versions_number_check` : `CHECK ((number >= 1))`
- `permit_type_versions_published_check` : `CHECK ((((status = 'DRAFT'::permit_type_version_status) = (published_at IS NULL)) AND ((published_at IS NULL) = (published_by IS NULL))))`
- `permit_type_versions_retired_check` : `CHECK (((status = 'RETIRED'::permit_type_version_status) = (retired_at IS NOT NULL)))`
- `permit_type_versions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_type_versions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_type_versions_tenant_id_published_by_fkey` : `FOREIGN KEY (tenant_id, published_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_type_versions_tenant_id_type_id_fkey` : `FOREIGN KEY (tenant_id, type_id) REFERENCES permit_types(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_type_versions_pkey` : `PRIMARY KEY (id)`
- `permit_type_versions_one_draft_idx` : `CREATE UNIQUE INDEX permit_type_versions_one_draft_idx ON public.permit_type_versions USING btree (type_id) WHERE (status = 'DRAFT'::permit_type_version_status)`
- `permit_type_versions_one_published_idx` : `CREATE UNIQUE INDEX permit_type_versions_one_published_idx ON public.permit_type_versions USING btree (type_id) WHERE (status = 'PUBLISHED'::permit_type_version_status)`
- `permit_type_versions_type_id_number_key` : `CREATE UNIQUE INDEX permit_type_versions_type_id_number_key ON public.permit_type_versions USING btree (type_id, number)`
- déclencheur `permit_type_versions_guard` → `permit_type_versions_guard()`

### `permit_types`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | character varying(32) | non |  |
| `status` | permit_type_status | non | `'ACTIVE'::permit_type_status` |
| `site_id` | uuid | oui |  |
| `title` | jsonb | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `permit_types_archived_check` : `CHECK (((status = 'ARCHIVED'::permit_type_status) = (archived_at IS NOT NULL)))`
- `permit_types_code_check` : `CHECK (((code)::text ~ '^[A-Z][A-Z0-9_]{1,31}$'::text))`
- `permit_types_title_check` : `CHECK ((jsonb_typeof(title) = 'object'::text))`
- `permit_types_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_types_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_types_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_types_pkey` : `PRIMARY KEY (id)`
- `permit_types_site_code_key` : `CREATE UNIQUE INDEX permit_types_site_code_key ON public.permit_types USING btree (tenant_id, site_id, code) WHERE (site_id IS NOT NULL)`
- `permit_types_tenant_code_key` : `CREATE UNIQUE INDEX permit_types_tenant_code_key ON public.permit_types USING btree (tenant_id, code) WHERE (site_id IS NULL)`
- déclencheur `permit_types_guard` → `permit_types_guard()`

### `permit_zones`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `code` | text | non |  |
| `name` | text | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `permit_zones_archive_check` : `CHECK (((archived_at IS NULL) = (archived_by IS NULL)))`
- `permit_zones_code_check` : `CHECK ((code ~ '^[A-Z][A-Z0-9_]{1,31}$'::text))`
- `permit_zones_name_check` : `CHECK (((name IS NOT NULL) AND (length(btrim(name)) > 0) AND (char_length(name) <= 120)))`
- `permit_zones_tenant_id_archived_by_fkey` : `FOREIGN KEY (tenant_id, archived_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_zones_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_zones_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_zones_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permit_zones_pkey` : `PRIMARY KEY (id)`
- `permit_zones_tenant_id_site_id_code_key` : `CREATE UNIQUE INDEX permit_zones_tenant_id_site_id_code_key ON public.permit_zones USING btree (tenant_id, site_id, code)`
- déclencheur `permit_zones_guard` → `permit_zones_guard()`

### `permits`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `site_id` | uuid | non |  |
| `type_id` | uuid | non |  |
| `type_version_id` | uuid | oui |  |
| `location` | text | non | `''::text` |
| `description` | text | non | `''::text` |
| `starts_at` | timestamp(3) with time zone | oui |  |
| `ends_at` | timestamp(3) with time zone | oui |  |
| `responsible_person_id` | uuid | oui |  |
| `worker_ids` | uuid[] | oui | `ARRAY[]::uuid[]` |
| `task_analysis_id` | uuid | oui |  |
| `inspection_id` | uuid | oui |  |
| `status` | text | non | `'DRAFT'::text` |
| `extension_count` | integer | non | `0` |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `submitted_at` | timestamp(3) with time zone | oui |  |
| `submitted_by` | uuid | oui |  |
| `approved_at` | timestamp(3) with time zone | oui |  |
| `rejected_at` | timestamp(3) with time zone | oui |  |
| `activated_at` | timestamp(3) with time zone | oui |  |
| `activated_by` | uuid | oui |  |
| `suspended_at` | timestamp(3) with time zone | oui |  |
| `resumed_at` | timestamp(3) with time zone | oui |  |
| `extended_at` | timestamp(3) with time zone | oui |  |
| `completed_at` | timestamp(3) with time zone | oui |  |
| `closed_at` | timestamp(3) with time zone | oui |  |
| `closed_by` | uuid | oui |  |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `zone_id` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `permits_activation_check` : `CHECK (((activated_at IS NULL) = (activated_by IS NULL)))`
- `permits_closure_check` : `CHECK ((((status = 'CLOSED'::text) = (closed_at IS NOT NULL)) AND ((closed_at IS NULL) = (closed_by IS NULL))))`
- `permits_description_check` : `CHECK ((char_length(description) <= 4000))`
- `permits_extension_count_check` : `CHECK ((extension_count >= 0))`
- `permits_location_check` : `CHECK ((char_length(location) <= 200))`
- `permits_period_check` : `CHECK (((starts_at IS NULL) OR (ends_at IS NULL) OR (starts_at < ends_at)))`
- `permits_status_check` : `CHECK ((status = ANY (ARRAY['DRAFT'::text, 'SUBMITTED'::text, 'APPROVED'::text, 'ACTIVE'::text, 'SUSPENDED'::text, 'COMPLETED'::text, 'CLOSED'::text, 'REJECTED'::text])))`
- `permits_submission_check` : `CHECK ((((status = 'DRAFT'::text) = (submitted_at IS NULL)) AND ((submitted_at IS NULL) = (submitted_by IS NULL))))`
- `permits_version_check` : `CHECK (((status = 'DRAFT'::text) = (type_version_id IS NULL)))`
- `permits_workers_check` : `CHECK ((cardinality(worker_ids) <= 30))`
- `permits_tenant_id_activated_by_fkey` : `FOREIGN KEY (tenant_id, activated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_closed_by_fkey` : `FOREIGN KEY (tenant_id, closed_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_inspection_id_fkey` : `FOREIGN KEY (tenant_id, inspection_id) REFERENCES inspections(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_responsible_person_id_fkey` : `FOREIGN KEY (tenant_id, responsible_person_id) REFERENCES people(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_submitted_by_fkey` : `FOREIGN KEY (tenant_id, submitted_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_task_analysis_id_fkey` : `FOREIGN KEY (tenant_id, task_analysis_id) REFERENCES task_analyses(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_type_id_fkey` : `FOREIGN KEY (tenant_id, type_id) REFERENCES permit_types(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_type_version_id_fkey` : `FOREIGN KEY (tenant_id, type_version_id) REFERENCES permit_type_versions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_tenant_id_zone_id_fkey` : `FOREIGN KEY (tenant_id, zone_id) REFERENCES permit_zones(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `permits_pkey` : `PRIMARY KEY (id)`
- `permits_tenant_id_number_key` : `CREATE UNIQUE INDEX permits_tenant_id_number_key ON public.permits USING btree (tenant_id, number)`
- déclencheur `permits_guard` → `permits_guard()`
- déclencheur `permits_lockout_guard` → `permits_lockout_guard()`
- déclencheur `permits_simops_guard` → `permits_simops_guard()`

### `person_fitness`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `person_id` | uuid | non |  |
| `status` | text | non |  |
| `assessed_on` | date | non |  |
| `valid_until` | date | oui |  |
| `recorded_by` | uuid | non |  |
| `recorded_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `person_fitness_status_check` : `CHECK ((status = ANY (ARRAY['FIT'::text, 'FIT_WITH_RESTRICTIONS'::text, 'UNFIT'::text])))`
- `person_fitness_until_check` : `CHECK ((((status = 'UNFIT'::text) = (valid_until IS NULL)) AND ((valid_until IS NULL) OR (valid_until >= assessed_on))))`
- `person_fitness_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `person_fitness_tenant_id_person_id_fkey` : `FOREIGN KEY (tenant_id, person_id) REFERENCES people(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `person_fitness_tenant_id_recorded_by_fkey` : `FOREIGN KEY (tenant_id, recorded_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `person_fitness_pkey` : `PRIMARY KEY (id)`
- déclencheur `person_fitness_guard` → `person_fitness_guard()`

### `ppe_issues`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `person_id` | uuid | non |  |
| `item_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `size` | text | oui |  |
| `issued_on` | date | non |  |
| `due_on` | date | oui |  |
| `status` | text | non | `'ISSUED'::text` |
| `returned_on` | date | oui |  |
| `lost_on` | date | oui |  |
| `loss_reason` | text | oui |  |
| `closed_at` | timestamp(3) with time zone | oui |  |
| `closed_by` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `ppe_issues_closure_check` : `CHECK ((((status = 'ISSUED'::text) AND (returned_on IS NULL) AND (lost_on IS NULL) AND (loss_reason IS NULL) AND (closed_at IS NULL) AND (closed_by IS NULL)) OR ((status = 'RETURNED'::text) AND (returned_on IS NOT NULL) AND (lost_on IS NULL) AND (loss_reason IS NULL) AND (closed_at IS NOT NULL) AND (closed_by IS NOT NULL)) OR ((status = 'LOST'::text) AND (lost_on IS NOT NULL) AND (returned_on IS NULL) AND (loss_reason IS NOT NULL) AND (length(btrim(loss_reason)) > 0) AND (closed_at IS NOT NULL) AND (closed_by IS NOT NULL))))`
- `ppe_issues_dates_check` : `CHECK ((((due_on IS NULL) OR (due_on > issued_on)) AND ((returned_on IS NULL) OR (returned_on >= issued_on)) AND ((lost_on IS NULL) OR (lost_on >= issued_on))))`
- `ppe_issues_status_check` : `CHECK ((status = ANY (ARRAY['ISSUED'::text, 'RETURNED'::text, 'LOST'::text])))`
- `ppe_issues_tenant_id_closed_by_fkey` : `FOREIGN KEY (tenant_id, closed_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `ppe_issues_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `ppe_issues_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `ppe_issues_tenant_id_item_id_fkey` : `FOREIGN KEY (tenant_id, item_id) REFERENCES ppe_items(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `ppe_issues_tenant_id_person_id_fkey` : `FOREIGN KEY (tenant_id, person_id) REFERENCES people(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `ppe_issues_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `ppe_issues_pkey` : `PRIMARY KEY (id)`
- `ppe_issues_tenant_id_id_key` : `CREATE UNIQUE INDEX ppe_issues_tenant_id_id_key ON public.ppe_issues USING btree (tenant_id, id)`
- `ppe_issues_tenant_id_number_key` : `CREATE UNIQUE INDEX ppe_issues_tenant_id_number_key ON public.ppe_issues USING btree (tenant_id, number)`
- déclencheur `ppe_issues_guard` → `ppe_issues_guard()`

### `ppe_items`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `labels` | jsonb | non |  |
| `lifespan_months` | integer | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `ppe_items_lifespan_check` : `CHECK (((lifespan_months IS NULL) OR ((lifespan_months >= 1) AND (lifespan_months <= 120))))`
- `ppe_items_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `ppe_items_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `ppe_items_pkey` : `PRIMARY KEY (id)`
- `ppe_items_tenant_id_code_key` : `CREATE UNIQUE INDEX ppe_items_tenant_id_code_key ON public.ppe_items USING btree (tenant_id, code)`
- déclencheur `ppe_items_guard` → `ppe_items_guard()`

### `qualification_proofs`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `qualification_id` | uuid | non |  |
| `file_id` | uuid | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `qualification_proofs_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualification_proofs_tenant_id_file_id_fkey` : `FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualification_proofs_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualification_proofs_tenant_id_qualification_id_fkey` : `FOREIGN KEY (tenant_id, qualification_id) REFERENCES qualifications(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualification_proofs_pkey` : `PRIMARY KEY (id)`
- `qualification_proofs_tenant_id_file_id_key` : `CREATE UNIQUE INDEX qualification_proofs_tenant_id_file_id_key ON public.qualification_proofs USING btree (tenant_id, file_id)`
- déclencheur `qualification_proofs_guard` → `qualification_proofs_guard()`

### `qualification_types`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `labels` | jsonb | non |  |
| `default_validity_months` | integer | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `qualification_types_archive_check` : `CHECK (((archived_at IS NULL) = (archived_by IS NULL)))`
- `qualification_types_code_check` : `CHECK ((code ~ '^[A-Z][A-Z0-9_]{1,31}$'::text))`
- `qualification_types_labels_check` : `CHECK ((jsonb_typeof(labels) = 'object'::text))`
- `qualification_types_validity_check` : `CHECK (((default_validity_months IS NULL) OR ((default_validity_months >= 1) AND (default_validity_months <= 120))))`
- `qualification_types_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualification_types_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualification_types_pkey` : `PRIMARY KEY (id)`
- `qualification_types_tenant_id_code_key` : `CREATE UNIQUE INDEX qualification_types_tenant_id_code_key ON public.qualification_types USING btree (tenant_id, code)`
- déclencheur `qualification_types_guard` → `qualification_types_guard()`

### `qualifications`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `person_id` | uuid | non |  |
| `type_id` | uuid | non |  |
| `obtained_on` | date | non |  |
| `expires_on` | date | oui |  |
| `status` | text | non | `'ACTIVE'::text` |
| `withdrawn_at` | timestamp(3) with time zone | oui |  |
| `withdrawn_by` | uuid | oui |  |
| `withdrawal_reason` | text | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `training_session_id` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `qualifications_period_check` : `CHECK (((expires_on IS NULL) OR (expires_on >= obtained_on)))`
- `qualifications_status_check` : `CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'WITHDRAWN'::text])))`
- `qualifications_withdrawal_check` : `CHECK ((((status = 'ACTIVE'::text) AND (withdrawn_at IS NULL) AND (withdrawn_by IS NULL) AND (withdrawal_reason IS NULL)) OR ((status = 'WITHDRAWN'::text) AND (withdrawn_at IS NOT NULL) AND (withdrawn_by IS NOT NULL) AND (btrim(COALESCE(withdrawal_reason, ''::text)) <> ''::text))))`
- `qualifications_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualifications_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualifications_tenant_id_person_id_fkey` : `FOREIGN KEY (tenant_id, person_id) REFERENCES people(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualifications_tenant_id_training_session_id_fkey` : `FOREIGN KEY (tenant_id, training_session_id) REFERENCES training_sessions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualifications_tenant_id_type_id_fkey` : `FOREIGN KEY (tenant_id, type_id) REFERENCES qualification_types(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualifications_tenant_id_withdrawn_by_fkey` : `FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `qualifications_pkey` : `PRIMARY KEY (id)`
- déclencheur `qualifications_guard` → `qualifications_guard()`

### `refresh_tokens`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `session_id` | uuid | non |  |
| `token_hash` | text | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `expires_at` | timestamp(3) with time zone | non |  |
| `used_at` | timestamp(3) with time zone | oui |  |

Contraintes, index uniques et déclencheurs :

- `refresh_tokens_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `refresh_tokens_tenant_id_session_id_fkey` : `FOREIGN KEY (tenant_id, session_id) REFERENCES auth_sessions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `refresh_tokens_pkey` : `PRIMARY KEY (id)`
- `refresh_tokens_token_hash_key` : `CREATE UNIQUE INDEX refresh_tokens_token_hash_key ON public.refresh_tokens USING btree (token_hash)`

### `risk_assessments`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `risk_id` | uuid | non |  |
| `number` | integer | non |  |
| `status` | risk_assessment_status | non | `'DRAFT'::risk_assessment_status` |
| `initial_likelihood` | integer | oui |  |
| `initial_severity` | integer | oui |  |
| `residual_likelihood` | integer | oui |  |
| `residual_severity` | integer | oui |  |
| `initial_level` | character varying(32) | oui |  |
| `residual_level` | character varying(32) | oui |  |
| `measures` | jsonb | non | `'[]'::jsonb` |
| `matrix_version_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `validated_by` | uuid | oui |  |
| `validated_at` | timestamp(3) with time zone | oui |  |
| `superseded_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `risk_assessments_measures_check` : `CHECK ((jsonb_typeof(measures) = 'array'::text))`
- `risk_assessments_number_check` : `CHECK ((number >= 1))`
- `risk_assessments_ratings_check` : `CHECK (((COALESCE(initial_likelihood, 1) >= 1) AND (COALESCE(initial_severity, 1) >= 1) AND (COALESCE(residual_likelihood, 1) >= 1) AND (COALESCE(residual_severity, 1) >= 1)))`
- `risk_assessments_superseded_check` : `CHECK (((status = 'SUPERSEDED'::risk_assessment_status) = (superseded_at IS NOT NULL)))`
- `risk_assessments_validated_check` : `CHECK ((((status = 'DRAFT'::risk_assessment_status) = (validated_at IS NULL)) AND ((validated_at IS NULL) = (validated_by IS NULL))))`
- `risk_assessments_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_assessments_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_assessments_tenant_id_matrix_version_id_fkey` : `FOREIGN KEY (tenant_id, matrix_version_id) REFERENCES risk_matrix_versions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_assessments_tenant_id_risk_id_fkey` : `FOREIGN KEY (tenant_id, risk_id) REFERENCES risks(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_assessments_tenant_id_validated_by_fkey` : `FOREIGN KEY (tenant_id, validated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_assessments_pkey` : `PRIMARY KEY (id)`
- `risk_assessments_one_draft_idx` : `CREATE UNIQUE INDEX risk_assessments_one_draft_idx ON public.risk_assessments USING btree (risk_id) WHERE (status = 'DRAFT'::risk_assessment_status)`
- `risk_assessments_one_validated_idx` : `CREATE UNIQUE INDEX risk_assessments_one_validated_idx ON public.risk_assessments USING btree (risk_id) WHERE (status = 'VALIDATED'::risk_assessment_status)`
- `risk_assessments_risk_id_number_key` : `CREATE UNIQUE INDEX risk_assessments_risk_id_number_key ON public.risk_assessments USING btree (risk_id, number)`
- `risk_assessments_tenant_id_id_key` : `CREATE UNIQUE INDEX risk_assessments_tenant_id_id_key ON public.risk_assessments USING btree (tenant_id, id)`
- déclencheur `risk_assessments_guard` → `risk_assessments_guard()`

### `risk_matrices`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `risk_matrices_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_matrices_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_matrices_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_matrices_pkey` : `PRIMARY KEY (id)`
- `risk_matrices_place_key` : `CREATE UNIQUE INDEX risk_matrices_place_key ON public.risk_matrices USING btree (tenant_id, site_id) NULLS NOT DISTINCT`
- déclencheur `risk_matrices_guard` → `risk_matrices_guard()`

### `risk_matrix_versions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `matrix_id` | uuid | non |  |
| `number` | integer | non |  |
| `status` | risk_matrix_version_status | non | `'DRAFT'::risk_matrix_version_status` |
| `definition` | jsonb | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `published_by` | uuid | oui |  |
| `published_at` | timestamp(3) with time zone | oui |  |
| `retired_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `risk_matrix_versions_definition_check` : `CHECK ((jsonb_typeof(definition) = 'object'::text))`
- `risk_matrix_versions_number_check` : `CHECK ((number >= 1))`
- `risk_matrix_versions_published_check` : `CHECK ((((status = 'DRAFT'::risk_matrix_version_status) = (published_at IS NULL)) AND ((published_at IS NULL) = (published_by IS NULL))))`
- `risk_matrix_versions_retired_check` : `CHECK (((status = 'RETIRED'::risk_matrix_version_status) = (retired_at IS NOT NULL)))`
- `risk_matrix_versions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_matrix_versions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_matrix_versions_tenant_id_matrix_id_fkey` : `FOREIGN KEY (tenant_id, matrix_id) REFERENCES risk_matrices(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_matrix_versions_tenant_id_published_by_fkey` : `FOREIGN KEY (tenant_id, published_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risk_matrix_versions_pkey` : `PRIMARY KEY (id)`
- `risk_matrix_versions_matrix_id_number_key` : `CREATE UNIQUE INDEX risk_matrix_versions_matrix_id_number_key ON public.risk_matrix_versions USING btree (matrix_id, number)`
- `risk_matrix_versions_one_draft_idx` : `CREATE UNIQUE INDEX risk_matrix_versions_one_draft_idx ON public.risk_matrix_versions USING btree (matrix_id) WHERE (status = 'DRAFT'::risk_matrix_version_status)`
- `risk_matrix_versions_one_published_idx` : `CREATE UNIQUE INDEX risk_matrix_versions_one_published_idx ON public.risk_matrix_versions USING btree (matrix_id) WHERE (status = 'PUBLISHED'::risk_matrix_version_status)`
- déclencheur `risk_matrix_versions_guard` → `risk_matrix_versions_guard()`

### `risks`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | character varying(32) | non |  |
| `status` | risk_status | non | `'ACTIVE'::risk_status` |
| `site_id` | uuid | non |  |
| `activity` | character varying(200) | non |  |
| `hazard` | character varying(200) | non |  |
| `consequences` | text | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `risks_archived_check` : `CHECK (((status = 'ARCHIVED'::risk_status) = (archived_at IS NOT NULL)))`
- `risks_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risks_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risks_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `risks_pkey` : `PRIMARY KEY (id)`
- `risks_tenant_id_number_key` : `CREATE UNIQUE INDEX risks_tenant_id_number_key ON public.risks USING btree (tenant_id, number)`
- déclencheur `risks_guard` → `risks_guard()`

### `role_assignments`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `role_id` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `assigned_by` | uuid | oui |  |
| `company_id` | uuid | oui |  |
| `department_id` | uuid | oui |  |
| `scope_key` | text | non | `'tenant'::text` |
| `scope_type` | access_scope_type | non | `'TENANT'::access_scope_type` |
| `site_id` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `role_assignments_scope_check` : `CHECK ( CASE scope_type WHEN 'TENANT'::access_scope_type THEN ((company_id IS NULL) AND (site_id IS NULL) AND (department_id IS NULL) AND (scope_key = 'tenant'::text)) WHEN 'COMPANY'::access_scope_type THEN ((company_id IS NOT NULL) AND (site_id IS NULL) AND (department_id IS NULL) AND (scope_key = (company_id)::text)) WHEN 'SITE'::access_scope_type THEN ((site_id IS NOT NULL) AND (company_id IS NULL) AND (department_id IS NULL) AND (scope_key = (site_id)::text)) WHEN 'DEPARTMENT'::access_scope_type THEN ((department_id IS NOT NULL) AND (company_id IS NULL) AND (site_id IS NULL) AND (scope_key = (department_id)::text)) ELSE NULL::boolean END)`
- `role_assignments_tenant_id_company_id_fkey` : `FOREIGN KEY (tenant_id, company_id) REFERENCES companies(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `role_assignments_tenant_id_department_id_fkey` : `FOREIGN KEY (tenant_id, department_id) REFERENCES departments(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `role_assignments_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `role_assignments_tenant_id_role_id_fkey` : `FOREIGN KEY (tenant_id, role_id) REFERENCES roles(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `role_assignments_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `role_assignments_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `role_assignments_pkey` : `PRIMARY KEY (id)`
- `role_assignments_tenant_id_user_id_role_id_scope_key_key` : `CREATE UNIQUE INDEX role_assignments_tenant_id_user_id_role_id_scope_key_key ON public.role_assignments USING btree (tenant_id, user_id, role_id, scope_key)`

### `role_permissions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `tenant_id` | uuid | non |  |
| `role_id` | uuid | non |  |
| `permission` | text | non |  |

Contraintes, index uniques et déclencheurs :

- `role_permissions_key_format_check` : `CHECK ((permission ~ '^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$'::text))`
- `role_permissions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `role_permissions_tenant_id_role_id_fkey` : `FOREIGN KEY (tenant_id, role_id) REFERENCES roles(tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE`
- `role_permissions_pkey` : `PRIMARY KEY (role_id, permission)`

### `roles`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `name` | text | non |  |
| `description` | text | oui |  |
| `reference_key` | text | oui |  |
| `is_system` | boolean | non | `false` |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `roles_name_check` : `CHECK (((char_length(btrim(name)) >= 2) AND (char_length(btrim(name)) <= 80)))`
- `roles_system_reference_check` : `CHECK (((NOT is_system) OR (reference_key = 'administrator'::text)))`
- `roles_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `roles_pkey` : `PRIMARY KEY (id)`
- `roles_tenant_id_name_key` : `CREATE UNIQUE INDEX roles_tenant_id_name_key ON public.roles USING btree (tenant_id, name)`
- `roles_tenant_id_reference_key_key` : `CREATE UNIQUE INDEX roles_tenant_id_reference_key_key ON public.roles USING btree (tenant_id, reference_key)`

### `sites`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `company_id` | uuid | non |  |
| `code` | text | non |  |
| `name` | text | non |  |
| `country_code` | character(2) | non |  |
| `time_zone` | text | non |  |
| `currency_code` | character(3) | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |
| `incident_self_closure_allowed` | boolean | non | `false` |
| `investigation_self_approval_allowed` | boolean | non | `false` |
| `capa_closure_without_evidence_allowed` | boolean | non | `false` |
| `capa_closure_without_verification_allowed` | boolean | non | `false` |
| `audit_own_site_allowed` | boolean | non | `false` |

Contraintes, index uniques et déclencheurs :

- `sites_archive_check` : `CHECK (((archived_at IS NULL) = (archived_by IS NULL)))`
- `sites_code_format_check` : `CHECK (((code ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$'::text) AND ((char_length(code) >= 2) AND (char_length(code) <= 20))))`
- `sites_country_format_check` : `CHECK ((country_code ~ '^[A-Z]{2}$'::text))`
- `sites_currency_format_check` : `CHECK ((currency_code ~ '^[A-Z]{3}$'::text))`
- `sites_name_check` : `CHECK (((char_length(btrim(name)) >= 2) AND (char_length(btrim(name)) <= 120)))`
- `sites_tenant_id_company_id_fkey` : `FOREIGN KEY (tenant_id, company_id) REFERENCES companies(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `sites_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `sites_pkey` : `PRIMARY KEY (id)`
- `sites_tenant_id_code_key` : `CREATE UNIQUE INDEX sites_tenant_id_code_key ON public.sites USING btree (tenant_id, code)`

### `spill_photos`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `spill_id` | uuid | non |  |
| `file_id` | uuid | non |  |
| `caption` | character varying(200) | oui |  |
| `original_size_bytes` | integer | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `spill_photos_tenant_id_archived_by_fkey` : `FOREIGN KEY (tenant_id, archived_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spill_photos_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spill_photos_tenant_id_file_id_fkey` : `FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spill_photos_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spill_photos_tenant_id_spill_id_fkey` : `FOREIGN KEY (tenant_id, spill_id) REFERENCES spills(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spill_photos_pkey` : `PRIMARY KEY (id)`
- `spill_photos_tenant_id_file_id_key` : `CREATE UNIQUE INDEX spill_photos_tenant_id_file_id_key ON public.spill_photos USING btree (tenant_id, file_id)`
- déclencheur `spill_photos_guard` → `spill_photos_guard()`

### `spills`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `site_id` | uuid | non |  |
| `occurred_at` | timestamp(3) with time zone | non |  |
| `product` | text | non |  |
| `estimated_quantity` | numeric(18,3) | non |  |
| `unit` | text | non |  |
| `media` | text[] | non |  |
| `location` | text | oui |  |
| `description` | text | oui |  |
| `containment_measures` | text | oui |  |
| `cleanup_measures` | text | oui |  |
| `recovered_quantity` | numeric(18,3) | oui |  |
| `incident_id` | uuid | oui |  |
| `status` | text | non | `'DECLARED'::text` |
| `status_reason` | text | oui |  |
| `status_changed_at` | timestamp(3) with time zone | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `spills_estimated_quantity_check` : `CHECK ((estimated_quantity > (0)::numeric))`
- `spills_media_check` : `CHECK (((cardinality(media) >= 1) AND (media <@ ARRAY['SOIL'::text, 'FRESHWATER'::text, 'SEA'::text])))`
- `spills_product_check` : `CHECK (((product IS NOT NULL) AND (length(btrim(product)) > 0)))`
- `spills_recovered_quantity_check` : `CHECK (((recovered_quantity IS NULL) OR (recovered_quantity >= (0)::numeric)))`
- `spills_status_check` : `CHECK ((status = ANY (ARRAY['DECLARED'::text, 'CONTAINED'::text, 'CLEANED'::text, 'CLOSED'::text])))`
- `spills_unit_check` : `CHECK ((unit = ANY (ARRAY['L'::text, 'M3'::text, 'KG'::text, 'T'::text])))`
- `spills_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spills_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spills_tenant_id_incident_id_fkey` : `FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spills_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `spills_pkey` : `PRIMARY KEY (id)`
- `spills_tenant_id_number_key` : `CREATE UNIQUE INDEX spills_tenant_id_number_key ON public.spills USING btree (tenant_id, number)`
- déclencheur `spills_guard` → `spills_guard()`

### `stored_files`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `storage_key` | text | non |  |
| `original_name` | character varying(200) | non |  |
| `media_type` | character varying(127) | non |  |
| `size_bytes` | integer | non |  |
| `sha256` | character(64) | non |  |
| `scan_status` | file_scan_status | non | `'NOT_SCANNED'::file_scan_status` |
| `uploaded_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `stored_files_key_prefix_check` : `CHECK (starts_with(storage_key, (('tenants/'::text \|\| (tenant_id)::text) \|\| '/files/'::text)))`
- `stored_files_name_check` : `CHECK ((length(btrim((original_name)::text)) > 0))`
- `stored_files_sha256_format_check` : `CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))`
- `stored_files_size_check` : `CHECK ((size_bytes > 0))`
- `stored_files_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `stored_files_tenant_id_uploaded_by_fkey` : `FOREIGN KEY (tenant_id, uploaded_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `stored_files_pkey` : `PRIMARY KEY (id)`
- `stored_files_storage_key_key` : `CREATE UNIQUE INDEX stored_files_storage_key_key ON public.stored_files USING btree (storage_key)`
- déclencheur `stored_files_immutable` → `stored_files_refuse_change()`

### `sync_receipts`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `user_id` | uuid | non |  |
| `device_id` | uuid | non |  |
| `event_key` | text | oui |  |
| `method` | text | non |  |
| `route` | text | non |  |
| `client_recorded_at` | timestamp(3) with time zone | oui |  |
| `received_at` | timestamp(3) with time zone | non |  |
| `outcome` | "SyncOutcome" | non |  |
| `http_status` | integer | non |  |
| `error_code` | text | oui |  |
| `error_reason` | text | oui |  |

Contraintes, index uniques et déclencheurs :

- `sync_receipts_event_key_check` : `CHECK (((event_key IS NULL) OR ((char_length(event_key) >= 8) AND (char_length(event_key) <= 100))))`
- `sync_receipts_method_check` : `CHECK ((method = ANY (ARRAY['POST'::text, 'PUT'::text, 'PATCH'::text, 'DELETE'::text])))`
- `sync_receipts_outcome_check` : `CHECK ( CASE outcome WHEN 'ACCEPTED'::"SyncOutcome" THEN (((http_status >= 200) AND (http_status <= 299)) AND (error_code IS NULL)) WHEN 'REPLAYED'::"SyncOutcome" THEN (((http_status >= 200) AND (http_status <= 299)) AND (error_code IS NULL)) WHEN 'CONFLICT'::"SyncOutcome" THEN ((http_status = 409) AND (error_code IS NOT NULL)) ELSE (((http_status >= 400) AND (http_status <= 599)) AND (http_status <> 409) AND (error_code IS NOT NULL)) END)`
- `sync_receipts_reason_check` : `CHECK (((error_reason IS NULL) OR (error_code IS NOT NULL)))`
- `sync_receipts_route_check` : `CHECK (((route IS NOT NULL) AND ((char_length(route) >= 1) AND (char_length(route) <= 300))))`
- `sync_receipts_tenant_id_device_id_fkey` : `FOREIGN KEY (tenant_id, device_id) REFERENCES devices(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `sync_receipts_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `sync_receipts_tenant_id_user_id_fkey` : `FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `sync_receipts_pkey` : `PRIMARY KEY (id)`
- déclencheur `sync_receipts_guard` → `sync_receipts_guard()`
- déclencheur `sync_receipts_no_truncate` → `sync_receipts_guard()`

### `task_analyses`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `site_id` | uuid | non |  |
| `title` | text | non |  |
| `team` | text | non | `''::text` |
| `content` | jsonb | non |  |
| `status` | text | non | `'DRAFT'::text` |
| `matrix_version_id` | uuid | oui |  |
| `copied_from_id` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `submitted_at` | timestamp(3) with time zone | oui |  |
| `submitted_by` | uuid | oui |  |
| `validated_at` | timestamp(3) with time zone | oui |  |
| `validated_by` | uuid | oui |  |
| `retired_at` | timestamp(3) with time zone | oui |  |
| `retired_by` | uuid | oui |  |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `task_analyses_content_check` : `CHECK (((jsonb_typeof(content) = 'object'::text) AND (jsonb_typeof((content -> 'steps'::text)) = 'array'::text)))`
- `task_analyses_retirement_check` : `CHECK ((((status = 'RETIRED'::text) = (retired_at IS NOT NULL)) AND ((retired_at IS NULL) = (retired_by IS NULL))))`
- `task_analyses_status_check` : `CHECK ((status = ANY (ARRAY['DRAFT'::text, 'SUBMITTED'::text, 'VALIDATED'::text, 'RETIRED'::text])))`
- `task_analyses_submission_check` : `CHECK ((((status = 'DRAFT'::text) = (matrix_version_id IS NULL)) AND ((status = 'DRAFT'::text) = (submitted_at IS NULL)) AND ((submitted_at IS NULL) = (submitted_by IS NULL))))`
- `task_analyses_team_check` : `CHECK ((char_length(team) <= 1000))`
- `task_analyses_title_check` : `CHECK (((btrim(title) <> ''::text) AND (char_length(title) <= 200)))`
- `task_analyses_validation_check` : `CHECK ((((status = ANY (ARRAY['VALIDATED'::text, 'RETIRED'::text])) = (validated_at IS NOT NULL)) AND ((validated_at IS NULL) = (validated_by IS NULL))))`
- `task_analyses_tenant_id_copied_from_id_fkey` : `FOREIGN KEY (tenant_id, copied_from_id) REFERENCES task_analyses(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `task_analyses_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `task_analyses_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `task_analyses_tenant_id_matrix_version_id_fkey` : `FOREIGN KEY (tenant_id, matrix_version_id) REFERENCES risk_matrix_versions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `task_analyses_tenant_id_retired_by_fkey` : `FOREIGN KEY (tenant_id, retired_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `task_analyses_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `task_analyses_tenant_id_submitted_by_fkey` : `FOREIGN KEY (tenant_id, submitted_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `task_analyses_tenant_id_validated_by_fkey` : `FOREIGN KEY (tenant_id, validated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `task_analyses_pkey` : `PRIMARY KEY (id)`
- `task_analyses_tenant_id_number_key` : `CREATE UNIQUE INDEX task_analyses_tenant_id_number_key ON public.task_analyses USING btree (tenant_id, number)`
- déclencheur `task_analyses_guard` → `task_analyses_guard()`

### `tenants`

Sécurité au niveau des lignes : activée — politiques : `tenants_read_own` (SELECT).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `slug` | text | non |  |
| `name` | text | non |  |
| `status` | tenant_status | non | `'ACTIVE'::tenant_status` |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `tenants_slug_format_check` : `CHECK (((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text) AND ((char_length(slug) >= 3) AND (char_length(slug) <= 50))))`
- `tenants_pkey` : `PRIMARY KEY (id)`
- `tenants_slug_key` : `CREATE UNIQUE INDEX tenants_slug_key ON public.tenants USING btree (slug)`

### `training_courses`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `labels` | jsonb | non |  |
| `qualification_type_id` | uuid | oui |  |
| `validity_months` | integer | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `training_courses_archive_check` : `CHECK (((archived_at IS NULL) = (archived_by IS NULL)))`
- `training_courses_code_check` : `CHECK ((code ~ '^[A-Z][A-Z0-9_]{1,31}$'::text))`
- `training_courses_labels_check` : `CHECK ((jsonb_typeof(labels) = 'object'::text))`
- `training_courses_validity_check` : `CHECK ((((validity_months IS NULL) OR ((validity_months >= 1) AND (validity_months <= 120))) AND ((qualification_type_id IS NOT NULL) OR (validity_months IS NULL))))`
- `training_courses_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_courses_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_courses_tenant_id_qualification_type_id_fkey` : `FOREIGN KEY (tenant_id, qualification_type_id) REFERENCES qualification_types(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_courses_pkey` : `PRIMARY KEY (id)`
- `training_courses_tenant_id_code_key` : `CREATE UNIQUE INDEX training_courses_tenant_id_code_key ON public.training_courses USING btree (tenant_id, code)`
- déclencheur `training_courses_guard` → `training_courses_guard()`

### `training_participants`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `session_id` | uuid | non |  |
| `person_id` | uuid | non |  |
| `attendance` | text | oui |  |
| `result` | text | oui |  |
| `qualification_id` | uuid | oui |  |
| `removed_at` | timestamp(3) with time zone | oui |  |
| `removed_by` | uuid | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `training_participants_attendance_check` : `CHECK (((attendance IS NULL) OR (attendance = ANY (ARRAY['PRESENT'::text, 'ABSENT'::text]))))`
- `training_participants_delivery_check` : `CHECK (((qualification_id IS NULL) OR ((attendance = 'PRESENT'::text) AND (result = 'PASSED'::text) AND (removed_at IS NULL))))`
- `training_participants_removal_check` : `CHECK (((removed_at IS NULL) = (removed_by IS NULL)))`
- `training_participants_result_check` : `CHECK (((result IS NULL) OR ((result = ANY (ARRAY['PASSED'::text, 'FAILED'::text])) AND (attendance = 'PRESENT'::text))))`
- `training_participants_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_participants_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_participants_tenant_id_person_id_fkey` : `FOREIGN KEY (tenant_id, person_id) REFERENCES people(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_participants_tenant_id_qualification_id_fkey` : `FOREIGN KEY (tenant_id, qualification_id) REFERENCES qualifications(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_participants_tenant_id_removed_by_fkey` : `FOREIGN KEY (tenant_id, removed_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_participants_tenant_id_session_id_fkey` : `FOREIGN KEY (tenant_id, session_id) REFERENCES training_sessions(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_participants_pkey` : `PRIMARY KEY (id)`
- `training_participants_session_id_person_id_key` : `CREATE UNIQUE INDEX training_participants_session_id_person_id_key ON public.training_participants USING btree (session_id, person_id)`
- `training_participants_tenant_id_id_key` : `CREATE UNIQUE INDEX training_participants_tenant_id_id_key ON public.training_participants USING btree (tenant_id, id)`
- `training_participants_tenant_id_qualification_id_key` : `CREATE UNIQUE INDEX training_participants_tenant_id_qualification_id_key ON public.training_participants USING btree (tenant_id, qualification_id)`
- déclencheur `training_participants_guard` → `training_participants_guard()`

### `training_sessions`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `course_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `starts_on` | date | non |  |
| `ends_on` | date | non |  |
| `trainer` | text | non |  |
| `status` | text | non | `'PLANNED'::text` |
| `validated_at` | timestamp(3) with time zone | oui |  |
| `validated_by` | uuid | oui |  |
| `cancelled_at` | timestamp(3) with time zone | oui |  |
| `cancelled_by` | uuid | oui |  |
| `cancellation_reason` | text | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `training_sessions_cancellation_check` : `CHECK ((((status = 'CANCELLED'::text) = (cancelled_at IS NOT NULL)) AND ((cancelled_at IS NULL) = (cancelled_by IS NULL)) AND ((cancelled_at IS NULL) = (btrim(COALESCE(cancellation_reason, ''::text)) = ''::text))))`
- `training_sessions_period_check` : `CHECK ((ends_on >= starts_on))`
- `training_sessions_status_check` : `CHECK ((status = ANY (ARRAY['PLANNED'::text, 'VALIDATED'::text, 'CANCELLED'::text])))`
- `training_sessions_trainer_check` : `CHECK (((btrim(trainer) <> ''::text) AND (char_length(trainer) <= 200)))`
- `training_sessions_validation_check` : `CHECK ((((status = 'VALIDATED'::text) = (validated_at IS NOT NULL)) AND ((validated_at IS NULL) = (validated_by IS NULL))))`
- `training_sessions_tenant_id_cancelled_by_fkey` : `FOREIGN KEY (tenant_id, cancelled_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_sessions_tenant_id_course_id_fkey` : `FOREIGN KEY (tenant_id, course_id) REFERENCES training_courses(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_sessions_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_sessions_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_sessions_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_sessions_tenant_id_validated_by_fkey` : `FOREIGN KEY (tenant_id, validated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `training_sessions_pkey` : `PRIMARY KEY (id)`
- `training_sessions_tenant_id_number_key` : `CREATE UNIQUE INDEX training_sessions_tenant_id_number_key ON public.training_sessions USING btree (tenant_id, number)`
- déclencheur `training_sessions_guard` → `training_sessions_guard()`

### `users`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `email` | text | non |  |
| `status` | user_status | non | `'ACTIVE'::user_status` |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |
| `password_hash` | text | oui |  |
| `locale` | character varying(10) | oui |  |

Contraintes, index uniques et déclencheurs :

- `users_email_lowercase_check` : `CHECK ((email = lower(email)))`
- `users_locale_format_check` : `CHECK (((locale IS NULL) OR ((locale)::text ~ '^[a-z]{2}(-[A-Z]{2})?$'::text)))`
- `users_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `users_pkey` : `PRIMARY KEY (id)`
- `users_tenant_id_email_key` : `CREATE UNIQUE INDEX users_tenant_id_email_key ON public.users USING btree (tenant_id, email)`

### `waste_lots`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `site_id` | uuid | non |  |
| `type_id` | uuid | non |  |
| `quantity` | numeric(18,3) | non |  |
| `produced_on` | date | non |  |
| `storage_location` | text | non |  |
| `notes` | text | oui |  |
| `status` | text | non | `'IN_STOCK'::text` |
| `status_reason` | text | oui |  |
| `status_changed_at` | timestamp(3) with time zone | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `waste_lots_quantity_check` : `CHECK ((quantity > (0)::numeric))`
- `waste_lots_status_check` : `CHECK ((status = ANY (ARRAY['IN_STOCK'::text, 'REMOVED'::text, 'CANCELLED'::text])))`
- `waste_lots_status_reason_check` : `CHECK ((((status_changed_at IS NULL) AND (status_reason IS NULL) AND (status = 'IN_STOCK'::text)) OR ((status_changed_at IS NOT NULL) AND (status_reason IS NOT NULL) AND (length(btrim(status_reason)) > 0))))`
- `waste_lots_storage_location_check` : `CHECK (((storage_location IS NOT NULL) AND (length(btrim(storage_location)) > 0)))`
- `waste_lots_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_lots_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_lots_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_lots_tenant_id_type_id_fkey` : `FOREIGN KEY (tenant_id, type_id) REFERENCES waste_types(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_lots_pkey` : `PRIMARY KEY (id)`
- `waste_lots_tenant_id_number_key` : `CREATE UNIQUE INDEX waste_lots_tenant_id_number_key ON public.waste_lots USING btree (tenant_id, number)`
- déclencheur `waste_lots_guard` → `waste_lots_guard()`

### `waste_manifest_files`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `manifest_id` | uuid | non |  |
| `file_id` | uuid | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `waste_manifest_files_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifest_files_tenant_id_file_id_fkey` : `FOREIGN KEY (tenant_id, file_id) REFERENCES stored_files(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifest_files_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifest_files_tenant_id_manifest_id_fkey` : `FOREIGN KEY (tenant_id, manifest_id) REFERENCES waste_manifests(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifest_files_pkey` : `PRIMARY KEY (id)`
- `waste_manifest_files_tenant_id_file_id_key` : `CREATE UNIQUE INDEX waste_manifest_files_tenant_id_file_id_key ON public.waste_manifest_files USING btree (tenant_id, file_id)`
- déclencheur `waste_manifest_files_guard` → `waste_manifest_files_guard()`

### `waste_manifest_lots`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `manifest_id` | uuid | non |  |
| `lot_id` | uuid | non |  |
| `added_by` | uuid | non |  |
| `added_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `released_at` | timestamp(3) with time zone | oui |  |

Contraintes, index uniques et déclencheurs :

- `waste_manifest_lots_tenant_id_added_by_fkey` : `FOREIGN KEY (tenant_id, added_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifest_lots_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifest_lots_tenant_id_lot_id_fkey` : `FOREIGN KEY (tenant_id, lot_id) REFERENCES waste_lots(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifest_lots_tenant_id_manifest_id_fkey` : `FOREIGN KEY (tenant_id, manifest_id) REFERENCES waste_manifests(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifest_lots_pkey` : `PRIMARY KEY (id)`
- `waste_manifest_lots_active_lot_key` : `CREATE UNIQUE INDEX waste_manifest_lots_active_lot_key ON public.waste_manifest_lots USING btree (tenant_id, lot_id) WHERE (released_at IS NULL)`
- déclencheur `waste_manifest_lots_guard` → `waste_manifest_lots_guard()`

### `waste_manifests`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `number` | text | non |  |
| `site_id` | uuid | non |  |
| `type_id` | uuid | non |  |
| `collector_id` | uuid | non |  |
| `carrier` | text | non |  |
| `destination` | text | non |  |
| `planned_route_code` | text | non |  |
| `notes` | text | oui |  |
| `status` | text | non | `'DRAFT'::text` |
| `removed_on` | date | oui |  |
| `removed_quantity` | numeric(18,3) | oui |  |
| `received_on` | date | oui |  |
| `received_quantity` | numeric(18,3) | oui |  |
| `actual_route_code` | text | oui |  |
| `discrepancy_reason` | text | oui |  |
| `status_reason` | text | oui |  |
| `status_changed_at` | timestamp(3) with time zone | oui |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `waste_manifests_quantities_check` : `CHECK ((((removed_quantity IS NULL) OR (removed_quantity > (0)::numeric)) AND ((received_quantity IS NULL) OR (received_quantity > (0)::numeric))))`
- `waste_manifests_status_check` : `CHECK ((status = ANY (ARRAY['DRAFT'::text, 'REMOVED'::text, 'RECEIVED'::text, 'CLOSED'::text, 'CANCELLED'::text])))`
- `waste_manifests_status_reason_check` : `CHECK ((((status_changed_at IS NULL) AND (status_reason IS NULL) AND (status = 'DRAFT'::text)) OR ((status_changed_at IS NOT NULL) AND (status_reason IS NOT NULL))))`
- `waste_manifests_texts_check` : `CHECK (((carrier IS NOT NULL) AND (length(btrim(carrier)) > 0) AND (destination IS NOT NULL) AND (length(btrim(destination)) > 0) AND (planned_route_code IS NOT NULL) AND (length(btrim(planned_route_code)) > 0)))`
- `waste_manifests_tenant_id_collector_id_fkey` : `FOREIGN KEY (tenant_id, collector_id) REFERENCES contractors(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifests_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifests_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifests_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifests_tenant_id_type_id_fkey` : `FOREIGN KEY (tenant_id, type_id) REFERENCES waste_types(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_manifests_pkey` : `PRIMARY KEY (id)`
- `waste_manifests_tenant_id_number_key` : `CREATE UNIQUE INDEX waste_manifests_tenant_id_number_key ON public.waste_manifests USING btree (tenant_id, number)`
- déclencheur `waste_manifests_guard` → `waste_manifests_guard()`

### `waste_types`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `code` | text | non |  |
| `labels` | jsonb | non |  |
| `hazardous` | boolean | non |  |
| `unit` | text | non |  |
| `routes` | jsonb | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |
| `archived_at` | timestamp(3) with time zone | oui |  |
| `archived_by` | uuid | oui |  |

Contraintes, index uniques et déclencheurs :

- `waste_types_labels_check` : `CHECK ((jsonb_typeof(labels) = 'object'::text))`
- `waste_types_routes_check` : `CHECK (((jsonb_typeof(routes) = 'array'::text) AND (jsonb_array_length(routes) >= 1)))`
- `waste_types_unit_check` : `CHECK ((unit = ANY (ARRAY['KG'::text, 'T'::text, 'L'::text, 'M3'::text])))`
- `waste_types_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_types_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `waste_types_pkey` : `PRIMARY KEY (id)`
- `waste_types_tenant_id_code_key` : `CREATE UNIQUE INDEX waste_types_tenant_id_code_key ON public.waste_types USING btree (tenant_id, code)`
- déclencheur `waste_types_guard` → `waste_types_guard()`

### `worked_hours`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `period` | character varying(7) | non |  |
| `category` | worked_hours_category | non |  |
| `hours` | integer | non |  |
| `created_by` | uuid | non |  |
| `created_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `updated_by` | uuid | non |  |
| `updated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |
| `version` | integer | non | `1` |

Contraintes, index uniques et déclencheurs :

- `worked_hours_hours_check` : `CHECK (((hours >= 0) AND (hours <= 5000000)))`
- `worked_hours_period_check` : `CHECK (((period)::text ~ '^\d{4}-(0[1-9]\|1[0-2])$'::text))`
- `worked_hours_tenant_id_created_by_fkey` : `FOREIGN KEY (tenant_id, created_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `worked_hours_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `worked_hours_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `worked_hours_tenant_id_updated_by_fkey` : `FOREIGN KEY (tenant_id, updated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `worked_hours_pkey` : `PRIMARY KEY (id)`
- `worked_hours_tenant_id_site_id_period_category_key` : `CREATE UNIQUE INDEX worked_hours_tenant_id_site_id_period_category_key ON public.worked_hours USING btree (tenant_id, site_id, period, category)`
- déclencheur `worked_hours_contractors_sum` → `contractor_hours_sum_check()`
- déclencheur `worked_hours_guard` → `worked_hours_guard()`

### `worked_hours_periods`

Sécurité au niveau des lignes : activée et forcée — politiques : `tenant_isolation` (ALL).

| Colonne | Type | Nul | Défaut |
| --- | --- | --- | --- |
| `id` | uuid | non |  |
| `tenant_id` | uuid | non |  |
| `site_id` | uuid | non |  |
| `period` | character varying(7) | non |  |
| `validated_by` | uuid | non |  |
| `validated_at` | timestamp(3) with time zone | non | `CURRENT_TIMESTAMP` |

Contraintes, index uniques et déclencheurs :

- `worked_hours_periods_period_check` : `CHECK (((period)::text ~ '^\d{4}-(0[1-9]\|1[0-2])$'::text))`
- `worked_hours_periods_tenant_id_fkey` : `FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `worked_hours_periods_tenant_id_site_id_fkey` : `FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `worked_hours_periods_tenant_id_validated_by_fkey` : `FOREIGN KEY (tenant_id, validated_by) REFERENCES users(tenant_id, id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `worked_hours_periods_pkey` : `PRIMARY KEY (id)`
- `worked_hours_periods_tenant_id_site_id_period_key` : `CREATE UNIQUE INDEX worked_hours_periods_tenant_id_site_id_period_key ON public.worked_hours_periods USING btree (tenant_id, site_id, period)`
- déclencheur `worked_hours_periods_guard` → `worked_hours_periods_guard()`

<!-- schema:end -->
<!-- prettier-ignore-end -->
