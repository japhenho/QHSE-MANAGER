-- CreateEnum
CREATE TYPE "permit_type_status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "permit_type_version_status" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateTable
CREATE TABLE "permit_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "status" "permit_type_status" NOT NULL DEFAULT 'ACTIVE',
    "site_id" UUID,
    "title" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "permit_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permit_type_versions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "permit_type_version_status" NOT NULL DEFAULT 'DRAFT',
    "definition" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_by" UUID,
    "published_at" TIMESTAMPTZ(3),
    "retired_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "permit_type_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "permit_types_tenant_id_id_key" ON "permit_types"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "permit_type_versions_tenant_id_id_key" ON "permit_type_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "permit_type_versions_type_id_number_key" ON "permit_type_versions"("type_id", "number");

-- AddForeignKey
ALTER TABLE "permit_types" ADD CONSTRAINT "permit_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_types" ADD CONSTRAINT "permit_types_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_types" ADD CONSTRAINT "permit_types_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_type_versions" ADD CONSTRAINT "permit_type_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_type_versions" ADD CONSTRAINT "permit_type_versions_tenant_id_type_id_fkey" FOREIGN KEY ("tenant_id", "type_id") REFERENCES "permit_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_type_versions" ADD CONSTRAINT "permit_type_versions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permit_type_versions" ADD CONSTRAINT "permit_type_versions_tenant_id_published_by_fkey" FOREIGN KEY ("tenant_id", "published_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Row-Level Security: a tenant sees only its own rows.
ALTER TABLE "permit_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permit_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "permit_types"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "permit_type_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "permit_type_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "permit_type_versions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- A code once per place: once for the tenant, once per site.
CREATE UNIQUE INDEX "permit_types_tenant_code_key"
  ON "permit_types" ("tenant_id", "code") WHERE "site_id" IS NULL;
CREATE UNIQUE INDEX "permit_types_site_code_key"
  ON "permit_types" ("tenant_id", "site_id", "code") WHERE "site_id" IS NOT NULL;

CREATE UNIQUE INDEX "permit_type_versions_one_draft_idx"
  ON "permit_type_versions" ("type_id") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "permit_type_versions_one_published_idx"
  ON "permit_type_versions" ("type_id") WHERE "status" = 'PUBLISHED';

ALTER TABLE "permit_types"
  ADD CONSTRAINT "permit_types_code_check" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  ADD CONSTRAINT "permit_types_archived_check" CHECK (
    ("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "permit_types_title_check" CHECK (jsonb_typeof("title") = 'object');

ALTER TABLE "permit_type_versions"
  ADD CONSTRAINT "permit_type_versions_number_check" CHECK ("number" >= 1),
  ADD CONSTRAINT "permit_type_versions_definition_check" CHECK (
    jsonb_typeof("definition") = 'object'
    AND jsonb_typeof("definition" -> 'approvals' -> 'steps') = 'array'
  ),
  ADD CONSTRAINT "permit_type_versions_published_check" CHECK (
    ("status" = 'DRAFT') = ("published_at" IS NULL)
    AND ("published_at" IS NULL) = ("published_by" IS NULL)
  ),
  ADD CONSTRAINT "permit_type_versions_retired_check" CHECK (
    ("status" = 'RETIRED') = ("retired_at" IS NOT NULL)
  );

-- Nothing is deleted; code and place never change; an archived type is read-only.
CREATE OR REPLACE FUNCTION permit_types_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'permit types cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.code, NEW.site_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.code, OLD.site_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity, code and place of a permit type are immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'ARCHIVED' AND NEW.status = 'ARCHIVED'
     AND NEW.title IS DISTINCT FROM OLD.title THEN
    RAISE EXCEPTION 'an archived permit type is read-only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permit_types_guard"
  BEFORE UPDATE OR DELETE ON "permit_types"
  FOR EACH ROW EXECUTE FUNCTION permit_types_guard();

-- Only a draft changes; a published or retired version is immutable, so a permit keeps
-- the conditions it was requested under. Publication needs a duration and an approval.
CREATE OR REPLACE FUNCTION permit_type_versions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'permit type versions cannot be deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'a permit type version is created as a draft'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'RETIRED' THEN
    RAISE EXCEPTION 'a retired permit type version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.type_id, NEW.number, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.type_id, OLD.number, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'the identity of a permit type version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.definition IS DISTINCT FROM OLD.definition
     AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'DRAFT') THEN
    RAISE EXCEPTION 'only a draft permit type version can change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'PUBLISHED'
     AND (NEW.published_by, NEW.published_at) IS DISTINCT FROM (OLD.published_by, OLD.published_at) THEN
    RAISE EXCEPTION 'the publication of a permit type version is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHED')
     AND NOT (OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED') THEN
    RAISE EXCEPTION 'this change of status of a permit type version is not allowed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'DRAFT' AND NEW.definition IS DISTINCT FROM OLD.definition
     AND EXISTS (SELECT 1 FROM permit_types t
                  WHERE t.id = NEW.type_id AND t.status = 'ARCHIVED') THEN
    RAISE EXCEPTION 'the drafts of an archived permit type are read-only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'PUBLISHED' AND OLD.status = 'DRAFT' THEN
    IF jsonb_typeof(NEW.definition -> 'maxDurationHours') IS DISTINCT FROM 'number'
       OR jsonb_array_length(NEW.definition -> 'approvals' -> 'steps') = 0 THEN
      RAISE EXCEPTION 'a published permit type version has a duration and an approval'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM permit_types t
                WHERE t.id = NEW.type_id AND t.status = 'ARCHIVED') THEN
      RAISE EXCEPTION 'an archived permit type publishes nothing'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "permit_type_versions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "permit_type_versions"
  FOR EACH ROW EXECUTE FUNCTION permit_type_versions_guard();
