-- CreateEnum
CREATE TYPE "audit_status" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "audit_finding_class" AS ENUM ('MAJOR_NONCONFORMITY', 'MINOR_NONCONFORMITY', 'OBSERVATION', 'STRENGTH');

-- AlterEnum
ALTER TYPE "capa_source_type" ADD VALUE 'AUDIT_FINDING';

-- AlterTable
ALTER TABLE "sites" ADD COLUMN     "audit_own_site_allowed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "audits" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "status" "audit_status" NOT NULL DEFAULT 'PLANNED',
    "site_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "checklist_version_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "scope" VARCHAR(2000) NOT NULL,
    "planned_date" DATE NOT NULL,
    "lead_auditor_id" UUID NOT NULL,
    "conclusion" VARCHAR(4000),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_members" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "audit_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "added_by" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(3),
    "removed_by" UUID,

    CONSTRAINT "audit_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_findings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "audit_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "classification" "audit_finding_class" NOT NULL,
    "point_id" UUID,
    "description" VARCHAR(2000) NOT NULL,
    "requirement" VARCHAR(300),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdrawn_by" UUID,

    CONSTRAINT "audit_findings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audits_tenant_id_site_id_planned_date_idx" ON "audits"("tenant_id", "site_id", "planned_date");

-- CreateIndex
CREATE INDEX "audits_tenant_id_lead_auditor_id_idx" ON "audits"("tenant_id", "lead_auditor_id");

-- CreateIndex
CREATE UNIQUE INDEX "audits_tenant_id_id_key" ON "audits"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "audits_tenant_id_number_key" ON "audits"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "audit_members_tenant_id_audit_id_idx" ON "audit_members"("tenant_id", "audit_id");

-- CreateIndex
CREATE INDEX "audit_members_tenant_id_user_id_idx" ON "audit_members"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_findings_tenant_id_id_key" ON "audit_findings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_findings_audit_id_rank_key" ON "audit_findings"("audit_id", "rank");

-- AddForeignKey
ALTER TABLE "audits" ADD CONSTRAINT "audits_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audits" ADD CONSTRAINT "audits_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audits" ADD CONSTRAINT "audits_tenant_id_template_id_fkey" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "checklist_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audits" ADD CONSTRAINT "audits_tenant_id_checklist_version_id_fkey" FOREIGN KEY ("tenant_id", "checklist_version_id") REFERENCES "checklist_template_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audits" ADD CONSTRAINT "audits_tenant_id_lead_auditor_id_fkey" FOREIGN KEY ("tenant_id", "lead_auditor_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audits" ADD CONSTRAINT "audits_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_members" ADD CONSTRAINT "audit_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_members" ADD CONSTRAINT "audit_members_tenant_id_audit_id_fkey" FOREIGN KEY ("tenant_id", "audit_id") REFERENCES "audits"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_members" ADD CONSTRAINT "audit_members_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_members" ADD CONSTRAINT "audit_members_tenant_id_added_by_fkey" FOREIGN KEY ("tenant_id", "added_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_members" ADD CONSTRAINT "audit_members_tenant_id_removed_by_fkey" FOREIGN KEY ("tenant_id", "removed_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_tenant_id_audit_id_fkey" FOREIGN KEY ("tenant_id", "audit_id") REFERENCES "audits"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_tenant_id_withdrawn_by_fkey" FOREIGN KEY ("tenant_id", "withdrawn_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A member is on the team at most once at a time.
CREATE UNIQUE INDEX "audit_members_active_key" ON "audit_members"("audit_id", "user_id")
  WHERE "removed_at" IS NULL;

-- ---------------------------------------------------------------- Row-Level Security

ALTER TABLE "audits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audits" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "audits"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "audit_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "audit_members"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "audit_findings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_findings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "audit_findings"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity

ALTER TABLE "audits"
  ADD CONSTRAINT "audits_text_check" CHECK (
    "title" IS NOT NULL AND length(btrim("title")) > 0
    AND "scope" IS NOT NULL AND length(btrim("scope")) > 0
    AND ("conclusion" IS NULL OR length(btrim("conclusion")) > 0)
  ),
  ADD CONSTRAINT "audits_started_check" CHECK (
    ("started_at" IS NULL) = ("checklist_version_id" IS NULL)
    AND ("status" <> 'PLANNED' OR "started_at" IS NULL)
    AND ("status" NOT IN ('IN_PROGRESS', 'COMPLETED', 'CLOSED') OR "started_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "audits_completed_check" CHECK (
    ("status" IN ('COMPLETED', 'CLOSED')) = ("completed_at" IS NOT NULL)
    AND ("status" NOT IN ('COMPLETED', 'CLOSED') OR "conclusion" IS NOT NULL)
  ),
  ADD CONSTRAINT "audits_closed_check" CHECK (("status" = 'CLOSED') = ("closed_at" IS NOT NULL)),
  ADD CONSTRAINT "audits_cancelled_check" CHECK (
    ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)
  );

ALTER TABLE "audit_members"
  ADD CONSTRAINT "audit_members_removed_check" CHECK (
    ("removed_at" IS NULL) = ("removed_by" IS NULL)
  );

ALTER TABLE "audit_findings"
  ADD CONSTRAINT "audit_findings_check" CHECK (
    "rank" >= 1
    AND "description" IS NOT NULL AND length(btrim("description")) > 0
    AND ("requirement" IS NULL OR length(btrim("requirement")) > 0)
    AND ("withdrawn_at" IS NULL) = ("withdrawn_by" IS NULL)
  );

-- Separation of duties (lot P3-09): the auditors of an audit — its lead and its members
-- still on the team — whose active person record works on the audited site, unless the
-- site allows it. Mirrors `dependentAuditors` (packages/shared).
CREATE OR REPLACE FUNCTION audit_dependent_auditor_count(p_site uuid, p_lead uuid, p_audit uuid)
RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT count(DISTINCT team.user_id)::integer
    FROM sites s,
         (SELECT p_lead AS user_id
          UNION
          SELECT m.user_id FROM audit_members m
           WHERE m.audit_id = p_audit AND m.removed_at IS NULL) AS team
   WHERE s.id = p_site
     AND NOT s.audit_own_site_allowed
     AND EXISTS (SELECT 1 FROM people p
                  WHERE p.user_id = team.user_id
                    AND p.site_id = p_site
                    AND p.archived_at IS NULL);
$$;

-- An audit is never deleted and is created planned, with an independent lead. Its identity
-- never changes; its grid is frozen once, when it starts, from a published version of its
-- own template. The plan changes only while planned, the conclusion only while in
-- progress; completed, it only gets closed; closed or cancelled, it never changes.
CREATE OR REPLACE FUNCTION audits_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audits cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PLANNED' OR NEW.conclusion IS NOT NULL THEN
      RAISE EXCEPTION 'an audit is created planned' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF audit_dependent_auditor_count(NEW.site_id, NEW.lead_auditor_id, NEW.id) > 0 THEN
      RAISE EXCEPTION 'an auditor does not audit their own site'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.site_id, NEW.template_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.number, OLD.site_id, OLD.template_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of an audit is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('CLOSED', 'CANCELLED') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a closed or cancelled audit is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'COMPLETED' AND NEW.status <> 'CLOSED' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'a completed audit only gets closed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.checklist_version_id IS NOT NULL
     AND NEW.checklist_version_id IS DISTINCT FROM OLD.checklist_version_id THEN
    RAISE EXCEPTION 'the grid of an audit is frozen' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.checklist_version_id IS NULL AND NEW.checklist_version_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM checklist_template_versions v
                      WHERE v.id = NEW.checklist_version_id
                        AND v.template_id = NEW.template_id
                        AND v.status = 'PUBLISHED') THEN
    RAISE EXCEPTION 'an audit uses a published version of its template'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.title, NEW.scope, NEW.planned_date, NEW.lead_auditor_id)
     IS DISTINCT FROM (OLD.title, OLD.scope, OLD.planned_date, OLD.lead_auditor_id)
     AND OLD.status <> 'PLANNED' THEN
    RAISE EXCEPTION 'only a planned audit changes its plan' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.conclusion IS DISTINCT FROM OLD.conclusion AND OLD.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'the conclusion is written while the audit is in progress'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'PLANNED' AND NEW.status IN ('IN_PROGRESS', 'CANCELLED'))
     AND NOT (OLD.status = 'IN_PROGRESS' AND NEW.status IN ('COMPLETED', 'CANCELLED'))
     AND NOT (OLD.status = 'COMPLETED' AND NEW.status = 'CLOSED') THEN
    RAISE EXCEPTION 'this change of status of an audit is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.lead_auditor_id IS DISTINCT FROM OLD.lead_auditor_id
     AND EXISTS (SELECT 1 FROM audit_members m
                  WHERE m.audit_id = NEW.id AND m.user_id = NEW.lead_auditor_id
                    AND m.removed_at IS NULL) THEN
    RAISE EXCEPTION 'the lead auditor is not also a member' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.lead_auditor_id IS DISTINCT FROM OLD.lead_auditor_id
      OR (OLD.status = 'PLANNED' AND NEW.status = 'IN_PROGRESS'))
     AND audit_dependent_auditor_count(NEW.site_id, NEW.lead_auditor_id, NEW.id) > 0 THEN
    RAISE EXCEPTION 'an auditor does not audit their own site' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "audits_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "audits"
  FOR EACH ROW EXECUTE FUNCTION audits_guard();

-- A member is never deleted. Added or removed (once, logically) only while the audit is
-- planned; an added member is not the lead and does not audit their own site.
CREATE OR REPLACE FUNCTION audit_members_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_audit audits%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audit members cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE'
     AND ((NEW.id, NEW.tenant_id, NEW.audit_id, NEW.user_id, NEW.added_by, NEW.added_at)
          IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.audit_id, OLD.user_id, OLD.added_by, OLD.added_at)
          OR OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL) THEN
    RAISE EXCEPTION 'an audit member is only removed, once'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v_audit FROM audits a WHERE a.id = NEW.audit_id;
  IF v_audit.status IS DISTINCT FROM 'PLANNED' THEN
    RAISE EXCEPTION 'the team of an audit changes while it is planned'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.removed_at IS NOT NULL OR NEW.user_id = v_audit.lead_auditor_id THEN
      RAISE EXCEPTION 'a member is added to the team, and is not the lead'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM sites s
                WHERE s.id = v_audit.site_id AND NOT s.audit_own_site_allowed)
       AND EXISTS (SELECT 1 FROM people p
                    WHERE p.user_id = NEW.user_id
                      AND p.site_id = v_audit.site_id
                      AND p.archived_at IS NULL) THEN
      RAISE EXCEPTION 'an auditor does not audit their own site'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "audit_members_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "audit_members"
  FOR EACH ROW EXECUTE FUNCTION audit_members_guard();

-- A finding is never deleted. It is recorded, changed or withdrawn (once, logically) only
-- while its audit is in progress, on a point of the frozen grid if any; its identity never
-- changes. Completed or closed, the audit keeps its findings as they are.
CREATE OR REPLACE FUNCTION audit_findings_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audit findings cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'a finding is recorded, not withdrawn' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.audit_id, NEW.rank, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.audit_id, OLD.rank, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'the identity of an audit finding is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.withdrawn_at IS NOT NULL THEN
      RAISE EXCEPTION 'a withdrawn finding is immutable' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM audits a
      JOIN checklist_template_versions v ON v.id = a.checklist_version_id
     WHERE a.id = NEW.audit_id
       AND a.status = 'IN_PROGRESS'
       AND (NEW.point_id IS NULL
            OR jsonb_path_exists(v.definition, '$.sections[*].points[*] ? (@.id == $id)',
                                 jsonb_build_object('id', NEW.point_id::text)))
  ) THEN
    RAISE EXCEPTION 'findings are recorded while the audit is in progress, on its grid'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "audit_findings_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "audit_findings"
  FOR EACH ROW EXECUTE FUNCTION audit_findings_guard();
