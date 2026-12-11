-- Waste: types and register of produced lots (lot P4-05).

-- CreateTable
CREATE TABLE "waste_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "labels" JSONB NOT NULL,
    "hazardous" BOOLEAN NOT NULL,
    "unit" TEXT NOT NULL,
    "routes" JSONB NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "waste_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waste_lots" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "site_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "produced_on" DATE NOT NULL,
    "storage_location" TEXT NOT NULL,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'IN_STOCK',
    "status_reason" TEXT,
    "status_changed_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "waste_lots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "waste_types_tenant_id_id_key" ON "waste_types"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "waste_types_tenant_id_code_key" ON "waste_types"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "waste_lots_tenant_id_site_id_status_idx" ON "waste_lots"("tenant_id", "site_id", "status");

-- CreateIndex
CREATE INDEX "waste_lots_tenant_id_type_id_status_idx" ON "waste_lots"("tenant_id", "type_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "waste_lots_tenant_id_id_key" ON "waste_lots"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "waste_lots_tenant_id_number_key" ON "waste_lots"("tenant_id", "number");

-- AddForeignKey
ALTER TABLE "waste_types" ADD CONSTRAINT "waste_types_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_types" ADD CONSTRAINT "waste_types_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_tenant_id_type_id_fkey" FOREIGN KEY ("tenant_id", "type_id") REFERENCES "waste_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Shape of a type: a unit among the four, labels as an object, at least one route.
ALTER TABLE "waste_types" ADD CONSTRAINT "waste_types_unit_check"
  CHECK ("unit" IN ('KG', 'T', 'L', 'M3'));
ALTER TABLE "waste_types" ADD CONSTRAINT "waste_types_labels_check"
  CHECK (jsonb_typeof("labels") = 'object');
ALTER TABLE "waste_types" ADD CONSTRAINT "waste_types_routes_check"
  CHECK (jsonb_typeof("routes") = 'array' AND jsonb_array_length("routes") >= 1);

-- Shape of a lot: a positive quantity, a storage location, a reason with each change.
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_status_check"
  CHECK ("status" IN ('IN_STOCK', 'CANCELLED'));
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_quantity_check"
  CHECK ("quantity" > 0);
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_storage_location_check"
  CHECK ("storage_location" IS NOT NULL AND length(btrim("storage_location")) > 0);
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_status_reason_check" CHECK (
  ("status_changed_at" IS NULL AND "status_reason" IS NULL AND "status" = 'IN_STOCK')
  OR ("status_changed_at" IS NOT NULL AND "status_reason" IS NOT NULL
    AND length(btrim("status_reason")) > 0)
);

-- Row-Level Security: a tenant sees only its own rows.
ALTER TABLE "waste_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "waste_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "waste_types"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "waste_lots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "waste_lots" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "waste_lots"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- A type is never deleted; its code, unit, hazard flag and author never change.
CREATE OR REPLACE FUNCTION waste_types_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a waste type is never deleted: archive it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."unit" <> OLD."unit"
     OR NEW."hazardous" <> OLD."hazardous"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the code, the unit, the hazard and the author of a waste type never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "waste_types_guard"
  BEFORE UPDATE OR DELETE ON "waste_types"
  FOR EACH ROW EXECUTE FUNCTION waste_types_guard();

-- A lot is recorded in stock, of an active type, never produced after the day it was
-- recorded on its site calendar (the recording time is written by the server); it is
-- never deleted, its number, site and author never change, it is cancelled only from
-- stock, and cancelled it changes no more.
CREATE OR REPLACE FUNCTION waste_lots_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  zone TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a waste lot is never deleted: cancel it'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'IN_STOCK' THEN
      RAISE EXCEPTION 'a waste lot is recorded in stock'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF OLD."status" = 'CANCELLED' THEN
      RAISE EXCEPTION 'a cancelled waste lot changes no more'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."number" <> OLD."number" OR NEW."site_id" <> OLD."site_id"
       OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'the number, the site and the author of a waste lot never change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (OLD."status" = 'IN_STOCK' AND NEW."status" = 'CANCELLED') THEN
      RAISE EXCEPTION 'this change of status is not allowed'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NEW."status_changed_at" IS NOT DISTINCT FROM OLD."status_changed_at" THEN
      RAISE EXCEPTION 'a change of status records its time and reason'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW."type_id" <> OLD."type_id" THEN
    IF EXISTS (SELECT 1 FROM "waste_types" t
               WHERE t."tenant_id" = NEW."tenant_id" AND t."id" = NEW."type_id"
                 AND t."archived_at" IS NOT NULL) THEN
      RAISE EXCEPTION 'an archived waste type takes no lot'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT s."time_zone" INTO zone FROM "sites" s
    WHERE s."tenant_id" = NEW."tenant_id" AND s."id" = NEW."site_id";
  IF NEW."produced_on" > (NEW."created_at" AT TIME ZONE zone)::date THEN
    RAISE EXCEPTION 'a waste lot is never produced after the day it is recorded'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "waste_lots_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "waste_lots"
  FOR EACH ROW EXECUTE FUNCTION waste_lots_guard();
