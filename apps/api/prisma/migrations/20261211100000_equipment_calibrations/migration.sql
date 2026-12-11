-- AlterTable
ALTER TABLE "equipment" ADD COLUMN     "calibration_due_on" DATE,
ADD COLUMN     "calibration_result" TEXT;

-- CreateTable
CREATE TABLE "equipment_calibrations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "equipment_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "performed_on" DATE NOT NULL,
    "performed_by" TEXT NOT NULL,
    "quantity" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "range_min" DECIMAL(18,6),
    "range_max" DECIMAL(18,6),
    "tolerance" DECIMAL(18,6) NOT NULL,
    "as_found_deviation" DECIMAL(18,6) NOT NULL,
    "as_left_deviation" DECIMAL(18,6),
    "result" TEXT NOT NULL,
    "interval_months" INTEGER NOT NULL,
    "due_on" DATE NOT NULL,
    "observations" TEXT,
    "corrects_calibration_id" UUID,
    "correction_reason" TEXT,
    "report_file_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_calibrations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "equipment_calibrations_tenant_id_equipment_id_performed_on_idx" ON "equipment_calibrations"("tenant_id", "equipment_id", "performed_on");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_calibrations_tenant_id_id_key" ON "equipment_calibrations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_calibrations_tenant_id_equipment_id_rank_key" ON "equipment_calibrations"("tenant_id", "equipment_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_calibrations_tenant_id_corrects_calibration_id_key" ON "equipment_calibrations"("tenant_id", "corrects_calibration_id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_calibrations_tenant_id_report_file_id_key" ON "equipment_calibrations"("tenant_id", "report_file_id");

-- AddForeignKey
ALTER TABLE "equipment_calibrations" ADD CONSTRAINT "equipment_calibrations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_calibrations" ADD CONSTRAINT "equipment_calibrations_tenant_id_equipment_id_fkey" FOREIGN KEY ("tenant_id", "equipment_id") REFERENCES "equipment"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_calibrations" ADD CONSTRAINT "equipment_calibrations_tenant_id_corrects_calibration_id_fkey" FOREIGN KEY ("tenant_id", "corrects_calibration_id") REFERENCES "equipment_calibrations"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_calibrations" ADD CONSTRAINT "equipment_calibrations_tenant_id_report_file_id_fkey" FOREIGN KEY ("tenant_id", "report_file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_calibrations" ADD CONSTRAINT "equipment_calibrations_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "equipment"
  ADD CONSTRAINT "equipment_calibration_result_check" CHECK (
    "calibration_result" IS NULL
    OR "calibration_result" IN ('WITHIN_TOLERANCE', 'ADJUSTED', 'OUT_OF_TOLERANCE')
  );

ALTER TABLE "equipment_calibrations"
  ADD CONSTRAINT "equipment_calibrations_result_check"
    CHECK ("result" IN ('WITHIN_TOLERANCE', 'ADJUSTED', 'OUT_OF_TOLERANCE')),
  ADD CONSTRAINT "equipment_calibrations_rank_check" CHECK ("rank" > 0),
  ADD CONSTRAINT "equipment_calibrations_interval_check" CHECK ("interval_months" BETWEEN 1 AND 120),
  ADD CONSTRAINT "equipment_calibrations_tolerance_check" CHECK ("tolerance" > 0),
  ADD CONSTRAINT "equipment_calibrations_range_check"
    CHECK ("range_min" IS NULL OR "range_max" IS NULL OR "range_min" < "range_max"),
  ADD CONSTRAINT "equipment_calibrations_text_check" CHECK (
    "performed_by" IS NOT NULL AND length(btrim("performed_by")) > 0
    AND "quantity" IS NOT NULL AND length(btrim("quantity")) > 0
    AND "unit" IS NOT NULL AND length(btrim("unit")) > 0
  ),
  ADD CONSTRAINT "equipment_calibrations_correction_check" CHECK (
    ("corrects_calibration_id" IS NULL AND "correction_reason" IS NULL)
    OR ("corrects_calibration_id" IS NOT NULL AND "correction_reason" IS NOT NULL
        AND length(btrim("correction_reason")) > 0 AND "corrects_calibration_id" <> "id")
  );

ALTER TABLE "equipment_calibrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "equipment_calibrations" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "equipment_calibrations"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- The rules of lot P4-01, and the calibration in force of the instrument (lot P4-03):
-- its due day and result are always computed here, never taken from the statement.
CREATE OR REPLACE FUNCTION equipment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  current_due DATE;
  current_result TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a piece of equipment is never deleted: decommission it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'IN_SERVICE' THEN
      RAISE EXCEPTION 'a piece of equipment is registered in service'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF OLD."status" = 'DECOMMISSIONED' THEN
      RAISE EXCEPTION 'decommissioned equipment changes no more'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."number" <> OLD."number" OR NEW."created_by" <> OLD."created_by"
       OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'the number and the author of a piece of equipment never change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (
      (OLD."status" = 'IN_SERVICE' AND NEW."status" IN ('OUT_OF_SERVICE', 'DECOMMISSIONED'))
      OR (OLD."status" = 'OUT_OF_SERVICE' AND NEW."status" IN ('IN_SERVICE', 'DECOMMISSIONED'))
    ) THEN
      RAISE EXCEPTION 'this change of status is not allowed'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NEW."status_changed_at" IS NOT DISTINCT FROM OLD."status_changed_at" THEN
      RAISE EXCEPTION 'a change of status records its time and reason'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT c."due_on", c."result" INTO current_due, current_result
    FROM "equipment_calibrations" c
    WHERE c."tenant_id" = NEW."tenant_id" AND c."equipment_id" = NEW."id"
      AND NOT EXISTS (SELECT 1 FROM "equipment_calibrations" k
                      WHERE k."tenant_id" = c."tenant_id" AND k."corrects_calibration_id" = c."id")
    ORDER BY c."performed_on" DESC, c."rank" DESC
    LIMIT 1;
  NEW."calibration_due_on" := current_due;
  NEW."calibration_result" := current_result;
  RETURN NEW;
END;
$$;

-- A calibration is recorded once and never changed nor deleted, for a measuring instrument
-- that is not decommissioned; a correction replaces a calibration of the same instrument.
-- Its result and due day are computed here from the deviations, the tolerance (bounds
-- included) and the interval, whatever the statement says.
CREATE OR REPLACE FUNCTION equipment_calibrations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  equipment_state TEXT;
  instrument BOOLEAN;
  corrected_equipment UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a calibration is never changed nor deleted: record a correction'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT e."status", k."measuring_instrument" INTO equipment_state, instrument
    FROM "equipment" e
    JOIN "equipment_categories" k ON k."tenant_id" = e."tenant_id" AND k."id" = e."category_id"
    WHERE e."tenant_id" = NEW."tenant_id" AND e."id" = NEW."equipment_id";
  IF instrument IS NOT TRUE THEN
    RAISE EXCEPTION 'only a measuring instrument is calibrated'
      USING ERRCODE = 'check_violation';
  END IF;
  IF equipment_state = 'DECOMMISSIONED' THEN
    RAISE EXCEPTION 'decommissioned equipment records no more calibrations'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."corrects_calibration_id" IS NOT NULL THEN
    SELECT c."equipment_id" INTO corrected_equipment FROM "equipment_calibrations" c
      WHERE c."tenant_id" = NEW."tenant_id" AND c."id" = NEW."corrects_calibration_id";
    IF corrected_equipment IS DISTINCT FROM NEW."equipment_id" THEN
      RAISE EXCEPTION 'a correction replaces a calibration of the same instrument'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF abs(NEW."as_found_deviation") <= NEW."tolerance" THEN
    NEW."result" := 'WITHIN_TOLERANCE';
  ELSIF NEW."as_left_deviation" IS NOT NULL AND abs(NEW."as_left_deviation") <= NEW."tolerance" THEN
    NEW."result" := 'ADJUSTED';
  ELSE
    NEW."result" := 'OUT_OF_TOLERANCE';
  END IF;
  NEW."due_on" := (NEW."performed_on" + make_interval(months => NEW."interval_months"))::date;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "equipment_calibrations_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "equipment_calibrations"
  FOR EACH ROW EXECUTE FUNCTION equipment_calibrations_guard();

-- Once recorded, the calibration in force of the instrument is computed again.
CREATE OR REPLACE FUNCTION equipment_calibrations_refresh_equipment() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "equipment" e SET "calibration_due_on" = e."calibration_due_on"
    WHERE e."tenant_id" = NEW."tenant_id" AND e."id" = NEW."equipment_id";
  RETURN NULL;
END;
$$;

CREATE TRIGGER "equipment_calibrations_refresh_equipment"
  AFTER INSERT ON "equipment_calibrations"
  FOR EACH ROW EXECUTE FUNCTION equipment_calibrations_refresh_equipment();
