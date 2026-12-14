-- AlterEnum
ALTER TYPE "capa_source_type" ADD VALUE 'EMISSION_READING';

-- CreateTable
CREATE TABLE "emission_parameters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "unit" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "emission_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emission_points" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "emission_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emission_limits" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "point_id" UUID NOT NULL,
    "parameter_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "min_value" DECIMAL(18,6),
    "max_value" DECIMAL(18,6),
    "origin" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "emission_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emission_readings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "point_id" UUID NOT NULL,
    "parameter_id" UUID NOT NULL,
    "sampled_on" DATE NOT NULL,
    "value" DECIMAL(18,6) NOT NULL,
    "method" TEXT,
    "laboratory" TEXT,
    "equipment_id" UUID,
    "instrument_state" TEXT,
    "limit_id" UUID,
    "limit_min" DECIMAL(18,6),
    "limit_max" DECIMAL(18,6),
    "result" TEXT NOT NULL,
    "notes" TEXT,
    "corrects_reading_id" UUID,
    "correction_reason" TEXT,
    "report_file_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "emission_readings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "emission_parameters_tenant_id_id_key" ON "emission_parameters"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "emission_parameters_tenant_id_code_key" ON "emission_parameters"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "emission_points_tenant_id_site_id_idx" ON "emission_points"("tenant_id", "site_id");

-- CreateIndex
CREATE UNIQUE INDEX "emission_points_tenant_id_id_key" ON "emission_points"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "emission_points_tenant_id_site_id_code_key" ON "emission_points"("tenant_id", "site_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "emission_limits_tenant_id_id_key" ON "emission_limits"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "emission_limits_tenant_id_point_id_parameter_id_effective_f_key" ON "emission_limits"("tenant_id", "point_id", "parameter_id", "effective_from");

-- CreateIndex
CREATE INDEX "emission_readings_tenant_id_point_id_sampled_on_idx" ON "emission_readings"("tenant_id", "point_id", "sampled_on");

-- CreateIndex
CREATE INDEX "emission_readings_tenant_id_result_idx" ON "emission_readings"("tenant_id", "result");

-- CreateIndex
CREATE UNIQUE INDEX "emission_readings_tenant_id_id_key" ON "emission_readings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "emission_readings_tenant_id_number_key" ON "emission_readings"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "emission_readings_tenant_id_corrects_reading_id_key" ON "emission_readings"("tenant_id", "corrects_reading_id");

-- CreateIndex
CREATE UNIQUE INDEX "emission_readings_tenant_id_report_file_id_key" ON "emission_readings"("tenant_id", "report_file_id");

-- AddForeignKey
ALTER TABLE "emission_parameters" ADD CONSTRAINT "emission_parameters_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_parameters" ADD CONSTRAINT "emission_parameters_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_points" ADD CONSTRAINT "emission_points_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_points" ADD CONSTRAINT "emission_points_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_points" ADD CONSTRAINT "emission_points_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_limits" ADD CONSTRAINT "emission_limits_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_limits" ADD CONSTRAINT "emission_limits_tenant_id_point_id_fkey" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "emission_points"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_limits" ADD CONSTRAINT "emission_limits_tenant_id_parameter_id_fkey" FOREIGN KEY ("tenant_id", "parameter_id") REFERENCES "emission_parameters"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_limits" ADD CONSTRAINT "emission_limits_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_readings" ADD CONSTRAINT "emission_readings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_readings" ADD CONSTRAINT "emission_readings_tenant_id_point_id_fkey" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "emission_points"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_readings" ADD CONSTRAINT "emission_readings_tenant_id_parameter_id_fkey" FOREIGN KEY ("tenant_id", "parameter_id") REFERENCES "emission_parameters"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_readings" ADD CONSTRAINT "emission_readings_tenant_id_equipment_id_fkey" FOREIGN KEY ("tenant_id", "equipment_id") REFERENCES "equipment"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_readings" ADD CONSTRAINT "emission_readings_tenant_id_limit_id_fkey" FOREIGN KEY ("tenant_id", "limit_id") REFERENCES "emission_limits"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_readings" ADD CONSTRAINT "emission_readings_tenant_id_corrects_reading_id_fkey" FOREIGN KEY ("tenant_id", "corrects_reading_id") REFERENCES "emission_readings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_readings" ADD CONSTRAINT "emission_readings_tenant_id_report_file_id_fkey" FOREIGN KEY ("tenant_id", "report_file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emission_readings" ADD CONSTRAINT "emission_readings_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Checks (lot P4-08): known values, exact bounds, texts that say something.
ALTER TABLE "emission_parameters"
  ADD CONSTRAINT "emission_parameters_unit_check"
    CHECK ("unit" IS NOT NULL AND length(btrim("unit")) > 0);
ALTER TABLE "emission_points"
  ADD CONSTRAINT "emission_points_kind_check" CHECK ("kind" IN ('AIR', 'LIQUID', 'GROUNDWATER')),
  ADD CONSTRAINT "emission_points_name_check"
    CHECK ("name" IS NOT NULL AND length(btrim("name")) > 0);
ALTER TABLE "emission_limits"
  ADD CONSTRAINT "emission_limits_bound_check"
    CHECK ("min_value" IS NOT NULL OR "max_value" IS NOT NULL),
  ADD CONSTRAINT "emission_limits_order_check"
    CHECK ("min_value" IS NULL OR "max_value" IS NULL OR "min_value" <= "max_value"),
  ADD CONSTRAINT "emission_limits_origin_check"
    CHECK ("origin" IS NOT NULL AND length(btrim("origin")) > 0);
ALTER TABLE "emission_readings"
  ADD CONSTRAINT "emission_readings_result_check"
    CHECK ("result" IN ('WITHIN', 'EXCEEDED', 'NO_LIMIT')),
  ADD CONSTRAINT "emission_readings_instrument_state_check"
    CHECK (("equipment_id" IS NULL AND "instrument_state" IS NULL)
           OR ("equipment_id" IS NOT NULL AND "instrument_state" IN
               ('NEVER_CALIBRATED', 'OUT_OF_TOLERANCE', 'OVERDUE', 'UNDER_REVIEW', 'CALIBRATED'))),
  ADD CONSTRAINT "emission_readings_correction_check"
    CHECK (("corrects_reading_id" IS NULL AND "correction_reason" IS NULL)
           OR ("corrects_reading_id" IS NOT NULL AND "correction_reason" IS NOT NULL
               AND length(btrim("correction_reason")) > 0));

-- Row-Level Security.
ALTER TABLE "emission_parameters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "emission_parameters" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "emission_parameters"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "emission_points" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "emission_points" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "emission_points"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "emission_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "emission_limits" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "emission_limits"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "emission_readings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "emission_readings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "emission_readings"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- Guard of a parameter: never deleted; code and unit never change.
CREATE OR REPLACE FUNCTION emission_parameters_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'An emission parameter is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."unit" <> OLD."unit"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'Code and unit of an emission parameter never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "emission_parameters_guard"
  BEFORE UPDATE OR DELETE ON "emission_parameters"
  FOR EACH ROW EXECUTE FUNCTION emission_parameters_guard();

-- Guard of a point: never deleted; site and code never change.
CREATE OR REPLACE FUNCTION emission_points_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'An emission point is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."site_id" <> OLD."site_id" OR NEW."code" <> OLD."code"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'Site and code of an emission point never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "emission_points_guard"
  BEFORE UPDATE OR DELETE ON "emission_points"
  FOR EACH ROW EXECUTE FUNCTION emission_points_guard();

-- Guard of a limit: recorded once, for an active point and an active parameter.
CREATE OR REPLACE FUNCTION emission_limits_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  point_archived timestamptz;
  parameter_archived timestamptz;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'An emission limit is never changed nor deleted'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p."archived_at" INTO point_archived FROM "emission_points" p
    WHERE p."tenant_id" = NEW."tenant_id" AND p."id" = NEW."point_id";
  SELECT m."archived_at" INTO parameter_archived FROM "emission_parameters" m
    WHERE m."tenant_id" = NEW."tenant_id" AND m."id" = NEW."parameter_id";
  IF point_archived IS NOT NULL OR parameter_archived IS NOT NULL THEN
    RAISE EXCEPTION 'An archived point or parameter takes no limit'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "emission_limits_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "emission_limits"
  FOR EACH ROW EXECUTE FUNCTION emission_limits_guard();

-- Guard of a reading: recorded once; never in the future on the clocks of its site; an
-- active point and parameter; an instrument of the site; a correction of the same point
-- and parameter. The limit in force on its day, its bounds and the result are written
-- here, whatever the client sent, and never change after.
CREATE OR REPLACE FUNCTION emission_readings_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  point_site uuid;
  point_archived timestamptz;
  parameter_archived timestamptz;
  zone text;
  instrument_site uuid;
  instrument_measuring boolean;
  instrument_status text;
  corrected_point uuid;
  corrected_parameter uuid;
  found_limit record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'An emission reading is never changed nor deleted'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT p."site_id", p."archived_at" INTO point_site, point_archived FROM "emission_points" p
    WHERE p."tenant_id" = NEW."tenant_id" AND p."id" = NEW."point_id";
  SELECT m."archived_at" INTO parameter_archived FROM "emission_parameters" m
    WHERE m."tenant_id" = NEW."tenant_id" AND m."id" = NEW."parameter_id";
  IF point_archived IS NOT NULL OR parameter_archived IS NOT NULL THEN
    RAISE EXCEPTION 'An archived point or parameter takes no reading'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT s."time_zone" INTO zone FROM "sites" s
    WHERE s."tenant_id" = NEW."tenant_id" AND s."id" = point_site;
  IF NEW."sampled_on" > (NEW."created_at" AT TIME ZONE zone)::date THEN
    RAISE EXCEPTION 'A reading is recorded once sampled' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."equipment_id" IS NOT NULL THEN
    SELECT e."site_id", k."measuring_instrument", e."status"
      INTO instrument_site, instrument_measuring, instrument_status
      FROM "equipment" e
      JOIN "equipment_categories" k ON k."tenant_id" = e."tenant_id" AND k."id" = e."category_id"
      WHERE e."tenant_id" = NEW."tenant_id" AND e."id" = NEW."equipment_id";
    IF instrument_site IS DISTINCT FROM point_site OR instrument_measuring IS NOT TRUE
       OR instrument_status = 'DECOMMISSIONED' THEN
      RAISE EXCEPTION 'The instrument of a reading is a measuring instrument of its site'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."corrects_reading_id" IS NOT NULL THEN
    SELECT r."point_id", r."parameter_id" INTO corrected_point, corrected_parameter
      FROM "emission_readings" r
      WHERE r."tenant_id" = NEW."tenant_id" AND r."id" = NEW."corrects_reading_id";
    IF corrected_point IS DISTINCT FROM NEW."point_id"
       OR corrected_parameter IS DISTINCT FROM NEW."parameter_id" THEN
      RAISE EXCEPTION 'A correction is a reading of the same point and parameter'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT l."id", l."min_value", l."max_value" INTO found_limit FROM "emission_limits" l
    WHERE l."tenant_id" = NEW."tenant_id" AND l."point_id" = NEW."point_id"
      AND l."parameter_id" = NEW."parameter_id" AND l."effective_from" <= NEW."sampled_on"
    ORDER BY l."effective_from" DESC
    LIMIT 1;
  IF found_limit."id" IS NULL THEN
    NEW."limit_id" := NULL;
    NEW."limit_min" := NULL;
    NEW."limit_max" := NULL;
    NEW."result" := 'NO_LIMIT';
  ELSE
    NEW."limit_id" := found_limit."id";
    NEW."limit_min" := found_limit."min_value";
    NEW."limit_max" := found_limit."max_value";
    IF (found_limit."max_value" IS NOT NULL AND NEW."value" > found_limit."max_value")
       OR (found_limit."min_value" IS NOT NULL AND NEW."value" < found_limit."min_value") THEN
      NEW."result" := 'EXCEEDED';
    ELSE
      NEW."result" := 'WITHIN';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "emission_readings_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "emission_readings"
  FOR EACH ROW EXECUTE FUNCTION emission_readings_guard();
