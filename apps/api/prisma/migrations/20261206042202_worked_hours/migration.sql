-- CreateEnum
CREATE TYPE "worked_hours_category" AS ENUM ('OWN_STAFF', 'CONTRACTORS');

-- DropIndex
DROP INDEX "checklist_templates_site_idx";

-- DropIndex
DROP INDEX "risk_assessments_matrix_version_idx";

-- DropIndex
DROP INDEX "risk_matrices_place_key";

-- CreateTable
CREATE TABLE "worked_hours" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "category" "worked_hours_category" NOT NULL,
    "hours" INTEGER NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "worked_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "worked_hours_periods" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "validated_by" UUID NOT NULL,
    "validated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "worked_hours_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "worked_hours_tenant_id_period_idx" ON "worked_hours"("tenant_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "worked_hours_tenant_id_site_id_period_category_key" ON "worked_hours"("tenant_id", "site_id", "period", "category");

-- CreateIndex
CREATE UNIQUE INDEX "worked_hours_periods_tenant_id_site_id_period_key" ON "worked_hours_periods"("tenant_id", "site_id", "period");

-- AddForeignKey
ALTER TABLE "worked_hours" ADD CONSTRAINT "worked_hours_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worked_hours" ADD CONSTRAINT "worked_hours_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worked_hours" ADD CONSTRAINT "worked_hours_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worked_hours" ADD CONSTRAINT "worked_hours_tenant_id_updated_by_fkey" FOREIGN KEY ("tenant_id", "updated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worked_hours_periods" ADD CONSTRAINT "worked_hours_periods_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worked_hours_periods" ADD CONSTRAINT "worked_hours_periods_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worked_hours_periods" ADD CONSTRAINT "worked_hours_periods_tenant_id_validated_by_fkey" FOREIGN KEY ("tenant_id", "validated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------- tenant isolation
ALTER TABLE "worked_hours" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "worked_hours" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "worked_hours"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());
ALTER TABLE "worked_hours_periods" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "worked_hours_periods" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "worked_hours_periods"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- ---------------------------------------------------------------- integrity
-- Whole hours, from zero to WORKED_HOURS_MAX (packages/shared/src/worked-hours.ts).
ALTER TABLE "worked_hours"
  ADD CONSTRAINT "worked_hours_hours_check" CHECK ("hours" BETWEEN 0 AND 5000000),
  ADD CONSTRAINT "worked_hours_period_check" CHECK ("period" ~ '^\d{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "worked_hours_periods"
  ADD CONSTRAINT "worked_hours_periods_period_check" CHECK ("period" ~ '^\d{4}-(0[1-9]|1[0-2])$');

-- The month of a site at this instant, on its clocks (mirrors `currentPeriod`).
CREATE OR REPLACE FUNCTION worked_hours_current_period(site uuid) RETURNS varchar
  LANGUAGE sql STABLE AS $$
  SELECT to_char(now() AT TIME ZONE s."time_zone", 'YYYY-MM') FROM "sites" s WHERE s."id" = site
$$;

-- Hours are never deleted; their place (site, month, category) never changes; a month
-- still to come on the site's clocks takes none; a validated month takes no new entry
-- (a correction of an existing one is decided, with its reason, by the service).
CREATE OR REPLACE FUNCTION worked_hours_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'worked hours cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW."tenant_id" <> OLD."tenant_id" OR NEW."site_id" <> OLD."site_id"
    OR NEW."period" <> OLD."period" OR NEW."category" <> OLD."category"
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
CREATE TRIGGER "worked_hours_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "worked_hours"
  FOR EACH ROW EXECUTE FUNCTION worked_hours_guard();

-- A validation is written once, for a month that has started and whose every category
-- is entered; it is never changed nor deleted.
CREATE OR REPLACE FUNCTION worked_hours_periods_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a validated month is never changed nor deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."period" > worked_hours_current_period(NEW."site_id") THEN
    RAISE EXCEPTION 'a month still to come cannot be validated' USING ERRCODE = 'check_violation';
  END IF;
  IF (
    SELECT count(DISTINCT h."category") FROM "worked_hours" h
     WHERE h."tenant_id" = NEW."tenant_id" AND h."site_id" = NEW."site_id"
       AND h."period" = NEW."period"
  ) <> cardinality(enum_range(NULL::"worked_hours_category")) THEN
    RAISE EXCEPTION 'a month is validated once every category is entered'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "worked_hours_periods_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "worked_hours_periods"
  FOR EACH ROW EXECUTE FUNCTION worked_hours_periods_guard();
