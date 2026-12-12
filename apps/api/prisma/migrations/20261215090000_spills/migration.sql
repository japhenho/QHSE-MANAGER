-- AlterEnum
ALTER TYPE "capa_source_type" ADD VALUE 'SPILL';


-- CreateTable
CREATE TABLE "spills" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "site_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "product" TEXT NOT NULL,
    "estimated_quantity" DECIMAL(18,3) NOT NULL,
    "unit" TEXT NOT NULL,
    "media" TEXT[],
    "location" TEXT,
    "description" TEXT,
    "containment_measures" TEXT,
    "cleanup_measures" TEXT,
    "recovered_quantity" DECIMAL(18,3),
    "incident_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'DECLARED',
    "status_reason" TEXT,
    "status_changed_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "spills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spill_photos" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "spill_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "caption" VARCHAR(200),
    "original_size_bytes" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,

    CONSTRAINT "spill_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "spills_tenant_id_site_id_status_idx" ON "spills"("tenant_id", "site_id", "status");

-- CreateIndex
CREATE INDEX "spills_tenant_id_occurred_at_idx" ON "spills"("tenant_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "spills_tenant_id_id_key" ON "spills"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "spills_tenant_id_number_key" ON "spills"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "spill_photos_tenant_id_spill_id_created_at_idx" ON "spill_photos"("tenant_id", "spill_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "spill_photos_tenant_id_file_id_key" ON "spill_photos"("tenant_id", "file_id");

-- AddForeignKey
ALTER TABLE "spills" ADD CONSTRAINT "spills_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spills" ADD CONSTRAINT "spills_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spills" ADD CONSTRAINT "spills_tenant_id_incident_id_fkey" FOREIGN KEY ("tenant_id", "incident_id") REFERENCES "incidents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spills" ADD CONSTRAINT "spills_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spill_photos" ADD CONSTRAINT "spill_photos_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spill_photos" ADD CONSTRAINT "spill_photos_tenant_id_spill_id_fkey" FOREIGN KEY ("tenant_id", "spill_id") REFERENCES "spills"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spill_photos" ADD CONSTRAINT "spill_photos_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spill_photos" ADD CONSTRAINT "spill_photos_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spill_photos" ADD CONSTRAINT "spill_photos_tenant_id_archived_by_fkey" FOREIGN KEY ("tenant_id", "archived_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Checks (lot P4-07): exact quantities, known values, at least one medium.
ALTER TABLE "spills"
  ALTER COLUMN "media" SET NOT NULL,
  ADD CONSTRAINT "spills_status_check"
    CHECK ("status" IN ('DECLARED', 'CONTAINED', 'CLEANED', 'CLOSED')),
  ADD CONSTRAINT "spills_unit_check" CHECK ("unit" IN ('L', 'M3', 'KG', 'T')),
  ADD CONSTRAINT "spills_media_check"
    CHECK (cardinality("media") >= 1
           AND "media" <@ ARRAY['SOIL', 'FRESHWATER', 'SEA']::text[]),
  ADD CONSTRAINT "spills_estimated_quantity_check" CHECK ("estimated_quantity" > 0),
  ADD CONSTRAINT "spills_recovered_quantity_check"
    CHECK ("recovered_quantity" IS NULL OR "recovered_quantity" >= 0),
  ADD CONSTRAINT "spills_product_check"
    CHECK ("product" IS NOT NULL AND length(btrim("product")) > 0);

-- Row-Level Security.
ALTER TABLE "spills" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "spills" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "spills"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "spill_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "spill_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "spill_photos"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- Whether a text says something.
CREATE OR REPLACE FUNCTION spill_given(value text) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$ SELECT value IS NOT NULL AND length(btrim(value)) > 0 $$;

-- Guard of a spill: never deleted; closed, frozen; never in the future; an incident of
-- its site; each forward step needs what `spillBlockers` asks for.
CREATE OR REPLACE FUNCTION spills_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  incident_site uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A spill is never deleted' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DECLARED' THEN
      RAISE EXCEPTION 'A spill is declared first' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF OLD."status" = 'CLOSED' THEN
      RAISE EXCEPTION 'A closed spill no longer changes' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."number" <> OLD."number" OR NEW."site_id" <> OLD."site_id"
       OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'Number, site and author of a spill never change'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" THEN
      IF NOT (
        (OLD."status" = 'DECLARED' AND NEW."status" = 'CONTAINED')
        OR (OLD."status" = 'CONTAINED' AND NEW."status" IN ('CLEANED', 'DECLARED'))
        OR (OLD."status" = 'CLEANED' AND NEW."status" IN ('CLOSED', 'CONTAINED'))
      ) THEN
        RAISE EXCEPTION 'This change of status is not allowed' USING ERRCODE = 'check_violation';
      END IF;
      IF (OLD."status" = 'CONTAINED' AND NEW."status" = 'DECLARED')
         OR (OLD."status" = 'CLEANED' AND NEW."status" = 'CONTAINED') THEN
        IF NOT spill_given(NEW."status_reason") THEN
          RAISE EXCEPTION 'A spill is sent back with a reason' USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;

  IF NEW."occurred_at" > NEW."created_at" THEN
    RAISE EXCEPTION 'A spill never happens after it is declared'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."incident_id" IS NOT NULL THEN
    SELECT i."site_id" INTO incident_site FROM "incidents" i
      WHERE i."tenant_id" = NEW."tenant_id" AND i."id" = NEW."incident_id";
    IF incident_site IS DISTINCT FROM NEW."site_id" THEN
      RAISE EXCEPTION 'The incident of a spill is on its site' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- What the status reached requires (forward steps and every later change).
  IF NEW."status" IN ('CONTAINED', 'CLEANED', 'CLOSED')
     AND NOT spill_given(NEW."containment_measures") THEN
    RAISE EXCEPTION 'A contained spill has its containment measures'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" IN ('CLEANED', 'CLOSED') AND NOT spill_given(NEW."cleanup_measures") THEN
    RAISE EXCEPTION 'A cleaned spill has its clean-up measures' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'CLOSED' AND NEW."recovered_quantity" IS NULL THEN
    RAISE EXCEPTION 'A closed spill has its recovered quantity' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "spills_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "spills"
  FOR EACH ROW EXECUTE FUNCTION spills_guard();

-- Guard of a photo: never deleted, removed once (logically), nothing changes on a closed
-- spill.
CREATE OR REPLACE FUNCTION spill_photos_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  spill_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A spill photo is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  SELECT s."status" INTO spill_status FROM "spills" s
    WHERE s."tenant_id" = NEW."tenant_id" AND s."id" = NEW."spill_id";
  IF spill_status = 'CLOSED' THEN
    RAISE EXCEPTION 'A closed spill takes no photo change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."archived_at" IS NOT NULL
       OR NEW."archived_at" IS NULL
       OR NEW."spill_id" <> OLD."spill_id" OR NEW."file_id" <> OLD."file_id"
       OR NEW."created_by" <> OLD."created_by"
       OR NEW."caption" IS DISTINCT FROM OLD."caption" THEN
      RAISE EXCEPTION 'A spill photo is only removed, once' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."archived_at" IS NOT NULL THEN
    RAISE EXCEPTION 'A spill photo is added active' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "spill_photos_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "spill_photos"
  FOR EACH ROW EXECUTE FUNCTION spill_photos_guard();
