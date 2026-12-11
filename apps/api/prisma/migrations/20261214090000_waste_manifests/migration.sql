-- CreateTable
CREATE TABLE "waste_manifests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "site_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "collector_id" UUID NOT NULL,
    "carrier" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "planned_route_code" TEXT NOT NULL,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "removed_on" DATE,
    "removed_quantity" DECIMAL(18,3),
    "received_on" DATE,
    "received_quantity" DECIMAL(18,3),
    "actual_route_code" TEXT,
    "discrepancy_reason" TEXT,
    "status_reason" TEXT,
    "status_changed_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "waste_manifests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waste_manifest_lots" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "manifest_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "added_by" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" TIMESTAMPTZ(3),

    CONSTRAINT "waste_manifest_lots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "waste_manifest_files" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "manifest_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waste_manifest_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "waste_manifests_tenant_id_site_id_status_idx" ON "waste_manifests"("tenant_id", "site_id", "status");

-- CreateIndex
CREATE INDEX "waste_manifests_tenant_id_collector_id_idx" ON "waste_manifests"("tenant_id", "collector_id");

-- CreateIndex
CREATE UNIQUE INDEX "waste_manifests_tenant_id_id_key" ON "waste_manifests"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "waste_manifests_tenant_id_number_key" ON "waste_manifests"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "waste_manifest_lots_tenant_id_manifest_id_idx" ON "waste_manifest_lots"("tenant_id", "manifest_id");

-- CreateIndex
CREATE INDEX "waste_manifest_lots_tenant_id_lot_id_idx" ON "waste_manifest_lots"("tenant_id", "lot_id");

-- CreateIndex
CREATE INDEX "waste_manifest_files_tenant_id_manifest_id_created_at_idx" ON "waste_manifest_files"("tenant_id", "manifest_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "waste_manifest_files_tenant_id_file_id_key" ON "waste_manifest_files"("tenant_id", "file_id");

-- AddForeignKey
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_tenant_id_type_id_fkey" FOREIGN KEY ("tenant_id", "type_id") REFERENCES "waste_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_tenant_id_collector_id_fkey" FOREIGN KEY ("tenant_id", "collector_id") REFERENCES "contractors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifest_lots" ADD CONSTRAINT "waste_manifest_lots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifest_lots" ADD CONSTRAINT "waste_manifest_lots_tenant_id_manifest_id_fkey" FOREIGN KEY ("tenant_id", "manifest_id") REFERENCES "waste_manifests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifest_lots" ADD CONSTRAINT "waste_manifest_lots_tenant_id_lot_id_fkey" FOREIGN KEY ("tenant_id", "lot_id") REFERENCES "waste_lots"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifest_lots" ADD CONSTRAINT "waste_manifest_lots_tenant_id_added_by_fkey" FOREIGN KEY ("tenant_id", "added_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifest_files" ADD CONSTRAINT "waste_manifest_files_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifest_files" ADD CONSTRAINT "waste_manifest_files_tenant_id_manifest_id_fkey" FOREIGN KEY ("tenant_id", "manifest_id") REFERENCES "waste_manifests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifest_files" ADD CONSTRAINT "waste_manifest_files_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "stored_files"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "waste_manifest_files" ADD CONSTRAINT "waste_manifest_files_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A lot has one unreleased link to a manifest at most: it is in one active manifest.
CREATE UNIQUE INDEX "waste_manifest_lots_active_lot_key"
  ON "waste_manifest_lots"("tenant_id", "lot_id") WHERE "released_at" IS NULL;

-- Shape of a manifest: a known status, texts that are not blank, positive quantities,
-- a reason with each change of status.
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_status_check"
  CHECK ("status" IN ('DRAFT', 'REMOVED', 'RECEIVED', 'CLOSED', 'CANCELLED'));
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_texts_check" CHECK (
  "carrier" IS NOT NULL AND length(btrim("carrier")) > 0
  AND "destination" IS NOT NULL AND length(btrim("destination")) > 0
  AND "planned_route_code" IS NOT NULL AND length(btrim("planned_route_code")) > 0
);
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_quantities_check" CHECK (
  ("removed_quantity" IS NULL OR "removed_quantity" > 0)
  AND ("received_quantity" IS NULL OR "received_quantity" > 0)
);
ALTER TABLE "waste_manifests" ADD CONSTRAINT "waste_manifests_status_reason_check" CHECK (
  ("status_changed_at" IS NULL AND "status_reason" IS NULL AND "status" = 'DRAFT')
  OR ("status_changed_at" IS NOT NULL AND "status_reason" IS NOT NULL)
);

-- A lot may now be removed by a manifest.
ALTER TABLE "waste_lots" DROP CONSTRAINT "waste_lots_status_check";
ALTER TABLE "waste_lots" ADD CONSTRAINT "waste_lots_status_check"
  CHECK ("status" IN ('IN_STOCK', 'REMOVED', 'CANCELLED'));

-- Row-Level Security: a tenant sees only its own rows.
ALTER TABLE "waste_manifests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "waste_manifests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "waste_manifests"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "waste_manifest_lots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "waste_manifest_lots" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "waste_manifest_lots"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "waste_manifest_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "waste_manifest_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "waste_manifest_files"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- Whether a waste type accepts a treatment route.
CREATE OR REPLACE FUNCTION waste_type_accepts_route(p_tenant UUID, p_type UUID, p_code TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM "waste_types" t, jsonb_array_elements(t."routes") r
    WHERE t."tenant_id" = p_tenant AND t."id" = p_type AND r->>'code' = p_code
  );
$$;

-- A manifest is never deleted; its number, site, type and author never change; a draft
-- is edited, a removed manifest receives its receipt, the rest is frozen. Removal: lots,
-- a collector qualified on the day of removal, the day and the exact sum written here.
-- Reception: date between removal and today, quantity, actual route, reason of a gap.
-- Closure: a receipt file.
CREATE OR REPLACE FUNCTION waste_manifests_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  zone TEXT;
  lot_total NUMERIC(18, 3);
  lot_total_count INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a waste manifest is never deleted: cancel it'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT s."time_zone" INTO zone FROM "sites" s
    WHERE s."tenant_id" = NEW."tenant_id" AND s."id" = NEW."site_id";
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."removed_on" IS NOT NULL
       OR NEW."removed_quantity" IS NOT NULL OR NEW."received_on" IS NOT NULL
       OR NEW."received_quantity" IS NOT NULL OR NEW."actual_route_code" IS NOT NULL
       OR NEW."discrepancy_reason" IS NOT NULL THEN
      RAISE EXCEPTION 'a waste manifest is created as a draft'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT waste_type_accepts_route(NEW."tenant_id", NEW."type_id", NEW."planned_route_code") THEN
      RAISE EXCEPTION 'the type does not accept this route'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" IN ('CLOSED', 'CANCELLED') THEN
    RAISE EXCEPTION 'a closed or cancelled waste manifest changes no more'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."number" <> OLD."number" OR NEW."site_id" <> OLD."site_id"
     OR NEW."type_id" <> OLD."type_id"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'the number, the site, the type and the author of a manifest never change'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
       NEW."collector_id" <> OLD."collector_id" OR NEW."carrier" <> OLD."carrier"
       OR NEW."destination" <> OLD."destination"
       OR NEW."planned_route_code" <> OLD."planned_route_code"
       OR NEW."notes" IS DISTINCT FROM OLD."notes") THEN
    RAISE EXCEPTION 'only a draft manifest is edited'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."planned_route_code" <> OLD."planned_route_code"
     AND NOT waste_type_accepts_route(NEW."tenant_id", NEW."type_id", NEW."planned_route_code") THEN
    RAISE EXCEPTION 'the type does not accept this route'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'REMOVED' AND (
       NEW."received_on" IS DISTINCT FROM OLD."received_on"
       OR NEW."received_quantity" IS DISTINCT FROM OLD."received_quantity"
       OR NEW."actual_route_code" IS DISTINCT FROM OLD."actual_route_code"
       OR NEW."discrepancy_reason" IS DISTINCT FROM OLD."discrepancy_reason") THEN
    RAISE EXCEPTION 'the receipt is recorded while the manifest is removed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."actual_route_code" IS NOT NULL
     AND NEW."actual_route_code" IS DISTINCT FROM OLD."actual_route_code"
     AND NOT waste_type_accepts_route(NEW."tenant_id", NEW."type_id", NEW."actual_route_code") THEN
    RAISE EXCEPTION 'the type does not accept this route'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" = OLD."status" THEN
    IF NEW."removed_on" IS DISTINCT FROM OLD."removed_on"
       OR NEW."removed_quantity" IS DISTINCT FROM OLD."removed_quantity" THEN
      RAISE EXCEPTION 'the removal is written at the removal only'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."status_changed_at" IS NOT DISTINCT FROM OLD."status_changed_at" THEN
    RAISE EXCEPTION 'a change of status records its time and reason'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."status" = 'DRAFT' AND NEW."status" = 'CANCELLED' THEN
    IF NEW."status_reason" IS NULL OR length(btrim(NEW."status_reason")) = 0 THEN
      RAISE EXCEPTION 'a cancellation has a reason'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" = 'DRAFT' AND NEW."status" = 'REMOVED' THEN
    SELECT count(*), sum(l."quantity") INTO lot_total_count, lot_total
      FROM "waste_manifest_lots" ml
      JOIN "waste_lots" l ON l."tenant_id" = ml."tenant_id" AND l."id" = ml."lot_id"
      WHERE ml."tenant_id" = NEW."tenant_id" AND ml."manifest_id" = NEW."id"
        AND ml."released_at" IS NULL AND l."status" = 'IN_STOCK';
    IF lot_total_count = 0 THEN
      RAISE EXCEPTION 'a manifest is removed with lots in stock'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM "waste_manifest_lots" ml
               JOIN "waste_lots" l ON l."tenant_id" = ml."tenant_id" AND l."id" = ml."lot_id"
               WHERE ml."tenant_id" = NEW."tenant_id" AND ml."manifest_id" = NEW."id"
                 AND ml."released_at" IS NULL AND l."status" <> 'IN_STOCK') THEN
      RAISE EXCEPTION 'every lot of a removed manifest was in stock'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW."removed_on" := (NEW."status_changed_at" AT TIME ZONE zone)::date;
    NEW."removed_quantity" := lot_total;
    IF NOT contractor_cleared_on(NEW."tenant_id", NEW."collector_id", NEW."removed_on") THEN
      RAISE EXCEPTION 'the collector is not qualified on the day of removal'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" = 'REMOVED' AND NEW."status" = 'RECEIVED' THEN
    IF NEW."received_on" IS NULL OR NEW."received_quantity" IS NULL
       OR NEW."actual_route_code" IS NULL THEN
      RAISE EXCEPTION 'a manifest is received with its date, quantity and route'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."received_on" < NEW."removed_on"
       OR NEW."received_on" > (NEW."status_changed_at" AT TIME ZONE zone)::date THEN
      RAISE EXCEPTION 'a manifest is received between its removal and today'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."received_quantity" <> NEW."removed_quantity"
       AND (NEW."discrepancy_reason" IS NULL OR length(btrim(NEW."discrepancy_reason")) = 0) THEN
      RAISE EXCEPTION 'a gap between removed and received quantities has a reason'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" = 'RECEIVED' AND NEW."status" = 'CLOSED' THEN
    IF NOT EXISTS (SELECT 1 FROM "waste_manifest_files" f
                   WHERE f."tenant_id" = NEW."tenant_id" AND f."manifest_id" = NEW."id") THEN
      RAISE EXCEPTION 'a manifest is closed with its receipt file'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'this change of status is not allowed'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "waste_manifests_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "waste_manifests"
  FOR EACH ROW EXECUTE FUNCTION waste_manifests_guard();

-- A link is added to a draft, for a lot in stock of the same site and type; it is never
-- deleted, and only released, from a draft or a cancelled manifest.
CREATE OR REPLACE FUNCTION waste_manifest_lots_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  manifest RECORD;
  lot RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a lot of a manifest is released, never deleted'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT m."status", m."site_id", m."type_id" INTO manifest FROM "waste_manifests" m
    WHERE m."tenant_id" = NEW."tenant_id" AND m."id" = NEW."manifest_id";
  IF TG_OP = 'INSERT' THEN
    SELECT l."status", l."site_id", l."type_id" INTO lot FROM "waste_lots" l
      WHERE l."tenant_id" = NEW."tenant_id" AND l."id" = NEW."lot_id";
    IF manifest."status" <> 'DRAFT' OR NEW."released_at" IS NOT NULL THEN
      RAISE EXCEPTION 'lots are added to a draft manifest'
        USING ERRCODE = 'check_violation';
    END IF;
    IF lot."status" <> 'IN_STOCK' THEN
      RAISE EXCEPTION 'only a lot in stock is removed'
        USING ERRCODE = 'check_violation';
    END IF;
    IF lot."site_id" <> manifest."site_id" OR lot."type_id" <> manifest."type_id" THEN
      RAISE EXCEPTION 'a manifest groups lots of its site and type'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."manifest_id" <> OLD."manifest_id" OR NEW."lot_id" <> OLD."lot_id"
     OR NEW."added_by" <> OLD."added_by" OR NEW."added_at" <> OLD."added_at"
     OR OLD."released_at" IS NOT NULL OR NEW."released_at" IS NULL THEN
    RAISE EXCEPTION 'a lot of a manifest is only released, once'
      USING ERRCODE = 'check_violation';
  END IF;
  IF manifest."status" NOT IN ('DRAFT', 'CANCELLED') THEN
    RAISE EXCEPTION 'a lot leaves a draft or a cancelled manifest only'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "waste_manifest_lots_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "waste_manifest_lots"
  FOR EACH ROW EXECUTE FUNCTION waste_manifest_lots_guard();

-- A receipt file is added while the manifest is removed or received; never changed.
CREATE OR REPLACE FUNCTION waste_manifest_files_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a receipt file is never changed nor deleted'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "waste_manifests" m
                 WHERE m."tenant_id" = NEW."tenant_id" AND m."id" = NEW."manifest_id"
                   AND m."status" IN ('REMOVED', 'RECEIVED')) THEN
    RAISE EXCEPTION 'a receipt file is added to a removed or received manifest'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "waste_manifest_files_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "waste_manifest_files"
  FOR EACH ROW EXECUTE FUNCTION waste_manifest_files_guard();

-- Lots (lot P4-05, extended): a lot leaves the stock only through a removed manifest it
-- is in; removed, it is frozen; in an active manifest, it keeps its type and is not
-- cancelled.
CREATE OR REPLACE FUNCTION waste_lots_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  zone TEXT;
  link_status TEXT;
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
    IF OLD."status" IN ('CANCELLED', 'REMOVED') THEN
      RAISE EXCEPTION 'a cancelled or removed waste lot changes no more'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."number" <> OLD."number" OR NEW."site_id" <> OLD."site_id"
       OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'the number, the site and the author of a waste lot never change'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT m."status" INTO link_status
      FROM "waste_manifest_lots" ml
      JOIN "waste_manifests" m ON m."tenant_id" = ml."tenant_id" AND m."id" = ml."manifest_id"
      WHERE ml."tenant_id" = NEW."tenant_id" AND ml."lot_id" = NEW."id"
        AND ml."released_at" IS NULL;
    IF NEW."status" <> OLD."status" THEN
      IF NOT ((NEW."status" = 'CANCELLED' AND link_status IS NULL)
              OR (NEW."status" = 'REMOVED' AND link_status = 'REMOVED')) THEN
        RAISE EXCEPTION 'this change of status is not allowed'
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."status_changed_at" IS NOT DISTINCT FROM OLD."status_changed_at" THEN
        RAISE EXCEPTION 'a change of status records its time and reason'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF link_status IS NOT NULL AND NEW."type_id" <> OLD."type_id" THEN
      RAISE EXCEPTION 'a lot in a manifest keeps its type'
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
