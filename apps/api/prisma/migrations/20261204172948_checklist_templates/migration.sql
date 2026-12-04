-- CreateEnum
CREATE TYPE "checklist_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "checklist_version_status" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateTable
CREATE TABLE "checklist_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "status" "checklist_status" NOT NULL DEFAULT 'ACTIVE',
    "site_id" UUID,
    "title" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "checklist_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_template_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "checklist_version_status" NOT NULL DEFAULT 'DRAFT',
    "definition" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_by" UUID,
    "published_at" TIMESTAMPTZ(3),
    "retired_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "checklist_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "checklist_templates_tenant_id_id_key" ON "checklist_templates"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_templates_tenant_id_number_key" ON "checklist_templates"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_template_versions_tenant_id_id_key" ON "checklist_template_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "checklist_template_versions_template_id_number_key" ON "checklist_template_versions"("template_id", "number");

-- AddForeignKey
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_tenant_id_template_id_fkey" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "checklist_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_tenant_id_published_by_fkey" FOREIGN KEY ("tenant_id", "published_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written part (lot P2-10): isolation and integrity of checklist templates.
-- ---------------------------------------------------------------------------

ALTER TABLE "checklist_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "checklist_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "checklist_templates"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "checklist_template_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "checklist_template_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "checklist_template_versions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

CREATE INDEX "checklist_templates_site_idx" ON "checklist_templates" ("tenant_id", "site_id");

-- At most one draft and one published version per template.
CREATE UNIQUE INDEX "checklist_template_versions_one_draft_idx"
  ON "checklist_template_versions" ("template_id") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "checklist_template_versions_one_published_idx"
  ON "checklist_template_versions" ("template_id") WHERE "status" = 'PUBLISHED';

ALTER TABLE "checklist_templates"
  ADD CONSTRAINT "checklist_templates_archived_check" CHECK (
    ("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "checklist_templates_title_check" CHECK (jsonb_typeof("title") = 'object');

ALTER TABLE "checklist_template_versions"
  ADD CONSTRAINT "checklist_template_versions_number_check" CHECK ("number" >= 1),
  ADD CONSTRAINT "checklist_template_versions_definition_check" CHECK (
    jsonb_typeof("definition") = 'object' AND jsonb_typeof("definition" -> 'sections') = 'array'
  ),
  ADD CONSTRAINT "checklist_template_versions_published_check" CHECK (
    ("status" = 'DRAFT') = ("published_at" IS NULL)
    AND ("published_at" IS NULL) = ("published_by" IS NULL)
  ),
  ADD CONSTRAINT "checklist_template_versions_retired_check" CHECK (
    ("status" = 'RETIRED') = ("retired_at" IS NOT NULL)
  );

-- A template is never deleted and never changes number or place.
CREATE OR REPLACE FUNCTION checklist_templates_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'checklist templates cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.number, NEW.site_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.number, OLD.site_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity and place of a checklist template are immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'ARCHIVED' AND NEW.status = 'ARCHIVED'
     AND NEW.title IS DISTINCT FROM OLD.title THEN
    RAISE EXCEPTION 'an archived checklist template is read-only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "checklist_templates_guard"
  BEFORE UPDATE OR DELETE ON "checklist_templates"
  FOR EACH ROW EXECUTE FUNCTION checklist_templates_guard();

-- A version is never deleted and is created as a draft. Only a draft's content changes.
-- The status moves DRAFT -> PUBLISHED -> RETIRED; a retired version never changes. A
-- published version has at least one control point, and its template is active.
CREATE OR REPLACE FUNCTION checklist_template_versions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'checklist template versions cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'a checklist template version is created as a draft'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'RETIRED' THEN
    RAISE EXCEPTION 'a retired checklist template version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.template_id, NEW.number, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.template_id, OLD.number, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of a checklist template version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.definition IS DISTINCT FROM OLD.definition
     AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'DRAFT') THEN
    RAISE EXCEPTION 'only a draft checklist template version can change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'PUBLISHED'
     AND (NEW.published_by, NEW.published_at) IS DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
    RAISE EXCEPTION 'the publication of a checklist template version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHED')
     AND NOT (OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED') THEN
    RAISE EXCEPTION 'this change of status of a checklist template version is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'DRAFT' AND NEW.definition IS DISTINCT FROM OLD.definition
     AND EXISTS (SELECT 1 FROM checklist_templates t
                  WHERE t.id = NEW.template_id AND t.status = 'ARCHIVED') THEN
    RAISE EXCEPTION 'the drafts of an archived checklist template are read-only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'PUBLISHED' AND OLD.status = 'DRAFT' THEN
    IF NOT jsonb_path_exists(NEW.definition, '$.sections[*].points[*]') THEN
      RAISE EXCEPTION 'a published checklist template version has a control point'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM checklist_templates t
                WHERE t.id = NEW.template_id AND t.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'an archived checklist template publishes nothing'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "checklist_template_versions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "checklist_template_versions"
  FOR EACH ROW EXECUTE FUNCTION checklist_template_versions_guard();
