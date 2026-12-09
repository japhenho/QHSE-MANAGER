-- CreateEnum
CREATE TYPE "contractor_status" AS ENUM ('PENDING', 'QUALIFIED', 'SUSPENDED', 'REJECTED');

-- AlterTable
ALTER TABLE "people" ADD COLUMN     "contractor_id" UUID;

-- CreateTable
CREATE TABLE "contractors" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "activity" VARCHAR(500) NOT NULL DEFAULT '',
    "status" "contractor_status" NOT NULL DEFAULT 'PENDING',
    "qualified_on" DATE,
    "status_changed_at" TIMESTAMPTZ(3),
    "status_reason" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "contractors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contractor_documents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "contractor_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "required" BOOLEAN NOT NULL,
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdrawn_by" UUID,
    "withdrawal_reason" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "contractor_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contractor_document_files" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "valid_until" DATE,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contractor_document_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contractor_worked_hours" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "contractor_id" UUID NOT NULL,
    "hours" INTEGER NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "contractor_worked_hours_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contractors_tenant_id_name_idx" ON "contractors"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "contractors_tenant_id_id_key" ON "contractors"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "contractors_tenant_id_number_key" ON "contractors"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "contractor_documents_tenant_id_contractor_id_idx" ON "contractor_documents"("tenant_id", "contractor_id");

-- CreateIndex
CREATE UNIQUE INDEX "contractor_documents_tenant_id_id_key" ON "contractor_documents"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "contractor_document_files_tenant_id_document_id_created_at_idx" ON "contractor_document_files"("tenant_id", "document_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "contractor_document_files_tenant_id_file_id_key" ON "contractor_document_files"("tenant_id", "file_id");

-- CreateIndex
CREATE INDEX "contractor_worked_hours_tenant_id_contractor_id_period_idx" ON "contractor_worked_hours"("tenant_id", "contractor_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "contractor_worked_hours_tenant_id_site_id_period_contractor_key" ON "contractor_worked_hours"("tenant_id", "site_id", "period", "contractor_id");

-- CreateIndex
CREATE INDEX "people_tenant_id_contractor_id_idx" ON "people"("tenant_id", "contractor_id");

-- AddForeignKey
ALTER TABLE "contractors" ADD CONSTRAINT "contractors_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractors" ADD CONSTRAINT "contractors_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_documents" ADD CONSTRAINT "contractor_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_documents" ADD CONSTRAINT "contractor_documents_tenant_id_contractor_id_fkey" FOREIGN KEY ("tenant_id", "contractor_id") REFERENCES "contractors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_documents" ADD CONSTRAINT "contractor_documents_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_document_files" ADD CONSTRAINT "contractor_document_files_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_document_files" ADD CONSTRAINT "contractor_document_files_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "contractor_documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_document_files" ADD CONSTRAINT "contractor_document_files_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_document_files" ADD CONSTRAINT "contractor_document_files_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_worked_hours" ADD CONSTRAINT "contractor_worked_hours_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_worked_hours" ADD CONSTRAINT "contractor_worked_hours_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_worked_hours" ADD CONSTRAINT "contractor_worked_hours_tenant_id_contractor_id_fkey" FOREIGN KEY ("tenant_id", "contractor_id") REFERENCES "contractors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_worked_hours" ADD CONSTRAINT "contractor_worked_hours_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contractor_worked_hours" ADD CONSTRAINT "contractor_worked_hours_tenant_id_updated_by_fkey" FOREIGN KEY ("tenant_id", "updated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "people" ADD CONSTRAINT "people_tenant_id_contractor_id_fkey" FOREIGN KEY ("tenant_id", "contractor_id") REFERENCES "contractors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------ hand-written

ALTER TABLE "contractors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contractors" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "contractors"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "contractor_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contractor_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "contractor_documents"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "contractor_document_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contractor_document_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "contractor_document_files"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "contractor_worked_hours" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contractor_worked_hours" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "contractor_worked_hours"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ------------------------------------------------------------------ integrity

ALTER TABLE "contractors"
  ADD CONSTRAINT "contractors_name_check" CHECK ("name" IS NOT NULL AND length(btrim("name")) > 0),
  ADD CONSTRAINT "contractors_number_check" CHECK ("number" ~ '^SST-[0-9]{4,}$'),
  -- A qualified contractor carries the day of its qualification.
  ADD CONSTRAINT "contractors_qualified_check" CHECK (
    "status" <> 'QUALIFIED' OR "qualified_on" IS NOT NULL
  );

ALTER TABLE "contractor_documents"
  ADD CONSTRAINT "contractor_documents_title_check"
    CHECK ("title" IS NOT NULL AND length(btrim("title")) > 0),
  ADD CONSTRAINT "contractor_documents_withdrawal_check" CHECK (
    ("withdrawn_at" IS NULL AND "withdrawn_by" IS NULL AND "withdrawal_reason" IS NULL)
    OR ("withdrawn_at" IS NOT NULL AND "withdrawn_by" IS NOT NULL
      AND "withdrawal_reason" IS NOT NULL AND length(btrim("withdrawal_reason")) > 0)
  );

ALTER TABLE "contractor_worked_hours"
  ADD CONSTRAINT "contractor_worked_hours_hours_check" CHECK ("hours" BETWEEN 0 AND 5000000),
  ADD CONSTRAINT "contractor_worked_hours_period_check"
    CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- Every required document still asked has, as its last file received, one valid on the day.
CREATE OR REPLACE FUNCTION contractor_documents_valid_on(p_tenant UUID, p_contractor UUID, p_day DATE)
RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM "contractor_documents" AS d
    WHERE d."tenant_id" = p_tenant AND d."contractor_id" = p_contractor
      AND d."required" AND d."withdrawn_at" IS NULL
      AND NOT coalesce((
        SELECT f."valid_until" IS NULL OR f."valid_until" >= p_day
        FROM "contractor_document_files" AS f
        WHERE f."tenant_id" = p_tenant AND f."document_id" = d."id"
        ORDER BY f."created_at" DESC, f."id" DESC
        LIMIT 1
      ), FALSE)
  )
$$;

-- Qualified, and its required documents valid on the day.
CREATE OR REPLACE FUNCTION contractor_cleared_on(p_tenant UUID, p_contractor UUID, p_day DATE)
RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT coalesce((
    SELECT c."status" = 'QUALIFIED' FROM "contractors" AS c
    WHERE c."tenant_id" = p_tenant AND c."id" = p_contractor
  ), FALSE) AND contractor_documents_valid_on(p_tenant, p_contractor, p_day)
$$;

-- Performers employed by a contractor that is not cleared on the day.
CREATE OR REPLACE FUNCTION contractor_uncleared_worker_count(
  p_tenant UUID, p_workers UUID[], p_day DATE
)
RETURNS INTEGER
LANGUAGE sql STABLE AS $$
  SELECT count(*)::INTEGER FROM "people" AS p
  WHERE p."tenant_id" = p_tenant AND p."id" = ANY (p_workers) AND p."contractor_id" IS NOT NULL
    AND NOT contractor_cleared_on(p_tenant, p."contractor_id", p_day)
$$;

-- A contractor is never deleted; its number and author never change; qualifying needs
-- every required document valid on the day of the qualification.
CREATE OR REPLACE FUNCTION contractors_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a contractor is never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW."tenant_id" <> OLD."tenant_id" OR NEW."number" <> OLD."number"
    OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'the identity of a contractor is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND NEW."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'a contractor starts pending' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."status" = 'QUALIFIED' AND OLD."status" <> 'QUALIFIED'
    AND NOT contractor_documents_valid_on(NEW."tenant_id", NEW."id", NEW."qualified_on") THEN
    RAISE EXCEPTION 'a required document of the contractor is missing or expired'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "contractors_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "contractors"
  FOR EACH ROW EXECUTE FUNCTION contractors_guard();

-- A document is never deleted nor moved; once withdrawn it no longer changes.
CREATE OR REPLACE FUNCTION contractor_documents_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a contractor document is never deleted: withdraw it'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' AND NEW."withdrawn_at" IS NOT NULL THEN
    RAISE EXCEPTION 'a document starts asked' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW."tenant_id" <> OLD."tenant_id" OR NEW."contractor_id" <> OLD."contractor_id"
    OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at"
    OR OLD."withdrawn_at" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'a withdrawn document, and the place of any, are immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "contractor_documents_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "contractor_documents"
  FOR EACH ROW EXECUTE FUNCTION contractor_documents_guard();

-- Files received are appended only, and only to a document still asked.
CREATE OR REPLACE FUNCTION contractor_document_files_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a file received is never changed nor deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "contractor_documents" AS d
    WHERE d."tenant_id" = NEW."tenant_id" AND d."id" = NEW."document_id"
      AND d."withdrawn_at" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'a withdrawn document takes no file' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "contractor_document_files_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "contractor_document_files"
  FOR EACH ROW EXECUTE FUNCTION contractor_document_files_guard();

-- A person is never attached to a rejected contractor.
CREATE OR REPLACE FUNCTION people_contractor_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."contractor_id" IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW."contractor_id" IS DISTINCT FROM OLD."contractor_id")
    AND EXISTS (
      SELECT 1 FROM "contractors" AS c
      WHERE c."tenant_id" = NEW."tenant_id" AND c."id" = NEW."contractor_id"
        AND c."status" = 'REJECTED'
    ) THEN
    RAISE EXCEPTION 'a person is not attached to a rejected contractor'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "people_contractor_guard"
  BEFORE INSERT OR UPDATE OF "contractor_id" ON "people"
  FOR EACH ROW EXECUTE FUNCTION people_contractor_guard();

-- The detail of the hours follows the rules of the hours: never deleted, its place never
-- changes, no month still to come, no new entry in a validated month.
CREATE OR REPLACE FUNCTION contractor_worked_hours_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'worked hours cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW."tenant_id" <> OLD."tenant_id" OR NEW."site_id" <> OLD."site_id"
    OR NEW."period" <> OLD."period" OR NEW."contractor_id" <> OLD."contractor_id"
    OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at"
  ) THEN
    RAISE EXCEPTION 'the place of worked hours is immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."period" > worked_hours_current_period(NEW."site_id") THEN
    RAISE EXCEPTION 'hours cannot be entered for a month still to come'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM "worked_hours_periods" p
     WHERE p."tenant_id" = NEW."tenant_id" AND p."site_id" = NEW."site_id"
       AND p."period" = NEW."period"
  ) THEN
    RAISE EXCEPTION 'a validated month takes no new entry' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "contractor_worked_hours_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "contractor_worked_hours"
  FOR EACH ROW EXECUTE FUNCTION contractor_worked_hours_guard();

-- Once a month of a site has a detail, its "contractors" hours are the sum of the detail:
-- checked at commit, so that the service writes both in one unit of work.
CREATE OR REPLACE FUNCTION contractor_hours_sum_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_detail BIGINT;
  v_aggregate INTEGER;
BEGIN
  -- Nested: PL/pgSQL does not short-circuit, and the detail has no category.
  IF TG_TABLE_NAME = 'worked_hours' THEN
    IF NEW."category" <> 'CONTRACTORS' THEN
      RETURN NULL;
    END IF;
  END IF;
  SELECT sum(h."hours") INTO v_detail FROM "contractor_worked_hours" AS h
    WHERE h."tenant_id" = NEW."tenant_id" AND h."site_id" = NEW."site_id"
      AND h."period" = NEW."period";
  IF v_detail IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT w."hours" INTO v_aggregate FROM "worked_hours" AS w
    WHERE w."tenant_id" = NEW."tenant_id" AND w."site_id" = NEW."site_id"
      AND w."period" = NEW."period" AND w."category" = 'CONTRACTORS';
  IF v_aggregate IS DISTINCT FROM v_detail THEN
    RAISE EXCEPTION 'the contractors hours of a month are the sum of their detail'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "contractor_worked_hours_sum"
  AFTER INSERT OR UPDATE ON "contractor_worked_hours"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION contractor_hours_sum_check();
CREATE CONSTRAINT TRIGGER "worked_hours_contractors_sum"
  AFTER INSERT OR UPDATE ON "worked_hours"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION contractor_hours_sum_check();

-- A permit type may ask that every performer employed by a contractor works for a cleared
-- one on the site's day (P3-12): the activation check of the database does it too.
CREATE OR REPLACE FUNCTION permit_assert_activable(p_permit "permits", p_at TIMESTAMPTZ)
RETURNS VOID
LANGUAGE plpgsql STABLE AS $$
DECLARE
  definition JSONB;
  zone TEXT;
  checklist UUID;
  required UUID[];
BEGIN
  SELECT v."definition" INTO definition FROM "permit_type_versions" AS v
    WHERE v."tenant_id" = p_permit."tenant_id" AND v."id" = p_permit."type_version_id";
  SELECT s."time_zone" INTO zone FROM "sites" AS s
    WHERE s."tenant_id" = p_permit."tenant_id" AND s."id" = p_permit."site_id";
  IF p_at IS NULL OR p_at < p_permit."starts_at" OR p_at >= p_permit."ends_at" THEN
    RAISE EXCEPTION 'a permit is active only within its planned window'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (definition->>'taskAnalysisRequired')::BOOLEAN AND NOT EXISTS (
    SELECT 1 FROM "task_analyses" AS a
    WHERE a."tenant_id" = p_permit."tenant_id" AND a."id" = p_permit."task_analysis_id"
      AND a."site_id" = p_permit."site_id" AND a."status" = 'VALIDATED'
  ) THEN
    RAISE EXCEPTION 'the task analysis of the permit is not validated'
      USING ERRCODE = 'check_violation';
  END IF;
  checklist := (definition->>'checklistTemplateId')::UUID;
  IF checklist IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "inspections" AS i
    WHERE i."tenant_id" = p_permit."tenant_id" AND i."id" = p_permit."inspection_id"
      AND i."site_id" = p_permit."site_id" AND i."template_id" = checklist
      AND i."status" IN ('COMPLETED', 'CLOSED') AND i."completed_at" >= p_permit."approved_at"
  ) THEN
    RAISE EXCEPTION 'the checklist of the permit is not completed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (definition->>'lockoutRequired')::BOOLEAN AND (
    NOT EXISTS (
      SELECT 1 FROM "permit_isolation_points" AS i
      WHERE i."tenant_id" = p_permit."tenant_id" AND i."permit_id" = p_permit."id"
        AND i."status" = 'VERIFIED'
    ) OR EXISTS (
      SELECT 1 FROM "permit_isolation_points" AS i
      WHERE i."tenant_id" = p_permit."tenant_id" AND i."permit_id" = p_permit."id"
        AND i."status" IN ('PLANNED', 'APPLIED')
    )
  ) THEN
    RAISE EXCEPTION 'the lockout of the permit is not verified' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(array_agg(value::UUID), ARRAY[]::UUID[]) INTO required
    FROM jsonb_array_elements_text(definition->'qualificationTypeIds');
  IF coalesce((definition->>'contractorsClearedRequired')::BOOLEAN, FALSE)
    AND contractor_uncleared_worker_count(
      p_permit."tenant_id", p_permit."worker_ids", (p_at AT TIME ZONE zone)::DATE
    ) > 0 THEN
    RAISE EXCEPTION 'a performer of the permit works for a contractor that is not cleared'
      USING ERRCODE = 'check_violation';
  END IF;
  IF cardinality(p_permit."worker_ids") = 0 OR permit_ineligible_worker_count(
    p_permit."tenant_id", p_permit."worker_ids", required, (p_at AT TIME ZONE zone)::DATE, zone
  ) > 0 THEN
    RAISE EXCEPTION 'a performer of the permit is not qualified or not fit'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

