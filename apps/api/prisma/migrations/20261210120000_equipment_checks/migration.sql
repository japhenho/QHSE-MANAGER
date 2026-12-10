-- AlterEnum
ALTER TYPE "capa_source_type" ADD VALUE 'EQUIPMENT_CHECK';




-- CreateTable
CREATE TABLE "equipment_check_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "kind" TEXT NOT NULL,
    "interval_months" INTEGER NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "equipment_check_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_check_plans" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "equipment_id" UUID NOT NULL,
    "check_type_id" UUID NOT NULL,
    "interval_months" INTEGER NOT NULL,
    "mandatory" BOOLEAN NOT NULL,
    "first_due_on" DATE NOT NULL,
    "next_due_on" DATE NOT NULL,
    "last_result" TEXT,
    "ended_at" TIMESTAMPTZ(3),
    "ended_by" UUID,
    "end_reason" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "equipment_check_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_checks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "equipment_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "performed_on" DATE NOT NULL,
    "performed_by" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "observations" TEXT,
    "corrects_check_id" UUID,
    "correction_reason" TEXT,
    "report_file_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "equipment_check_types_tenant_id_id_key" ON "equipment_check_types"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_check_types_tenant_id_code_key" ON "equipment_check_types"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "equipment_check_plans_tenant_id_equipment_id_idx" ON "equipment_check_plans"("tenant_id", "equipment_id");

-- CreateIndex
CREATE INDEX "equipment_check_plans_tenant_id_next_due_on_idx" ON "equipment_check_plans"("tenant_id", "next_due_on");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_check_plans_tenant_id_id_key" ON "equipment_check_plans"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "equipment_checks_tenant_id_plan_id_performed_on_idx" ON "equipment_checks"("tenant_id", "plan_id", "performed_on");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_checks_tenant_id_id_key" ON "equipment_checks"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_checks_tenant_id_equipment_id_rank_key" ON "equipment_checks"("tenant_id", "equipment_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_checks_tenant_id_corrects_check_id_key" ON "equipment_checks"("tenant_id", "corrects_check_id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_checks_tenant_id_report_file_id_key" ON "equipment_checks"("tenant_id", "report_file_id");

-- AddForeignKey
ALTER TABLE "equipment_check_types" ADD CONSTRAINT "equipment_check_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_check_types" ADD CONSTRAINT "equipment_check_types_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_check_plans" ADD CONSTRAINT "equipment_check_plans_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_check_plans" ADD CONSTRAINT "equipment_check_plans_tenant_id_equipment_id_fkey" FOREIGN KEY ("tenant_id", "equipment_id") REFERENCES "equipment"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_check_plans" ADD CONSTRAINT "equipment_check_plans_tenant_id_check_type_id_fkey" FOREIGN KEY ("tenant_id", "check_type_id") REFERENCES "equipment_check_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_check_plans" ADD CONSTRAINT "equipment_check_plans_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_checks" ADD CONSTRAINT "equipment_checks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_checks" ADD CONSTRAINT "equipment_checks_tenant_id_equipment_id_fkey" FOREIGN KEY ("tenant_id", "equipment_id") REFERENCES "equipment"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_checks" ADD CONSTRAINT "equipment_checks_tenant_id_plan_id_fkey" FOREIGN KEY ("tenant_id", "plan_id") REFERENCES "equipment_check_plans"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_checks" ADD CONSTRAINT "equipment_checks_tenant_id_corrects_check_id_fkey" FOREIGN KEY ("tenant_id", "corrects_check_id") REFERENCES "equipment_checks"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_checks" ADD CONSTRAINT "equipment_checks_tenant_id_report_file_id_fkey" FOREIGN KEY ("tenant_id", "report_file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_checks" ADD CONSTRAINT "equipment_checks_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written rules (lot P4-02).

ALTER TABLE "equipment_check_types"
  ADD CONSTRAINT "equipment_check_types_kind_check" CHECK ("kind" IN ('INSPECTION', 'MAINTENANCE', 'TEST')),
  ADD CONSTRAINT "equipment_check_types_interval_check" CHECK ("interval_months" BETWEEN 1 AND 120),
  ADD CONSTRAINT "equipment_check_types_code_check" CHECK ("code" IS NOT NULL AND length(btrim("code")) > 0),
  ADD CONSTRAINT "equipment_check_types_archive_check" CHECK (("archived_at" IS NULL) = ("archived_by" IS NULL));

ALTER TABLE "equipment_check_plans"
  ADD CONSTRAINT "equipment_check_plans_interval_check" CHECK ("interval_months" BETWEEN 1 AND 120),
  ADD CONSTRAINT "equipment_check_plans_result_check"
    CHECK ("last_result" IS NULL OR "last_result" IN ('CONFORMING', 'RESERVATIONS', 'NONCONFORMING')),
  ADD CONSTRAINT "equipment_check_plans_end_check" CHECK (
    ("ended_at" IS NULL AND "ended_by" IS NULL AND "end_reason" IS NULL)
    OR ("ended_at" IS NOT NULL AND "ended_by" IS NOT NULL AND "end_reason" IS NOT NULL
        AND length(btrim("end_reason")) > 0)
  );

-- One plan in force per equipment and type of check.
CREATE UNIQUE INDEX "equipment_check_plans_one_active_idx"
  ON "equipment_check_plans" ("tenant_id", "equipment_id", "check_type_id") WHERE "ended_at" IS NULL;

ALTER TABLE "equipment_checks"
  ADD CONSTRAINT "equipment_checks_result_check" CHECK ("result" IN ('CONFORMING', 'RESERVATIONS', 'NONCONFORMING')),
  ADD CONSTRAINT "equipment_checks_rank_check" CHECK ("rank" > 0),
  ADD CONSTRAINT "equipment_checks_performer_check"
    CHECK ("performed_by" IS NOT NULL AND length(btrim("performed_by")) > 0),
  ADD CONSTRAINT "equipment_checks_observations_check" CHECK (
    "result" = 'CONFORMING' OR ("observations" IS NOT NULL AND length(btrim("observations")) > 0)
  ),
  ADD CONSTRAINT "equipment_checks_correction_check" CHECK (
    ("corrects_check_id" IS NULL AND "correction_reason" IS NULL)
    OR ("corrects_check_id" IS NOT NULL AND "correction_reason" IS NOT NULL
        AND length(btrim("correction_reason")) > 0 AND "corrects_check_id" <> "id")
  );

ALTER TABLE "equipment_check_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "equipment_check_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "equipment_check_types"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "equipment_check_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "equipment_check_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "equipment_check_plans"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "equipment_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "equipment_checks" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "equipment_checks"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- A type of check is never deleted; its code, kind and author never change.
CREATE OR REPLACE FUNCTION equipment_check_types_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a type of check is never deleted: archive it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."kind" <> OLD."kind"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the code, the kind and the author of a type of check never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "equipment_check_types_guard"
  BEFORE UPDATE OR DELETE ON "equipment_check_types"
  FOR EACH ROW EXECUTE FUNCTION equipment_check_types_guard();

-- A plan is never deleted. It is added to equipment that is not decommissioned, with a type
-- that is not archived; its equipment, type and author never change; ended, it changes no
-- more. Its next due date and last result are always computed here, from the checks in
-- force (a check corrected by another is no longer in force).
CREATE OR REPLACE FUNCTION equipment_check_plans_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  equipment_state TEXT;
  last_done DATE;
  last_outcome TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a check plan is never deleted: end it'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT e."status" INTO equipment_state FROM "equipment" e
    WHERE e."tenant_id" = NEW."tenant_id" AND e."id" = NEW."equipment_id";
  IF TG_OP = 'INSERT' THEN
    IF NEW."ended_at" IS NOT NULL THEN
      RAISE EXCEPTION 'a check plan starts in force'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "equipment_check_types" t
               WHERE t."tenant_id" = NEW."tenant_id" AND t."id" = NEW."check_type_id"
                 AND t."archived_at" IS NOT NULL) THEN
      RAISE EXCEPTION 'an archived type of check is planned no more'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF OLD."ended_at" IS NOT NULL THEN
      RAISE EXCEPTION 'an ended check plan changes no more'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."equipment_id" <> OLD."equipment_id" OR NEW."check_type_id" <> OLD."check_type_id"
       OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'the equipment, the type and the author of a check plan never change'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF equipment_state = 'DECOMMISSIONED' THEN
    RAISE EXCEPTION 'the check plans of decommissioned equipment change no more'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT c."performed_on", c."result" INTO last_done, last_outcome
    FROM "equipment_checks" c
    WHERE c."tenant_id" = NEW."tenant_id" AND c."plan_id" = NEW."id"
      AND NOT EXISTS (SELECT 1 FROM "equipment_checks" k
                      WHERE k."tenant_id" = c."tenant_id" AND k."corrects_check_id" = c."id")
    ORDER BY c."performed_on" DESC, c."rank" DESC
    LIMIT 1;
  IF last_done IS NULL THEN
    NEW."next_due_on" := NEW."first_due_on";
    NEW."last_result" := NULL;
  ELSE
    NEW."next_due_on" := (last_done + make_interval(months => NEW."interval_months"))::date;
    NEW."last_result" := last_outcome;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "equipment_check_plans_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "equipment_check_plans"
  FOR EACH ROW EXECUTE FUNCTION equipment_check_plans_guard();

-- A check is recorded once and never changed nor deleted. It belongs to a plan in force of
-- its equipment, which is not decommissioned; a correction replaces a check of the same
-- plan. Once recorded, the plan's due date is computed again.
CREATE OR REPLACE FUNCTION equipment_checks_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  plan_equipment UUID;
  plan_ended TIMESTAMPTZ;
  equipment_state TEXT;
  corrected_plan UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a check is never changed nor deleted: record a correction'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT p."equipment_id", p."ended_at" INTO plan_equipment, plan_ended
    FROM "equipment_check_plans" p
    WHERE p."tenant_id" = NEW."tenant_id" AND p."id" = NEW."plan_id";
  IF plan_equipment IS DISTINCT FROM NEW."equipment_id" THEN
    RAISE EXCEPTION 'a check belongs to a plan of its equipment'
      USING ERRCODE = 'check_violation';
  END IF;
  IF plan_ended IS NOT NULL THEN
    RAISE EXCEPTION 'an ended check plan records no more checks'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT e."status" INTO equipment_state FROM "equipment" e
    WHERE e."tenant_id" = NEW."tenant_id" AND e."id" = NEW."equipment_id";
  IF equipment_state = 'DECOMMISSIONED' THEN
    RAISE EXCEPTION 'decommissioned equipment records no more checks'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."corrects_check_id" IS NOT NULL THEN
    SELECT c."plan_id" INTO corrected_plan FROM "equipment_checks" c
      WHERE c."tenant_id" = NEW."tenant_id" AND c."id" = NEW."corrects_check_id";
    IF corrected_plan IS DISTINCT FROM NEW."plan_id" THEN
      RAISE EXCEPTION 'a correction replaces a check of the same plan'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "equipment_checks_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "equipment_checks"
  FOR EACH ROW EXECUTE FUNCTION equipment_checks_guard();

CREATE OR REPLACE FUNCTION equipment_checks_refresh_plan() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "equipment_check_plans" p SET "updated_at" = now()
    WHERE p."tenant_id" = NEW."tenant_id" AND p."id" = NEW."plan_id";
  RETURN NULL;
END;
$$;

CREATE TRIGGER "equipment_checks_refresh_plan"
  AFTER INSERT ON "equipment_checks"
  FOR EACH ROW EXECUTE FUNCTION equipment_checks_refresh_plan();
