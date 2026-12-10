-- Register of critical equipment (lot P4-01).

-- CreateTable
CREATE TABLE "equipment_categories" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "measuring_instrument" BOOLEAN NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "equipment_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "site_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "criticality" TEXT NOT NULL,
    "manufacturer" TEXT,
    "model" TEXT,
    "serial_number" TEXT,
    "location" TEXT,
    "status" TEXT NOT NULL DEFAULT 'IN_SERVICE',
    "status_reason" TEXT,
    "status_changed_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "equipment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "equipment_categories_tenant_id_id_key" ON "equipment_categories"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_categories_tenant_id_code_key" ON "equipment_categories"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "equipment_tenant_id_site_id_status_idx" ON "equipment"("tenant_id", "site_id", "status");

-- CreateIndex
CREATE INDEX "equipment_tenant_id_category_id_idx" ON "equipment"("tenant_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_tenant_id_id_key" ON "equipment"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_tenant_id_number_key" ON "equipment"("tenant_id", "number");

-- AddForeignKey
ALTER TABLE "equipment_categories" ADD CONSTRAINT "equipment_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_categories" ADD CONSTRAINT "equipment_categories_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_tenant_id_category_id_fkey" FOREIGN KEY ("tenant_id", "category_id") REFERENCES "equipment_categories"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Shape of a piece of equipment.
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_status_check"
  CHECK ("status" IN ('IN_SERVICE', 'OUT_OF_SERVICE', 'DECOMMISSIONED'));
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_criticality_check"
  CHECK ("criticality" IN ('CRITICAL', 'IMPORTANT', 'STANDARD'));
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_name_check"
  CHECK ("name" IS NOT NULL AND length(btrim("name")) > 0);
-- A change of status carries its reason and time; a new piece has neither.
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_status_reason_check" CHECK (
  ("status_changed_at" IS NULL AND "status_reason" IS NULL AND "status" = 'IN_SERVICE')
  OR ("status_changed_at" IS NOT NULL AND "status_reason" IS NOT NULL
    AND length(btrim("status_reason")) > 0)
);

-- Row-Level Security: a tenant sees only its own rows.
ALTER TABLE "equipment_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "equipment_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "equipment_categories"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "equipment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "equipment" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "equipment"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- A category is never deleted; its code, kind and author never change.
CREATE OR REPLACE FUNCTION equipment_categories_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an equipment category is never deleted: archive it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."measuring_instrument" <> OLD."measuring_instrument"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the code, the kind and the author of an equipment category never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "equipment_categories_guard"
  BEFORE UPDATE OR DELETE ON "equipment_categories"
  FOR EACH ROW EXECUTE FUNCTION equipment_categories_guard();

-- A piece of equipment is created in service, never deleted, its number and author never
-- change, its status follows the workflow, and decommissioned it changes no more.
CREATE OR REPLACE FUNCTION equipment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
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
    RETURN NEW;
  END IF;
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
  RETURN NEW;
END;
$$;

CREATE TRIGGER "equipment_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "equipment"
  FOR EACH ROW EXECUTE FUNCTION equipment_guard();
