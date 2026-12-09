-- CreateEnum
CREATE TYPE "compliance_framework_kind" AS ENUM ('STANDARD', 'INTERNAL', 'REGULATORY');

-- CreateEnum
CREATE TYPE "compliance_framework_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "compliance_version_status" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateEnum
CREATE TYPE "compliance_status" AS ENUM ('COMPLIANT', 'PARTIAL', 'NON_COMPLIANT', 'NOT_APPLICABLE');

-- CreateTable
CREATE TABLE "compliance_frameworks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "kind" "compliance_framework_kind" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" "compliance_framework_status" NOT NULL DEFAULT 'ACTIVE',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "compliance_frameworks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_framework_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "framework_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "compliance_version_status" NOT NULL DEFAULT 'DRAFT',
    "label" VARCHAR(60) NOT NULL DEFAULT '',
    "definition" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_by" UUID,
    "published_at" TIMESTAMPTZ(3),
    "retired_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "compliance_framework_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_site_frameworks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "framework_id" UUID NOT NULL,
    "applied_by" UUID NOT NULL,
    "applied_at" TIMESTAMPTZ(3) NOT NULL,
    "withdrawn_by" UUID,
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdrawal_reason" TEXT,

    CONSTRAINT "compliance_site_frameworks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_assessments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "framework_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "clause" VARCHAR(40) NOT NULL,
    "status" "compliance_status" NOT NULL,
    "assessed_on" DATE NOT NULL,
    "evidence" TEXT NOT NULL,
    "audit_finding_id" UUID,
    "audit_finding_reference" VARCHAR(40),
    "capa_action_id" UUID,
    "capa_action_number" VARCHAR(32),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "compliance_frameworks_tenant_id_id_key" ON "compliance_frameworks"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_frameworks_tenant_id_code_key" ON "compliance_frameworks"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_framework_versions_tenant_id_id_key" ON "compliance_framework_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_framework_versions_framework_id_number_key" ON "compliance_framework_versions"("framework_id", "number");

-- CreateIndex
CREATE INDEX "compliance_site_frameworks_tenant_id_site_id_idx" ON "compliance_site_frameworks"("tenant_id", "site_id");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_site_frameworks_tenant_id_id_key" ON "compliance_site_frameworks"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "compliance_assessments_tenant_id_site_id_framework_id_requi_idx" ON "compliance_assessments"("tenant_id", "site_id", "framework_id", "requirement_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_assessments_tenant_id_id_key" ON "compliance_assessments"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "compliance_frameworks" ADD CONSTRAINT "compliance_frameworks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_frameworks" ADD CONSTRAINT "compliance_frameworks_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_framework_versions" ADD CONSTRAINT "compliance_framework_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_framework_versions" ADD CONSTRAINT "compliance_framework_versions_tenant_id_framework_id_fkey" FOREIGN KEY ("tenant_id", "framework_id") REFERENCES "compliance_frameworks"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_framework_versions" ADD CONSTRAINT "compliance_framework_versions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_framework_versions" ADD CONSTRAINT "compliance_framework_versions_tenant_id_published_by_fkey" FOREIGN KEY ("tenant_id", "published_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_site_frameworks" ADD CONSTRAINT "compliance_site_frameworks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_site_frameworks" ADD CONSTRAINT "compliance_site_frameworks_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_site_frameworks" ADD CONSTRAINT "compliance_site_frameworks_tenant_id_framework_id_fkey" FOREIGN KEY ("tenant_id", "framework_id") REFERENCES "compliance_frameworks"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_site_frameworks" ADD CONSTRAINT "compliance_site_frameworks_tenant_id_applied_by_fkey" FOREIGN KEY ("tenant_id", "applied_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_site_frameworks" ADD CONSTRAINT "compliance_site_frameworks_tenant_id_withdrawn_by_fkey" FOREIGN KEY ("tenant_id", "withdrawn_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_assessments" ADD CONSTRAINT "compliance_assessments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_assessments" ADD CONSTRAINT "compliance_assessments_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_assessments" ADD CONSTRAINT "compliance_assessments_tenant_id_framework_id_fkey" FOREIGN KEY ("tenant_id", "framework_id") REFERENCES "compliance_frameworks"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_assessments" ADD CONSTRAINT "compliance_assessments_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "compliance_framework_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_assessments" ADD CONSTRAINT "compliance_assessments_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------ hand-written

ALTER TABLE "compliance_frameworks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "compliance_frameworks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "compliance_frameworks"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "compliance_framework_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "compliance_framework_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "compliance_framework_versions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "compliance_site_frameworks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "compliance_site_frameworks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "compliance_site_frameworks"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "compliance_assessments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "compliance_assessments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "compliance_assessments"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- At most one draft and one published version per framework; one application in force
-- per site and framework.
CREATE UNIQUE INDEX "compliance_framework_versions_one_draft_idx"
  ON "compliance_framework_versions" ("framework_id") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "compliance_framework_versions_one_published_idx"
  ON "compliance_framework_versions" ("framework_id") WHERE "status" = 'PUBLISHED';
CREATE UNIQUE INDEX "compliance_site_frameworks_in_force_idx"
  ON "compliance_site_frameworks" ("site_id", "framework_id") WHERE "withdrawn_at" IS NULL;

ALTER TABLE "compliance_frameworks"
  ADD CONSTRAINT "compliance_frameworks_archived_check" CHECK (
    ("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "compliance_frameworks_code_check" CHECK ("code" ~ '^[A-Z][A-Z0-9_-]*$'),
  ADD CONSTRAINT "compliance_frameworks_title_check" CHECK (
    "title" IS NOT NULL AND length(btrim("title")) > 0
  );

ALTER TABLE "compliance_framework_versions"
  ADD CONSTRAINT "compliance_framework_versions_number_check" CHECK ("number" >= 1),
  ADD CONSTRAINT "compliance_framework_versions_definition_check" CHECK (
    jsonb_typeof("definition") = 'object'
    AND jsonb_typeof("definition" -> 'requirements') = 'array'
  ),
  ADD CONSTRAINT "compliance_framework_versions_published_check" CHECK (
    ("status" = 'DRAFT') = ("published_at" IS NULL)
    AND ("published_at" IS NULL) = ("published_by" IS NULL)
  ),
  ADD CONSTRAINT "compliance_framework_versions_retired_check" CHECK (
    ("status" = 'RETIRED') = ("retired_at" IS NOT NULL)
  );

ALTER TABLE "compliance_site_frameworks"
  ADD CONSTRAINT "compliance_site_frameworks_withdrawn_check" CHECK (
    ("withdrawn_at" IS NULL) = ("withdrawn_by" IS NULL)
    AND ("withdrawn_at" IS NULL) = ("withdrawal_reason" IS NULL)
    AND ("withdrawal_reason" IS NULL OR length(btrim("withdrawal_reason")) > 0)
  );

ALTER TABLE "compliance_assessments"
  ADD CONSTRAINT "compliance_assessments_evidence_check" CHECK (
    "evidence" IS NOT NULL AND length(btrim("evidence")) > 0
  ),
  ADD CONSTRAINT "compliance_assessments_finding_check" CHECK (
    ("audit_finding_id" IS NULL) = ("audit_finding_reference" IS NULL)
  ),
  ADD CONSTRAINT "compliance_assessments_capa_check" CHECK (
    ("capa_action_id" IS NULL) = ("capa_action_number" IS NULL)
  );

-- A framework is never deleted and never changes code.
CREATE OR REPLACE FUNCTION compliance_frameworks_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'compliance frameworks cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.code, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.code, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity and code of a compliance framework are immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'ARCHIVED' AND NEW.status = 'ARCHIVED'
     AND (NEW.title, NEW.kind) IS DISTINCT FROM (OLD.title, OLD.kind) THEN
    RAISE EXCEPTION 'an archived compliance framework is read-only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "compliance_frameworks_guard"
  BEFORE UPDATE OR DELETE ON "compliance_frameworks"
  FOR EACH ROW EXECUTE FUNCTION compliance_frameworks_guard();

-- A version is never deleted and is created as a draft. Only a draft's content changes;
-- the status moves DRAFT -> PUBLISHED -> RETIRED. A published version has a requirement,
-- and its framework is active.
CREATE OR REPLACE FUNCTION compliance_framework_versions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'compliance framework versions cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'a compliance framework version is created as a draft'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'RETIRED' THEN
    RAISE EXCEPTION 'a retired compliance framework version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.framework_id, NEW.number, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.framework_id, OLD.number, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of a compliance framework version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.definition, NEW.label) IS DISTINCT FROM (OLD.definition, OLD.label)
     AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'DRAFT') THEN
    RAISE EXCEPTION 'only a draft compliance framework version can change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'PUBLISHED'
     AND (NEW.published_by, NEW.published_at) IS DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
    RAISE EXCEPTION 'the publication of a compliance framework version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHED')
     AND NOT (OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED') THEN
    RAISE EXCEPTION 'this change of status of a compliance framework version is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'DRAFT' AND (NEW.definition, NEW.label) IS DISTINCT FROM (OLD.definition, OLD.label)
     AND EXISTS (SELECT 1 FROM compliance_frameworks f
                  WHERE f.id = NEW.framework_id AND f.status = 'ARCHIVED') THEN
    RAISE EXCEPTION 'the drafts of an archived compliance framework are read-only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'PUBLISHED' AND OLD.status = 'DRAFT' THEN
    IF jsonb_array_length(NEW.definition -> 'requirements') = 0 THEN
      RAISE EXCEPTION 'a published compliance framework version has a requirement'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM compliance_frameworks f
                WHERE f.id = NEW.framework_id AND f.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'an archived compliance framework publishes nothing'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "compliance_framework_versions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "compliance_framework_versions"
  FOR EACH ROW EXECUTE FUNCTION compliance_framework_versions_guard();

-- An application is never deleted; it is withdrawn once, and nothing else changes. A
-- framework is applied while it is active and has a published version.
CREATE OR REPLACE FUNCTION compliance_site_frameworks_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'compliance site frameworks cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.withdrawn_at IS NOT NULL THEN
      RAISE EXCEPTION 'a framework is applied in force'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM compliance_frameworks f
                    JOIN compliance_framework_versions v ON v.framework_id = f.id
                   WHERE f.id = NEW.framework_id AND f.status = 'ACTIVE'
                     AND v.status = 'PUBLISHED') THEN
      RAISE EXCEPTION 'only an active, published compliance framework is applied'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'a withdrawn compliance framework application is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.site_id, NEW.framework_id, NEW.applied_by, NEW.applied_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.site_id, OLD.framework_id, OLD.applied_by, OLD.applied_at) THEN
    RAISE EXCEPTION 'a compliance framework application only changes by its withdrawal'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "compliance_site_frameworks_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "compliance_site_frameworks"
  FOR EACH ROW EXECUTE FUNCTION compliance_site_frameworks_guard();

-- Assessments are append-only. One is made on the published version of an active framework
-- applied to the site, for a requirement of that version, with its clause as written there.
CREATE OR REPLACE FUNCTION compliance_assessments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  written_clause text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'compliance assessments are append-only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM compliance_site_frameworks a
                  WHERE a.site_id = NEW.site_id AND a.framework_id = NEW.framework_id
                    AND a.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'the compliance framework is not applied to the site'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT r ->> 'clause' INTO written_clause
    FROM compliance_framework_versions v
    JOIN compliance_frameworks f ON f.id = v.framework_id
    CROSS JOIN LATERAL jsonb_array_elements(v.definition -> 'requirements') r
   WHERE v.id = NEW.version_id AND v.framework_id = NEW.framework_id
     AND v.status = 'PUBLISHED' AND f.status = 'ACTIVE'
     AND r ->> 'id' = NEW.requirement_id::text;
  IF written_clause IS NULL THEN
    RAISE EXCEPTION 'a compliance assessment names a requirement of the published version'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.clause IS DISTINCT FROM written_clause THEN
    RAISE EXCEPTION 'a compliance assessment keeps the clause as written in its version'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "compliance_assessments_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "compliance_assessments"
  FOR EACH ROW EXECUTE FUNCTION compliance_assessments_guard();
