-- CreateTable
CREATE TABLE "consumption_items" (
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

    CONSTRAINT "consumption_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consumptions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "consumptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consumption_periods" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "validated_by" UUID NOT NULL,
    "validated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consumption_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "consumption_items_tenant_id_id_key" ON "consumption_items"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "consumption_items_tenant_id_code_key" ON "consumption_items"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "consumptions_tenant_id_period_idx" ON "consumptions"("tenant_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "consumptions_tenant_id_site_id_period_item_id_key" ON "consumptions"("tenant_id", "site_id", "period", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "consumption_periods_tenant_id_site_id_period_key" ON "consumption_periods"("tenant_id", "site_id", "period");

-- AddForeignKey
ALTER TABLE "consumption_items" ADD CONSTRAINT "consumption_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumption_items" ADD CONSTRAINT "consumption_items_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumptions" ADD CONSTRAINT "consumptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumptions" ADD CONSTRAINT "consumptions_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumptions" ADD CONSTRAINT "consumptions_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "consumption_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumptions" ADD CONSTRAINT "consumptions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumptions" ADD CONSTRAINT "consumptions_tenant_id_updated_by_fkey" FOREIGN KEY ("tenant_id", "updated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumption_periods" ADD CONSTRAINT "consumption_periods_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumption_periods" ADD CONSTRAINT "consumption_periods_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumption_periods" ADD CONSTRAINT "consumption_periods_tenant_id_validated_by_fkey" FOREIGN KEY ("tenant_id", "validated_by") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Checks
ALTER TABLE "consumption_items" ADD CONSTRAINT "consumption_items_text_check"
  CHECK (length(btrim("code")) > 0 AND length(btrim("unit")) > 0);
ALTER TABLE "consumptions" ADD CONSTRAINT "consumptions_quantity_check" CHECK ("quantity" >= 0);
ALTER TABLE "consumptions" ADD CONSTRAINT "consumptions_period_check"
  CHECK ("period" ~ '^\d{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "consumption_periods" ADD CONSTRAINT "consumption_periods_period_check"
  CHECK ("period" ~ '^\d{4}-(0[1-9]|1[0-2])$');

-- Row-Level Security
ALTER TABLE "consumption_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "consumption_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "consumption_items"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "consumptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "consumptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "consumptions"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

ALTER TABLE "consumption_periods" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "consumption_periods" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "consumption_periods"
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());

-- Guard of an item: never deleted; code and unit never change.
CREATE OR REPLACE FUNCTION consumption_items_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A consumption item is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" <> OLD."code" OR NEW."unit" <> OLD."unit"
     OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'Code and unit of a consumption item never change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "consumption_items_guard"
  BEFORE UPDATE OR DELETE ON "consumption_items"
  FOR EACH ROW EXECUTE FUNCTION consumption_items_guard();

-- Guard of a cell: never deleted; its place (site, month, item) never changes; a month
-- still to come on the site's clocks takes none; a validated month and an archived item
-- take no new cell (a correction of an existing one is decided, with its reason, by the
-- service). The current month of a site comes from `worked_hours_current_period` (P2-12).
CREATE OR REPLACE FUNCTION consumptions_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A consumption is never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."tenant_id" <> OLD."tenant_id" OR NEW."site_id" <> OLD."site_id"
       OR NEW."period" <> OLD."period" OR NEW."item_id" <> OLD."item_id"
       OR NEW."created_by" <> OLD."created_by" OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'The place of a consumption is immutable'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NEW."period" > worked_hours_current_period(NEW."site_id") THEN
    RAISE EXCEPTION 'A consumption cannot be entered for a month still to come'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (
      SELECT 1 FROM "consumption_periods" p
       WHERE p."tenant_id" = NEW."tenant_id" AND p."site_id" = NEW."site_id"
         AND p."period" = NEW."period"
    ) THEN
      RAISE EXCEPTION 'A validated month takes no new consumption'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "consumption_items" i
       WHERE i."tenant_id" = NEW."tenant_id" AND i."id" = NEW."item_id"
         AND i."archived_at" IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'An archived item takes no new consumption'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "consumptions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "consumptions"
  FOR EACH ROW EXECUTE FUNCTION consumptions_guard();

-- A validation is written once, for a month that has started and where every active item
-- is entered (zero counts); it is never changed nor deleted.
CREATE OR REPLACE FUNCTION consumption_periods_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'A validated month is never changed nor deleted'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW."period" > worked_hours_current_period(NEW."site_id") THEN
    RAISE EXCEPTION 'A month still to come cannot be validated' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "consumption_items" i
     WHERE i."tenant_id" = NEW."tenant_id" AND i."archived_at" IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM "consumptions" c
          WHERE c."tenant_id" = NEW."tenant_id" AND c."site_id" = NEW."site_id"
            AND c."period" = NEW."period" AND c."item_id" = i."id"
       )
  ) THEN
    RAISE EXCEPTION 'A month is validated once every active item is entered'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "consumption_periods_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "consumption_periods"
  FOR EACH ROW EXECUTE FUNCTION consumption_periods_guard();
